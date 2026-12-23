import ICAL from 'ical.js'

/**
 * Calendar events as iCalendar (RFC 5545), through ical.js (Mozilla's: parsing, recurrence rules,
 * exceptions, VTIMEZONE). No DOM here: the browser uses it, and so could a worker or the server.
 *
 * Time zones: ical.js converts times in a zone the file defines (VTIMEZONE — Outlook always sends one).
 * A TZID without one (Google's "Europe/Athens") it treats as floating; then the time is converted with the
 * runtime's own zone database (Intl). Recurrences are expanded in wall-clock time and each occurrence
 * converted on its own, so "every Monday at 10:00" stays 10:00 across daylight-saving changes.
 */

export type Person = { email: string; name: string; partstat: string; role: string }
export type Occurrence = {
  calendar: string
  /** the .ics file it is in */
  file: string
  uid: string
  start: Date
  end: Date
  allDay: boolean
  summary: string
  location: string
  description: string
  status: string
  organizer?: Person
  attendees: Person[]
  recurring: boolean
  /** a meeting link (Meet, Teams, Zoom, …) from the location, the description or X- properties */
  join: string
  sequence: number
}

/** a zone's UTC offset in minutes at an instant (IANA names; undefined for any other) */
export function zoneOffset(tz: string, ms: number): number | undefined {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    }).formatToParts(ms)
    const n = (t: string) => Number(parts.find(p => p.type === t)?.value)
    return (Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - Math.floor(ms / 1000) * 1000) / 60000
  } catch { return undefined }
}

/** wall-clock time in `tz` → the instant */
function fromWall(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string): Date | undefined {
  const wall = Date.UTC(y, mo - 1, d, h, mi, s)
  const first = zoneOffset(tz, wall)
  if (first == null) return undefined
  const off = zoneOffset(tz, wall - first * 60000) ?? first
  return new Date(wall - off * 60000)
}

/** an ICAL.Time as an instant: its zone if ical.js knows it, else the TZID through Intl, else the viewer's time */
export function instant(t: ICAL.Time, tzid?: string | null): Date {
  if (t.isDate) return new Date(t.year, t.month - 1, t.day)
  const zone = t.zone?.tzid
  if (zone && zone !== 'floating') return t.toJSDate()
  if (tzid) {
    const d = fromWall(t.year, t.month, t.day, t.hour, t.minute, t.second, tzid.replace(/^\//, ''))
    if (d) return d
  }
  return new Date(t.year, t.month - 1, t.day, t.hour, t.minute, t.second)
}

const MEETING = /https:\/\/(?:meet\.google\.com|teams\.microsoft\.com\/l\/meetup-join|(?:[\w-]+\.)?zoom\.us\/[jw]|[\w-]+\.webex\.com|meet\.jit\.si)\/[^\s<>"'\\]*/i

const person = (p: ICAL.Property): Person => ({
  email: String(p.getFirstValue() ?? '').replace(/^mailto:/i, '').trim().toLowerCase(),
  name: String(p.getParameter('cn') ?? ''),
  partstat: String(p.getParameter('partstat') ?? 'NEEDS-ACTION').toUpperCase(),
  role: String(p.getParameter('role') ?? 'REQ-PARTICIPANT').toUpperCase(),
})

/** parse a calendar file; its VTIMEZONEs are registered so ical.js converts times in them */
export function parse(ics: string): ICAL.Component {
  const comp = new ICAL.Component(ICAL.parse(ics))
  for (const tz of comp.getAllSubcomponents('vtimezone')) {
    const id = tz.getFirstPropertyValue('tzid')
    if (id && !ICAL.TimezoneService.has(String(id))) ICAL.TimezoneService.register(tz)
  }
  return comp
}

/** the master VEVENT with its exceptions (RECURRENCE-ID) related */
export function master(comp: ICAL.Component): ICAL.Event | undefined {
  const vevents = comp.getAllSubcomponents('vevent')
  const main = vevents.find(v => !v.hasProperty('recurrence-id')) ?? vevents[0]
  if (!main) return undefined
  const ev = new ICAL.Event(main, { strictExceptions: false })
  for (const v of vevents) if (v !== main && v.hasProperty('recurrence-id')) ev.relateException(v)
  return ev
}

function details(ev: ICAL.Event, item: ICAL.Event, start: ICAL.Time, end: ICAL.Time, calendar: string, file: string): Occurrence {
  const c = item.component
  const tzid = (name: string) => c.getFirstProperty(name)?.getParameter('tzid') as string | undefined
  const s = instant(start, tzid('dtstart'))
  let e = instant(end, tzid('dtend') ?? tzid('dtstart'))
  if (e <= s) e = new Date(s.getTime() + (start.isDate ? 86400000 : 3600000))
  const description = String(item.description ?? '')
  const location = String(item.location ?? '')
  const join = [c.getFirstPropertyValue('x-google-conference'), c.getFirstPropertyValue('x-microsoft-skypeteamsmeetingurl'), location, description]
    .map(v => (v ? String(v).match(MEETING)?.[0] : undefined)).find(Boolean) ?? ''
  const org = c.getFirstProperty('organizer')
  return {
    calendar, file, uid: ev.uid, start: s, end: e, allDay: start.isDate,
    summary: String(item.summary ?? ''), location, description, join,
    status: String(c.getFirstPropertyValue('status') ?? '').toUpperCase(),
    organizer: org ? person(org) : undefined,
    attendees: c.getAllProperties('attendee').map(person),
    recurring: ev.isRecurring(), sequence: Number(c.getFirstPropertyValue('sequence') ?? 0),
  }
}

/** the occurrences of a calendar file between `from` and `to` (at most 2,000 per series) */
export function occurrences(comp: ICAL.Component, from: Date, to: Date, calendar: string, file: string): Occurrence[] {
  const ev = master(comp)
  if (!ev) return []
  if (!ev.isRecurring()) {
    const o = details(ev, ev, ev.startDate, ev.endDate, calendar, file)
    return o.end > from && o.start < to ? [o] : []
  }
  const out: Occurrence[] = []
  const it = ev.iterator()
  for (let i = 0, next: ICAL.Time | null; i < 20000 && out.length < 2000 && (next = it.next()); i++) {
    const d = ev.getOccurrenceDetails(next)
    const o = details(ev, d.item, d.startDate, d.endDate, calendar, file)
    if (o.start >= to) break
    if (o.end > from) out.push(o)
  }
  return out
}

// ---- writing ---------------------------------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, '0')
const utcStamp = (d: Date) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`

/**
 * A VTIMEZONE for an IANA zone, from Intl: its offsets and the rules of this year's changes
 * (nth weekday of the month), as Google and Outlook write them — Outlook will not place a TZID without one.
 */
export function vtimezone(tz: string, year = new Date().getFullYear()): ICAL.Component {
  const comp = new ICAL.Component('vtimezone')
  comp.addPropertyWithValue('tzid', tz)
  const off = (ms: number) => zoneOffset(tz, ms) ?? 0
  // UtcOffset values, not strings: ical.js reads a string offset as whole hours (+0530 → +5)
  const fmt = (m: number) => ICAL.UtcOffset.fromSeconds(m * 60)
  const transitions: { at: number; from: number; to: number }[] = []
  let prevMs = Date.UTC(year, 0, 1), prev = off(prevMs)
  for (let day = 1; day <= 366; day++) {
    const ms = Date.UTC(year, 0, 1) + day * 86400000
    const o = off(ms)
    if (o !== prev) {
      let lo = prevMs, hi = ms   // to the minute
      while (hi - lo > 60000) { const mid = lo + Math.floor((hi - lo) / 120000) * 60000; if (off(mid) === prev) lo = mid; else hi = mid }
      transitions.push({ at: hi, from: prev, to: o })
      prev = o
    }
    prevMs = ms
  }
  if (!transitions.length) {
    const std = new ICAL.Component('standard')
    std.addPropertyWithValue('dtstart', ICAL.Time.fromDateTimeString('1970-01-01T00:00:00'))
    std.addPropertyWithValue('tzoffsetfrom', fmt(prev))
    std.addPropertyWithValue('tzoffsetto', fmt(prev))
    comp.addSubcomponent(std)
    return comp
  }
  const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
  for (const t of transitions) {
    const local = new Date(t.at + t.from * 60000)   // the wall time the change happens at, in the old offset
    const mo = local.getUTCMonth(), day = local.getUTCDate(), wd = local.getUTCDay()
    const last = day + 7 > new Date(Date.UTC(year, mo + 1, 0)).getUTCDate()
    const nth = last ? -1 : Math.ceil(day / 7)
    // the same rule's date in 1970, for DTSTART
    const first1970 = new Date(Date.UTC(1970, mo, 1)).getUTCDay()
    let d1970 = 1 + ((wd - first1970 + 7) % 7) + (Math.max(nth, 1) - 1) * 7
    if (nth === -1) { const end = new Date(Date.UTC(1970, mo + 1, 0)); d1970 = end.getUTCDate() - ((end.getUTCDay() - wd + 7) % 7) }
    const sub = new ICAL.Component(t.to > t.from ? 'daylight' : 'standard')
    sub.addPropertyWithValue('tzoffsetfrom', fmt(t.from))
    sub.addPropertyWithValue('tzoffsetto', fmt(t.to))
    sub.addPropertyWithValue('dtstart', ICAL.Time.fromDateTimeString(`1970-${pad(mo + 1)}-${pad(d1970)}T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:00`))
    sub.addPropertyWithValue('rrule', ICAL.Recur.fromString(`FREQ=YEARLY;BYMONTH=${mo + 1};BYDAY=${nth}${DAYS[wd]}`))
    comp.addSubcomponent(sub)
  }
  return comp
}

const isUtc = (tz: string) => /^(UTC|Etc\/UTC|GMT|Etc\/GMT|Z)$/i.test(tz)

/** a Date as an ICAL.Time: a date, UTC, or wall-clock time in `tz` (TZID) */
function timeIn(d: Date, allDay: boolean, tz: string): ICAL.Time {
  if (allDay) return ICAL.Time.fromDateString(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`)
  if (isUtc(tz)) return ICAL.Time.fromJSDate(d, true)
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(d).map(p => [p.type, p.value]))
  return ICAL.Time.fromDateTimeString(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`)
}

export type EventInput = {
  uid?: string
  summary: string
  start: Date
  end: Date
  allDay: boolean
  location?: string
  description?: string
  /** FREQ=WEEKLY etc., or '' */
  rrule?: string
  organizer?: { email: string; name: string }
  attendees?: { email: string; name?: string; partstat?: string }[]
  /** the zone times are written in (the viewer's) */
  tz: string
  /** the stored calendar it replaces: its other properties and exceptions are kept, SEQUENCE goes up */
  previous?: ICAL.Component
  status?: string
}

/** a VCALENDAR with one event (and the VTIMEZONE it needs) — what is stored, and what goes in an invitation */
export function buildEvent(e: EventInput): ICAL.Component {
  const cal = e.previous ? new ICAL.Component(ICAL.parse(e.previous.toString())) : new ICAL.Component('vcalendar')
  if (!e.previous) {
    cal.addPropertyWithValue('prodid', '-//drewcmail//EN')
    cal.addPropertyWithValue('version', '2.0')
    cal.addPropertyWithValue('calscale', 'GREGORIAN')
  }
  cal.removeProperty('method')
  const vevents = cal.getAllSubcomponents('vevent')
  let v = vevents.find(x => !x.hasProperty('recurrence-id'))
  if (!v) { v = new ICAL.Component('vevent'); cal.addSubcomponent(v) }
  const set = (name: string, value: unknown) => { v!.removeAllProperties(name); if (value !== undefined && value !== '') v!.addPropertyWithValue(name, value as string) }
  const uid = e.uid ?? String(v.getFirstPropertyValue('uid') ?? '') ?? ''
  set('uid', uid || `${crypto.randomUUID()}@drewcmail`)
  set('dtstamp', ICAL.Time.fromJSDate(new Date(), true))
  set('summary', e.summary)
  set('location', e.location ?? '')
  set('description', e.description ?? '')
  set('status', e.status ?? 'CONFIRMED')
  set('sequence', e.previous ? Number(v.getFirstPropertyValue('sequence') ?? 0) + 1 : 0)
  for (const [name, d] of [['dtstart', e.start], ['dtend', e.end]] as const) {
    v.removeAllProperties(name)
    const p = v.addPropertyWithValue(name, timeIn(d, e.allDay, e.tz))
    if (!e.allDay && !isUtc(e.tz)) p.setParameter('tzid', e.tz)
  }
  v.removeAllProperties('duration')
  set('rrule', e.rrule ? ICAL.Recur.fromString(e.rrule) : undefined)
  v.removeAllProperties('organizer')
  v.removeAllProperties('attendee')
  if (e.attendees?.length && e.organizer) {
    const o = v.addPropertyWithValue('organizer', `mailto:${e.organizer.email}`)
    if (e.organizer.name) o.setParameter('cn', e.organizer.name)
    for (const a of e.attendees) {
      const p = v.addPropertyWithValue('attendee', `mailto:${a.email}`)
      if (a.name) p.setParameter('cn', a.name)
      p.setParameter('role', 'REQ-PARTICIPANT')
      p.setParameter('partstat', a.partstat ?? 'NEEDS-ACTION')
      p.setParameter('rsvp', 'TRUE')
    }
  }
  if (!e.allDay && !isUtc(e.tz) && !cal.getAllSubcomponents('vtimezone').some(z => z.getFirstPropertyValue('tzid') === e.tz)) cal.addSubcomponent(vtimezone(e.tz, e.start.getFullYear()))
  return cal
}

/** the same calendar as an iTIP message: METHOD:REQUEST (invite or update) or CANCEL */
export function asMethod(cal: ICAL.Component, method: 'REQUEST' | 'CANCEL'): string {
  const c = new ICAL.Component(ICAL.parse(cal.toString()))
  c.removeProperty('method')
  c.addPropertyWithValue('method', method)
  if (method === 'CANCEL') for (const v of c.getAllSubcomponents('vevent')) { v.removeAllProperties('status'); v.addPropertyWithValue('status', 'CANCELLED') }
  return c.toString()
}

/** set one attendee's answer in a stored event (an RSVP of ours, or a REPLY from a guest) */
export function setPartstat(cal: ICAL.Component, email: string, partstat: string): boolean {
  let changed = false
  for (const v of cal.getAllSubcomponents('vevent'))
    for (const a of v.getAllProperties('attendee'))
      if (String(a.getFirstValue()).replace(/^mailto:/i, '').toLowerCase() === email.toLowerCase() && a.getParameter('partstat') !== partstat) {
        a.setParameter('partstat', partstat)
        changed = true
      }
  return changed
}

/** a file name for an event: its UID, made safe */
export const fileFor = (uid: string) => `${uid.replace(/[^A-Za-z0-9@._-]+/g, '_').slice(0, 180)}.ics`

export const viewerZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
export { utcStamp }
