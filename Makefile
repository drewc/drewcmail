# drewcmail — the everyday commands. `make` (or `make help`) lists them.
# pnpm runs the scripts in package.json; podman runs the image. The throwaway test setup
# (fixtures, GreenMail, a browser to click through the UI) is test/Makefile: `make -C test help`.
#
# The dev pod (container/dev.sh) works on the source in place: the SPA on http://localhost:5174, the
# server on http://127.0.0.1:8026, restarted whenever a file under server/ changes — and its data may be
# REAL mail (~/.local/share/drewcmail-dev, Gmail connected). A restart kills a running lieer push or pull,
# which then starts over. Before saving anything under server/: `make dev-activity`, or `make dev-wait-idle`.

DEV_API ?= http://127.0.0.1:8026
# Bun is not installed system-wide: pnpm puts it in node_modules/.bin (package.json devEngines)
BUN := node_modules/.bin/bun

.PHONY: help install check test build dev dev-logs dev-stop dev-activity dev-wait-idle image run push sandbox proxy-install

help: ## this list
	@grep -hE '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-14s %s\n", $$1, $$2}'
	@echo "  make -C test help   the sandbox: throwaway data, fixtures, GreenMail, browser"

install: ## dependencies and Bun (pnpm install)
	pnpm install

check: ## typecheck src/, server/ and test/ — the only gate, after every change
	pnpm check

test: ## the unit tests (bun test: test/*.test.ts — the calendar model so far)
	$(BUN) test test/

build: ## the SPA into dist/ (tsc + vite build)
	pnpm build

dev: ## start the dev pod in the background (replaces a running one) — SPA :5174, server :8026
	nohup sh container/dev.sh > /dev/null 2>&1 &
	@echo "dev pod starting: http://localhost:5174 (server $(DEV_API)); make dev-logs to follow"

dev-logs: ## follow the dev pod's logs
	sh container/dev.sh logs

dev-stop: ## stop and remove the dev pod
	sh container/dev.sh stop

dev-activity: ## what the dev server is doing now (a Gmail push or pull is lost if server/ changes)
	@$(BUN) test/activity.ts $(DEV_API)

dev-wait-idle: ## wait until the dev server runs no lieer push or pull (then edit server/)
	@$(BUN) test/activity.ts $(DEV_API) --wait

proxy-install: ## gimmy: the dev pod's server on the NetBird address 100.66.220.23:8027 for ekube's Caddy (deploy/)
	install -Dm644 -t $$HOME/.config/systemd/user deploy/drewcmail-proxy.socket deploy/drewcmail-proxy.service
	systemctl --user daemon-reload
	systemctl --user enable --now drewcmail-proxy.socket

image: ## build the image localhost/drewcmail (needed after Containerfile or package changes)
	pnpm podman:build

run: ## run the image as the live container (container/run.sh: :8025, ~/.local/share/drewcmail)
	pnpm podman:run

push: ## git push origin main through the user's ssh-agent (this shell may lack SSH_AUTH_SOCK)
	SSH_AUTH_SOCK="$${SSH_AUTH_SOCK:-$$XDG_RUNTIME_DIR/ssh-agent.socket}" git push origin main

sandbox: ## shortcut: make -C test up (fresh throwaway data with fixtures on :8098)
	$(MAKE) -C test up
