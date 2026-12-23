import type ICAL from 'ical.js'
import { api } from '../api.ts'
import type { CalendarInfo } from '../types.ts'
import { fileFor, occurrences, parse, type Occurrence } from './model.ts'

/**
 * The calendars and their events, loaded once and parsed once, for the calendar views, the invitation
 * card and the editor. `changed` fires after a load or a write. Which calendars are hidden is the viewer's
 * own (localStorage).
 */

type File = { name: string; etag: string; comp: ICAL.Component; uid: string }
export type Cal = CalendarInfo & { files: Map<string, File> }

const HIDDEN_KEY = 'drewcmail.calendars.hidden'

class Store extends EventTarget {
  calendars: Cal[] = []
  private loading?: Promise<void>
  hidden = new Set<string>(read())

  /** load (once; `force` again) */
  load(force = false) {
    if (!this.loading || force) this.loading = this.fetch()
    return this.loading
  }

  private async fetch() {
    const list = await api.calendars()
    this.calendars = await Promise.all(list.map(async c => {
      const files = new Map<string, File>()
      for (const f of await api.calendarEvents(c.id).catch(() => [])) {
        try {
          const comp = parse(f.ics)
          files.set(f.name, { name: f.name, etag: f.etag, comp, uid: String(comp.getFirstSubcomponent('vevent')?.getFirstPropertyValue('uid') ?? '') })
        } catch { /* a file ical.js cannot read: left out */ }
      }
      return { ...c, files }
    }))
    this.dispatchEvent(new Event('changed'))
  }

  get writable() { return this.calendars.filter(c => !c.readOnly) }
  calendar(id: string) { return this.calendars.find(c => c.id === id) }

  /** every visible calendar's occurrences in [from, to), by start */
  occurrences(from: Date, to: Date, all = false): (Occurrence & { color: string; readOnly: boolean })[] {
    const out: (Occurrence & { color: string; readOnly: boolean })[] = []
    for (const c of this.calendars) {
      if (!all && this.hidden.has(c.id)) continue
      for (const f of c.files.values())
        for (const o of occurrences(f.comp, from, to, c.id, f.name)) out.push({ ...o, color: c.color, readOnly: c.readOnly })
    }
    return out.sort((a, b) => a.start.getTime() - b.start.getTime() || Number(b.allDay) - Number(a.allDay))
  }

  /** the event with this UID, in any calendar */
  find(uid: string): { cal: Cal; file: File } | undefined {
    for (const cal of this.calendars) for (const file of cal.files.values()) if (file.uid === uid) return { cal, file }
    return undefined
  }

  /** write an event (new, or over `name` read with `etag`) */
  async put(calendar: string, comp: ICAL.Component, name?: string, etag?: string) {
    const uid = String(comp.getFirstSubcomponent('vevent')?.getFirstPropertyValue('uid') ?? '')
    const file = name ?? fileFor(uid)
    const r = await api.eventPut(calendar, file, comp.toString(), etag)
    this.calendar(calendar)?.files.set(file, { name: file, etag: r.etag, comp, uid })
    this.dispatchEvent(new Event('changed'))
    return file
  }

  async remove(calendar: string, name: string) {
    await api.eventDelete(calendar, name)
    this.calendar(calendar)?.files.delete(name)
    this.dispatchEvent(new Event('changed'))
  }

  toggle(id: string) {
    if (this.hidden.has(id)) this.hidden.delete(id); else this.hidden.add(id)
    try { localStorage.setItem(HIDDEN_KEY, JSON.stringify([...this.hidden])) } catch { /* private window */ }
    this.dispatchEvent(new Event('changed'))
  }
}

function read(): string[] {
  try { return JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]') } catch { return [] }
}

export const store = new Store()
