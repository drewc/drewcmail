# The sandbox: a drewcmail server on THROWAWAY data, for trying changes end to end — never the dev pod's
# or the live container's data, which may be real mail with Gmail connected (a tag change there is pushed
# to Gmail). `make -C test help` lists the targets; run them from anywhere with -C test.
#
# It runs the image (localhost/drewcmail: make image) with this working tree mounted at /app — the server
# from server/, the SPA from dist/ (`up` builds it first) — on its own data in $(SANDBOX), published on
# 127.0.0.1:$(PORT). The server is started directly: unlike the dev pod it does not restart on a change
# under server/ — `make restart` does. Fixtures (fixtures.ts) give it mail to work on.
#
#   make up                     fresh data, fixtures, server on :8098 (FAKE_GMAIL=1: plus two fake Gmail
#                               accounts whose `gmi` only logs and sleeps — for the sync queue; make gmi-log)
#   make greenmail              the same, plus GreenMail (IMAP 3143 / SMTP 3025, no TLS) and an IMAP account
#                               me@example.com on it — so sending works (RSVPs, replies: make sent shows them)
#   make browser / cdp SCRIPT=  headless Chromium on CDP port 9333, and a script driving it (cdp.ts)
#   make shot [Q=query]         a one-off screenshot of a search
#   make down                   remove all of it (the data stays in $(SANDBOX) until the next up)

ROOT := $(abspath ..)
SANDBOX ?= $(ROOT)/.sandbox
PORT ?= 8098
CDP_PORT ?= 9333
# named by port, so a second checkout (a git worktree) can run its own sandbox: PORT=8097 CDP_PORT=9334
NAME := drewcmail-sandbox-$(PORT)
NET := $(NAME)
GREENMAIL := $(NAME)-greenmail
IMAGE ?= localhost/drewcmail
URL := http://127.0.0.1:$(PORT)
BUN := $(ROOT)/node_modules/.bin/bun
CHROMIUM ?= chromium
# the network the server joins: `greenmail` sets it
NETWORK ?=
FAKE_GMAIL ?=
Q ?= tag:inbox
# one line: a backslash-newline inside a quoted recipe argument reaches the shell as is
GREENMAIL_ACCOUNT := {"name":"Me Tester","email":"me@example.com","imapPassword":"secret","smtpPassword":"secret",$\
  "imap":{"host":"$(GREENMAIL)","port":3143,"security":"none","user":"me@example.com"},$\
  "smtp":{"host":"$(GREENMAIL)","port":3025,"security":"none","user":"me@example.com"}}

export SHOTS := $(SANDBOX)/shots
export CDP_PORT
export SANDBOX_URL := $(URL)

.PHONY: help up greenmail restart logs sh sent gmi-log down browser browser-stop cdp shot url

help: ## this list
	@grep -hE '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make -C test %-13s %s\n", $$1, $$2}'

up: ## fresh throwaway data + fixtures, server on :8098 (FAKE_GMAIL=1: fake Gmail accounts too)
	@podman image exists $(IMAGE) || { echo "no image $(IMAGE) — make image"; exit 1; }
	$(MAKE) -C $(ROOT) build
	-@podman rm -f $(NAME) > /dev/null 2>&1
	rm -rf $(SANDBOX)/mail $(SANDBOX)/config
	mkdir -p $(SANDBOX)/config $(SANDBOX)/shots
	$(BUN) $(ROOT)/test/fixtures.ts write $(SANDBOX)/mail/local
	@if [ -n "$(FAKE_GMAIL)" ]; then for a in a@gmail.example b@gmail.example; do \
	  d=$(SANDBOX)/mail/gmail/$$a; mkdir -p $$d/mail/cur $$d/mail/new $$d/mail/tmp; \
	  echo '{}' > $$d/.gmailieer.json; echo '{}' > $$d/.credentials.gmailieer.json; \
	  echo '{"last_historyId": 5}' > $$d/.state.gmailieer.json; done; \
	  cp $(ROOT)/test/fake-gmi $(SANDBOX)/config/fake-gmi; echo "fake Gmail: a@gmail.example, b@gmail.example"; fi
	podman run -d --rm --name $(NAME) --userns=keep-id:uid=1000,gid=1000 $(if $(NETWORK),--network $(NETWORK)) \
	  -v $(ROOT):/app:z -v $(ROOT)/container/entrypoint.sh:/usr/local/bin/drewcmail-entrypoint:ro,z \
	  -v $(SANDBOX)/mail:/mail:Z -v $(SANDBOX)/config:/config:Z \
	  -e SYNC_INTERVAL=0 -e MAIL_NAME='Me Tester' -e MAIL_EMAIL=me@example.com \
	  $(if $(FAKE_GMAIL),-e GMI_BIN=/config/fake-gmi) \
	  -p 127.0.0.1:$(PORT):8025 $(IMAGE) > /dev/null
	@until curl -sf $(URL)/api/sync > /dev/null; do sleep 1; done
	@until curl -sf '$(URL)/api/sync' | grep -q '"running":false'; do sleep 1; done
	$(BUN) $(ROOT)/test/fixtures.ts tag $(URL)
	@echo "sandbox: $(URL) — data in $(SANDBOX); make -C test down to remove"

greenmail: ## up, plus GreenMail and an IMAP/SMTP account me@example.com on it (sending works)
	-@podman rm -f $(GREENMAIL) > /dev/null 2>&1
	podman network exists $(NET) || podman network create $(NET) > /dev/null
	podman run -d --rm --name $(GREENMAIL) --network $(NET) \
	  -e GREENMAIL_OPTS='-Dgreenmail.setup.test.all -Dgreenmail.hostname=0.0.0.0 -Dgreenmail.users=me:secret@example.com,rhonda:hunter2@corp.example -Dgreenmail.users.login=email' \
	  docker.io/greenmail/standalone > /dev/null
	$(MAKE) up NETWORK=$(NET)
	@# GreenMail takes a few seconds to listen: the account check (a login) fails until it does
	@for i in $$(seq 30); do curl -sf -X POST -H 'content-type: application/json' $(URL)/api/imap -d '$(GREENMAIL_ACCOUNT)' > /dev/null && exit 0; \
	  sleep 2; done; echo "GreenMail account: no login after a minute"; exit 1
	@echo "GreenMail: me@example.com / secret (also rhonda@corp.example / hunter2) — mail sent from the sandbox lands there"

restart: ## restart the server (it does not watch server/ for changes; the data stays)
	podman restart $(NAME) > /dev/null
	@until curl -sf $(URL)/api/sync > /dev/null; do sleep 1; done
	@echo "restarted: $(URL)"

logs: ## follow the server's log
	podman logs -f $(NAME)

sh: ## a shell in the server's container (notmuch, gmi, mbsync are there)
	podman exec -it $(NAME) sh

sent: ## the raw MIME headers of what the sandbox sent (tag:sent)
	podman exec $(NAME) sh -c 'for id in $$(notmuch search --output=messages tag:sent); do echo "== $$id"; \
	  notmuch show --format=raw -- $$id | grep -E "^(Subject|To|In-Reply-To|Content-Type|Content-ID|Content-Disposition):|^METHOD"; done'

gmi-log: ## what the fake gmi ran, in order (FAKE_GMAIL=1)
	@cat $(SANDBOX)/config/gmi.log 2>/dev/null || echo "no fake gmi runs yet"

url: ## the sandbox's address
	@echo $(URL)

browser: ## headless Chromium with its DevTools on CDP_PORT (own profile in the sandbox)
	@if curl -sf http://127.0.0.1:$(CDP_PORT)/json/version > /dev/null; then echo "browser already on $(CDP_PORT)"; else \
	  rm -rf $(SANDBOX)/chromium; \
	  setsid $(CHROMIUM) --headless=new --no-sandbox --password-store=basic --use-mock-keychain --user-data-dir=$(SANDBOX)/chromium --remote-debugging-port=$(CDP_PORT) \
	    --window-size=1300,950 --hide-scrollbars about:blank > /dev/null 2>&1 & \
	  until curl -sf http://127.0.0.1:$(CDP_PORT)/json/version > /dev/null; do sleep 0.5; done; echo "browser on $(CDP_PORT)"; fi

# Chromium forks: its pid is not the wrapper's, and `pkill -f` would match this very shell —
# find the processes by their profile directory instead.
browser-stop: ## stop the headless Chromium
	@ps -eo pid=,comm=,args= | awk -v d='$(SANDBOX)/chromium' '$$2 ~ /^chrom/ && index($$0, d) {print $$1}' | xargs -r kill
	@echo "browser stopped"

cdp: browser ## run a CDP script against the browser: make -C test cdp SCRIPT=test/cdp/example.js (from the repo root)
	@test -n "$(SCRIPT)" || { echo "SCRIPT=<file> (see test/cdp.ts, test/cdp/example.js)"; exit 2; }
	cd $(ROOT) && $(BUN) test/cdp.ts $(if $(filter /%,$(SCRIPT)),$(SCRIPT),$(ROOT)/$(SCRIPT))

shot: ## a one-off screenshot of the search Q (tag:inbox) → .sandbox/shots/search.png
	@mkdir -p $(SHOTS)
	$(CHROMIUM) --headless --no-sandbox --password-store=basic --use-mock-keychain --user-data-dir=$(SANDBOX)/chromium-shot --window-size=1300,950 --hide-scrollbars \
	  --virtual-time-budget=6000 --screenshot=$(SHOTS)/search.png "$(URL)/#q=$$($(BUN) -e 'console.log(encodeURIComponent(process.argv[1]))' '$(Q)')" > /dev/null 2>&1
	@echo "shot: $(SHOTS)/search.png"

down: browser-stop ## remove the server, GreenMail, their network and the browser (data stays until the next up)
	-@podman rm -f $(NAME) $(GREENMAIL) > /dev/null 2>&1
	-@podman network rm $(NET) > /dev/null 2>&1
	@echo "sandbox down"
