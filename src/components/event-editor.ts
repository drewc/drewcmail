import { html, nothing } from 'lit'
import { customElement, property, state } from 'lit/decorators.js'
import type ICAL from 'ical.js'
import { BaseElement, fa } from './base.ts'
import { formatAddress } from '../format.ts'
import type { Identity } from '../types.ts'
import { buildEvent, instant, master, viewerZone } from '../calendar/model.ts'
import { sendItip } from '../calendar/itip.ts'
import { store } from '../calendar/store.ts'

const pad = (n: number) => String(n).padStart(2, '0')
const dateValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const timeValue = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const at = (date: string, time: string) => { const [y, m, d] = date.split('-').map(Number); const [h, mi] = time.split(':').map(Number); return new Date(y, m - 1, d, h || 0, mi || 0) }
const addresses = (s: string) => [...new Set((s.match(/[^\s<>,;"']+@[^\s<>,;"']+/g) ?? []).map(a => a.toLowerCase()))]

export type EditTarget = { calendar: string; file: string; comp: ICAL.Component; etag?: string } | { start: Date; end: Date; allDay: boolean }

/**
 * <mail-event-editor>: a new event, or an existing one (the whole series: a recurrence's single occurrences
 * are not edited one by one yet). With guests it mails them the invitation — or the update, and a
 * cancellation to anyone taken off. Emits close, toast.
 */
@customElement('mail-event-editor')
export class EventEditor extends BaseElement {
  @property({ attribute: false }) target!: EditTarget
  @property({ attribute: false }) identities: Identity[] = []
  @state() private f = { summary: '', allDay: false, startDate: '', startTime: '', endDate: '', endTime: '', rrule: '', location: '', description: '', guests: '', calendar: '', from: '' }
  @state() private busy = false
  @state() private error = ''
  private previousGuests: { email: string; name: string; partstat: string }[] = []
  private organizerIsUs = true

  willUpdate(changed: Map<string, unknown>) {
    if (!changed.has('target')) return
    const t = this.target
    const writable = store.writable
    if ('comp' in t) {
      const ev = master(t.comp)!
      // times in a TZID the file does not define (Google's IANA names) go through Intl, as in the views
      const tzid = (n: string) => ev.component.getFirstProperty(n)?.getParameter('tzid') as string | undefined
      const s = instant(ev.startDate, tzid('dtstart')), e = instant(ev.endDate, tzid('dtend') ?? tzid('dtstart'))
      const allDay = ev.startDate.isDate
      const v = ev.component
      this.previousGuests = v.getAllProperties('attendee').map(a => ({ email: String(a.getFirstValue()).replace(/^mailto:/i, '').toLowerCase(), name: String(a.getParameter('cn') ?? ''), partstat: String(a.getParameter('partstat') ?? 'NEEDS-ACTION') }))
      const org = String(v.getFirstPropertyValue('organizer') ?? '').replace(/^mailto:/i, '').toLowerCase()
      this.organizerIsUs = !org || this.identities.some(i => i.email.toLowerCase() === org)
      this.f = {
        summary: String(ev.summary ?? ''), allDay, startDate: dateValue(s), startTime: timeValue(s),
        endDate: dateValue(allDay ? new Date(e.getTime() - 86400000) : e), endTime: timeValue(e),
        rrule: String(v.getFirstPropertyValue('rrule') ?? ''), location: String(ev.location ?? ''), description: String(ev.description ?? ''),
        guests: this.previousGuests.map(g => g.email).join(', '), calendar: t.calendar,
        from: org && this.organizerIsUs ? org : this.identities[0]?.email ?? '',
      }
    } else {
      this.f = {
        ...this.f, allDay: t.allDay, startDate: dateValue(t.start), startTime: timeValue(t.start),
        endDate: dateValue(t.allDay ? t.start : t.end), endTime: timeValue(t.end),
        calendar: writable.find(c => !store.hidden.has(c.id))?.id ?? writable[0]?.id ?? '', from: this.identities[0]?.email ?? '',
      }
    }
  }

  firstUpdated() { this.renderRoot.querySelector<HTMLInputElement>('input[name=summary]')?.focus() }

  private set(k: keyof EventEditor['f']) {
    return (e: Event) => {
      const el = e.target as HTMLInputElement
      this.f = { ...this.f, [k]: el.type === 'checkbox' ? el.checked : el.value }
    }
  }

  private async save(e: Event) {
    e.preventDefault()
    const f = this.f
    const start = f.allDay ? at(f.startDate, '00:00') : at(f.startDate, f.startTime)
    const end = f.allDay ? new Date(at(f.endDate, '00:00').getTime() + 86400000) : at(f.endDate, f.endTime)
    if (!f.summary.trim()) { this.error = 'Give it a title'; return }
    if (end <= start) { this.error = 'It ends before it starts'; return }
    const guests = addresses(f.guests)
    const me = this.identities.find(i => i.email.toLowerCase() === f.from.toLowerCase()) ?? this.identities[0]
    if (guests.length && !me) { this.error = 'Inviting guests needs a From address: Accounts → Send as'; return }
    const t = this.target
    const editing = 'comp' in t ? t : undefined
    this.busy = true
    this.error = ''
    try {
      const comp = buildEvent({
        summary: f.summary.trim(), start, end, allDay: f.allDay, rrule: f.rrule, location: f.location.trim(), description: f.description.trim(), tz: viewerZone(),
        organizer: guests.length ? { email: me!.email, name: me!.name } : undefined,
        attendees: guests.map(email => this.previousGuests.find(g => g.email === email) ?? { email }),
        previous: editing?.comp,
      })
      await store.put(f.calendar, comp, editing && editing.calendar === f.calendar ? editing.file : undefined, editing && editing.calendar === f.calendar ? editing.etag : undefined)
      if (editing && editing.calendar !== f.calendar) await store.remove(editing.calendar, editing.file)
      let said = editing ? 'Event saved' : 'Event added'
      if (guests.length && this.organizerIsUs) {
        await sendItip(comp, 'REQUEST', me!, guests, !!editing)
        const removed = this.previousGuests.map(g => g.email).filter(g => !guests.includes(g))
        if (removed.length) await sendItip(comp, 'CANCEL', me!, removed)
        said += ` — ${editing ? 'update' : 'invitation'} sent to ${guests.length} guest${guests.length === 1 ? '' : 's'}`
      }
      this.emit('toast', { text: said })
      this.dispatchEvent(new CustomEvent('close'))
    } catch (err) { this.error = (err as Error).message } finally { this.busy = false }
  }

  private async del() {
    const t = this.target
    if (!('comp' in t)) return
    const guests = this.previousGuests.map(g => g.email)
    const me = this.identities.find(i => i.email.toLowerCase() === this.f.from.toLowerCase())
    const tell = guests.length && this.organizerIsUs && me
    if (!confirm(tell ? `Delete “${this.f.summary}” and send ${guests.length} guest${guests.length === 1 ? '' : 's'} a cancellation?` : `Delete “${this.f.summary}”?`)) return
    this.busy = true
    try {
      if (tell) await sendItip(t.comp, 'CANCEL', me!, guests, true)
      await store.remove(t.calendar, t.file)
      this.emit('toast', { text: tell ? 'Deleted — cancellation sent' : 'Deleted' })
      this.dispatchEvent(new CustomEvent('close'))
    } catch (err) { this.error = (err as Error).message } finally { this.busy = false }
  }

  render() {
    const f = this.f
    const input = 'w-full rounded-md border border-slate-300 bg-transparent px-2.5 py-1.5 text-sm outline-none focus:border-sky-500 dark:border-slate-600'
    const editing = 'comp' in this.target
    const guests = addresses(f.guests)
    return html`
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" @click=${(e: Event) => { if (e.target === e.currentTarget) this.dispatchEvent(new CustomEvent('close')) }}
           @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); this.dispatchEvent(new CustomEvent('close')) } }}>
        <form class="flex max-h-[90vh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-xl bg-white p-5 shadow-2xl dark:bg-slate-800" @submit=${this.save}>
          <input name="summary" class="${input} border-0 border-b px-0 text-lg font-medium" placeholder="Title" .value=${f.summary} @input=${this.set('summary')}>
          <label class="flex items-center gap-2 text-sm"><input type="checkbox" .checked=${f.allDay} @change=${this.set('allDay')}> All day</label>
          <div class="grid grid-cols-[3rem_1fr_auto] items-center gap-2 text-sm">
            <span class="text-slate-500">Starts</span><input type="date" class=${input} .value=${f.startDate} @input=${this.set('startDate')}>
            ${f.allDay ? html`<span></span>` : html`<input type="time" class=${input} .value=${f.startTime} @input=${this.set('startTime')}>`}
            <span class="text-slate-500">Ends</span><input type="date" class=${input} .value=${f.endDate} @input=${this.set('endDate')}>
            ${f.allDay ? html`<span></span>` : html`<input type="time" class=${input} .value=${f.endTime} @input=${this.set('endTime')}>`}
          </div>
          <label class="text-sm"><span class="text-slate-500">Repeats</span>
            <select class="${input} mt-1" .value=${f.rrule.replace(/;.*$/, '')} @change=${this.set('rrule')}>
              ${[['', 'Does not repeat'], ['FREQ=DAILY', 'Every day'], ['FREQ=WEEKLY', 'Every week'], ['FREQ=MONTHLY', 'Every month'], ['FREQ=YEARLY', 'Every year']]
                .map(([v, l]) => html`<option value=${v} ?selected=${f.rrule.replace(/;.*$/, '') === v}>${l}</option>`)}
              ${f.rrule && !/^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)$/.test(f.rrule) ? html`<option value=${f.rrule} selected>${f.rrule}</option>` : nothing}
            </select></label>
          <input class=${input} placeholder="Location or meeting link" .value=${f.location} @input=${this.set('location')}>
          <textarea class="${input} h-20 resize-y" placeholder="Description" .value=${f.description} @input=${this.set('description')}></textarea>
          <label class="text-sm"><span class="text-slate-500">Guests</span>
            <input class="${input} mt-1" placeholder="alice@example.com, bob@example.com" .value=${f.guests} @input=${this.set('guests')} ?disabled=${!this.organizerIsUs}></label>
          ${guests.length && this.organizerIsUs ? html`
            <label class="text-sm"><span class="text-slate-500">Invite from</span>
              <select class="${input} mt-1" .value=${f.from} @change=${this.set('from')}>
                ${this.identities.map(i => html`<option value=${i.email} ?selected=${i.email === f.from}>${formatAddress(i)}</option>`)}
              </select></label>
            <p class="text-xs text-slate-500"><i class="${fa('envelope')}"></i> Saving mails ${guests.length === 1 ? 'the guest' : `the ${guests.length} guests`}
              ${editing ? 'the update' : 'an invitation'} — it works with Google, Outlook, Proton, Apple and others.</p>` : nothing}
          ${!this.organizerIsUs ? html`<p class="text-xs text-slate-500">Someone else organizes this: changes stay in your calendar.</p>` : nothing}
          <label class="text-sm"><span class="text-slate-500">Calendar</span>
            <select class="${input} mt-1" .value=${f.calendar} @change=${this.set('calendar')}>
              ${store.writable.map(c => html`<option value=${c.id} ?selected=${c.id === f.calendar}>${c.name}</option>`)}
            </select></label>
          ${editing && this.f.rrule ? html`<p class="text-xs text-slate-500">Changes apply to every occurrence.</p>` : nothing}
          ${this.error ? html`<p class="rounded bg-red-50 px-2 py-1 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">${this.error}</p>` : nothing}
          <div class="flex items-center gap-2 pt-1">
            ${editing ? html`<button type="button" class="rounded-md px-3 py-1.5 text-sm text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950" ?disabled=${this.busy} @click=${this.del}>
              <i class="${fa('trash')}"></i> Delete</button>` : nothing}
            <span class="flex-1"></span>
            <button type="button" class="rounded-md px-3 py-1.5 text-sm hover:bg-slate-100 dark:hover:bg-slate-700" @click=${() => this.dispatchEvent(new CustomEvent('close'))}>Cancel</button>
            <button class="rounded-md bg-sky-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-50" ?disabled=${this.busy}>
              ${this.busy ? html`<i class="${fa('spinner')} fa-spin"></i>` : nothing} ${guests.length && this.organizerIsUs ? 'Save and send' : 'Save'}</button>
          </div>
        </form>
      </div>`
  }
}

declare global { interface HTMLElementTagNameMap { 'mail-event-editor': EventEditor } }
