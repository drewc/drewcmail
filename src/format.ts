/** display helpers */

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()

export function shortDate(ts: number) {
  const d = new Date(ts * 1000), now = new Date()
  if (sameDay(d, now)) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
  return d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' })
}

export const longDate = (ts: number) =>
  new Date(ts * 1000).toLocaleString([], { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** "Jane Doe <jane@example.com>" → "jane@example.com" (lower case, for comparing) */
export const addressOf = (addr = '') => (addr.match(/<([^>]*)>/)?.[1] ?? addr).trim().toLowerCase()

/** a From header value: `Name <email>`, the name quoted when it has more than letters, spaces and . ' - */
export const formatAddress = ({ email, name }: { email: string; name: string }) =>
  !name ? email : /^[\p{L}\p{N} .'-]+$/u.test(name) ? `${name} <${email}>` : `"${name.replace(/["\\]/g, '\\$&')}" <${email}>`

/** a To/Cc field's text → its addresses: split at commas and semicolons outside quotes */
export function splitAddresses(value = ''): string[] {
  const out: string[] = []
  let quoted = false, start = 0
  for (let i = 0; i <= value.length; i++) {
    if (value[i] === '"') quoted = !quoted
    else if (i === value.length || (!quoted && (value[i] === ',' || value[i] === ';'))) {
      const a = value.slice(start, i).trim()
      if (a) out.push(a)
      start = i + 1
    }
  }
  return out
}

/** "Jane Doe <jane@example.com>" → "Jane Doe" */
export const displayName = (addr = '') => addr.replace(/<[^>]*>/, '').replace(/"/g, '').trim() || addr

/** what a tag change did, for its toast: "Archived", "Moved to Trash", "Added label work" */
export function tagChangeText(add: string[], remove: string[]): string {
  const a = new Set(add), r = new Set(remove)
  if (a.has('deleted')) return 'Moved to Trash'
  if (a.has('spam')) return 'Marked as spam'
  if (r.has('spam')) return 'Marked as not spam'
  if (a.has('inbox')) return 'Moved to Inbox'
  if (r.has('inbox') && !add.length && remove.length === 1) return 'Archived'
  if (a.has('flagged') && add.length === 1 && !remove.length) return 'Starred'
  if (r.has('flagged') && remove.length === 1 && !add.length) return 'Unstarred'
  if (a.has('unread') && add.length === 1 && !remove.length) return 'Marked unread'
  if (r.has('unread') && remove.length === 1 && !add.length) return 'Marked read'
  const said = [add.length ? `added ${add.join(', ')}` : '', remove.length ? `removed ${remove.join(', ')}` : ''].filter(Boolean).join('; ')
  return said ? said[0].toUpperCase() + said.slice(1) : 'Done'
}

/** tags the UI shows as state, not as labels */
export const HIDDEN_TAGS = new Set(['unread', 'inbox', 'attachment', 'replied', 'signed', 'encrypted', 'flagged', 'sent', 'passed', 'new', 'important'])

export const humanSize = (n?: number) =>
  n == null ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`
