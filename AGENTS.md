# drewcmail (`@drewc/mail`)

A Gmail-style web mail client over **notmuch**, living in one **podman** container. **Lit 3 + TypeScript + Vite 8 +
Tailwind 4 + Font Awesome 7** in the browser; a small **Bun** server (`node:http`, no framework) that wraps the notmuch
CLI (and **afew** for filters) and talks to the outside world through **lieer** (Gmail API), **mbsync/msmtp** (IMAP/SMTP) and a built-in **Proton
Mail Bridge** (gRPC). Every account is added in the web app — no config file is edited or copied by hand. Also read
`packages/@spinal/shadow-css/AGENTS.md`; the user-facing story is in `README.md`.

## Direction

Where this is going (the user's call): **usable by anyone, in a browser** — notmuch as WebAssembly (the
`wasm-spike` branch) served as static files from anywhere (GitHub Pages; `origin` mirrors to GitHub), so no
podman. Consequences already: no threads/SharedArrayBuffer (static hosts cannot send COOP/COEP); **never change a
user's existing mailbox (Gmail labels, …) in a way they did not ask for without asking first** — conflicts are a
popup, not a silent winner; no OAuth client of our own for now (lieer's was deleted by Google: each user brings their own — see Rules).

And (2026-12-10): a **multi-user, multi-instance, mirrored cloud application** — any number of instances serve a
user, and the user's **master config is the leader** the instances follow; the user chooses where that master
config lives. Not built yet: today one instance, one user, config in `/config`.

**Deployment now** (2026-12-23): `https://mail.lan:8443` → Caddy on ekube (`tls internal`; LAN 10.42.0.0/23 and
NetBird 100.66.0.0/16 only; Basic auth `drewc`, the password in kp: `drewcmail/mail-lan-password`) → **`drewcmail.service`
on ekube**, a rootless Quadlet (`deploy/ekube/drewcmail.container`, user `drewc`, linger) on `127.0.0.1:5096`, running the
image `localhost/drewcmail` (the committed tree as built, not a bind-mounted source). Its data, the user's **real mail**:
`~/drewcmail/{mail,config}` on ekube. `drewcmail-backup.timer` (hourly, `deploy/ekube/drewcmail-backup.sh`) takes a
`notmuch dump` (`/config/notmuch-tags.dump.gz`) and rsyncs both to gimmy's `~/.local/share/drewcmail/mail` and
`~/.config/drewcmail` (`--delete`, with `--max-delete` as a guard); `BACKUP-OF-EKUBE` there marks it, and `bin/drewcmail-dev`
refuses to start on it (a second instance would sync the same Gmail/Proton accounts). Look and ship with
`bin/drewcmail-ekube status|activity|wait|logs|notmuch …|api PATH|deploy` — `deploy` = check + image + load on ekube +
wait for no lieer push/pull + restart. Until 2026-12-23 it was the dev pod on gimmy behind a NetBird socket proxy
(`deploy/drewcmail-proxy.*`, now disabled). `mail.lan` (router DNS → ekube) is where IMAP/SMTP will be served later.
**`mail.drewc.ca` is not public, by the owner's choice, until drewcmail has its own sign-in.** NetBird clients off the
LAN have no DNS for mail.lan. Router DNS and ekube's Caddyfile belong to the homelab project (`~/src/homelab`): changes
there go through it (homelab's AGENTS.md lists the service too).

## Commands

**pnpm is the package manager, Bun the runtime.** Bun is not installed system-wide: `package.json` pins it with
`devEngines.runtime` (bun 1.4.2, `onFail: download`, checksummed in `pnpm-lock.yaml`), so `pnpm install` puts it in
`node_modules/.bin` and the scripts use it. Keep that version equal to the image's (`oven/bun:1-slim`).

**`make`** wraps what is done day to day (`make help` lists it; the recipes are the documentation of each step):

| | |
|---|---|
| `make check` | `pnpm check` — **the only gate**; after every change |
| `make test` | unit tests (`bun test test/`: `*.test.ts` — the calendar model, unsubscribe's address guard) — after a change they cover |
| `make build` | `pnpm build` → `dist/` |
| `make dev` / `dev-logs` / `dev-stop` | the dev pod (`container/dev.sh`) in the background / its logs / remove it |
| `make dev-activity` | what the dev server runs now (`test/activity.ts`) — look **before saving anything under `server/`**: the dev server restarts on it, and a restart throws away a running lieer push or pull (they start over; a big one takes hours) |
| `make dev-wait-idle` | wait until the dev server runs no lieer push or pull |
| `make image` / `make run` | `pnpm podman:build` / `pnpm podman:run` (the live container, :8025) |
| `make push` | `git push origin main` with `SSH_AUTH_SOCK` defaulted to the user's agent socket |
| `make sandbox` = `make -C test up` | the throwaway test server — see Testing |
| `bin/drewcmail-test start\|stop\|restart\|build\|status\|logs\|sh\|seed EMAIL\|reset` | a persistent **test** instance (container `drewcmail-test`, :8030, `~/.local/share/drewcmail-test`, `~/.config/drewcmail-test`) running this tree, for a real test Gmail account; `seed` imports `test/fixtures.ts` into it through the Gmail API (`test/gmail-seed.ts`, with the app's saved refresh token) |
| `bin/drewcmail-ekube status\|activity\|wait\|logs\|notmuch\|api\|deploy` | the **live mail on ekube** (see Direction → Deployment): look, read, and `deploy` a new image (waits for no lieer push/pull before the restart) |
| `bin/drewcmail-dev start\|stop\|restart\|compile\|status\|logs\|wait` | the dev pod on gimmy (production mail until 2026-12-23; now refuses to start on the ekube backup in `~/.local/share/drewcmail`): `start` refuses if it runs (`dev.sh` would replace it mid-sync); `stop`/`restart` wait for no lieer push/pull (`--now` skips); `restart` recreates the pod (a restarted container keeps its old image); `compile` = `pnpm check` + image |

The pnpm scripts underneath:

| | |
|---|---|
| `pnpm install` | deps + Bun |
| `pnpm check` | `tsc` for `src/`, `tsc -p server`, `tsc -p test` |
| `pnpm build` | `tsc && bun --bun vite build` → `dist/` |
| `pnpm dev` | Vite under Bun on http://localhost:5173 (localhost, not 127.0.0.1), `/api` proxied to `MAIL_API` (default `http://127.0.0.1:8025`, i.e. the container) |
| `pnpm server` | `bun server/index.ts` — needs `notmuch` etc. on the host, so normally use the container |
| `pnpm podman:build` / `pnpm podman:run` | image `localhost/drewcmail` (`--format docker` for the HEALTHCHECK) / `container/run.sh` |
| `pnpm podman:dev` | `container/dev.sh`: pod `drewcmail-dev` with the source bind-mounted — Vite on :5174 (not 5173: a host `pnpm dev` can run too; page reload on `src/`), server on :8026 restarted on `server/` changes; `dev.sh logs` / `dev.sh stop`; own data dirs (`*-dev`) |

- **`pnpm add -D bun` is wrong** in pnpm 12: it records Bun as the *package manager* (`devEngines.packageManager`) and
  pnpm then refuses to run. Bun is added as `bun@runtime:<version>`.
- pnpm 12 fails installs on unreviewed build scripts: `pnpm-workspace.yaml` → `allowBuilds` (`protobufjs: false`).
- `.spinal/` (the shadow-css lift cache) is generated but **committed**; a fresh clone without it needs two builds
  for icons. `dist/` is not committed (the image builds it).

## Layout

```
server/                         Bun, TypeScript run directly; imports use .ts extensions (erasableSyntaxOnly)
  index.ts      HTTP: route table (route('GET', '/api/x/:id', h)), JSON helpers, static dist/ with SPA fallback,
                optional Basic auth (MAIL_USER/MAIL_PASSWORD), startup `notmuch new`, SYNC_INTERVAL timer, proton.boot()
  exec.ts       exec(bin, args, input?, {timeout, env, onStdout}) — spawn with an argv, never a shell; ExecError {code, stderr}
  notmuch.ts    the notmuch CLI: search/count (countMany = `count --batch`)/tags/show/reply/tag/insert/new (--format-version=5, queries after `--`),
                tagUndoable() (records which message ids gained/lost each tag → an undo token, in memory: last 30, 1 h) / undo(),
                idQuery()/threadQuery(), config get/set (file AND --database), identities()/setIdentities()/addIdentity() (/config/identities.json, mirrored into user.*),
                ignore(pattern), prepareForLieer(), tagNew(rules), BadRequest (→ HTTP 400)
  mail.ts       exclusive(what, fn, {urgent}): one job at a time (lieer, mbsync and notmuch must not overlap); urgent
                jobs (fetching mail) go ahead of waiting non-urgent ones (pushes). sync() (urgent): gmail.pullAll →
                imap.syncAll(proton.skipReason) → notmuch new → tagNew(imap.newMailRules()) → filters.runNew() (afew) →
                doneNew() (−new), then queues a push; schedulePush() (tags → Gmail after 5 s; one waiting push at a
                time; gmail.pushAll stops between accounts when a fetch is waiting); send(): nodemailer streamTransport composes, then the From
                address picks gmail.send / imap.send; withoutBcc()
  activity.ts   what is running now: begin(what, {waiting}) → {set(detail), end()}, track(what, fn); GET /api/activity.
                exclusive(what, fn) shows queued work as waiting; gmail/imap/notmuch/afew steps and Bridge syncs are tracked
  calendar.ts   calendars: a store of .ics files, one event (+ its overrides) per file ("vdir"), in /mail/.calendars/<id>/
                with calendar.json {name, color, url?}; a calendar with `url` is a read-only subscription (an ICS feed),
                split per UID and fetched again on every sync (refreshAll). The server only stores: the browser parses
                and expands (src/calendar/). /api/calendars…, PUT/DELETE /api/calendars/:id/events/:name (ifMatch → 409)
  filters.ts    filters (query → add/remove tags): /config/filters.json → generated /config/afew/config
                ([Filter.N] sections); runNew() = `afew --tag --new` with XDG_CONFIG_HOME=/config; save(apply)
                also `notmuch tag`s the mail matching now
  gmail.ts      pullAll() / pushAll(yieldTo); lieer accounts in /mail/gmail/<address>/: our own OAuth (PKCE, loopback redirect to the SPA) writes
                .credentials.gmailieer.json; `gmi init --no-auth`, `gmi set --local-trash-tag deleted --ignore-tags-local new`,
                `gmi pull|push|send -t` (each step for all accounts: a first download can take hours); run with
                --no-progress (not --quiet): lieerProgress() turns `phase (N) ...` + a dot per 10 items into activity detail
                ("receiving metadata: 14,320 of 209,444 (7%)") and logs the lines; lieerError() turns tracebacks into one line
  imap.ts       IMAP/SMTP accounts: /config/accounts.json + /config/passwords/<id>.{imap,smtp} (0600) → generated
                /config/mbsyncrc + /config/msmtprc (rewritten every sync); test() = `mbsync --list` in a temp config +
                nodemailer verify(); save() (HTTP) vs saveAccount() (internal, may set proton/ca); discover() =
                autoconfig → ISPDB → ISPDB via MX → guess, HINTS for app passwords; newMailRules() (folder → tags; protonRules() for Bridge's Folders/ and Labels/); explain()
  drafts.ts     drafts: a compose window's state as JSON, one file each in /config/drafts/<uuid>.json (0600, written then
                renamed); only drewcmail reads them — the accounts' own drafts are tag:draft. /api/drafts (summaries),
                GET/PUT/DELETE /api/drafts/:id, POST /api/drafts/:id/open {open, minimised}. Last write wins
  contacts.ts   the address book for To/Cc/Bcc: `notmuch address` over our sent mail (×10, the last 6 months ×20 more) and
                senders of the last 2 years (×1, capped) minus ours/no-reply → [name, address, score], built in the background
                (seconds on a big mailbox), kept 30 min, stale after a send; GET /api/contacts (the whole list: the browser
                matches). together() = Gmail's "Add: …": the other recipients of our sent mail to these addresses, seen ≥ 2 times;
                GET /api/contacts/together?a=…
  unsubscribe.ts  List-Unsubscribe (RFC 2369), read from the message file's headers: info() → {oneClick?, mailto?, url?};
                unsubscribe() = RFC 8058 one-click POST from the server (https only, public addresses only — checkPublic(),
                no redirects, no cookies), else a mail to the mailto: from the address the message came to; a web page
                only is opened by the browser. GET/POST /api/message/:id/unsubscribe
  proton.ts     Proton Mail Bridge: keychain (`pass` + a passphrase-less GPG key), spawn `bridge --grpc --no-window
                --parent-pid`, gRPC client (@grpc/grpc-js, proto-loader on proton/bridge.proto), event stream, login
                steps, reconcile() users → IMAP accounts on 127.0.0.1 trusting the exported cert, settings, split mode
  proton/bridge.proto           copied from proton-bridge (GPL-3.0) at the pinned BRIDGE_VERSION — refresh it with the version
src/
  main.ts       imports virtual:spinal-lift.css (document-side fonts/@property) and <mail-app>
  api.ts        typed fetch wrappers for every /api route; types.ts = notmuch JSON + API types
  body.ts       choosing parts (leaves(), attachments(), cidMap(), calendarPart()), plainText()/htmlToText(), prepareHtml() (sanitise +
                cid: + remote-image blocking + CSP for the iframe), sanitizeHtml(); outgoing: originalHtml() (a message as HTML to
                quote, cid: images → part URLs + PartRefs), replyQuote()/forwardBlock() (Gmail's gmail_quote markup),
                outgoingHtml() (part URLs back to cid:, data: images → new inline parts), mailText() (the text/plain alternative)
  editor/main.ts  editor.html's script: Squire on #editor, window.mailEditor (EditorApi) for <mail-rich-editor>; <style>s of
                quoted mail go to <head> and back out in getHTML()
  ical.ts       iCalendar invitations: parse() (unfold, params, BEGIN/END), invite() → the event (times via Intl for IANA TZIDs,
                else the calendar's VTIMEZONE onsets — Outlook's "Pacific Standard Time"), describeRule(), reply() (iTIP METHOD:REPLY),
                googleCalendarUrl()
  calendar/     model.ts: ical.js (Mozilla's, MPL-2.0) — occurrences(comp, from, to) (recurrences, RECURRENCE-ID, EXDATE;
                a TZID without a VTIMEZONE — Google's IANA names — through Intl, expanded in wall-clock time), buildEvent()
                (writes TZID + a VTIMEZONE generated from Intl: Outlook needs one), asMethod() (REQUEST/CANCEL),
                setPartstat(); DOM-free (bun tests it). store.ts: every calendar's files, parsed once; `changed`; hidden
                calendars per viewer. itip.ts: sendItip() — invitations, updates, cancellations by mail (iMIP)
  format.ts     dates, displayName(), HIDDEN_TAGS (state tags not shown as labels), humanSize()
  components/
    base.ts         BaseElement: adopts tailwind.css + Font Awesome (?inline) into every shadow root, data-theme from
                    prefers-color-scheme, emit(name, detail) = bubbling + composed CustomEvent; fa(icon, style)
    tailwind.css    `@custom-variant dark (:host([data-theme=dark]) &)` — `dark:` works per host
    app.ts          <mail-app>: hash state (#q=<query>&t=<thread>), search results, keyboard shortcuts, drafts,
                    toasts, sync button, OAuth return (?state&code → /api/gmail/finish), opens <mail-accounts>;
                    spinner: polls /api/activity (5 s, 1.5 s while open), spins while anything runs; click = fetch
                    mail when idle, else a popover of what is running, newest first (step, lieer progress, elapsed, waiting) + last sync;
                    new-version modal: its entry chunk (import.meta.url, hashed) ≠ /api/version's → Reload / Not now
                    (checked on focus/visibility and every 5 min; not under Vite dev)
                    Below md the sidebar is a drawer: ☰ in the header (badge: the inbox's unread count, from the sidebar's
                    `inbox-unread` event); a pick, the backdrop, ✕ or Escape closes it
    sidebar.ts      folders (saved queries), tags ("receipts (3)", bold while unread), unread counts — all in one
                    /api/count request (server: one `notmuch count --batch`), Accounts. A tag's right-click menu: mark all
                    read, unread only, archive all in inbox, rename (to an existing tag = merge), remove label — through
                    /api/tag, with a confirm over 50 threads. In Gmail a renamed/removed label stays, empty: lieer never
                    deletes labels
    thread-list.ts  results, quick actions, right-click menu (Delete all from <sender> = once, not a filter: the newest
                    sender that is not ours, confirmed with the count; Report spam ⇄ Not spam = +inbox −spam; Labels… = a panel of
                    ticks for every non-state tag, filter/create, Apply = one `notmuch tag` of the difference;
                    … → "Filter messages like this" = `filters {thread}`); thread-view.ts: a thread, marks read; message.ts: one message
                    (headers, text with folded quotes, HTML in a sandboxed iframe, attachments, reply/forward, tags; a ⋮ menu by
                    the date: reply, reply all, forward, add tag — tags are comma-separated, spaces allowed; Unsubscribe by the sender,
                    like Gmail's, when the message has List-Unsubscribe: confirm → one-click / mail, the page as fallback)
    invite.ts       <mail-invite> (with the calendar: Add to calendar / In <calendar> / Update <calendar> for a newer SEQUENCE /
                    Remove for a CANCEL; Yes/Maybe/No also set our copy's PARTSTAT, or add it; a guest's REPLY updates their
                    PARTSTAT in our copy; clashes with other events), the card above a message with text/calendar or an .ics: date tile, time (and the organizer's own
                    zone's), repeat rule, location + Join (Meet/Teams/Zoom link), guests and their answers; Yes/Maybe/No mails a
                    REPLY to the organizer (api.send icalEvent → nodemailer's text/calendar;method=REPLY + invite.ics); our answer =
                    a later REPLY of ours in the thread, else our PARTSTAT; REPLY mail → one line, CANCEL → struck out
    attachments-hover.ts  <mail-attachments-hover>: a paperclip (thread list: `.thread`, loads and caches the thread;
                    collapsed message: `.message`) whose hover/focus/click shows each attachment as a download
                    (fixed to the window; clicks stay out of the row). Text parts have no content-length: sized from content
    calendar.ts     <mail-calendar>: day/week/month (#cal=week&d=2026-10-05), event details (join, guests, Yes/Maybe/No →
                    REPLY + our PARTSTAT), click a free time for a new event, calendars menu (show/hide, new, subscribe
                    to a feed — Google secret address, Outlook published ICS, Proton share link)
    event-editor.ts <mail-event-editor>: title, times, all-day, repeat, place, notes, guests (→ iMIP REQUEST from an identity;
                    an update raises SEQUENCE; guests taken off get a CANCEL; delete → CANCEL), calendar
    conflicts.ts    <mail-conflicts>: the popup for Gmail conflicts (changed here and in Gmail between syncs): both label
                    sets, differences highlighted; keep drewcmail's / Gmail's per message or for all; Later = until the count changes
    address-input.ts  <mail-address-input>: To/Cc/Bcc as chips (name, + "(local@)" when two contacts share it; red when not an
                    address; ✕/Backspace removes, double-click edits) with suggestions from /api/contacts as you type (every word
                    of the typed text must start a word of the name or address; the start of either ranks ×4). `value` stays the
                    text "A <a@x>, b@y" (format.ts splitAddresses() splits it outside quotes); emits `value`
    drafts.ts       <mail-drafts>: the Drafts folder (#drafts): saved drafts newest first, click → `open-draft {id}`, bin deletes;
                    a link to tag:draft (the accounts' own)
    compose.ts      docked compose windows (From = notmuch identities); saved as a draft 1.5 s after a change (Lit updated() on
                    its fields + the editor's change), at once on minimise/✕ — nothing until something changes, never an empty one;
                    ✕ = save and close, the bin = discard (deletes), sending deletes; `<mail-app>` reopens drafts that were open
                    (minimised) on load and raises an open one instead of opening it twice; recipients in <mail-address-input>s and an "Add: …" row, attachments as base64; body = <mail-rich-editor>, sent as
                    html + mailText() alternative. Like Gmail: a reply's quote (the original's HTML as it was) is folded behind ⋯
                    and sent anyway; ⋯ puts it in the body. A forward has the original in the body and its attachments as chips.
                    The original's parts go as `parts` refs ({message, part, cid}) — the server attaches them from notmuch;
                    inline images only while the HTML still refers to them. Minimising hides (keeps the editor)
    rich-editor.ts  <mail-rich-editor>: toolbar + <iframe src="/editor.html"> running Squire (squire-rte)
    accounts.ts     the Accounts dialog: Gmail (OAuth; off localhost Google cannot come back, so a numbered "Finish signing in"
                    panel under that account — or under Add Gmail — says what to copy and takes the pasted address; its errors show there),
                    <mail-proton>, IMAP list + <mail-imap-form>
    filters.ts      the Filters dialog: list, and a form (From/To/Subject/words → query, live count, actions
                    ⇄ add/remove tags, apply to existing); with `thread` it opens on a filter prefilled from it
    imap-form.ts    add/edit an IMAP/SMTP account: name/email/password → discover → review → check and save
    identities.ts   Send as: every From address with its name, the default, add an alias, remove
    proton.ts       Bridge on/off, sign-in steps, users (progress, split mode, remove), ports/security
Makefile        the everyday commands (above); test/Makefile the sandbox
deploy/         ekube/: drewcmail.container (the live Quadlet), drewcmail-backup.{sh,service,timer} (→ gimmy); drewcmail-proxy.* (retired:
                gimmy's NetBird address → the dev pod, for ekube's Caddy until 2026-12-23)
test/           the sandbox (see Testing): Makefile, fixtures.ts (synthetic .eml + their tags), cdp.ts (drive a headless
                Chromium: go/ev/click/press/shot), cdp/*.js (scripts for it), activity.ts (GET /api/activity, --wait),
                fake-gmi (a lieer stand-in that logs and sleeps); .sandbox/ (git-ignored) holds its data and screenshots
container/      entrypoint.sh (writes notmuch-config on first run, exec bun — or its arguments), run.sh (podman run, keep-id),
                gmi (lieer with a fresh connection for pushing, the conflict handling — see Rules — and `send` tolerating a parent with an empty Subject: notmuch2's header() raises LookupError for it),
                drewcmail.container (Quadlet), dev.sh (the dev pod: source at /app, entrypoint.sh mounted over the image's),
                dev-server.ts (restarts the server on server/ changes: fs.watch on the directory, SIGTERM, start —
                not `bun --watch`, which loses rename-saved files)
Containerfile   stages: bridge (golang, `make build-nogui`) → pnpm (oven/bun + `bun add -g pnpm@12`) → build → prod → runtime (oven/bun:1-slim + notmuch lieer afew isync msmtp tini libsecret libfido2 pass gnupg)
```

## Undo

Every tag change from the UI goes through `/api/tag`, which answers `{changed, undo?}`; a filter's apply answers
`undo` too. `/api/undo {token}` reverses exactly the messages that changed — never the query again (undoing
"mark all read" on a label must not mark unread what was read before). The ids come from `search --output=messages
--exclude=false` (`notmuch tag` ignores search.exclude_tags). Components put the token in their toast
(`toast {text, undo}`); `<mail-app>` shows Undo for 10 s and keeps the last token for the `z` key.
`format.ts tagChangeText(add, remove)` words a change ("Archived", "Moved to Trash").

## Events (components → `<mail-app>`)

All via `this.emit()` (bubbles, composed — they cross shadow roots): `search {q}`, `open-thread {id|null}`,
`compose {Draft}`, `changed` (tags changed: re-run the search, reload the thread, refresh the sidebar), `toast {text, undo?}`,
`sync`, `open-draft {id}` (a saved draft into a compose window), `accounts` (open the dialog), `filters {thread?}` (open the filters dialog, on a new filter from that thread), `sync-started` (an account was added: poll /api/sync until done), `identities-changed` (reload the From addresses). Dialog-local:
`close`, `saved`, `cancel`, `use-gmail {email}`, `use-proton`.

## Data and tags

- `/mail` = notmuch `database.path`: `gmail/<address>/` (lieer repos), `imap/<id>/` (one Maildir folder per IMAP
  folder; Proton accounts too), `.proton-bridge/` (Bridge's cache — in `new.ignore`), `.notmuch/`.
- `/config`: `notmuch-config`, `accounts.json`, `passwords/`, `filters.json`, `drafts/`, generated `afew/config`, generated `mbsyncrc`/`msmtprc`, `proton/`
  (`settings.json` {enabled}, `gnupg/`, `password-store/`, `config/` = Bridge's XDG config, `tls/cert.pem`).
- **`new.tags=new`** (lieer puts new.tags on everything it pulls). After each `notmuch new`, `tagNew()`: IMAP rules by
  folder (INBOX → inbox, Sent → sent −unread, Trash → deleted, Junk/Spam → spam, Drafts → draft; Proton: Folders/<name> and Labels/<name> → <name>, Starred → flagged — one way, a tag does not move Proton mail), anything not under
  `gmail/` or `imap/` → inbox + unread; then the user's filters (afew, on `tag:new`), then `doneNew()` −new everywhere. Read/unread and flagged come from maildir flags
  (`maildir.synchronize_flags`). `notmuch insert` of a sent copy removes `new` itself.
- `/mail/.calendars` (in `new.ignore`): the calendars — see server/calendar.ts. Compatibility with every provider is
  through standards: invitations by mail (iMIP: Google, Outlook, Proton, Apple, Fastmail all read and send them) and
  ICS feeds (read-only; Proton has no calendar API at all). Two-way provider sync (CalDAV, Google Calendar API,
  Microsoft Graph) is not built: it needs sign-ins, and must ask before changing anything upstream.
- UI tag vocabulary = Gmail's through lieer: `inbox`, `unread`, `flagged` (starred), `spam`, `deleted` (trash),
  `sent`, `attachment`, `replied`. `search.exclude_tags=deleted;spam`.
- Identities (From choices) = `/config/identities.json`, `[{email, name}]`, the first the default — each address has its own
  name (notmuch has one `user.name`). Until it exists they come from `user.*` (a template's "Your Name" reads as no name).
  `setIdentities()` mirrors them into `user.primary_email`/`other_email`/`name` (for `notmuch reply`, lieer). Every account
  added calls `addIdentity()`. Compose swaps a reply's From (notmuch's `user.name`) for that address's own name.
  Edited in Accounts → Send as (`<mail-identities>`, emits `identities-changed`).

## Rules learned the hard way

- **Never go through a shell**: `exec()` with an argv; user queries always after `--`; tag names validated; thread ids
  `^[0-9a-f]{16}$`; message ids quoted with `idQuery()` (doubled `"`).
- **Bcc**: nodemailer's streamTransport *keeps* Bcc. msmtp gets `withoutBcc(raw)` + an explicit envelope; the Sent copy
  keeps it; `gmi send -t` needs it (Gmail strips it).
- **HTML mail** only in `<iframe sandbox="allow-same-origin allow-popups…">` (no allow-scripts) with a CSP meta and
  `prepareHtml()`; parts are served with notmuch's content type, `Content-Security-Policy: sandbox`, nosniff, and as
  downloads unless images. POSTs must be `application/json` (no cross-site forms).
- mbsync: the Near store directory must exist even for `--list`; `TLSType None` needs `AuthMechs LOGIN`; `Create Both`
  (so an inserted Sent folder reaches the server); `Expunge None`, `Remove None`. msmtp: plaintext needs `auth plain`.
  Test SMTP logins with nodemailer `verify()` — msmtp cannot log in without sending.
- Lit forms: update state from the *current* value (`this[kind] = {...this[kind], ...patch}`), not a render-time
  copy — autofill fires several inputs before a re-render. Don't name methods `remove` on elements.
- **afew** (3.0.1, Debian): config only at `$XDG_CONFIG_HOME/afew/config` (no option); it is Python's ConfigParser, so
  `%` → `%%` and one line per value; `tags` is `;`-separated (tags with `;` are refused). No filter sections = no
  filters (3.x has no default chain). It tags through the Python bindings, which do **not** sync maildir flags —
  `doneNew()` runs after it through the CLI, which does. Not a notmuch `post-new` hook: the folder rules run after
  `notmuch new` returns, and filters must come after them.
- **lieer pushes**: a push looks up every changed message, then resolves the changes locally without a request
  (≈10 min for 200k); Google drops the idle keep-alive connection and the first push batch dies with BrokenPipe —
  every time. `container/gmi` (on PATH before /usr/bin/gmi) empties httplib2's pool before push_changes(); the
  requests carry the client's http, so it is emptied in place. lieer saves its push point (`lastmod`) only when
  every change went through — a change made in Gmail meanwhile means a full re-review next time (`--force` pushes
  over it). A full pull sets `lastmod`; a partial pull does not. **Pull before push**: a partial pull rewrites
  only messages changed in Gmail, and for those Gmail wins either way (push skips them: "remote has changed, will not
  update", and then saves no `lastmod`) — so pulling first loses nothing, gets new mail in without waiting on pushes,
  and the push right after meets few such skips. Never `gmi push --limit`: it saves `lastmod` for the whole range.
  **lieer's own push looks like a remote change**: it moves the messages' Gmail history, so a second push before
  the next pull refuses them ("remote has changed") — and that pull then copies Gmail's labels over them, silently
  reverting the local change (label, then mark read → the read mark comes back). Seen on the test account; it
  happens in real use. `container/gmi` fixes it (tried first on the test instance with `TEST_GMI`; deployed to the
  dev pod 2026-10-01) **without overwriting either side silently**: a push remembers the labels Gmail returns for
  each message it modifies (`ours` — modify replies carry labels, not a history id); a refused message whose Gmail
  labels still equal `ours` was changed only by us → pushed; a pull skips messages with unpushed local changes; a
  message changed here *and* in Gmail is a **conflict** — neither pushed nor pulled until the user chooses in the
  app (`<mail-conflicts>`, from `conflicts` in /api/activity; `POST /api/gmail/conflicts` → `resolve` → the next
  push forces ours / the next pull takes Gmail's). State: `.drewcmail-sync.json` per repository (read only after
  lieer's setup has changed into it — `gmi pull -C`). Its decisions are logged as `drewcmail: …`. A notmuch writer during a long push can break its
  read snapshot (XapianError) — keep the database quiet for big pushes.
  The dev pod and the test instance bind-mount `container/gmi` **as a file**: replace it in place (`cp`, which keeps
  the inode), never by rename (`mv`, or an editor that saves to a new file) — the container would keep the old inode.
  And only while no lieer push or pull runs (`make dev-wait-idle`).
- **The editor is Squire in its own page** (`editor.html`, a second Vite entry — `build.rolldownOptions.input`). Squire
  uses the global window/document (`window.getSelection()`), so it cannot work in a shadow root or drive another frame;
  the frame also keeps quoted mail's CSS off the app. Its CSP (`script-src 'self'`, `img-src 'self' data: blob:`) is the
  guard for quoted HTML: nothing inline runs, remote images are not fetched (they are still sent). main.ts adds that CSP
  meta itself before any content arrives, with `https: http:` for images/styles/fonts when the frame is `?remote`:
  "Show them" in compose reloads the frame so, carrying the body over (a meta CSP can only tighten once there); a
  reply/forward of a message whose images were shown starts that way (`Draft.remoteImages`). `no-referrer`. Keys inside the frame
  don't reach the app: Ctrl+Enter/Escape are forwarded as `submit`/`escape`. Quill was tried first and dropped: its
  model flattens tables, styles and layout, so forwards lost the original.
- Invitations: the ORGANIZER gets the REPLY; its ATTENDEE must be the address that was invited (matched against the
  identities, else ours among To/Cc/Delivered-To). Keep UID/SEQUENCE/RECURRENCE-ID/DTSTART and the VTIMEZONEs used.
- `search.exclude_tags` (deleted, spam) apply to `notmuch show` too: a thread whose every message is excluded matches
  nothing and opens empty. `showThread()` passes `--exclude=false`; lists keep the exclusion (an explicit `tag:spam`
  overrides it). Shows by `id:` (parts, raw, reply) are not affected.
- Shell heredocs that write config (`entrypoint.sh`): no backticks in the text — they run.
- **Proton/gRPC**: the `bytes` password fields hold base64 *text* — send `Buffer.from(base64String)`, not the string
  (protobufjs would decode it). The gRPC/IMAP cert is for IP 127.0.0.1: name the channel `localhost` and check the cert
  against 127.0.0.1 in `checkServerIdentity` (IP server names are deprecated). Call `GuiReady` before anything; one
  event stream only. Auto-update off, All Mail hidden (duplicates). Security-key-only accounts cannot log in.
- **Proton Bridge can renumber folders** (UIDVALIDITY) when it resyncs a user from scratch — after the 2026-11-19
  restart it did for three of six addresses, and mbsync then refuses those folders for good ("the server renumbered …").
  Never just delete `.mbsyncstate`/`.uidvalidity`: with `Sync All` mbsync would upload every local message back as
  a duplicate. Recovery (2026-12-10, owner OK): while idle (`make dev-wait-idle`), move the account's
  `/mail/imap/<id>` out of `/mail`, recreate it empty, `POST /api/sync` — mbsync downloads it all again and the same
  sync's `notmuch new` sees the new files before the old ones go, so tags (kept by Message-ID) survive. Only stale
  Drafts versions went. A dry run shows the state first: `mbsync -c /config/mbsyncrc --dry-run <id>`.
- **lieer's shared OAuth client is gone** (Google: "Error 401: deleted_client", found 2026-12-10; every token it
  issued was refused from ~Nov 25 — `invalid_grant`). Each user needs their own Desktop client, pasted under "Use my own
  Google OAuth client"; it is saved per account in `.credentials.gmailieer.json`, and signing in again with nothing pasted reuses it
  (`savedClient()`; before 2026-12-22 it fell back to the deleted client). Its consent screen must be **In
  production** (published), not Testing: in Testing, refresh tokens expire after 7 days.
- **Gmail OAuth**: Google only redirects to loopback for desktop clients, so the redirect is the SPA's own origin when
  it is localhost/127.0.0.1, otherwise the user pastes the final URL. lieer's shared client is the default;
  `GMAIL_CLIENT_ID/SECRET` or a pasted client JSON override it.

## Testing

How and why: [test/README.md](test/README.md). In short — no test suite: `make check`, then the change end to end in the **sandbox** (`test/Makefile`, `make -C test help`) —
the image (`make image`) running *this working tree* (server from `server/`, SPA from `dist/`, which `up` builds) on
throwaway data in `.sandbox/`, at http://127.0.0.1:8098. **Never try writes on the dev pod or the live container**:
their data may be real mail with Gmail connected, and a tag change there is pushed to Gmail. (It happened: a new
"apply filter once" endpoint tried on the dev pod, assumed to hold test data, tagged 912 real messages +deleted −inbox
and pushed them; stopping the push midway left Gmail half-updated until the next sync.) Before any write, look at
what that server's `/mail` actually holds.

| | |
|---|---|
| `make -C test up` | fresh data from `test/fixtures.ts`, server on :8098 (`SYNC_INTERVAL=0`). `FAKE_GMAIL=1`: two fake Gmail accounts whose `gmi` is `test/fake-gmi` (logs, sleeps) — `make -C test gmi-log` |
| `make -C test greenmail` | `up` on a podman network with GreenMail (IMAP 3143, SMTP 3025, no TLS; users me@example.com/secret, rhonda@corp.example/hunter2) and an IMAP account for me@example.com — sending works; `make -C test sent` prints what went out (MIME headers, `METHOD:`) |
| `make -C test restart` | the sandbox server does **not** restart on `server/` changes (the dev pod does) |
| `make -C test cdp SCRIPT=…` | starts headless Chromium (CDP 9333, own profile) and runs a `test/cdp.ts` script; `test/cdp/example.js` shows the API; screenshots in `.sandbox/shots` |
| `make -C test shot Q=…` | one screenshot of a search |
| `make -C test logs` / `sh` | the server's log / a shell in its container (notmuch, gmi, mbsync) |
| `make -C test down` | remove server, GreenMail, network, browser (the data stays until the next `up`) |

The fixtures (`test/fixtures.ts`): plain mail; a thread we started and Bob answered; a note to self; a newsletter
(`<style>`, table, cid image, PDF, onclick/javascript:/`<script>`, a remote pixel, List-Unsubscribe one-click to a
host that does not resolve); a digest whose List-Unsubscribe is a mailto: to rhonda@corp.example; invitations — Outlook-style
(Windows TZID + VTIMEZONE, Teams), Google-style (IANA, weekly, invite.ics), CANCEL, REPLY, an .ics-only all-day
PUBLISH, dated from today; spam; 3 mails from one spammer; 60 "bulk" (half read: over the 50 that asks first);
labels "Maxwell Claims" / "Maxwell%20Claims" (merge), "work", "old stuff". Add to it rather than writing .eml by hand.

**Test runs never touch the desktop keychain** (gimmy's Secret Service is KeePassXC: every reader gets an
Allow/unlock prompt the owner may not see when remote — 2026-12-14). Every Chromium the tests start gets
`--password-store=basic --use-mock-keychain` and a throwaway `--user-data-dir` under `.sandbox/` (test/Makefile);
keep it on any new launch. Secrets for tests come from env vars or mode-600 files, never `secret-tool`/libsecret.
**Machine secrets are in `kp`** (gimmy's homelab machine database, never prompts: `~/src/homelab/secrets/README.md`;
the desktop keychain, Passwords.kdbx, is the owner's own — 2026-12-15): `drewcmail/google-oauth-client` (the owner's
Google Desktop OAuth client JSON), `drewcmail/mail-lan-password` (mail.lan's Basic auth), `drewcmail/test-gmail-password` (the test Gmail account's; `bin/drewcmail-test
password`, run only by hand when the owner asks — no runner calls it). `kp get drewcmail <name>` to a pipe, never
shown; `<producer> | kp put drewcmail <name>` to store. Tests use test secrets only, never real ones from kp.
Proton Bridge's keychain is `pass` inside the container, not the desktop's.

To try `server/` changes while the dev pod must not restart (a long Gmail push running): work in a git worktree
(`git worktree add ../drewcmail-wt && cd ../drewcmail-wt && pnpm install`) — the dev pod watches only this checkout —
and run its sandbox on other ports: `make -C test up PORT=8097 CDP_PORT=9334` (names follow the port).

What to check, by area:

- **IMAP/SMTP**: `greenmail`; add more accounts at host `drewcmail-sandbox-8098-greenmail`, ports 3143/3025, security
  `none` (3993/3465 are TLS with a self-signed cert — good for the TLS error path).
- **Proton**: `POST /api/proton/enabled {enabled:true}` starts Bridge (keychain, gRPC, cert export); a made-up login
  must come back "Wrong username or password"; `POST /api/proton/settings` with SSL on other ports, then
  `openssl s_client -CAfile /config/proton/tls/cert.pem -verify_ip 127.0.0.1`. A real login (2FA, mailbox password,
  CAPTCHA, reconcile, split mode) needs a real paid account — not yet exercised.
- **Gmail**: `/api/gmail/start` → the consent URL; a fake `.credentials.gmailieer.json` makes `gmi sync` reach Google
  and fail with `invalid_grant` (proves the format). A real sign-in is not yet exercised.
- **The sync queue**: `up FAKE_GMAIL=1`; a tag change (push after 5 s), then `POST /api/sync` while it pushes: the
  fetch (pulls) goes next, the second account's push steps aside, one push round follows (`gmi-log`).
- **Filters**: in `greenmail`, `POST /api/filters` with `apply:true` tags what is there; mail sent after it and synced
  is tagged by afew; a `-unread` filter must show up as the `S` maildir flag.
- **Forward/reply**: forward the newsletter → the sent HTML keeps style and table, the image keeps its Content-ID, the
  PDF is attached, the active content is gone; reply without ⋯ → the quote and its image go; ⋯ and delete the table →
  the image part is dropped. The editor frame's log shows the pixel blocked by CSP.
- **Drafts**: compose, type → "Draft saved" after 1.5 s; reload → back minimised with recipients, body, attachments; ✕ →
  in Drafts (sidebar count), click → opens (again → no second window); bin → gone; in `greenmail` send → gone; a reply
  opened and ✕ untouched → no draft. (`window` event `drafts-changed` refreshes the sidebar count and the folder.)
- **Recipients**: compose, type `al` → three Alices (two named just "Alice": chips say "Alice (alice@)"); Enter →
  "Add: Carol Dan" (the sent "Team plan" fixtures); click one; Backspace, ✕, double-click; send → `sent` shows the To.
- **Unsubscribe**: in `greenmail`, the digest → Unsubscribe → `sent` shows the mail to rhonda@corp.example; the
  newsletter → "does not exist" and the offer of its page; a message without the header shows no link.
- **Invitations**: in `greenmail`, open each invite (card, times, guests); Yes → `sent` shows
  `text/calendar; method=REPLY` to the organizer; a pasted image goes as `multipart/related` with a Content-ID.
- **Undo**: right-click `bulk` → Mark all as read (its 30 unread), then Undo or `z` → exactly those 30 are unread
  again, the 30 read ones untouched; a second undo is refused. Over 50 threads asks first (Remove label on `bulk`: 60).
- **UI** (`cdp`): in CDP a shadow root hides its host — query each host's `shadowRoot` (cdp.ts's `$$`/`btn` do), not
  `'host descendant'`; `go()` reloads (a hash-only navigation does not); the cache is off, so a rebuild is what loads.
