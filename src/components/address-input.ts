import { css, html, nothing } from 'lit'
import { customElement, property, state } from 'lit/decorators.js'
import { BaseElement, fa } from './base.ts'
import { api } from '../api.ts'
import { addressOf, displayName, formatAddress, splitAddresses } from '../format.ts'

export type Contact = { name: string; email: string; score: number; words: string[] }

/** the address book, fetched once and again after 10 minutes (the server builds it from the mail) */
let book: { at: number; list: Promise<Contact[]>; byEmail: Map<string, Contact>; names: Map<string, number> } | null = null
export function contacts() {
  if (!book || Date.now() - book.at > 10 * 60_000) {
    const b = { at: Date.now(), byEmail: new Map<string, Contact>(), names: new Map<string, number>(), list: Promise.resolve([] as Contact[]) }
    b.list = api.contacts().then(l => l.map(([name, email, score]) => {
      const c: Contact = {
        name, email, score,
        // what a typed prefix may start: the name's words, the address, its parts (jane.doe → doe) and domain
        words: [name, ...name.split(/[\s.,'"()-]+/), email, ...email.split(/[@._+-]/)].map(w => w.toLowerCase()).filter(Boolean),
      }
      b.byEmail.set(email.toLowerCase(), c)
      if (name) b.names.set(name.toLowerCase(), (b.names.get(name.toLowerCase()) ?? 0) + 1)
      return c
    })).catch(() => { book = null; return [] as Contact[] })
    book = b
  }
  return book
}

const EMAIL_RE = /^[^\s@"\\<>,;()]+@[^\s@"\\<>,;()]+\.[^\s@"\\<>,;()]+$/

/** a chip's words: the name (with the start of the address when another contact has the same name), else the address */
function chipLabel(address: string) {
  const email = addressOf(address)
  const name = displayName(address) !== address.trim() ? displayName(address) : book?.byEmail.get(email)?.name ?? ''
  if (!name) return email
  return (book?.names.get(name.toLowerCase()) ?? 0) > 1 ? `${name} (${email.split('@')[0]}@)` : name
}

/**
 * <mail-address-input>: a To/Cc/Bcc field as Gmail has it — each address a chip (✕ or
 * Backspace removes it, double-click edits it), and suggestions from the address book
 * for the one being typed: people we write to first, by how often and how recently.
 * ↑/↓ choose, Enter or Tab take, Escape closes; a comma or Enter ends a typed address.
 * `value` stays the field's text ("A <a@x>, b@y"); emits `value` (detail: it) on every change.
 */
@customElement('mail-address-input')
export class AddressInput extends BaseElement {
  static styles = [...(BaseElement.styles as []), css`:host { display: block; }`]

  @property() value = ''
  @property() placeholder = ''
  @state() private typed = ''
  @state() private suggestions: Contact[] = []
  @state() private active = 0
  @state() private focused = false
  @state() private chips: string[] = []
  /** the value last sent up: when `value` comes back as it, it is ours, not a new one */
  private emitted = ''

  connectedCallback() {
    super.connectedCallback()
    contacts().list.then(() => this.requestUpdate())   // fetch early; the chips get names when it comes
  }

  async focus() {
    await this.updateComplete
    this.renderRoot.querySelector('input')?.focus()
  }

  willUpdate(changed: Map<string, unknown>) {
    if (changed.has('value') && this.value !== this.emitted) {
      this.chips = splitAddresses(this.value)
      this.typed = ''
    }
  }

  /** the chips, and up: them and what is typed */
  private emitValue(chips: string[]) {
    this.chips = chips
    this.emitted = this.value = [...chips, ...this.typed.trim() ? [this.typed.trim()] : []].join(', ')
    this.dispatchEvent(new CustomEvent('value', { detail: this.value }))
  }

  /** what is typed becomes chips where it is complete: up to the last comma or semicolon outside quotes */
  private onInput(e: Event) {
    const input = e.target as HTMLInputElement
    let quoted = false, cut = 0
    for (let i = 0; i < input.value.length; i++) {
      if (input.value[i] === '"') quoted = !quoted
      else if (!quoted && (input.value[i] === ',' || input.value[i] === ';')) cut = i + 1
    }
    const done = splitAddresses(input.value.slice(0, cut))
    // the rest is still being typed, spaces and all
    this.typed = input.value.slice(cut).trimStart()
    if (cut) input.value = this.typed
    this.emitValue([...this.chips, ...done])
    this.suggest()
  }

  private async suggest() {
    const typed = this.typed.trim().toLowerCase()
    if (!typed || typed.includes('<')) { this.suggestions = []; return }
    const taken = new Set(this.chips.map(addressOf))
    const list = await contacts().list
    if (this.typed.trim().toLowerCase() !== typed) return   // typed on meanwhile
    const parts = typed.split(/\s+/)
    this.suggestions = list
      .filter(c => !taken.has(c.email.toLowerCase()) && parts.every(p => c.words.some(w => w.startsWith(p))))
      // the start of the name or address first, then by how much we write to them
      .map(c => ({ c, rank: c.score * (c.name.toLowerCase().startsWith(typed) || c.email.toLowerCase().startsWith(typed) ? 4 : 1) }))
      .sort((a, b) => b.rank - a.rank)
      .slice(0, 8)
      .map(x => x.c)
    this.active = 0
  }

  private take(c: Contact) { this.commit(formatAddress(c)) }

  /** an address onto the chips, the typing cleared */
  private commit(address: string) {
    this.typed = ''
    this.suggestions = []
    const input = this.renderRoot.querySelector('input')!
    input.value = ''
    this.emitValue([...this.chips, address])
    input.focus()
  }

  private removeChip(i: number) {
    const chips = [...this.chips]
    chips.splice(i, 1)
    this.emitValue(chips)
  }

  private edit(i: number) {
    const chips = [...this.chips]
    const [address] = chips.splice(i, 1)
    // what was being typed stays only if it is a whole address
    if (EMAIL_RE.test(addressOf(this.typed))) chips.push(this.typed.trim())
    this.typed = address
    const input = this.renderRoot.querySelector('input')!
    input.value = address
    this.emitValue(chips)
    input.focus()
  }

  private onKey(e: KeyboardEvent) {
    const input = e.target as HTMLInputElement
    const n = this.suggestions.length
    if (n && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      this.active = (this.active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n
    } else if (n && ((e.key === 'Enter' && !e.ctrlKey && !e.metaKey) || (e.key === 'Tab' && !e.shiftKey))) {
      e.preventDefault()
      this.take(this.suggestions[this.active])
    } else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && EMAIL_RE.test(addressOf(this.typed))) {
      e.preventDefault()
      this.commit(this.typed.trim())
    } else if (n && e.key === 'Escape') {
      e.stopPropagation()   // closes the list, not the compose window
      this.suggestions = []
    } else if (e.key === 'Backspace' && !input.value && this.chips.length) {
      e.preventDefault()
      this.removeChip(this.chips.length - 1)
    }
  }

  /** leaving the field: a complete address typed becomes a chip */
  private onBlur() {
    this.focused = false
    this.suggestions = []
    if (EMAIL_RE.test(addressOf(this.typed))) this.commit(this.typed.trim())
  }

  render() {
    const chips = this.chips
    return html`
      <div class="relative flex min-h-[2.1rem] w-full cursor-text flex-wrap items-center gap-1 border-b px-3 py-1 text-sm
                  ${this.focused ? 'border-sky-500' : 'border-slate-200 dark:border-slate-700'}"
           @click=${() => this.renderRoot.querySelector('input')?.focus()}>
        ${chips.length || this.focused || this.typed ? html`<span class="mr-1 text-slate-500">${this.placeholder}</span>` : nothing}
        ${chips.map((a, i) => {
          const ok = EMAIL_RE.test(addressOf(a))
          const label = chipLabel(a)
          return html`
            <span title=${a} @dblclick=${() => this.edit(i)}
                  class="flex max-w-full items-center gap-1 rounded-full border py-px pr-1 pl-0.5 text-[13px]
                         ${ok ? 'border-slate-300 bg-slate-100 dark:border-slate-600 dark:bg-slate-700' : 'border-red-400 bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-200'}">
              <span class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-700 text-[11px] font-semibold text-white">${label.slice(0, 1).toUpperCase()}</span>
              <span class="truncate">${label}</span>
              <button title="Remove" class="ml-0.5 px-0.5 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                      @click=${(e: Event) => { e.stopPropagation(); this.removeChip(i) }}><i class="${fa('xmark')}"></i></button>
            </span>`
        })}
        <input class="min-w-24 flex-1 bg-transparent py-0.5 outline-none" placeholder=${chips.length || this.focused ? '' : this.placeholder}
               .value=${this.typed} autocomplete="off" spellcheck="false"
               role="combobox" aria-autocomplete="list" aria-expanded=${this.suggestions.length > 0} aria-label=${this.placeholder}
               @input=${this.onInput} @keydown=${this.onKey} @focus=${() => { this.focused = true }} @blur=${this.onBlur}>
        ${this.suggestions.length ? html`
          <ul role="listbox" class="absolute top-full right-0 left-0 z-30 mt-0.5 max-h-72 overflow-auto rounded-md border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-600 dark:bg-slate-800">
            ${this.suggestions.map((c, i) => html`
              <li role="option" aria-selected=${i === this.active}
                  class="flex cursor-pointer items-baseline gap-2 px-3 py-1.5 text-sm ${i === this.active ? 'bg-sky-50 dark:bg-slate-700' : ''}"
                  @mousedown=${(e: Event) => { e.preventDefault(); this.take(c) }} @mouseenter=${() => { this.active = i }}>
                ${c.name ? html`<span class="truncate font-medium">${c.name}</span>` : nothing}
                <span class="truncate text-xs text-slate-500 dark:text-slate-400">${c.email}</span>
              </li>`)}
          </ul>` : nothing}
      </div>`
  }
}

declare global { interface HTMLElementTagNameMap { 'mail-address-input': AddressInput } }
