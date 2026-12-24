@AGENTS.md

## Claude Code notes

AGENTS.md (imported above) is the project guide — keep it the single source: update it, not this file, when the
code changes (layout, events, data/tags, rules learned the hard way, testing). This file only adds what is
specific to working here with Claude Code.

- Testing is described in test/README.md. Use the Makefiles (AGENTS.md → Commands, Testing): `make check` after every change; `make -C test …` for anything
  that writes — tags, sends, syncs. **The live mail runs on ekube** since 2026-12-23 (`drewcmail.service`, data
  `~/drewcmail` there; AGENTS.md → Direction → Deployment): the user's **real mail** with Gmail connected (any tag change
  is pushed 5 s later; see AGENTS.md → Testing for the time it went wrong). Read from it with `bin/drewcmail-ekube notmuch
  search|show|count …` and `bin/drewcmail-ekube api /api/…` (GETs); never write to it, and don't open threads in its UI
  (opening marks them read). Mail the user asks to send goes through `ssh ekube.lan curl … 127.0.0.1:5096/api/send`.
  gimmy's `~/.local/share/drewcmail` and `~/.config/drewcmail` (= `*-dev`) are its hourly **backup**: never run anything on them.
- Features that need real Gmail are tried on the **test instance** (`bin/drewcmail-test`, :8030, the user's test
  Gmail account), never on the live mail. Its sign-in is a secret in `~/.local/share/drewcmail-test`: don't print it.
- The ekube service is the user's production mail: `bin/drewcmail-ekube status` to look; never restart or `deploy` it
  without being asked. A restart throws away a running lieer push or pull — it starts over, and a big one takes hours
  (this happened on the old dev pod: three saves restarted a 22-hour catch-up pull) — so `deploy` waits for idle first.
  Saving under `server/` no longer touches it (it runs its image); changes reach it only by `deploy`.
- The gimmy dev pod (`bin/drewcmail-dev`) refuses to start while `~/.local/share/drewcmail/BACKUP-OF-EKUBE` exists: run
  it only on other data (`MAIL_DIR`/`CONFIG_DIR` with `container/dev.sh`), never on the backup.
- The sandbox server runs straight from the working tree but does not watch it: `make -C test restart` after a
  `server/` change, `make build` (or `make -C test up`) after a `src/` one. `make image` only for Containerfile/package
  changes. `make -C test down` when done.
- To read the source of a tool the image uses (afew, lieer, notmuch's defaults), install it in a throwaway copy:
  `podman run --rm --user root --entrypoint sh localhost/drewcmail -c 'apt-get update -qq && apt-get install -y afew; …'`.
- UI checks: `make -C test cdp SCRIPT=<file>` (API in test/cdp.ts; put throwaway scripts in `.sandbox/`, lasting ones in
  test/cdp/). The browser is stopped by `make -C test browser-stop`, which finds Chromium by its profile directory —
  `pkill -f <pattern>` from the Bash tool matches the tool's own shell, and the wrapper's PID is not Chromium's. A
  browser left running keeps port 9333 and its old page: if results look stale, `browser-stop` and run again.
- Git: branch `main`; commit and push only when asked. `dist/` and `node_modules/` are ignored, `.spinal/` is committed.
  `origin` is `ssh://git@git.aufin.net:2222/drewc/drewcmail.git`, reached through the user's ssh-agent (as in
  ../ecm-live): this shell may start without `SSH_AUTH_SOCK` — `make push` sets it
  (`SSH_AUTH_SOCK="$XDG_RUNTIME_DIR/ssh-agent.socket" git push origin main`). `publickey` / "no identities" means the key
  isn't loaded: ask the user to run `ssh-add`; don't look for other keys.
