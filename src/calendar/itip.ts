import type ICAL from 'ical.js'
import { api } from '../api.ts'
import { formatAddress } from '../format.ts'
import type { Identity } from '../types.ts'
import { asMethod, occurrences } from './model.ts'

/**
 * Invitations by email (iMIP, RFC 6047): what every calendar — Google, Outlook, Proton, Apple, Fastmail —
 * understands. A REQUEST invites (or updates: the same UID, a higher SEQUENCE), a CANCEL cancels; each with a
 * readable text part for mail programs that do not look at the calendar part.
 */

export function when(start: Date, end: Date, allDay: boolean) {
  const day: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }
  if (allDay) {
    const last = new Date(end.getTime() - 86400000)
    return last > start ? `${start.toLocaleDateString([], day)} – ${last.toLocaleDateString([], day)}` : start.toLocaleDateString([], day)
  }
  const t: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }
  const zone = start.toLocaleTimeString([], { timeZoneName: 'short' }).split(' ').pop()
  return start.toDateString() === end.toDateString()
    ? `${start.toLocaleDateString([], day)} · ${start.toLocaleTimeString([], t)} – ${end.toLocaleTimeString([], t)} ${zone}`
    : `${start.toLocaleString([], { ...day, ...t })} – ${end.toLocaleString([], { ...day, ...t })} ${zone}`
}

/** mail the event to `to` as an invitation (or update), or a cancellation */
export async function sendItip(cal: ICAL.Component, method: 'REQUEST' | 'CANCEL', from: Identity, to: string[], update = false) {
  if (!to.length) return
  const [o] = occurrences(cal, new Date(0), new Date(8640000000000000), '', '')
  const summary = o?.summary || 'an event'
  const lines = [
    method === 'CANCEL' ? `${from.name || from.email} has cancelled: ${summary}` : `${from.name || from.email} ${update ? 'has updated' : 'invites you to'}: ${summary}`,
    '',
    o ? `When: ${when(o.start, o.end, o.allDay)}${o.recurring ? ' (repeats)' : ''}` : '',
    o?.location ? `Where: ${o.location}` : '',
    o?.join ? `Join: ${o.join}` : '',
    o?.description ? `\n${o.description}` : '',
  ].filter(l => l !== '')
  await api.send({
    from: formatAddress(from), to: to.join(', '),
    subject: `${method === 'CANCEL' ? 'Cancelled' : update ? 'Updated invitation' : 'Invitation'}: ${summary}${o ? ` @ ${when(o.start, o.end, o.allDay)}` : ''}`,
    text: lines.join('\n') + '\n',
    icalEvent: { method, content: asMethod(cal, method) },
  })
}
