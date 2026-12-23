import { promises as fs } from 'node:fs'
import path from 'node:path'
import { BadRequest } from './notmuch.ts'

/**
 * Drafts: what a compose window holds, saved as you type, so it survives a reload, a
 * restart or another device — one JSON file each in /config/drafts/. Only drewcmail
 * reads them: nothing goes to the mail accounts (their own Drafts folders are tag:draft).
 * The browser decides what a draft holds; the server only keeps it.
 */

const DIR = path.join(process.env.CONFIG_DIR ?? '/config', 'drafts')
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** saved: the compose window's state (fields, body, quote, parts, attachments…), opaque here */
export type Saved = { id: string; updated: number; open: boolean; minimised?: boolean; draft: Record<string, unknown>; attachments?: unknown[] }
/** what the list shows */
export type Summary = { id: string; updated: number; open: boolean; to?: string; subject?: string; snippet?: string; attachments: number }

const file = (id: string) => {
  if (!ID_RE.test(id)) throw new BadRequest('bad draft id')
  return path.join(DIR, `${id}.json`)
}

async function read(id: string): Promise<Saved | null> {
  try { return JSON.parse(await fs.readFile(file(id), 'utf8')) } catch { return null }
}

const snippet = (html = '') => html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim().slice(0, 140)

export async function list(): Promise<Summary[]> {
  let names: string[]
  try { names = await fs.readdir(DIR) } catch { return [] }
  const all = await Promise.all(names.filter(n => n.endsWith('.json')).map(n => read(n.slice(0, -5)).catch(() => null)))
  return all.filter((d): d is Saved => !!d).sort((a, b) => b.updated - a.updated).map(d => ({
    id: d.id, updated: d.updated, open: d.open,
    to: d.draft.to as string | undefined, subject: d.draft.subject as string | undefined,
    snippet: snippet(d.draft.html as string | undefined), attachments: d.attachments?.length ?? 0,
  }))
}

export async function get(id: string) {
  const d = await read(id)
  if (!d) throw new BadRequest('no such draft')
  return d
}

export async function save(id: string, input: Omit<Saved, 'id' | 'updated'>) {
  if (!input || typeof input.draft !== 'object' || !input.draft) throw new BadRequest('no draft')
  const d: Saved = { id, updated: Date.now(), open: !!input.open, minimised: !!input.minimised, draft: input.draft, attachments: Array.isArray(input.attachments) ? input.attachments : [] }
  await fs.mkdir(DIR, { recursive: true, mode: 0o700 })
  // written whole, then renamed: a save cut short never leaves half a draft
  await fs.writeFile(file(id) + '.new', JSON.stringify(d), { mode: 0o600 })
  await fs.rename(file(id) + '.new', file(id))
  return { id, updated: d.updated }
}

/** just open/closed and minimised: a window shut without changes, or the list reopening it */
export async function setOpen(id: string, open: boolean, minimised = false) {
  const d = await read(id)
  if (!d) return { ok: true }
  d.open = open
  d.minimised = minimised
  await fs.writeFile(file(id) + '.new', JSON.stringify(d), { mode: 0o600 })
  await fs.rename(file(id) + '.new', file(id))
  return { ok: true }
}

export async function remove(id: string) {
  await fs.rm(file(id), { force: true })
  return { ok: true }
}
