import { html, nothing } from 'lit'
import { customElement, property, query, state } from 'lit/decorators.js'
import { BaseElement, fa } from './base.ts'
import './rich-editor.ts'
import './address-input.ts'
import type { RichEditor } from './rich-editor.ts'
import { api } from '../api.ts'
import { mailText, outgoingHtml, textToHtml } from '../body.ts'
import { addressOf, formatAddress, humanSize, splitAddresses } from '../format.ts'
import type { Attachment, Draft, Identity, PartRef } from '../types.ts'

const readBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''))
  r.onerror = () => reject(r.error)
  r.readAsDataURL(file)
})

/**
 * <mail-compose>: a compose window, docked bottom-right like Gmail's, with a rich-text
 * body (<mail-rich-editor>, Squire): sent as HTML with a plain-text alternative, pasted
 * images as inline parts. Like Gmail, a reply's quote is folded away behind ⋯ and sent
 * as the original was; a forward has the original in the body and its attachments.
 * Sends through the server and emits `close` when sent, closed or discarded.
 *
 * Saved as you type (server/drafts.ts, 1.5 s after the last change, at once on minimise
 * and close): a reload brings the open windows back; ✕ saves and closes (the Drafts
 * folder has it), the bin discards; sending deletes it. Nothing is saved until something
 * is changed — a reply opened and closed leaves no draft.
 */
@customElement('mail-compose')
export class Compose extends BaseElement {
  @property({ attribute: false }) draft: Draft = {}
  /** our From addresses and their names (the first is the default) */
  @property({ attribute: false }) identities: Identity[] = []
  /** the saved draft's id (server/drafts.ts); a new window gets a fresh one */
  @property() draftId = crypto.randomUUID()
  /** a saved draft coming back: its attachments, and whether it was minimised */
  @property({ attribute: false }) savedAttachments: Attachment[] = []
  @property({ type: Boolean }) startMinimised = false
  /** it came from the server (a reload, the Drafts folder): saved already */
  @property({ type: Boolean }) restored = false
  /** set again (a new number) to bring the window up: the Drafts folder opening one already open */
  @property({ type: Number }) raise = 0
  @state() private d: Draft = {}
  @state() private attachments: Attachment[] = []
  /** the reply's quote while folded */
  @state() private quote?: string
  /** the original's parts: inline images (cid, sent while the HTML refers to them) and forwarded attachments */
  @state() private parts: PartRef[] = []
  private remoteImages = false
  @state() private sending = false
  @state() private error = ''
  @state() private minimised = false
  @state() private showCc = false
  @query('mail-rich-editor') private editor?: RichEditor
  /** the body as the draft started (and the editor normalised it), to tell whether discarding loses anything */
  private initialHtml = ''
  private baseline?: string
  /** saving: nothing until the window has settled; then a change marks it touched */
  private settled = false
  private touched = false
  private saved = false
  private saveTimer?: ReturnType<typeof setTimeout>
  @state() private saveState: '' | 'saving' | 'saved' | 'failed' = ''

  willUpdate(changed: Map<string, unknown>) {
    if (changed.has('draft')) {
      const { quote, parts, remoteImages, ...d } = this.draft
      this.remoteImages = !!remoteImages
      this.d = d
      this.initialHtml = d.html ?? (d.text ? textToHtml(d.text) : '')
      this.quote = quote
      this.parts = parts ?? []
      this.showCc = !!(this.draft.cc || this.draft.bcc || (this.draft as { showCc?: boolean }).showCc)
      this.attachments = this.savedAttachments
      this.minimised = this.startMinimised
      this.saved = this.restored
    }
    if (changed.has('raise') && this.raise) this.minimised = false
    if ((changed.has('identities') || changed.has('draft')) && this.identities.length) {
      // a reply's From is ours with notmuch's single user.name: send with that address's own name
      const ours = this.d.from && this.identities.find(i => i.email.toLowerCase() === addressOf(this.d.from))
      if (ours) this.d = { ...this.d, from: formatAddress(ours) }
      else if (!this.d.from) this.d = { ...this.d, from: formatAddress(this.identities[0]) }
    }
  }

  async firstUpdated() {
    if (!this.d.to) this.renderRoot.querySelector<HTMLElement>('[name=to]')?.focus()
    this.findTogether()
    await this.editor?.ready
    this.baseline = this.editor?.html()
    if (this.d.to && !this.minimised) this.editor?.focus()
    this.settled = true
    window.addEventListener('pagehide', this.flush)
  }

  disconnectedCallback() {
    window.removeEventListener('pagehide', this.flush)
    clearTimeout(this.saveTimer)
    super.disconnectedCallback()
  }

  updated(changed: Map<string, unknown>) {
    if (!this.settled) return
    const edits = ['d', 'attachments', 'parts', 'quote', 'showCc'].some(k => changed.has(k))
    if (edits) this.changed()
    // minimising is worth saving only for a draft that is one
    else if (changed.has('minimised') && (this.touched || this.saved)) this.save()
  }

  /** something was edited: save once the typing stops */
  private changed = () => {
    if (!this.settled) return
    this.touched = true
    clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => this.save(), 1500)
  }

  private flush = () => { if (this.touched) this.save() }

  /** the window as it is, to the server; open: false when it is closed (✕) */
  private async save(open = true) {
    clearTimeout(this.saveTimer)
    // nothing in it (a From filled in when the addresses arrived does not count)
    const empty = !this.d.to && !this.d.cc && !this.d.bcc && !this.d.subject && !this.attachments.length && (this.editor?.isEmpty() ?? true)
    if (empty && !this.saved) return
    this.saveState = 'saving'
    try {
      await api.draftSave({
        id: this.draftId, open, minimised: this.minimised,
        draft: { ...this.d, html: this.editor?.html() ?? this.initialHtml, quote: this.quote, parts: this.parts, remoteImages: this.remoteImages, showCc: this.showCc },
        attachments: this.attachments,
      })
      this.saved = true
      this.saveState = 'saved'
      window.dispatchEvent(new Event('drafts-changed'))
    } catch { this.saveState = 'failed' }
  }

  /** ✕: like Gmail, keep it as a draft and close the window */
  private async close() {
    if (this.touched) await this.save(false)
    else if (this.saved) await api.draftOpen(this.draftId, false).catch(() => {})
    window.dispatchEvent(new Event('drafts-changed'))
    this.dispatchEvent(new CustomEvent('close'))
  }

  private async forget() {
    clearTimeout(this.saveTimer)
    this.touched = false
    if (this.saved) await api.draftDelete(this.draftId).catch(() => {})
    window.dispatchEvent(new Event('drafts-changed'))
  }

  /** ⋯: the quote into the body, to edit */
  private unfold() {
    if (!this.quote) return
    this.editor?.append(`<div><br></div>${this.quote}`)
    this.quote = undefined
  }

  private fromOptions() {
    const opts = this.identities.map(formatAddress)
    if (this.d.from && !opts.includes(this.d.from)) opts.unshift(this.d.from)
    return opts
  }

  private set(key: keyof Draft) {
    // an <input>'s input, or an address field's value (detail)
    return (e: Event) => {
      this.d = { ...this.d, [key]: e instanceof CustomEvent ? e.detail : (e.target as HTMLInputElement).value }
      if (key === 'to' || key === 'cc' || key === 'bcc') this.findTogether()
    }
  }

  /** Gmail's "Add: …": who we usually write to along with these recipients */
  @state() private together: [string, string, number][] = []
  private togetherTimer?: ReturnType<typeof setTimeout>
  private togetherFor = ''
  private findTogether() {
    clearTimeout(this.togetherTimer)
    this.togetherTimer = setTimeout(async () => {
      const all = [this.d.to, this.d.cc, this.d.bcc].flatMap(v => splitAddresses(v)).map(addressOf).filter(a => a.includes('@'))
      const key = [...new Set(all)].sort().join(' ')
      if (key === this.togetherFor) return
      this.togetherFor = key
      const found = key ? await api.contactsTogether(all).catch(() => []) : []
      if (this.togetherFor === key) this.together = found
    }, 400)
  }

  private async attach(e: Event) {
    const input = e.target as HTMLInputElement
    const files = [...(input.files ?? [])]
    input.value = ''
    await this.addFiles(files)
  }

  private async addFiles(files: File[]) {
    const added = await Promise.all(files.map(async f => ({
      filename: f.name, contentType: f.type || 'application/octet-stream', content: await readBase64(f), size: f.size,
    })))
    this.attachments = [...this.attachments, ...added]
  }

  private async send() {
    if (!this.d.from) { this.error = 'No From address — add one under Accounts → Send as'; return }
    if (!this.d.to && !this.d.cc && !this.d.bcc) { this.error = 'Add a recipient'; return }
    this.sending = true
    this.error = ''
    try {
      const written = this.editor && !this.editor.isEmpty() ? this.editor.html() : ''
      const { html: body, used, images } = outgoingHtml(written && this.quote ? `${written}<br>${this.quote}` : written || this.quote || '', this.parts)
      const empty = !written && !this.quote
      await api.send({
        from: this.d.from, to: this.d.to, cc: this.d.cc, bcc: this.d.bcc, subject: this.d.subject,
        inReplyTo: this.d.inReplyTo, references: this.d.references,
        html: empty ? undefined : body, text: empty ? '' : mailText(body),
        attachments: [...this.attachments.map(({ size: _, ...a }) => a), ...images],
        parts: [...this.parts.filter(p => !p.cid), ...used].map(p => ({ message: p.message, part: p.part, cid: p.cid })),
      })
      await this.forget()
      this.emit('toast', { text: 'Message sent' })
      this.emit('changed')
      this.dispatchEvent(new CustomEvent('close'))
    } catch (e) {
      this.error = (e as Error).message
    } finally {
      this.sending = false
    }
  }

  private discard() {
    const dirty = (this.editor?.html() ?? '') !== this.baseline || this.attachments.length
    if (dirty && !confirm('Discard this message?')) return
    this.forget().then(() => this.dispatchEvent(new CustomEvent('close')))
  }

  private onKey(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); this.send() }
    if (e.key === 'Escape') { e.stopPropagation(); this.minimised = true }
  }

  render() {
    const field = 'w-full border-b border-slate-200 bg-transparent px-3 py-1.5 text-sm outline-none focus:border-sky-500 dark:border-slate-700'
    const title = this.d.subject || 'New message'
    const forwarded = this.parts.filter(p => !p.cid)
    return html`
      <section class="flex w-[min(36rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-t-xl rounded-b-md border border-slate-300 bg-white shadow-2xl dark:border-slate-600 dark:bg-slate-800"
               @keydown=${this.onKey}>
        <header class="flex cursor-pointer items-center gap-2 bg-slate-800 px-3 py-2 text-sm text-white dark:bg-slate-950" @click=${() => { this.minimised = !this.minimised }}>
          <span class="flex-1 truncate font-medium">${title}</span>
          <button title=${this.minimised ? 'Expand' : 'Minimise'}><i class="${fa(this.minimised ? 'window-maximize' : 'window-minimize')}"></i></button>
          <button title="Save and close" @click=${(e: Event) => { e.stopPropagation(); this.close() }}><i class="${fa('xmark')}"></i></button>
        </header>
        <div class="${this.minimised ? 'hidden' : 'flex'} flex-col">
          <div class="flex items-center">
            <span class="pl-3 text-sm text-slate-500">From</span>
            <select class="${field} border-0" .value=${this.d.from ?? ''} @change=${this.set('from')}>
              ${this.fromOptions().map(o => html`<option .value=${o} ?selected=${o === this.d.from}>${o}</option>`)}
            </select>
          </div>
          <div class="flex items-center border-t border-slate-200 dark:border-slate-700">
            <mail-address-input name="to" class="min-w-0 flex-1" placeholder="To" .value=${this.d.to ?? ''} @value=${this.set('to')}></mail-address-input>
            ${this.showCc ? nothing : html`<button class="border-b border-slate-200 px-3 py-1.5 text-xs text-slate-500 hover:underline dark:border-slate-700" @click=${() => { this.showCc = true }}>Cc/Bcc</button>`}
          </div>
          ${this.showCc ? html`
            <mail-address-input placeholder="Cc" .value=${this.d.cc ?? ''} @value=${this.set('cc')}></mail-address-input>
            <mail-address-input placeholder="Bcc" .value=${this.d.bcc ?? ''} @value=${this.set('bcc')}></mail-address-input>` : nothing}
          ${this.together.length ? html`
            <div class="flex flex-wrap items-baseline gap-x-2 border-b border-slate-200 px-3 py-1 text-xs text-slate-500 dark:border-slate-700">
              Add:
              ${this.together.map(([name, email]) => html`
                <button class="underline hover:text-slate-800 dark:hover:text-slate-200" title=${email}
                        @click=${() => { this.d = { ...this.d, to: [...splitAddresses(this.d.to), formatAddress({ name, email })].join(', ') }; this.findTogether() }}>
                  ${name.split(/\s+/)[0] || email}</button>`)}
            </div>` : nothing}
          <input class="${field}" placeholder="Subject" .value=${this.d.subject ?? ''} @input=${this.set('subject')}>
          <mail-rich-editor class="h-80 max-h-[55vh]" .value=${this.initialHtml} ?remote=${this.remoteImages}
                            @submit=${this.send} @escape=${() => { this.minimised = true }} @change=${this.changed}
                            @files=${(e: CustomEvent<{ files: File[] }>) => this.addFiles(e.detail.files)}></mail-rich-editor>
          ${this.quote ? html`
            <div class="px-3 pb-1">
              <button title="Show trimmed content" @click=${this.unfold}
                      class="rounded bg-slate-200 px-2 text-xs leading-4 font-bold tracking-widest text-slate-600 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-300 dark:hover:bg-slate-600">⋯</button>
            </div>` : nothing}

          ${this.attachments.length || forwarded.length ? html`
            <ul class="flex flex-wrap gap-2 px-3 py-2">
              ${forwarded.map(p => html`
                <li class="flex items-center gap-2 rounded-md bg-slate-100 px-2 py-1 text-xs dark:bg-slate-700">
                  <i class="${fa('paperclip')}"></i>${p.filename}<span class="text-slate-400">${humanSize(p.size)}</span>
                  <button title="Remove" @click=${() => { this.parts = this.parts.filter(x => x !== p) }}><i class="${fa('xmark')}"></i></button>
                </li>`)}
              ${this.attachments.map((a, i) => html`
                <li class="flex items-center gap-2 rounded-md bg-slate-100 px-2 py-1 text-xs dark:bg-slate-700">
                  <i class="${fa('paperclip')}"></i>${a.filename}<span class="text-slate-400">${humanSize(a.size)}</span>
                  <button title="Remove" @click=${() => { this.attachments = this.attachments.filter((_, j) => j !== i) }}><i class="${fa('xmark')}"></i></button>
                </li>`)}
            </ul>` : nothing}
          ${this.error ? html`<p class="mx-3 mb-2 rounded bg-red-50 px-2 py-1 text-xs text-red-700 dark:bg-red-950 dark:text-red-300">${this.error}</p>` : nothing}

          <footer class="flex items-center gap-2 border-t border-slate-200 px-3 py-2 dark:border-slate-700">
            <button class="flex items-center gap-2 rounded-full bg-sky-600 px-5 py-1.5 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-60"
                    ?disabled=${this.sending} @click=${this.send} title="Send (Ctrl+Enter)">
              ${this.sending ? html`<i class="${fa('spinner')} fa-spin"></i>` : html`<i class="${fa('paper-plane')}"></i>`} Send
            </button>
            <label class="cursor-pointer rounded-md px-2 py-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700" title="Attach files">
              <i class="${fa('paperclip')}"></i><input type="file" multiple class="hidden" @change=${this.attach}>
            </label>
            <span class="flex-1 text-right text-xs text-slate-400" aria-live="polite">${
              { '': '', saving: 'Saving…', saved: 'Draft saved', failed: html`<span class="text-red-600">Not saved</span>` }[this.saveState]}</span>
            <button class="rounded-md px-2 py-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700" title="Discard draft" @click=${this.discard}><i class="${fa('trash')}"></i></button>
          </footer>
        </div>
      </section>`
  }
}

declare global { interface HTMLElementTagNameMap { 'mail-compose': Compose } }
