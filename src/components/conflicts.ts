import { html, nothing } from 'lit'
import { customElement, state } from 'lit/decorators.js'
import { BaseElement, fa } from './base.ts'
import { api } from '../api.ts'
import { HIDDEN_TAGS } from '../format.ts'
import type { GmailConflict } from '../types.ts'

/** a tag as the user knows it: Gmail's names for the state tags */
const NAMES: Record<string, string> = { inbox: 'Inbox', unread: 'Unread', flagged: 'Starred', deleted: 'Trash', spam: 'Spam', sent: 'Sent', important: 'Important' }
const label = (t: string) => NAMES[t] ?? t
const SHOWN = (t: string) => !HIDDEN_TAGS.has(t) || t in NAMES

/**
 * <mail-conflicts>: messages changed both here and in Gmail between syncs. Nothing is overwritten on either
 * side until the user chooses — per message or for all: keep drewcmail's (pushed to Gmail) or Gmail's
 * (taken here); the next sync carries it out. Emits close, toast, changed.
 */
@customElement('mail-conflicts')
export class Conflicts extends BaseElement {
  @state() private list: GmailConflict[] = []
  @state() private busy = false
  @state() private error = ''

  connectedCallback() { super.connectedCallback(); this.load() }

  private async load() {
    try { this.list = (await api.gmailConflicts()).filter(c => !c.chosen) } catch (e) { this.error = (e as Error).message }
    if (!this.list.length && !this.error) this.dispatchEvent(new CustomEvent('close'))
  }

  private async choose(keep: 'here' | 'gmail', only?: GmailConflict) {
    this.busy = true
    try {
      const byAccount = new Map<string, string[]>()
      for (const c of only ? [only] : this.list) byAccount.set(c.email, [...byAccount.get(c.email) ?? [], c.gid])
      for (const [email, gids] of byAccount) await api.gmailResolve(email, gids, keep)
      const n = only ? 1 : this.list.length
      this.emit('toast', { text: `${keep === 'here' ? 'Keeping drewcmail’s' : 'Taking Gmail’s'} labels for ${n} message${n === 1 ? '' : 's'} — at the next sync` })
      await this.load()
      this.emit('changed')
    } catch (e) { this.error = (e as Error).message } finally { this.busy = false }
  }

  private tags(mine: string[], other: string[]) {
    const shown = mine.filter(SHOWN)
    return shown.length
      ? shown.map(t => html`<span class="mr-1 inline-block rounded px-1.5 text-[11px] ${other.includes(t)
          ? 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300'
          : 'bg-amber-200 font-semibold text-amber-900 dark:bg-amber-800 dark:text-amber-100'}">${label(t)}</span>`)
      : html`<span class="text-xs text-slate-400">no labels</span>`
  }

  render() {
    const btn = 'rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-50'
    return html`
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-label="Gmail conflicts">
        <div class="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl bg-white shadow-2xl dark:bg-slate-800">
          <header class="border-b border-slate-200 px-5 py-4 dark:border-slate-700">
            <h2 class="flex items-center gap-2 text-lg font-semibold"><i class="${fa('code-compare')} text-amber-500"></i>
              ${this.list.length} message${this.list.length === 1 ? ' was' : 's were'} changed here and in Gmail</h2>
            <p class="mt-1 text-sm text-slate-500">Both sides changed these between syncs — perhaps on your phone. Nothing has been
              overwritten: choose which labels to keep. Differences are highlighted.</p>
          </header>
          ${this.error ? html`<p class="mx-5 mt-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">${this.error}</p>` : nothing}
          <ul class="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-700">
            ${this.list.map(c => html`
              <li class="px-5 py-3">
                <div class="flex items-baseline gap-2">
                  <span class="min-w-0 flex-1 truncate font-medium">${c.subject || '(no subject)'}</span>
                  <span class="shrink-0 truncate text-xs text-slate-500">${c.from}</span>
                </div>
                <div class="mt-1.5 grid grid-cols-[6.5rem_1fr_auto] items-center gap-x-3 gap-y-1 text-sm">
                  <span class="text-xs text-slate-500">here</span><span>${this.tags(c.here, c.gmail)}</span>
                  <button class="text-xs font-medium text-sky-700 hover:underline disabled:opacity-50 dark:text-sky-400" ?disabled=${this.busy}
                          @click=${() => this.choose('here', c)}>Keep this</button>
                  <span class="text-xs text-slate-500">in Gmail</span><span>${this.tags(c.gmail, c.here)}</span>
                  <button class="text-xs font-medium text-sky-700 hover:underline disabled:opacity-50 dark:text-sky-400" ?disabled=${this.busy}
                          @click=${() => this.choose('gmail', c)}>Keep this</button>
                </div>
                <p class="mt-1 truncate text-[11px] text-slate-400">${c.email}</p>
              </li>`)}
          </ul>
          <footer class="flex flex-wrap items-center gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-700">
            <button class="${btn} text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700" @click=${() => this.dispatchEvent(new CustomEvent('close'))}
                    title="Nothing changes on either side until you choose">Later</button>
            <span class="flex-1"></span>
            <button class="${btn} border border-slate-300 hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-700" ?disabled=${this.busy}
                    @click=${() => this.choose('gmail')}>Keep Gmail’s for all</button>
            <button class="${btn} bg-sky-600 text-white hover:bg-sky-700" ?disabled=${this.busy}
                    @click=${() => this.choose('here')}>Keep drewcmail’s for all</button>
          </footer>
        </div>
      </div>`
  }
}

declare global { interface HTMLElementTagNameMap { 'mail-conflicts': Conflicts } }
