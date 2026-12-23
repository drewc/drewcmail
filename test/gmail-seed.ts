/**
 * Put the test fixtures (fixtures.ts) into a TEST Gmail account, for trying features on real Gmail
 * (bin/drewcmail-test seed EMAIL). Uses the sign-in the app saved for it — lieer's credentials file:
 * a refresh token and the OAuth client — and the Gmail API's messages.import (as if delivered: in the
 * inbox, unread; spam in Spam). Run it once: each run adds copies. Never point it at a real account.
 *
 *   bun test/gmail-seed.ts <path/to/.credentials.gmailieer.json> [--only <regexp on the fixture file name>]
 * The fixtures' "us" (me@example.com) becomes the account's own address, so invitations are to it.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const file = process.argv[2]
const onlyAt = process.argv.indexOf('--only')
const only = onlyAt > 0 ? new RegExp(process.argv[onlyAt + 1]) : null
if (!file) { console.error('usage: bun test/gmail-seed.ts <.credentials.gmailieer.json>'); process.exit(2) }
const creds = JSON.parse(readFileSync(file, 'utf8')) as { refresh_token: string; client_id: string; client_secret: string; token_uri: string }

const res = await fetch(creds.token_uri, {
  method: 'POST',
  body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: creds.refresh_token, client_id: creds.client_id, client_secret: creds.client_secret }),
})
const { access_token, error_description } = await res.json() as { access_token?: string; error_description?: string }
if (!access_token) { console.error(`Google refused the saved sign-in: ${error_description}`); process.exit(1) }

const gmail = (p: string, init?: RequestInit) =>
  fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${p}`, { ...init, headers: { authorization: `Bearer ${access_token}`, 'content-type': 'application/json' } })

const profile = await (await gmail('profile')).json() as { emailAddress: string; messagesTotal: number }
console.log(`seeding ${profile.emailAddress} (${profile.messagesTotal} messages there now)`)

const dir = mkdtempSync(path.join(tmpdir(), 'drewcmail-seed-'))
try {
  const fixtures = path.join(import.meta.dir, 'fixtures.ts')
  const out = Bun.spawnSync([process.execPath, fixtures, 'write', dir], { stderr: 'inherit' })
  if (out.exitCode) throw new Error('fixtures failed')
  const files = readdirSync(path.join(dir, 'new')).sort().filter(f => !only || only.test(f))
  let n = 0
  for (const f of files) {
    // us: the fixtures' me@example.com is this account (in headers and in quoted-printable calendar parts alike)
    const raw = Buffer.from(readFileSync(path.join(dir, 'new', f), 'latin1').replaceAll('me@example.com', profile.emailAddress), 'latin1').toString('base64url')
    const labelIds = /spam/.test(f) && !/deal/.test(f) ? ['SPAM', 'UNREAD'] : ['INBOX', 'UNREAD']
    const r = await gmail('messages/import?internalDateSource=dateHeader&neverMarkSpam=true', { method: 'POST', body: JSON.stringify({ raw, labelIds }) })
    if (!r.ok) throw new Error(`${f}: ${r.status} ${await r.text()}`)
    if (++n % 20 === 0) console.log(`  ${n} of ${files.length}`)
  }
  console.log(`imported ${n} messages — fetch mail in the test instance (the ⟳ button) to see them`)
} finally { rmSync(dir, { recursive: true, force: true }) }
