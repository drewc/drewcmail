/**
 * Synthetic mail for the sandbox (test/Makefile) — never real mail.
 *
 *   bun test/fixtures.ts write <maildir>    .eml files into <maildir>/new (a Maildir folder outside gmail/ and
 *                                          imap/: the server tags them inbox + unread on `notmuch new`)
 *   bun test/fixtures.ts tag <base-url>     then the labels, read state and spam, through POST /api/tag
 *
 * What there is (the address of "us" is me@example.com, Me Tester):
 *   - plain mail, and a thread we started that Bob answered; a report (PDF, CSV, PNG) that Bob answered
 *   - a newsletter: <style>, a table, an inline cid: image, a PDF, onclick/javascript:/<script>, a remote pixel;
 *     List-Unsubscribe one-click (to a host that does not resolve: the error path) + a page; a digest with mailto: only
 *     (to rhonda@corp.example, a GreenMail user)
 *   - invitations: Outlook-style (Windows TZID + VTIMEZONE, Teams), Google-style (IANA TZID, weekly, invite.ics),
 *     a CANCEL, a REPLY (someone accepted), an all-day PUBLISH that is only an .ics attachment
 *   - 3 sent "Team plan" mails to Alice, Cc Carol and Dan (address book, "Add: Carol"); a second "Alice" elsewhere
 *   - spam; 60 mails labelled "bulk" (half read) — over the 50 that asks before tagging many;
 *     labels "Maxwell Claims" and "Maxwell%20Claims" (to merge), "work", "old stuff"
 * Invitations are dated from today, so they are upcoming.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import nodemailer from 'nodemailer'

const ME = 'Me Tester <me@example.com>'
const composer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' })

/** a valid PNG of one colour (the sandbox needs images a browser will draw) */
function png(w: number, h: number, [r, g, b]: [number, number, number]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc = (buf: Buffer) => { let c = 0xffffffff; for (const x of buf) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.concat([Buffer.from(type), data])
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(t))
    return Buffer.concat([len, t, sum])
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 2, 0, 0, 0], 8)
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [r, g, b]).flat())])
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))])
}

const day = (offset: number, hour = 10) => { const d = new Date(); d.setDate(d.getDate() + offset); d.setHours(hour, 0, 0, 0); return d }
/** 20261006T110000 — a local wall time for DTSTART;TZID=… */
const p2 = (n: number) => String(n).padStart(2, '0')
const wall = (d: Date) => `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}T${p2(d.getHours())}${p2(d.getMinutes())}00`
const ymd = (d: Date) => wall(d).slice(0, 8)
const utc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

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
END:VTIMEZONE`
const calendar = (method: string, body: string, zone = '') =>
  ['BEGIN:VCALENDAR', `METHOD:${method}`, 'PRODID:-//drewcmail fixtures//EN', 'VERSION:2.0', zone, body, 'END:VCALENDAR']
    .filter(Boolean).join('\r\n') + '\r\n'

type Fixture = { file: string; mail: Record<string, unknown> }
function fixtures(): Fixture[] {
  const out: Fixture[] = []
  let n = 0
  const add = (name: string, mail: Record<string, unknown>) => {
    n++
    out.push({ file: `${String(n).padStart(3, '0')}-${name}.eml`, mail: { to: ME, date: day(-1, 8 + (n % 12)), messageId: `<${name}@fixtures.example>`, ...mail } })
  }

  add('lunch', { from: 'Alice <alice@x.example>', subject: 'Lunch?', text: 'Lunch on Thursday?\n\n— Alice' })
  add('question', { from: ME, to: 'Bob <bob@x.example>', subject: 'Question for Bob', text: 'Bob, a question.' })
  add('answer', { from: 'Bob <bob@x.example>', subject: 'Re: Question for Bob', text: 'An answer.\n\n> Bob, a question.',
    inReplyTo: '<question@fixtures.example>', references: '<question@fixtures.example>' })
  // a thread whose older message has the attachments: in the thread view it is collapsed, with its paperclip
  add('report', { from: 'Alice <alice@x.example>', subject: 'Quarterly report', date: day(-2, 9), text: 'Report attached.',
    attachments: [
      { filename: 'report-q3.pdf', content: '%PDF-1.4 fixture report\n', contentType: 'application/pdf' },
      { filename: 'figures.csv', content: 'quarter,revenue\nQ3,42\n', contentType: 'text/csv' },
      { filename: 'chart.png', content: png(120, 60, [37, 99, 235]) },
    ] })
  add('report-reply', { from: 'Bob <bob@x.example>', subject: 'Re: Quarterly report', text: 'Thanks!\n\n> Report attached.',
    inReplyTo: '<report@fixtures.example>', references: '<report@fixtures.example>' })
  add('note-to-self', { from: ME, subject: 'Note to self', text: 'Remember the milk.' })

  add('newsletter', {
    from: 'Newsletter Team <news@shop.example>', subject: 'Autumn sale — 30% off',
    text: 'Autumn sale. 30% off everything.',
    html: `<html><head><style>.hero{background:#0e7490;color:#fff;padding:16px;font-size:22px}.cell{border:1px solid #cbd5e1;padding:8px}</style></head>
<body><div class="hero">Autumn sale &mdash; 30% off</div>
<table style="border-collapse:collapse;width:100%"><tr><td class="cell"><img src="cid:logo@shop.example" alt="logo" width="40" height="20"></td>
<td class="cell" style="color:#b91c1c"><b>Everything</b> must go</td></tr><tr><td class="cell">Shoes</td><td class="cell">$49</td></tr></table>
<p onclick="alert(1)">Click <a href="javascript:alert(2)">here</a> or <a href="https://shop.example/sale">visit</a>.</p><script>alert(3)</script>
<img src="https://tracker.example/pixel.gif" width="1" height="1"></body></html>`,
    attachments: [
      { filename: 'logo.png', content: png(40, 20, [220, 38, 38]), cid: 'logo@shop.example' },
      { filename: 'catalog.pdf', content: '%PDF-1.4 fixture\n', contentType: 'application/pdf' },
    ],
    headers: {
      'List-Unsubscribe': '<https://shop.example/unsubscribe?u=fixture>, <mailto:unsub@shop.example?subject=stop>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  })
  add('digest', {
    from: 'Weekly Digest <digest@corp.example>', subject: 'Your weekly digest', text: 'Three things happened this week.',
    headers: { 'List-Unsubscribe': '<mailto:rhonda@corp.example?subject=unsubscribe%20digest>' },
  })

  const intro = day(7, 11)
  const outlook = `BEGIN:VEVENT
ORGANIZER;CN=Rhonda Organizer:mailto:rhonda@corp.example
ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE;CN=Me Tester:mailto:me@example.com
ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=TRUE;CN=Alice Smith:mailto:alice@corp.example
ATTENDEE;ROLE=OPT-PARTICIPANT;PARTSTAT=TENTATIVE;RSVP=TRUE;CN=Bob Jones:mailto:bob@corp.example
ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=DECLINED;RSVP=TRUE:mailto:carol@other.example
UID:intro-planning@fixtures.example
SUMMARY;LANGUAGE=en-US:Introductory meeting\\, planning
DTSTART;TZID=Pacific Standard Time:${wall(intro)}
DTEND;TZID=Pacific Standard Time:${wall(new Date(intro.getTime() + 30 * 60000))}
SEQUENCE:1
LOCATION;LANGUAGE=en-US:Microsoft Teams Meeting
X-MICROSOFT-SKYPETEAMSMEETINGURL:https://teams.microsoft.com/l/meetup-join/fixture
DESCRIPTION:Let's talk.\\nSecond line.
END:VEVENT`
  add('invite-outlook', { from: 'Rhonda Organizer <rhonda@corp.example>', subject: 'Introductory meeting, planning',
    text: 'Join: https://teams.microsoft.com/l/meetup-join/fixture', html: '<p><b>Introductory meeting, planning</b></p>',
    icalEvent: { method: 'REQUEST', content: calendar('REQUEST', outlook, PACIFIC) } })

  const hangout = calendar('REQUEST', `BEGIN:VEVENT
DTSTART;TZID=Europe/Athens:${wall(day(3, 20))}
DTEND;TZID=Europe/Athens:${wall(day(3, 21))}
RRULE:FREQ=WEEKLY;WKST=MO
ORGANIZER;CN=Dimitri:mailto:dimitri@hack.example
UID:weekly-hangout@fixtures.example
ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=TRUE;CN=Dimitri:mailto:dimitri@hack.example
ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE;CN=me@example.com:mailto:me@example.com
X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij
LOCATION:https://meet.google.com/abc-defg-hij
STATUS:CONFIRMED
SUMMARY:Community Hangout
END:VEVENT`)
  add('invite-google', { from: 'Dimitri <dimitri@hack.example>', subject: 'Invitation: Community Hangout @ Weekly',
    text: 'Weekly hangout', html: '<p>Weekly hangout</p>', icalEvent: { method: 'REQUEST', content: hangout },
    attachments: [{ filename: 'invite.ics', content: hangout, contentType: 'application/ics' }] })

  add('invite-cancel', { from: 'Rhonda Organizer <rhonda@corp.example>', subject: 'Canceled: Old sync', text: 'Cancelled.',
    icalEvent: { method: 'CANCEL', content: calendar('CANCEL', outlook.replace('intro-planning', 'old-sync').replace('Introductory meeting\\, planning', 'Old sync'), PACIFIC) } })

  add('invite-reply', { from: 'Alice Smith <alice@corp.example>', subject: 'Accepted: Launch party', text: 'Alice has accepted.',
    icalEvent: { method: 'REPLY', content: calendar('REPLY', `BEGIN:VEVENT
ORGANIZER:mailto:me@example.com
ATTENDEE;PARTSTAT=ACCEPTED;CN=Alice Smith:mailto:alice@corp.example
UID:launch-party@fixtures.example
SUMMARY:Launch party
DTSTART:${utc(day(10, 18))}
DTEND:${utc(day(10, 21))}
END:VEVENT`) } })

  add('ticket', { from: 'Tickets <noreply@tickets.example>', subject: 'Your LispConf ticket', text: 'See you there.',
    attachments: [{ filename: 'invite.ics', contentType: 'application/ics', content: calendar('PUBLISH', `BEGIN:VEVENT
UID:conf@fixtures.example
SUMMARY:LispConf
DTSTART;VALUE=DATE:${ymd(day(30))}
DTEND;VALUE=DATE:${ymd(day(33))}
LOCATION:Vancouver Convention Centre
URL:https://lispconf.example
END:VEVENT`) }] })

  add('spam', { from: 'Prize Desk <winner@spam.example>', subject: 'You won!!!', text: 'Claim now.' })
  for (let i = 1; i <= 3; i++) add(`deal-${i}`, { from: 'Spam Co <deals@spam.example>', subject: `Deal ${i}`, text: 'Buy.' })
  for (let i = 1; i <= 60; i++) add(`bulk-${i}`, { from: `List ${i} <list${i}@lists.example>`, subject: `Bulk message ${i}`, text: 'x' })
  add('claims-1', { from: 'Claims <claims@corp.example>', subject: 'Claim 1', text: 'x' })
  add('claims-2', { from: 'Claims <claims@corp.example>', subject: 'Claim 2', text: 'x' })
  add('claims-3', { from: 'Claims <claims@corp.example>', subject: 'Claim 3', text: 'x' })
  // the address book: sent mail to Alice with Carol and Dan along (→ "Add: Carol"), and a second Alice
  for (let i = 1; i <= 3; i++) add(`team-${i}`, { from: ME, to: 'Alice <alice@x.example>', cc: 'Carol Day <carol@x.example>, Dan Ray <dan@x.example>', subject: `Team plan ${i}`, text: 'x' })
  add('other-alice', { from: 'Alice <alice@other.example>', subject: 'Hello from the other Alice', text: 'x' })
  return out
}

/** after `notmuch new`: labels, read state, spam */
const TAGS: { query: string; add?: string[]; remove?: string[] }[] = [
  { query: 'id:spam@fixtures.example', add: ['spam'], remove: ['inbox'] },
  { query: 'subject:"Bulk message"', add: ['bulk'] },
  { query: 'subject:"Team plan"', add: ['sent'], remove: ['inbox', 'unread'] },
  ...Array.from({ length: 30 }, (_, i) => ({ query: `id:bulk-${i * 2 + 1}@fixtures.example`, remove: ['unread'] })),
  { query: 'id:claims-1@fixtures.example', add: ['Maxwell Claims'] },
  { query: 'id:claims-2@fixtures.example or id:claims-3@fixtures.example', add: ['Maxwell%20Claims'] },
  { query: 'id:lunch@fixtures.example or id:question@fixtures.example', add: ['work'] },
  { query: 'id:note-to-self@fixtures.example', add: ['old stuff'] },
  // read, so the thread view shows it collapsed (with its paperclip) above Bob's unread reply
  { query: 'id:report@fixtures.example', remove: ['unread'] },
]

const [cmd, arg] = process.argv.slice(2)
if (cmd === 'write' && arg) {
  mkdirSync(path.join(arg, 'new'), { recursive: true })
  for (const d of ['cur', 'tmp']) mkdirSync(path.join(arg, d), { recursive: true })
  const all = fixtures()
  for (const f of all) writeFileSync(path.join(arg, 'new', f.file), (await composer.sendMail(f.mail)).message as Buffer)
  console.log(`fixtures: ${all.length} messages in ${arg}/new`)
} else if (cmd === 'tag' && arg) {
  for (const t of TAGS) {
    const res = await fetch(`${arg}/api/tag`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(t) })
    if (!res.ok) throw new Error(`${t.query}: ${res.status} ${await res.text()}`)
  }
  console.log(`fixtures: ${TAGS.length} tag changes applied`)
} else {
  console.error('usage: bun test/fixtures.ts write <maildir> | tag <base-url>')
  process.exit(2)
}
