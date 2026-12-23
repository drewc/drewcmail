import * as notmuch from './notmuch.ts'
import * as activity from './activity.ts'

/**
 * The address book for To/Cc/Bcc suggestions, made from the mail itself: everyone we
 * have written to (by how often, recent mail counting more), then people who wrote to
 * us. Built in the background (a large mailbox takes seconds) and kept in memory; the
 * browser gets the whole list once and matches as you type.
 */

/** [name, address, score] — compact: the list can run to thousands */
export type Contact = [string, string, number]

const STALE = 30 * 60_000
const MAX = 8000
/** machines, not people */
const ROBOT = /^(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|bounces?|notifications?)([+._-]|@)/i

let cache: { at: number; list: Contact[] } | null = null
let building: Promise<Contact[]> | null = null

async function build(): Promise<Contact[]> {
  return activity.track('Building the address book', async () => {
    const ours = new Set((await notmuch.identities()).map(i => i.email.toLowerCase()))
    const [sent, recent, received] = await Promise.all([
      notmuch.addresses('recipients', 'tag:sent'),
      notmuch.addresses('recipients', 'tag:sent and date:6M..'),
      notmuch.addresses('sender', 'not tag:sent and not tag:spam and not tag:deleted and date:2y..'),
    ])
    const book = new Map<string, { name: string; email: string; score: number }>()
    const add = (list: notmuch.Address[], weight: number) => {
      for (const a of list) {
        const key = a.address.toLowerCase()
        if (ours.has(key) || ROBOT.test(key) || !key.includes('@')) continue
        const name = a.name && a.name.toLowerCase() !== key ? a.name : ''
        const c = book.get(key) ?? book.set(key, { name, email: a.address, score: 0 }).get(key)!
        if (!c.name) c.name = name
        c.score += a.count * weight
      }
    }
    add(sent, 10)
    add(recent, 20)
    // received mail counts for little: a list that writes daily is not someone we write to
    add(received.map(a => ({ ...a, count: Math.min(a.count, 20) })), 1)
    return [...book.values()].sort((a, b) => b.score - a.score).slice(0, MAX).map(c => [c.name, c.email, c.score])
  })
}

/** the list; a stale one is returned while a new one is built */
export async function list(): Promise<Contact[]> {
  const fresh = cache && Date.now() - cache.at < STALE
  if (!fresh && !building) {
    building = build()
      .then(list => { cache = { at: Date.now(), list }; return list })
      .finally(() => { building = null })
  }
  return cache?.list ?? building!
}

/** after sending: the next request builds again (and the new recipients rank up) */
export function sent() {
  if (cache) cache.at = 0
}

const EMAIL_RE = /^[^\s@"\\<>,;()]+@[^\s@"\\<>,;()]+$/

/**
 * Who we usually write to along with these addresses (Gmail's "Add: …"): the other
 * recipients of our sent mail to any of them, by how often, without them and us.
 */
export async function together(addresses: string[], limit = 3): Promise<Contact[]> {
  const given = new Set(addresses.map(a => a.toLowerCase()).filter(a => EMAIL_RE.test(a)))
  if (!given.size) return []
  const query = `tag:sent and (${[...given].flatMap(a => [`to:"${a}"`, `cc:"${a}"`]).join(' or ')})`
  const ours = new Set((await notmuch.identities()).map(i => i.email.toLowerCase()))
  return (await notmuch.addresses('recipients', query))
    .filter(a => !given.has(a.address.toLowerCase()) && !ours.has(a.address.toLowerCase()) && !ROBOT.test(a.address))
    // once is chance: suggest only who came along at least twice
    .filter(a => a.count >= 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, limit)
    .map(a => [a.name && a.name.toLowerCase() !== a.address.toLowerCase() ? a.name : '', a.address, a.count])
}
