import { promises as fs } from 'node:fs'
import path from 'node:path'
import * as notmuch from './notmuch.ts'
import * as activity from './activity.ts'
import { BadRequest } from './notmuch.ts'

/**
 * Calendars: a store of iCalendar files, one event (with its recurrence overrides) per .ics file — the
 * "vdir" layout vdirsyncer and others use — in /mail/.calendars/<calendar>/, with calendar.json beside them.
 * The server only stores and fetches; the browser parses, expands recurrences and renders (src/calendar/),
 * which is where a server-less, in-browser drewcmail would do it too.
 *
 * A calendar is ours (read-write) or a subscription: an ICS feed URL (Google's "secret address", Outlook's
 * published calendar, Proton's share link, …), fetched again on every sync and read-only here.
 */

const ROOT = path.join(process.env.MAIL_ROOT ?? '/mail', '.calendars')
const ID_RE = /^[a-z0-9][a-z0-9-]{0,62}$/
const NAME_RE = /^[^/\\\0]{1,200}\.ics$/

export type Calendar = { id: string; name: string; color: string; url?: string; refreshed?: string; error?: string; readOnly: boolean }
export type EventFile = { name: string; etag: string; ics: string }

const dir = (id: string) => {
  if (!ID_RE.test(id)) throw new BadRequest('bad calendar id')
  return path.join(ROOT, id)
}
const eventPath = (id: string, name: string) => {
  if (!NAME_RE.test(name) || name.startsWith('.')) throw new BadRequest('bad event name')
  return path.join(dir(id), name)
}
const etag = (st: { mtimeMs: number; size: number }) => `${Math.round(st.mtimeMs)}-${st.size}`

let ignored = false
async function ensureRoot() {
  await fs.mkdir(ROOT, { recursive: true })
  if (!ignored) { await notmuch.ignore('.calendars'); ignored = true }  // calendars are not mail
}

async function meta(id: string): Promise<Calendar> {
  const m = JSON.parse(await fs.readFile(path.join(dir(id), 'calendar.json'), 'utf8')) as Omit<Calendar, 'id' | 'readOnly'>
  return { ...m, id, readOnly: !!m.url }
}

/** every calendar; the first time, an empty "Personal" one */
export async function list(): Promise<Calendar[]> {
  await ensureRoot()
  const ids = (await fs.readdir(ROOT, { withFileTypes: true })).filter(d => d.isDirectory() && ID_RE.test(d.name)).map(d => d.name)
  if (!ids.length) return [await save({ id: 'personal', name: 'Personal', color: '#0284c7' })]
  return (await Promise.all(ids.map(id => meta(id).catch(() => null)))).filter((c): c is Calendar => !!c).sort((a, b) => a.name.localeCompare(b.name))
}

/** create or change a calendar; with `url` it is a subscription (fetched now) */
export async function save(c: { id?: string; name: string; color?: string; url?: string }): Promise<Calendar> {
  await ensureRoot()
  const name = String(c.name ?? '').trim()
  if (!name) throw new BadRequest('a calendar needs a name')
  if (c.url && !/^(https?|webcal):\/\//i.test(c.url)) throw new BadRequest('a subscription is an http(s) or webcal URL')
  const id = c.id ?? (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'calendar') + '-' + Date.now().toString(36)
  await fs.mkdir(dir(id), { recursive: true })
  const previous = await meta(id).catch(() => null)
  const m = { name, color: c.color ?? previous?.color ?? '#0284c7', ...(c.url ? { url: c.url.replace(/^webcal:/i, 'https:') } : {}), refreshed: previous?.refreshed }
  await fs.writeFile(path.join(dir(id), 'calendar.json'), JSON.stringify(m, null, 2))
  if (m.url && m.url !== previous?.url) await refresh(id)
  return meta(id)
}

export async function remove(id: string) {
  await fs.rm(dir(id), { recursive: true, force: true })
}

export async function events(id: string): Promise<EventFile[]> {
  const d = dir(id)
  const names = (await fs.readdir(d)).filter(n => n.endsWith('.ics'))
  return Promise.all(names.map(async name => {
    const p = path.join(d, name)
    const [ics, st] = await Promise.all([fs.readFile(p, 'utf8'), fs.stat(p)])
    return { name, etag: etag(st), ics }
  }))
}

/** write an event: `ifMatch` (the etag it was read with) guards against overwriting a newer copy */
export async function put(id: string, name: string, ics: string, ifMatch?: string) {
  const c = await meta(id)
  if (c.readOnly) throw new BadRequest(`${c.name} is a subscription: read-only here`)
  if (!/^BEGIN:VCALENDAR/i.test(ics.trim()) || !/BEGIN:VEVENT/i.test(ics)) throw new BadRequest('not an iCalendar event')
  const p = eventPath(id, name)
  if (ifMatch) {
    const st = await fs.stat(p).catch(() => null)
    if (st && etag(st) !== ifMatch) throw new Conflict('the event changed meanwhile — reload it')
  }
  const tmp = `${p}.tmp`
  await fs.writeFile(tmp, ics)
  await fs.rename(tmp, p)
  return { name, etag: etag(await fs.stat(p)) }
}

export async function del(id: string, name: string) {
  const c = await meta(id)
  if (c.readOnly) throw new BadRequest(`${c.name} is a subscription: read-only here`)
  await fs.rm(eventPath(id, name), { force: true })
}

export class Conflict extends Error {}

/** split a feed into one file per UID (each with the feed's VTIMEZONEs), replacing what was there */
function splitFeed(text: string): Map<string, string> {
  const unfolded = text.replace(/\r?\n[ \t]/g, '')
  const zones = unfolded.match(/BEGIN:VTIMEZONE[\s\S]*?END:VTIMEZONE\r?\n?/gi) ?? []
  const byUid = new Map<string, string[]>()
  for (const ev of unfolded.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT\r?\n?/gi) ?? []) {
    const uid = ev.match(/^UID[^:\r\n]*:(.*)$/im)?.[1]?.trim() ?? `no-uid-${byUid.size}`
    byUid.set(uid, [...byUid.get(uid) ?? [], ev.replace(/\r?\n?$/, '\r\n')])
  }
  const files = new Map<string, string>()
  for (const [uid, evs] of byUid) {
    const name = `${uid.replace(/[^A-Za-z0-9@._-]+/g, '_').slice(0, 180)}.ics`
    files.set(name, ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//drewcmail//subscription//EN', ...zones.map(z => z.trim()), ...evs.map(e => e.trim()), 'END:VCALENDAR', ''].join('\r\n'))
  }
  return files
}

/** fetch a subscription again */
export async function refresh(id: string) {
  const c = await meta(id)
  if (!c.url) return
  const job = activity.begin(`Calendar ${c.name}`)
  const file = path.join(dir(id), 'calendar.json')
  const { readOnly: _r, id: _i, ...m } = c
  try {
    const res = await fetch(c.url, { headers: { accept: 'text/calendar' }, signal: AbortSignal.timeout(60_000) })
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
    const text = await res.text()
    if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error('not an iCalendar feed')
    const files = splitFeed(text)
    const d = dir(id)
    for (const old of (await fs.readdir(d)).filter(n => n.endsWith('.ics') && !files.has(n))) await fs.rm(path.join(d, old), { force: true })
    for (const [name, ics] of files) await fs.writeFile(path.join(d, name), ics)
    await fs.writeFile(file, JSON.stringify({ ...m, refreshed: new Date().toISOString(), error: undefined }, null, 2))
  } catch (e) {
    await fs.writeFile(file, JSON.stringify({ ...m, error: (e as Error).message }, null, 2))
  } finally { job.end() }
}

/** every subscription, on each sync */
export async function refreshAll() {
  for (const c of await list().catch(() => [])) if (c.url) await refresh(c.id)
}
