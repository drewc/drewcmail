import { html } from 'lit'
import { customElement, state } from 'lit/decorators.js'
import { BaseElement, fa } from './base.ts'
import { api } from '../api.ts'
import { displayName, shortDate, splitAddresses } from '../format.ts'
import type { DraftSummary } from '../types.ts'

/**
 * <mail-drafts>: the Drafts folder (#drafts) — drewcmail's saved drafts, newest first.
 * A click opens one in a compose window (`open-draft {id}`); the bin deletes it. The
 * mail accounts' own drafts are tag:draft, a link away.
 */
@customElement('mail-drafts')
export class Drafts extends BaseElement {
  @state() private list: DraftSummary[] = []
  @state() private loading = true
  @state() private error = ''

  private reload = async () => {
    try {
      this.list = await api.drafts()
      this.error = ''
    } catch (e) { this.error = (e as Error).message }
    this.loading = false
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('drafts-changed', this.reload)
    this.reload()
  }

  disconnectedCallback() {
    window.removeEventListener('drafts-changed', this.reload)
    super.disconnectedCallback()
  }

  private async del(e: Event, d: DraftSummary) {
    e.stopPropagation()
    if (!confirm(`Delete the draft${d.subject ? ` “${d.subject}”` : ''}?`)) return
    try {
      await api.draftDelete(d.id)
      window.dispatchEvent(new Event('drafts-changed'))
      this.emit('toast', { text: 'Draft deleted' })
    } catch (err) { this.emit('toast', { text: (err as Error).message }) }
  }

  render() {
    return html`
      <div class="flex h-full flex-col">
        <header class="flex items-baseline gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-700">
          <h1 class="text-lg font-semibold">Drafts</h1>
          <span class="text-xs text-slate-500">saved as you write · ✕ on a compose window keeps it here</span>
          <span class="flex-1"></span>
          <a href="#${new URLSearchParams({ q: 'tag:draft' })}" class="text-xs text-sky-700 hover:underline dark:text-sky-400">Drafts in your mail accounts</a>
        </header>
        ${this.error ? html`<p class="m-4 text-sm text-red-600">${this.error}</p>` : ''}
        ${!this.loading && !this.list.length && !this.error ? html`
          <div class="m-auto text-center text-slate-400"><i class="${fa('file-pen')} mb-3 text-5xl"></i><p>No drafts</p></div>` : ''}
        <ul class="min-h-0 flex-1 overflow-y-auto">
          ${this.list.map(d => html`
            <li class="group flex cursor-pointer items-center gap-3 border-b border-slate-100 px-4 py-2.5 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60"
                tabindex="0" @click=${() => this.emit('open-draft', { id: d.id })}
                @keydown=${(e: KeyboardEvent) => { if (e.key === 'Enter') this.emit('open-draft', { id: d.id }) }}>
              <span class="w-48 shrink-0 truncate text-sm">
                <span class="font-medium text-red-700 dark:text-red-400">Draft</span>
                ${splitAddresses(d.to).map(a => displayName(a)).join(', ') ? html` · ${splitAddresses(d.to).map(a => displayName(a)).join(', ')}` : ''}
              </span>
              <span class="min-w-0 flex-1 truncate text-sm">
                <span class="font-medium">${d.subject || '(no subject)'}</span>
                <span class="text-slate-500"> — ${d.snippet || ''}</span>
              </span>
              ${d.open ? html`<span class="shrink-0 text-xs text-sky-700 dark:text-sky-400" title="Open in a compose window">open</span>` : ''}
              ${d.attachments ? html`<i class="${fa('paperclip')} text-xs text-slate-400" title="${d.attachments} attached"></i>` : ''}
              <span class="shrink-0 text-xs text-slate-500">${shortDate(d.updated / 1000)}</span>
              <button title="Delete draft" class="shrink-0 rounded px-1.5 text-slate-400 opacity-0 group-hover:opacity-100 hover:text-red-600 focus:opacity-100"
                      @click=${(e: Event) => this.del(e, d)}><i class="${fa('trash')}"></i></button>
            </li>`)}
        </ul>
      </div>`
  }
}

declare global { interface HTMLElementTagNameMap { 'mail-drafts': Drafts } }
