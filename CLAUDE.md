@AGENTS.md

## Claude Code notes

AGENTS.md (imported above) is the project guide — keep it the single source: update it, not this file, when the
code changes (layout, events, data/tags, rules learned the hard way, testing). This file only adds what is
specific to working here with Claude Code.

- Testing is described in test/README.md. Use the Makefiles (AGENTS.md → Commands, Testing): `make check` after every change; `make -C test …` for anything
  that writes — tags, sends, syncs. The dev pod's data (`~/.local/share/drewcmail-dev`, `~/.config/drewcmail-dev`) and
  the live container's (`~/.local/share/drewcmail`) are the user's **real mail** with Gmail connected (any tag change
  is pushed 5 s later; see AGENTS.md → Testing for the time it went wrong): read from them (`curl` GETs on 127.0.0.1:8026, `podman exec … notmuch search/show`), never write
  to them, and don't open threads in their UI (opening marks them read).
- Features that need real Gmail are tried on the **test instance** (`bin/drewcmail-test`, :8030, the user's test
  Gmail account), never on the dev pod. Its sign-in is a secret in `~/.local/share/drewcmail-test`: don't print it.
- The dev pod is the user's production mail: `bin/drewcmail-dev status` to look; never `stop`, `restart` or
  `start` it (or run `container/dev.sh`, which replaces it) without being asked.
- **Before saving anything under `server/`**: `make dev-activity`. The dev pod restarts its server on every save there,
  which kills a running lieer push or pull — it starts over, and a big one takes hours (this happened: three saves
  restarted a 22-hour catch-up pull). If one is running, write and test the change in a git worktree with its own
  sandbox (`make -C test up PORT=8097 CDP_PORT=9334` there), and copy it over after `make dev-wait-idle` (fine in the background).
  `src/`, `test/`, docs and Makefiles don't restart it.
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
