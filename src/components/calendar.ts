import { html, nothing, type TemplateResult } from 'lit'
import { customElement, property, state } from 'lit/decorators.js'
import { BaseElement, fa } from './base.ts'
import { api } from '../api.ts'
import { formatAddress } from '../format.ts'
import { invite, reply, type PartStat } from '../ical.ts'
import type { Identity } from '../types.ts'
import { setPartstat, type Occurrence } from '../calendar/model.ts'
import { when } from '../calendar/itip.ts'
import { store } from '../calendar/store.ts'
import './event-editor.ts'
import type { EditTarget } from './event-editor.ts'

type View = 'day' | 'week' | 'month'
type Occ = Occurrence & { color: string; readOnly: boolean }

const HOUR = 48   // px per hour in the day and week grids
const pad = (n: number) => String(n).padStart(2, '0')
export const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const parseDate = (s: string) => { const [y, m, d] = s.split('-').map(Number); return y ? new Date(y, m - 1, d) : new Date(new Date().setHours(0, 0, 0, 0)) }
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
/** the viewer's first day of the week (Intl), Monday where it cannot say */
const firstDay = (() => {
  try { const l = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } }; return ((l.getWeekInfo?.() ?? l.weekInfo)?.firstDay ?? 1) % 7 } catch { return 1 }
})()
const weekStart = (d: Date) => addDays(d, -((d.getDay() - firstDay + 7) % 7))
const COLORS = ['#0284c7', '#16a34a', '#dc2626', '#9333ea', '#ea580c', '#0d9488', '#db2777', '#ca8a04']

/** our answer to an event, when we are one of its guests */
const ours = (o: Occurrence, ids: Identity[]) => o.attendees.find(a => ids.some(i => i.email.toLowerCase() === a.email))

/**
 * <mail-calendar>: day, week and month views of every visible calendar; click an event for its details
 * (edit, delete, answer an invitation), click an empty time to add one; the calendars menu shows/hides
 * calendars, adds one, and subscribes to a feed (ICS URL: Google's secret address, Outlook's published
 * calendar, Proton's share link). The view and date are in the hash: #cal=week&d=2026-10-01.
 */
@customElement('mail-calendar')
export class CalendarView extends BaseElement {
  @property() view: View = 'week'
  @property() date = ''
  @property({ attribute: false }) identities: Identity[] = []
  @state() private occs: Occ[] = []
  @state() private loading = true
  @state() private error = ''
  @state() private detail: { o: Occ; x: number; y: number } | null = null
  @state() private editor: EditTarget | null = null
  @state() private menu = false
  @state() private adding: { name: string; url: string; subscribe: boolean } | null = null
  private scrolled = false

  private refresh = () => { this.loading = false; this.compute() }
  private closePopover = () => { this.detail = null; this.menu = false }

  connectedCallback() {
    super.connectedCallback()
    store.addEventListener('changed', this.refresh)
    window.addEventListener('click', this.closePopover)
    store.load().catch(e => { this.error = (e as Error).message; this.loading = false })
    if (store.calendars.length) this.refresh()
  }

  disconnectedCallback() {
    store.removeEventListener('changed', this.refresh)
    window.removeEventListener('click', this.closePopover)
    super.disconnectedCallback()
  }

  willUpdate(changed: Map<string, unknown>) {
    if (changed.has('view') || changed.has('date')) this.compute()
  }

  updated() {
    // the day and week grids open at 07:00
    if (!this.scrolled && this.view !== 'month' && !this.loading) {
      const body = this.renderRoot.querySelector<HTMLElement>('[data-hours]')
      if (body) { body.scrollTop = 7 * HOUR; this.scrolled = true }
    }
  }

  private get anchor() { return parseDate(this.date) }

  private get range(): [Date, Date] {
    const a = this.anchor
    if (this.view === 'day') return [a, addDays(a, 1)]
    if (this.view === 'week') { const s = weekStart(a); return [s, addDays(s, 7)] }
    const s = weekStart(new Date(a.getFullYear(), a.getMonth(), 1))
    return [s, addDays(s, 42)]
  }

  private compute() {
    const [from, to] = this.range
    this.occs = store.occurrences(from, to)
  }

  private go(view: View, d: Date) { location.hash = `#${new URLSearchParams({ cal: view, d: isoDate(d) })}` }

  private step(n: number) {
    const a = this.anchor
    this.go(this.view, this.view === 'day' ? addDays(a, n) : this.view === 'week' ? addDays(a, 7 * n) : new Date(a.getFullYear(), a.getMonth() + n, 1))
  }

  private heading() {
    const [from, to] = this.range
    if (this.view === 'day') return this.anchor.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
    if (this.view === 'month') return this.anchor.toLocaleDateString([], { month: 'long', year: 'numeric' })
    const last = addDays(to, -1)
    return from.getMonth() === last.getMonth()
      ? from.toLocaleDateString([], { month: 'long', year: 'numeric' })
      : `${from.toLocaleDateString([], { month: 'short' })} – ${last.toLocaleDateString([], { month: 'short', year: 'numeric' })}`
  }

  private open(e: MouseEvent, o: Occ) {
    e.stopPropagation()
    this.menu = false
    this.detail = { o, x: Math.min(e.clientX, innerWidth - 340), y: Math.min(e.clientY, innerHeight - 380) }
  }

  private newAt(start: Date, allDay = false) {
    this.detail = null
    this.editor = { start, end: allDay ? start : new Date(start.getTime() + 3600000), allDay }
  }

  private edit(o: Occ) {
    const f = store.calendar(o.calendar)?.files.get(o.file)
    if (!f) return
    this.detail = null
    this.editor = { calendar: o.calendar, file: o.file, comp: f.comp, etag: f.etag }
  }

  /** answer an invitation from the calendar: REPLY to the organizer, and our copy's PARTSTAT */
  private async answer(o: Occ, stat: PartStat) {
    const me = this.identities.find(i => i.email.toLowerCase() === ours(o, this.identities)?.email)
    const f = store.calendar(o.calendar)?.files.get(o.file)
    if (!me || !f || !o.organizer) return
    const inv = invite(f.comp.toString())
    if (!inv) return
    try {
      const verb = { ACCEPTED: 'Accepted', TENTATIVE: 'Tentative', DECLINED: 'Declined' }[stat as 'ACCEPTED'] ?? 'Answered'
      await api.send({
        from: formatAddress(me), to: formatAddress({ email: o.organizer.email, name: o.organizer.name }),
        subject: `${verb}: ${o.summary}`, text: `${me.name || me.email} has ${verb.toLowerCase()} this invitation.\n`,
        icalEvent: { method: 'REPLY', content: reply(inv, me, stat) },
      })
      setPartstat(f.comp, me.email, stat)
      await store.put(o.calendar, f.comp, f.name, f.etag)
      this.detail = null
      this.emit('toast', { text: `Replied “${verb}” to ${o.organizer.name || o.organizer.email}` })
    } catch (e) { this.emit('toast', { text: (e as Error).message }) }
  }

  private async addCalendar(e: Event) {
    e.preventDefault()
    const a = this.adding
    if (!a?.name.trim()) return
    try {
      await api.calendarSave({ name: a.name.trim(), color: COLORS[store.calendars.length % COLORS.length], ...(a.subscribe ? { url: a.url.trim() } : {}) })
      this.adding = null
      await store.load(true)
    } catch (err) { this.emit('toast', { text: (err as Error).message }) }
  }

  private async removeCalendar(id: string, name: string) {
    if (!confirm(`Remove the calendar “${name}” and its events from drewcmail?`)) return
    await api.calendarRemove(id)
    await store.load(true)
  }

  // ---- rendering ----------------------------------------------------------------------------------

  private chip(o: Occ, extra = '') {
    const mine = ours(o, this.identities)
    const faded = o.status === 'CANCELLED' || mine?.partstat === 'DECLINED'
    const pending = mine?.partstat === 'NEEDS-ACTION'
    return html`
      <button @click=${(e: MouseEvent) => this.open(e, o)} title=${`${o.summary}\n${when(o.start, o.end, o.allDay)}`}
              style="--c:${o.color}"
              class="block w-full truncate rounded px-1.5 text-left text-xs leading-5 ${faded ? 'line-through opacity-50' : ''} ${pending
                ? 'border border-dashed border-[var(--c)] bg-white text-slate-700 dark:bg-slate-900 dark:text-slate-200'
                : 'bg-[color-mix(in_srgb,var(--c)_22%,transparent)] text-slate-800 dark:text-slate-100'} ${extra}">
        ${o.allDay ? nothing : html`<span class="font-medium">${o.start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>`}
        ${o.summary || '(no title)'}</button>`
  }

  /** day columns with timed events placed side by side where they overlap */
  private renderGrid(days: Date[]): TemplateResult {
    const now = new Date()
    const timed = this.occs.filter(o => !o.allDay)
    const allDay = this.occs.filter(o => o.allDay)
    const cols = `3.5rem repeat(${days.length}, minmax(0, 1fr))`
    return html`
      <div class="flex min-h-0 flex-1 flex-col">
        <div class="grid border-b border-slate-200 dark:border-slate-700" style="grid-template-columns:${cols}">
          <div></div>
          ${days.map(d => {
            const today = d.toDateString() === now.toDateString()
            return html`<button class="py-1.5 text-center hover:bg-slate-100 dark:hover:bg-slate-800" @click=${() => this.go('day', d)}>
              <div class="text-[11px] uppercase ${today ? 'text-sky-600' : 'text-slate-500'}">${d.toLocaleDateString([], { weekday: 'short' })}</div>
              <div class="mx-auto flex h-7 w-7 items-center justify-center rounded-full text-lg ${today ? 'bg-sky-600 text-white' : ''}">${d.getDate()}</div>
            </button>`
          })}
        </div>
        <div class="grid border-b border-slate-200 dark:border-slate-700" style="grid-template-columns:${cols}">
          <div class="py-1 pr-1 text-right text-[10px] text-slate-400">all day</div>
          ${days.map(d => html`
            <div class="min-h-6 space-y-0.5 border-l border-slate-100 p-0.5 dark:border-slate-800" @click=${(e: Event) => { if (e.target === e.currentTarget) this.newAt(d, true) }}>
              ${allDay.filter(o => o.start < addDays(d, 1) && o.end > d).map(o => this.chip(o))}
            </div>`)}
        </div>
        <div data-hours class="relative min-h-0 flex-1 overflow-y-auto">
          <div class="grid" style="grid-template-columns:${cols};height:${24 * HOUR}px">
            <div class="relative">
              ${Array.from({ length: 24 }, (_, h) => html`<div class="absolute right-1 -translate-y-1/2 text-[10px] text-slate-400" style="top:${h * HOUR}px">${h ? new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' }) : ''}</div>`)}
            </div>
            ${days.map(d => this.renderDay(d, timed.filter(o => o.start < addDays(d, 1) && o.end > d), now))}
          </div>
        </div>
      </div>`
  }

  private renderDay(d: Date, list: Occ[], now: Date) {
    // overlap columns: each event takes the first free lane; a cluster shares its width
    const lanes: Date[] = []
    const placed = list.map(o => {
      let lane = lanes.findIndex(end => end <= o.start)
      if (lane < 0) { lane = lanes.length; lanes.push(o.end) } else lanes[lane] = o.end
      return { o, lane }
    })
    const width = Math.max(1, lanes.length)
    const minutes = (t: Date) => Math.max(0, Math.min(1440, (t.getTime() - d.getTime()) / 60000))
    return html`
      <div class="relative border-l border-slate-100 dark:border-slate-800"
           @click=${(e: MouseEvent) => {
             if (e.target !== e.currentTarget) return
             const y = e.offsetY
             this.newAt(new Date(d.getTime() + Math.floor(y / HOUR * 2) * 1800000))
           }}>
        ${Array.from({ length: 24 }, (_, h) => html`<div class="pointer-events-none absolute inset-x-0 border-t border-slate-100 dark:border-slate-800" style="top:${h * HOUR}px"></div>`)}
        ${placed.map(({ o, lane }) => {
          const top = minutes(o.start) * HOUR / 60
          const height = Math.max(20, (minutes(o.end) - minutes(o.start)) * HOUR / 60 - 2)
          const mine = ours(o, this.identities)
          const faded = o.status === 'CANCELLED' || mine?.partstat === 'DECLINED'
          return html`
            <button @click=${(e: MouseEvent) => this.open(e, o)} style="--c:${o.color};top:${top}px;height:${height}px;left:${lane / width * 100}%;width:calc(${100 / width}% - 3px)"
                    class="absolute overflow-hidden rounded border-l-4 border-[var(--c)] px-1 text-left text-xs leading-tight ${faded ? 'line-through opacity-50' : ''} ${mine?.partstat === 'NEEDS-ACTION'
                      ? 'border border-dashed bg-white dark:bg-slate-900' : 'bg-[color-mix(in_srgb,var(--c)_22%,white)] dark:bg-[color-mix(in_srgb,var(--c)_35%,#0f172a)]'}">
              <div class="truncate font-medium">${o.summary || '(no title)'}</div>
              ${height > 30 ? html`<div class="truncate text-[10px] opacity-75">${o.start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} – ${o.end.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${o.location ? ` · ${o.location}` : ''}</div>` : nothing}
            </button>`
        })}
        ${d.toDateString() === now.toDateString() ? html`<div class="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-red-500" style="top:${minutes(now) * HOUR / 60}px"></div>` : nothing}
      </div>`
  }

  private renderMonth() {
    const [from] = this.range
    const month = this.anchor.getMonth()
    const days = Array.from({ length: 42 }, (_, i) => addDays(from, i))
    const now = new Date()
    return html`
      <div class="grid grid-cols-7 border-b border-slate-200 text-center text-[11px] text-slate-500 uppercase dark:border-slate-700">
        ${days.slice(0, 7).map(d => html`<div class="py-1">${d.toLocaleDateString([], { weekday: 'short' })}</div>`)}
      </div>
      <div class="grid min-h-0 flex-1 grid-cols-7 grid-rows-6">
        ${days.map(d => {
          const list = this.occs.filter(o => o.start < addDays(d, 1) && o.end > d)
          const today = d.toDateString() === now.toDateString()
          return html`
            <div class="min-h-0 overflow-hidden border-r border-b border-slate-100 p-0.5 dark:border-slate-800 ${d.getMonth() !== month ? 'bg-slate-50 dark:bg-slate-900/60' : ''}"
                 @click=${(e: Event) => { if (e.target === e.currentTarget) this.newAt(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9), false) }}>
              <button class="mb-0.5 ml-1 flex h-6 w-6 items-center justify-center rounded-full text-xs ${today ? 'bg-sky-600 text-white' : d.getMonth() !== month ? 'text-slate-400' : ''}"
                      @click=${() => this.go('day', d)}>${d.getDate()}</button>
              <div class="space-y-0.5">
                ${list.slice(0, 3).map(o => this.chip(o))}
                ${list.length > 3 ? html`<button class="px-1.5 text-xs text-slate-500 hover:underline" @click=${() => this.go('day', d)}>${list.length - 3} more</button>` : nothing}
              </div>
            </div>`
        })}
      </div>`
  }

  private renderDetail() {
    const { o, x, y } = this.detail!
    const cal = store.calendar(o.calendar)
    const mine = ours(o, this.identities)
    const organizing = !o.organizer || this.identities.some(i => i.email.toLowerCase() === o.organizer!.email)
    const stat: Record<string, [string, string]> = { ACCEPTED: ['circle-check', 'text-emerald-600'], TENTATIVE: ['circle-question', 'text-amber-500'], DECLINED: ['circle-xmark', 'text-red-500'], 'NEEDS-ACTION': ['circle', 'text-slate-300'] }
    return html`
      <div role="dialog" aria-label=${o.summary} style="left:${x}px;top:${y}px" @click=${(e: Event) => e.stopPropagation()}
           class="fixed z-40 w-80 rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-2xl dark:border-slate-700 dark:bg-slate-800">
        <div class="flex items-start gap-2">
          <span class="mt-1.5 h-3 w-3 shrink-0 rounded" style="background:${o.color}"></span>
          <div class="min-w-0 flex-1">
            <h3 class="text-base font-semibold ${o.status === 'CANCELLED' ? 'line-through' : ''}">${o.summary || '(no title)'}</h3>
            <p class="text-slate-600 dark:text-slate-300">${when(o.start, o.end, o.allDay)}</p>
            ${o.recurring ? html`<p class="text-xs text-slate-500"><i class="${fa('repeat')}"></i> repeats</p>` : nothing}
          </div>
          <button class="text-slate-400 hover:text-slate-600" @click=${() => { this.detail = null }}><i class="${fa('xmark')}"></i></button>
        </div>
        ${o.location ? html`<p class="mt-2 break-words"><i class="${fa('location-dot')} w-4 text-slate-400"></i> ${/^https?:\/\//.test(o.location)
          ? html`<a class="text-sky-700 underline dark:text-sky-400" href=${o.location} target="_blank" rel="noopener noreferrer">${o.location}</a>` : o.location}</p>` : nothing}
        ${o.join ? html`<a class="mt-2 inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-700" href=${o.join} target="_blank" rel="noopener noreferrer">
          <i class="${fa('video')}"></i> Join</a>` : nothing}
        ${o.organizer ? html`<p class="mt-2 text-slate-600 dark:text-slate-300"><i class="${fa('user')} w-4 text-slate-400"></i> ${o.organizer.name || o.organizer.email} <span class="text-slate-400">· organizer</span></p>` : nothing}
        ${o.attendees.length ? html`
          <ul class="mt-1 max-h-28 space-y-0.5 overflow-y-auto">
            ${o.attendees.map(a => html`<li class="flex items-center gap-2 text-xs"><i class="${fa(stat[a.partstat]?.[0] ?? 'circle', a.partstat === 'NEEDS-ACTION' ? 'regular' : 'solid')} ${stat[a.partstat]?.[1] ?? ''}"></i>
              <span class="truncate">${a.name || a.email}</span></li>`)}
          </ul>` : nothing}
        ${o.description ? html`<p class="mt-2 max-h-24 overflow-y-auto text-xs whitespace-pre-wrap text-slate-600 dark:text-slate-300">${o.description}</p>` : nothing}
        <p class="mt-2 text-xs text-slate-400">${cal?.name}${cal?.readOnly ? ' (subscribed — read-only)' : ''}</p>
        <div class="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3 dark:border-slate-700">
          ${mine && !organizing && !o.readOnly ? html`
            <span class="mr-1 text-xs text-slate-500">Going?</span>
            ${([['ACCEPTED', 'Yes'], ['TENTATIVE', 'Maybe'], ['DECLINED', 'No']] as [PartStat, string][]).map(([s, l]) => html`
              <button class="rounded-full border px-2.5 py-0.5 text-xs ${mine.partstat === s ? 'border-sky-600 bg-sky-600 text-white' : 'border-slate-300 hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-700'}"
                      @click=${() => this.answer(o, s)}>${l}</button>`)}` : nothing}
          <span class="flex-1"></span>
          ${o.readOnly ? nothing : html`<button class="rounded-md px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-50 dark:text-sky-400 dark:hover:bg-slate-700" @click=${() => this.edit(o)}>
            <i class="${fa('pen')}"></i> Edit</button>`}
        </div>
      </div>`
  }

  private renderMenu() {
    const a = this.adding
    const input = 'w-full rounded border border-slate-300 bg-transparent px-2 py-1 text-sm outline-none focus:border-sky-500 dark:border-slate-600'
    return html`
      <div role="menu" @click=${(e: Event) => e.stopPropagation()}
           class="absolute top-full right-0 z-40 mt-1 w-80 rounded-lg border border-slate-200 bg-white py-1 text-sm shadow-xl dark:border-slate-700 dark:bg-slate-800">
        ${store.calendars.map(c => html`
          <div class="flex items-center gap-2 px-3 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-700/50">
            <input type="checkbox" .checked=${!store.hidden.has(c.id)} @change=${() => store.toggle(c.id)} style="accent-color:${c.color}">
            <span class="min-w-0 flex-1 truncate" title=${c.url ?? ''}>${c.name}
              ${c.url ? html`<i class="${fa('rss')} ml-1 text-[10px] text-slate-400" title="subscribed (read-only)"></i>` : nothing}
              ${c.error ? html`<i class="${fa('triangle-exclamation')} ml-1 text-[10px] text-red-500" title=${c.error}></i>` : nothing}</span>
            ${c.url ? html`<button class="text-xs text-slate-400 hover:text-slate-600" title="Fetch again" @click=${async () => { await api.calendarRefresh(c.id); await store.load(true) }}><i class="${fa('rotate')}"></i></button>` : nothing}
            <button class="text-xs text-slate-400 hover:text-red-600" title="Remove" @click=${() => this.removeCalendar(c.id, c.name)}><i class="${fa('trash')}"></i></button>
          </div>`)}
        <hr class="my-1 border-slate-200 dark:border-slate-700">
        ${a ? html`
          <form class="space-y-2 px-3 py-2" @submit=${this.addCalendar}>
            <input class=${input} placeholder="Name" autofocus .value=${a.name} @input=${(e: Event) => { this.adding = { ...this.adding!, name: (e.target as HTMLInputElement).value } }}>
            ${a.subscribe ? html`
              <input class=${input} placeholder="https://… or webcal://… (an .ics address)" .value=${a.url} @input=${(e: Event) => { this.adding = { ...this.adding!, url: (e.target as HTMLInputElement).value } }}>
              <p class="text-[11px] text-slate-500">Google: Settings → your calendar → “Secret address in iCal format”. Outlook: Settings → Shared
                calendars → Publish → ICS. Proton: calendar ⋮ → Share → “Share with anyone”. Read-only here; fetched again on every sync.</p>` : nothing}
            <div class="flex justify-end gap-2">
              <button type="button" class="rounded px-2 py-1 text-xs hover:bg-slate-100 dark:hover:bg-slate-700" @click=${() => { this.adding = null }}>Cancel</button>
              <button class="rounded bg-sky-600 px-2.5 py-1 text-xs font-medium text-white">${a.subscribe ? 'Subscribe' : 'Add'}</button>
            </div>
          </form>` : html`
          <button class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-700" @click=${() => { this.adding = { name: '', url: '', subscribe: false } }}>
            <i class="${fa('plus')} w-4 text-slate-500"></i> New calendar</button>
          <button class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-700" @click=${() => { this.adding = { name: '', url: '', subscribe: true } }}>
            <i class="${fa('rss')} w-4 text-slate-500"></i> Subscribe to a calendar (Google, Outlook, Proton…)</button>`}
      </div>`
  }

  render() {
    const [from] = this.range
    const btn = 'rounded-md px-2.5 py-1 text-sm hover:bg-slate-100 dark:hover:bg-slate-700'
    const views: [View, string][] = [['day', 'Day'], ['week', 'Week'], ['month', 'Month']]
    return html`
      <div class="flex h-full min-h-0 flex-col">
        <div class="flex flex-wrap items-center gap-1 border-b border-slate-200 px-3 py-1.5 dark:border-slate-700">
          <button class="${btn} border border-slate-300 dark:border-slate-600" @click=${() => this.go(this.view, new Date())}>Today</button>
          <button class=${btn} title="Previous" @click=${() => this.step(-1)}><i class="${fa('chevron-left')}"></i></button>
          <button class=${btn} title="Next" @click=${() => this.step(1)}><i class="${fa('chevron-right')}"></i></button>
          <h2 class="ml-1 flex-1 truncate text-lg font-medium">${this.heading()}</h2>
          <div class="flex rounded-md border border-slate-300 dark:border-slate-600">
            ${views.map(([v, l]) => html`<button class="px-2.5 py-1 text-sm ${this.view === v ? 'bg-slate-200 font-medium dark:bg-slate-700' : 'hover:bg-slate-100 dark:hover:bg-slate-800'}"
                                                 @click=${() => this.go(v, this.anchor)}>${l}</button>`)}
          </div>
          <div class="relative">
            <button class=${btn} title="Calendars" aria-expanded=${this.menu} @click=${(e: Event) => { e.stopPropagation(); this.detail = null; this.menu = !this.menu }}>
              <i class="${fa('layer-group')}"></i></button>
            ${this.menu ? this.renderMenu() : nothing}
          </div>
          <button class="rounded-md bg-sky-600 px-3 py-1 text-sm font-medium text-white hover:bg-sky-700" @click=${() => {
            const s = new Date(); s.setMinutes(0, 0, 0); s.setHours(s.getHours() + 1)
            this.newAt(this.view === 'day' || (s >= from && s < this.range[1]) ? s : new Date(from.getFullYear(), from.getMonth(), from.getDate(), 9))
          }}><i class="${fa('plus')}"></i> Event</button>
        </div>
        ${this.error ? html`<p class="m-3 rounded bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">${this.error}</p>` : nothing}
        ${this.loading ? html`<p class="p-8 text-center text-slate-400"><i class="${fa('spinner')} fa-spin"></i></p>`
          : this.view === 'month' ? this.renderMonth()
          : this.renderGrid(this.view === 'day' ? [this.anchor] : Array.from({ length: 7 }, (_, i) => addDays(from, i)))}
        ${this.detail ? this.renderDetail() : nothing}
        ${this.editor ? html`<mail-event-editor .target=${this.editor} .identities=${this.identities} @close=${() => { this.editor = null }}></mail-event-editor>` : nothing}
      </div>`
  }
}

declare global { interface HTMLElementTagNameMap { 'mail-calendar': CalendarView } }
