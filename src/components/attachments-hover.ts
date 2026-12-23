import { html, nothing } from 'lit'
import { customElement, property, state } from 'lit/decorators.js'
import { BaseElement, fa } from './base.ts'
import { api } from '../api.ts'
import { attachments } from '../body.ts'
import { displayName, humanSize } from '../format.ts'
import type { Message, Part, ThreadNode } from '../types.ts'

type Item = { message: string; from: string; part: Part }

/** a thread's attachments, loaded once per thread (they do not change) */
const byThread = new Map<string, Promise<Item[]>>()
function threadItems(thread: string) {
  let p = byThread.get(thread)
  if (!p) {
    const all = (nodes: ThreadNode[]): Message[] => nodes.flatMap(([m, replies]) => [m, ...all(replies)])
    p = api.thread(thread).then(r => r.flatMap(all).flatMap(m => messageItems(m)))
    p.catch(() => byThread.delete(thread))
    byThread.set(thread, p)
  }
  return p
}
const messageItems = (m: Message): Item[] => attachments(m).map(part => ({ message: m.id, from: displayName(m.headers.From), part }))

/** notmuch gives text parts with their content rather than a length */
const size = (p: Part) => p['content-length'] ?? (typeof p.content === 'string' ? new TextEncoder().encode(p.content).length : undefined)

const icon = (type: string) =>
  type.startsWith('image/') ? 'file-image' : type === 'application/pdf' ? 'file-pdf' : /zip|compressed|tar|gzip/.test(type) ? 'file-zipper'
    : /calendar|ics/.test(type) ? 'calendar' : /spreadsheet|excel|csv/.test(type) ? 'file-excel' : /word|document/.test(type) ? 'file-word'
    : type.startsWith('text/') ? 'file-lines' : 'file'

/**
 * <mail-attachments-hover>: the paperclip of a thread (`thread`) or a message (`message`); hovering, focusing
 * or clicking it shows what is attached, each a download. The list is fixed to the window, so a scrolling
 * list does not clip it; clicks inside do not reach the row (which would open the thread).
 */
@customElement('mail-attachments-hover')
export class AttachmentsHover extends BaseElement {
  @property() thread = ''
  @property({ attribute: false }) message?: Message
  @state() private open = false
  @state() private items?: Item[]
  @state() private error = ''
  @state() private at = { x: 0, y: 0, up: false }
  private closeTimer?: number

  private show = async () => {
    clearTimeout(this.closeTimer)
    if (this.open) return
    const r = this.getBoundingClientRect()
    const up = r.bottom + 260 > innerHeight
    this.at = { x: Math.max(8, Math.min(r.right - 288, innerWidth - 296)), y: up ? innerHeight - r.top + 4 : r.bottom + 4, up }
    this.open = true
    if (this.items) return
    try {
      this.items = this.message ? messageItems(this.message) : await threadItems(this.thread)
    } catch (e) { this.error = (e as Error).message }
  }

  /** later, so the pointer can travel from the paperclip into the list */
  private hide = () => { clearTimeout(this.closeTimer); this.closeTimer = window.setTimeout(() => { this.open = false }, 250) }

  disconnectedCallback() { clearTimeout(this.closeTimer); super.disconnectedCallback() }

  private renderList() {
    const items = this.items
    return html`
      <div role="dialog" aria-label="Attachments" @mouseenter=${this.show} @mouseleave=${this.hide}
           @click=${(e: Event) => e.stopPropagation()} @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); this.open = false } }}
           style="left:${this.at.x}px;${this.at.up ? `bottom:${this.at.y}px` : `top:${this.at.y}px`}"
           class="fixed z-50 max-h-64 w-72 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 text-left text-sm font-normal text-slate-700 shadow-xl dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
        ${this.error ? html`<p class="px-3 py-2 text-xs text-red-600">${this.error}</p>`
          : !items ? html`<p class="px-3 py-2 text-xs text-slate-400"><i class="${fa('spinner')} fa-spin"></i> Looking…</p>`
          : !items.length ? html`<p class="px-3 py-2 text-xs text-slate-400">No attachments</p>`
          : items.map(({ message, from, part }) => html`
            <a href=${api.partUrl(message, part.id, true)} download=${part.filename ?? ''}
               title=${`Download ${part.filename ?? part['content-type']}${this.thread ? ` — from ${from}` : ''}`}
               class="flex items-center gap-2.5 px-3 py-1.5 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none dark:hover:bg-slate-700 dark:focus:bg-slate-700">
              <i class="${fa(icon(part['content-type']))} w-4 text-center text-slate-400"></i>
              <span class="min-w-0 flex-1">
                <span class="block truncate">${part.filename ?? part['content-type']}</span>
                ${this.thread ? html`<span class="block truncate text-[11px] text-slate-400">${from}</span>` : nothing}
              </span>
              <span class="shrink-0 text-xs text-slate-400">${humanSize(size(part))}</span>
              <i class="${fa('download')} text-xs text-slate-400"></i>
            </a>`)}
      </div>`
  }

  render() {
    return html`
      <button type="button" title="Attachments" aria-haspopup="dialog" aria-expanded=${this.open}
              @mouseenter=${this.show} @mouseleave=${this.hide} @focus=${this.show}
              @click=${(e: Event) => { e.stopPropagation(); if (this.open) this.open = false; else this.show() }}
              class="rounded px-0.5 text-xs text-slate-400 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 dark:hover:text-slate-200">
        <i class="${fa('paperclip')}"></i></button>
      ${this.open ? this.renderList() : nothing}`
  }
}

declare global { interface HTMLElementTagNameMap { 'mail-attachments-hover': AttachmentsHover } }
