/**
 * src/calendar/model.ts — parsing, time zones, recurrences, writing events and invitations.
 *   bun test test/        (make test)
 */
import { describe, expect, test } from 'bun:test'
import ICAL from 'ical.js'
import { asMethod, buildEvent, occurrences, parse, setPartstat, vtimezone, zoneOffset } from '../src/calendar/model.ts'

const cal = (body: string, zones = '') => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:test\r\n${zones}${body}END:VCALENDAR\r\n`.replace(/\n(?!\r)/g, '\r\n').replace(/\r\r/g, '\r')
const PACIFIC = `BEGIN:VTIMEZONE
TZID:Pacific Standard Time
BEGIN:STANDARD
DTSTART:16010101T020000
TZOFFSETFROM:-0700
TZOFFSETTO:-0800
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=1SU;BYMONTH=11
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:16010101T020000
TZOFFSETFROM:-0800
TZOFFSETTO:-0700
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=2SU;BYMONTH=3
END:DAYLIGHT
END:VTIMEZONE
`
const range = (a: string, b: string) => [new Date(a), new Date(b)] as const

describe('times', () => {
  test("Outlook's Windows zone name, defined by the file's VTIMEZONE", () => {
    const c = parse(cal(`BEGIN:VEVENT\nUID:a\nSUMMARY:Intro\nDTSTART;TZID=Pacific Standard Time:20261007T110000\nDTEND;TZID=Pacific Standard Time:20261007T113000\nEND:VEVENT\n`, PACIFIC))
    const [o] = occurrences(c, ...range('2026-10-01', '2026-10-31'), 'p', 'a.ics')
    expect(o.start.toISOString()).toBe('2026-10-07T18:00:00.000Z')  // PDT, UTC-7
    expect(o.end.toISOString()).toBe('2026-10-07T18:30:00.000Z')
  })

  test("Google's IANA name without a VTIMEZONE: through Intl, not floating", () => {
    const c = parse(cal(`BEGIN:VEVENT\nUID:b\nSUMMARY:Hangout\nDTSTART;TZID=Europe/Athens:20261018T200000\nDTEND;TZID=Europe/Athens:20261018T210000\nRRULE:FREQ=WEEKLY\nEND:VEVENT\n`))
    const os = occurrences(c, ...range('2026-10-01', '2026-11-05'), 'p', 'b.ics')
    // 20:00 Athens: UTC+3 in summer time, UTC+2 after 25 October — the same wall time each week
    expect(os.map(o => o.start.toISOString())).toEqual(['2026-10-18T17:00:00.000Z', '2026-10-25T18:00:00.000Z', '2026-11-01T18:00:00.000Z'])
  })

  test('UTC and all-day', () => {
    const c = parse(cal(`BEGIN:VEVENT\nUID:c\nDTSTART:20261011T010000Z\nDTEND:20261011T040000Z\nEND:VEVENT\nBEGIN:VEVENT\nUID:d\nDTSTART;VALUE=DATE:20261102\nDTEND;VALUE=DATE:20261105\nEND:VEVENT\n`))
    expect(occurrences(c, ...range('2026-10-01', '2026-12-01'), 'p', 'c.ics')[0].start.toISOString()).toBe('2026-10-11T01:00:00.000Z')
    const d = parse(cal(`BEGIN:VEVENT\nUID:d\nDTSTART;VALUE=DATE:20261102\nDTEND;VALUE=DATE:20261105\nEND:VEVENT\n`))
    const [o] = occurrences(d, ...range('2026-10-01', '2026-12-01'), 'p', 'd.ics')
    expect(o.allDay).toBe(true)
    expect([o.start.getDate(), o.end.getDate()]).toEqual([2, 5])  // the end date is exclusive
  })
})

describe('recurrences', () => {
  test('an exception (RECURRENCE-ID) replaces its occurrence; EXDATE drops one', () => {
    const c = parse(cal(`BEGIN:VEVENT\nUID:r\nSUMMARY:Standup\nDTSTART:20261005T160000Z\nDTEND:20261005T161500Z\nRRULE:FREQ=DAILY;COUNT=5\nEXDATE:20261007T160000Z\nEND:VEVENT\nBEGIN:VEVENT\nUID:r\nRECURRENCE-ID:20261008T160000Z\nSUMMARY:Standup (moved)\nDTSTART:20261008T180000Z\nDTEND:20261008T181500Z\nEND:VEVENT\n`))
    const os = occurrences(c, ...range('2026-10-01', '2026-10-31'), 'p', 'r.ics')
    expect(os.map(o => `${o.start.toISOString().slice(5, 16)} ${o.summary}`)).toEqual([
      '10-05T16:00 Standup', '10-06T16:00 Standup', '10-08T18:00 Standup (moved)', '10-09T16:00 Standup'])
  })
})

describe('writing', () => {
  test('a generated VTIMEZONE matches Intl, and ical.js reads it back the same', () => {
    for (const tz of ['America/Vancouver', 'Europe/Athens', 'Australia/Sydney', 'Asia/Kolkata']) {
      const z = vtimezone(tz, 2026)
      ICAL.TimezoneService.remove(tz)
      ICAL.TimezoneService.register(z)
      for (const iso of ['2026-01-15T12:00:00Z', '2026-07-15T12:00:00Z', '2026-11-20T12:00:00Z']) {
        const ms = Date.parse(iso)
        const t = ICAL.Time.fromJSDate(new Date(ms), true).convertToZone(ICAL.TimezoneService.get(tz)!)
        expect(t.utcOffset() / 60).toBe(zoneOffset(tz, ms)!)
      }
    }
  })

  test('a weekly event written in a zone keeps its wall time across daylight-saving', () => {
    const cal = buildEvent({ summary: 'Gym', start: new Date('2026-10-26T17:00:00Z'), end: new Date('2026-10-26T18:00:00Z'), allDay: false,
      rrule: 'FREQ=WEEKLY;COUNT=3', tz: 'America/Vancouver' })
    const text = cal.toString()
    expect(text).toContain('DTSTART;TZID=America/Vancouver:20261026T100000')
    expect(text).toContain('BEGIN:VTIMEZONE')
    const os = occurrences(parse(text), ...range('2026-10-01', '2026-12-01'), 'p', 'x.ics')
    // 10:00 in Vancouver: 17:00Z in summer time, 18:00Z after 1 November
    expect(os.map(o => o.start.toISOString())).toEqual(['2026-10-26T17:00:00.000Z', '2026-11-02T18:00:00.000Z', '2026-11-09T18:00:00.000Z'])
  })

  test('an invitation: organizer, attendees asked to answer, METHOD:REQUEST; an update raises SEQUENCE; a cancel', () => {
    const first = buildEvent({ summary: 'Plan', start: new Date('2026-10-07T18:00:00Z'), end: new Date('2026-10-07T19:00:00Z'), allDay: false, tz: 'UTC',
      organizer: { email: 'me@example.com', name: 'Me' }, attendees: [{ email: 'alice@x.example', name: 'Alice' }] })
    const req = asMethod(first, 'REQUEST').replace(/\r\n[ \t]/g, '')   // unfolded: lines are folded at 75 octets
    expect(req).toContain('METHOD:REQUEST')
    expect(req).toMatch(/ATTENDEE;CN=Alice;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:alice@x\.example/)
    expect(req).toContain('ORGANIZER;CN=Me:mailto:me@example.com')
    const update = buildEvent({ summary: 'Plan (moved)', start: new Date('2026-10-08T18:00:00Z'), end: new Date('2026-10-08T19:00:00Z'), allDay: false, tz: 'UTC',
      organizer: { email: 'me@example.com', name: 'Me' }, attendees: [{ email: 'alice@x.example' }], previous: first })
    expect(Number(update.getFirstSubcomponent('vevent')!.getFirstPropertyValue('sequence'))).toBe(1)
    expect(update.getFirstSubcomponent('vevent')!.getFirstPropertyValue('uid')).toBe(first.getFirstSubcomponent('vevent')!.getFirstPropertyValue('uid'))
    expect(asMethod(update, 'CANCEL')).toMatch(/METHOD:CANCEL[\s\S]*STATUS:CANCELLED/)
  })

  test('an answer (ours, or a guest’s REPLY) sets that attendee’s PARTSTAT', () => {
    const c = buildEvent({ summary: 'Plan', start: new Date('2026-10-07T18:00:00Z'), end: new Date('2026-10-07T19:00:00Z'), allDay: false, tz: 'UTC',
      organizer: { email: 'me@example.com', name: '' }, attendees: [{ email: 'Alice@X.example' }] })
    expect(setPartstat(c, 'alice@x.example', 'ACCEPTED')).toBe(true)
    expect(c.toString()).toContain('PARTSTAT=ACCEPTED')
    expect(setPartstat(c, 'alice@x.example', 'ACCEPTED')).toBe(false)
  })
})
