import { promises as fs } from 'node:fs'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import * as notmuch from './notmuch.ts'
import { BadRequest } from './notmuch.ts'

/**
 * Unsubscribing, as Gmail does it, from a message's List-Unsubscribe header (RFC 2369):
 * a one-click POST (RFC 8058) when the sender offers one, else a mail to its mailto:,
 * else its web page, which the browser opens. What to do is always read again from the
 * message here — never taken from the client.
 */

export type Unsubscribe = {
  /** an https URL the server POSTs `List-Unsubscribe=One-Click` to */
  oneClick?: string
  /** the mailto: address (and its subject/body) to mail */
  mailto?: string
  /** a web page to open in the browser */
  url?: string
}

/** the header block of a message's first file (unfolded), lower-cased names → values */
async function headers(messageId: string): Promise<Map<string, string[]>> {
  const files = (await notmuch.messageFiles(messageId))
  if (!files.length) throw new BadRequest('no such message')
  const fh = await fs.open(files[0], 'r')
  let text: string
  try {
    const buf = Buffer.alloc(128 * 1024)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    text = buf.subarray(0, bytesRead).toString('latin1')
  } finally { await fh.close() }
  const end = text.search(/\r?\n\r?\n/)
  const map = new Map<string, string[]>()
  for (const line of (end < 0 ? text : text.slice(0, end)).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const m = /^([^:\s]+):\s*(.*)$/.exec(line)
    if (!m) continue
    const k = m[1].toLowerCase()
    map.set(k, [...map.get(k) ?? [], m[2].trim()])
  }
  return map
}

export async function info(messageId: string): Promise<Unsubscribe> {
  const h = await headers(messageId)
  const links = [...(h.get('list-unsubscribe')?.[0] ?? '').matchAll(/<\s*([^>]+?)\s*>/g)].map(m => m[1].replace(/\s+/g, ''))
  const https = links.find(l => /^https:\/\//i.test(l))
  const web = https ?? links.find(l => /^http:\/\//i.test(l))
  const mailto = links.find(l => /^mailto:/i.test(l))
  const oneClick = https && /List-Unsubscribe=One-Click/i.test(h.get('list-unsubscribe-post')?.[0] ?? '') ? https : undefined
  return {
    ...(oneClick ? { oneClick } : {}),
    ...(mailto ? { mailto } : {}),
    ...(web ? { url: web } : {}),
  }
}

/** the addresses a header value names */
const addresses = (values: string[] = []) =>
  values.flatMap(v => [...v.matchAll(/[^\s<>,;"]+@[^\s<>,;"]+/g)].map(m => m[0].toLowerCase()))

/** a public address for host — not this machine, the LAN or link-local (the server must not be a proxy into them) */
export async function checkPublic(host: string) {
  const ips = isIP(host.replace(/^\[|\]$/g, '')) ? [host.replace(/^\[|\]$/g, '')]
    : (await lookup(host, { all: true }).catch(() => { throw new BadRequest(`${host} does not exist`) })).map(a => a.address)
  const private_ = (ip: string) =>
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip) ||
    /^(::1?$|f[cd]|fe[89ab]|::ffff:(127|10|192\.168|169\.254)\.)/i.test(ip)
  if (!ips.length || ips.some(private_)) throw new BadRequest(`${host} is not a public address`)
}

/**
 * Unsubscribe the way info() says. `send` mails the mailto: (from the address the
 * message came to); a web page only is not done here: the browser opens it.
 */
export async function unsubscribe(messageId: string, send: (m: { from: string; to: string; subject: string; text: string }) => Promise<unknown>) {
  const u = await info(messageId)
  if (u.oneClick) {
    const url = new URL(u.oneClick)
    await checkPublic(url.hostname)
    // RFC 8058: no cookies or credentials; a redirect is not followed (it could lead anywhere)
    const res = await fetch(url, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(20_000),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    }).catch(e => { throw new BadRequest(`${url.hostname} did not answer: ${(e as Error).message}`) })
    if (res.status >= 400) throw new BadRequest(`${url.hostname} refused: ${res.status} ${res.statusText}`)
    return { done: 'post' as const, host: url.hostname }
  }
  if (u.mailto) {
    const m = new URL(u.mailto)
    const to = decodeURIComponent(m.pathname)
    if (!/^[^\s@,]+@[^\s@,]+$/.test(to)) throw new BadRequest(`not an address: ${to}`)
    const h = await headers(messageId)
    const ids = await notmuch.identities()
    const ours = addresses([...h.get('delivered-to') ?? [], ...h.get('to') ?? [], ...h.get('cc') ?? []])
    const me = ids.find(i => ours.includes(i.email.toLowerCase())) ?? ids[0]
    if (!me) throw new BadRequest('no address to send from — add one in Accounts')
    await send({
      from: me.name ? `"${me.name.replace(/["\\]/g, '')}" <${me.email}>` : me.email,
      to, subject: m.searchParams.get('subject') || 'unsubscribe', text: m.searchParams.get('body') || 'unsubscribe',
    })
    return { done: 'mail' as const, to, from: me.email }
  }
  throw new BadRequest('this message offers no way to unsubscribe here')
}
