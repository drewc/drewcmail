import type { DraftSummary, SavedDraft, CalendarInfo, GmailConflict, Activity, BridgeSettings, ProtonStatus, ProtonStep, Discovery, Draft, GmailAccount, ImapAccount, ImapInput, Identity, MailFilter, ReplyTemplate, ShowResult, SyncState, ThreadSummary } from './types.ts'

export class ApiError extends Error {}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({ error: res.statusText }))
  if (!res.ok) throw new ApiError(data?.error ?? res.statusText)
  return data as T
}

const qs = (params: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString()

const mid = (id: string) => encodeURIComponent(id)

export const api = {
  search: (q: string, offset = 0, limit = 50) => call<ThreadSummary[]>('GET', `/api/search?${qs({ q, offset, limit })}`),
  count: (queries: string[]) =>
    call<Record<string, number>>('GET', `/api/count?${new URLSearchParams(queries.map(q => ['q', q]))}`),
  tags: () => call<string[]>('GET', '/api/tags'),
  version: () => call<{ entry: string | null }>('GET', '/api/version'),
  identities: () => call<Identity[]>('GET', '/api/identities'),
  /** the address book: [name, address, score], the people we write to most first */
  drafts: () => call<DraftSummary[]>('GET', '/api/drafts'),
  draft: (id: string) => call<SavedDraft>('GET', `/api/drafts/${encodeURIComponent(id)}`),
  draftSave: (d: Omit<SavedDraft, 'updated'>) => call<{ id: string; updated: number }>('PUT', `/api/drafts/${encodeURIComponent(d.id)}`, d),
  draftOpen: (id: string, open: boolean, minimised = false) => call<{ ok: true }>('POST', `/api/drafts/${encodeURIComponent(id)}/open`, { open, minimised }),
  draftDelete: (id: string) => call<{ ok: true }>('DELETE', `/api/drafts/${encodeURIComponent(id)}`),
  contacts: () => call<[string, string, number][]>('GET', '/api/contacts'),
  /** who we usually write to along with these addresses (Gmail's "Add: …") */
  contactsTogether: (addresses: string[]) => call<[string, string, number][]>('GET', `/api/contacts/together?${new URLSearchParams(addresses.map(a => ['a', a]))}`),
  identitiesSave: (identities: Identity[]) => call<Identity[]>('POST', '/api/identities', { identities }),
  thread: (id: string) => call<ShowResult>('GET', `/api/thread/${id}`),
  reply: (id: string, to: 'all' | 'sender' = 'all') => call<ReplyTemplate>('GET', `/api/message/${mid(id)}/reply?to=${to}`),
  /** `undo`: a token for /api/undo, which reverses exactly the messages this changed (none: nothing changed) */
  tag: (query: string, add: string[] = [], remove: string[] = []) =>
    call<{ ok: true; undo?: string; changed: number }>('POST', '/api/tag', { query, add, remove }),
  undo: (token: string) => call<{ ok: true; restored: number }>('POST', '/api/undo', { token }),
  send: (draft: Omit<Draft, 'quote' | 'parts' | 'remoteImages'> & { from: string; attachments?: { filename: string; contentType: string; content: string; cid?: string }[]; icalEvent?: { method: string; content: string }; parts?: { message: string; part: number; cid?: string }[] }) =>
    call<{ messageId: string }>('POST', '/api/send', draft),
  syncState: () => call<SyncState>('GET', '/api/sync'),
  activity: () => call<{ activity: Activity[]; sync: SyncState; conflicts?: number }>('GET', '/api/activity'),
  calendars: () => call<CalendarInfo[]>('GET', '/api/calendars'),
  calendarSave: (c: { id?: string; name: string; color?: string; url?: string }) => call<CalendarInfo>('POST', '/api/calendars', c),
  calendarRemove: (id: string) => call<{ ok: true }>('DELETE', `/api/calendars/${encodeURIComponent(id)}`),
  calendarRefresh: (id: string) => call<{ ok: true }>('POST', `/api/calendars/${encodeURIComponent(id)}/refresh`, {}),
  calendarEvents: (id: string) => call<{ name: string; etag: string; ics: string }[]>('GET', `/api/calendars/${encodeURIComponent(id)}/events`),
  eventPut: (id: string, name: string, ics: string, ifMatch?: string) =>
    call<{ name: string; etag: string }>('PUT', `/api/calendars/${encodeURIComponent(id)}/events/${encodeURIComponent(name)}`, { ics, ifMatch }),
  eventDelete: (id: string, name: string) => call<{ ok: true }>('DELETE', `/api/calendars/${encodeURIComponent(id)}/events/${encodeURIComponent(name)}`),
  gmailConflicts: () => call<GmailConflict[]>('GET', '/api/gmail/conflicts'),
  gmailResolve: (email: string, gids: string[], keep: 'here' | 'gmail') => call<{ resolved: number }>('POST', '/api/gmail/conflicts', { email, gids, keep }),
  sync: () => call<SyncState>('POST', '/api/sync', {}),
  gmailAccounts: () => call<GmailAccount[]>('GET', '/api/gmail'),
  gmailStart: (email: string, redirect: string, client?: string) => call<{ url: string }>('POST', '/api/gmail/start', { email, redirect, client }),
  gmailFinish: (url: string) => call<{ email: string }>('POST', '/api/gmail/finish', { url }),
  gmailDisconnect: (email: string) => call<{ ok: true }>('DELETE', `/api/gmail/${encodeURIComponent(email)}`),
  imapAccounts: () => call<ImapAccount[]>('GET', '/api/imap'),
  imapDiscover: (email: string) => call<Discovery>('GET', `/api/imap/discover?${qs({ email })}`),
  imapSave: (account: ImapInput) => call<ImapAccount>('POST', '/api/imap', account),
  imapRemove: (id: string) => call<{ ok: true }>('DELETE', `/api/imap/${encodeURIComponent(id)}`),
  proton: () => call<ProtonStatus>('GET', '/api/proton'),
  protonEnable: (enabled: boolean) => call<ProtonStatus>('POST', '/api/proton/enabled', { enabled }),
  protonLogin: (body: { username?: string; password?: string; code?: string; mailboxPassword?: string; verified?: boolean; abort?: boolean }) =>
    call<ProtonStep>('POST', '/api/proton/login', body),
  protonSettings: (s: BridgeSettings) => call<BridgeSettings>('POST', '/api/proton/settings', s),
  protonSplit: (id: string, active: boolean) => call<ProtonStatus>('POST', `/api/proton/users/${encodeURIComponent(id)}/split`, { active }),
  protonRemove: (id: string) => call<{ ok: true }>('DELETE', `/api/proton/users/${encodeURIComponent(id)}`),
  filters: () => call<MailFilter[]>('GET', '/api/filters'),
  filterSave: (filter: Omit<MailFilter, 'id'> & { id?: string }, apply: boolean) =>
    call<{ filter: MailFilter; applied?: number; undo?: string }>('POST', '/api/filters', { filter, apply }),
  filterApply: (filter: Omit<MailFilter, 'id'>) => call<{ applied: number; undo?: string }>('POST', '/api/filters/apply', { filter }),
  filterRemove: (id: string) => call<{ ok: true }>('DELETE', `/api/filters/${encodeURIComponent(id)}`),
  partUrl: (id: string, part: number, download = false) => `/api/message/${mid(id)}/part/${part}${download ? '?download' : ''}`,
  rawUrl: (id: string) => `/api/message/${mid(id)}/raw`,
  /** how this message's sender lets us unsubscribe (List-Unsubscribe): none of them = not a list */
  unsubscribeInfo: (id: string) => call<{ oneClick?: string; mailto?: string; url?: string }>('GET', `/api/message/${mid(id)}/unsubscribe`),
  unsubscribe: (id: string) => call<{ done: 'post'; host: string } | { done: 'mail'; to: string; from: string }>('POST', `/api/message/${mid(id)}/unsubscribe`, {}),
}

/** `id:"…"` for tagging one message */
export const idQuery = (id: string) => `id:"${id.replaceAll('"', '""')}"`
export const threadQuery = (id: string) => `thread:${id}`
