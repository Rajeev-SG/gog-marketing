SHELL := /bin/bash

# `make` should build the binary by default.
.DEFAULT_GOAL := build

.PHONY: build build-safe gog gogcli gog-help gogcli-help help fmt fmt-check lint deadcode test ci tools docker-version-check docs-commands docs-site docs-check agent-skills agent-skills-check quality quality-metrics
.PHONY: security-fast security-nightly
.PHONY: worker-ci state-ci hosted-app-ci provider-preflight eval-gws eval-gws-agents eval-gws-test build-acceptance acceptance-doctor acceptance-local acceptance-live acceptance-live-repeat acceptance-bootstrap

BIN_DIR := $(CURDIR)/bin
BIN := $(BIN_DIR)/gog
CMD := ./cmd/gog

VERSION := $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
COMMIT := $(shell git rev-parse --short=12 HEAD 2>/dev/null || echo "")
DATE := $(shell date -u +%Y-%m-%dT%H:%M:%SZ)
LDFLAGS := -X github.com/openclaw/gogcli/internal/cmd.version=$(VERSION) -X github.com/openclaw/gogcli/internal/cmd.commit=$(COMMIT) -X github.com/openclaw/gogcli/internal/cmd.date=$(DATE)
# `make lint` already covers vet-equivalent checks; skip duplicate work in `make test`.
GO_TEST_FLAGS ?= -vet=off
TEST_FLAGS ?=
TEST_PKGS ?= ./...

TOOLS_DIR := $(CURDIR)/.tools
GOFUMPT := $(TOOLS_DIR)/gofumpt
GOIMPORTS := $(TOOLS_DIR)/goimports
GOLANGCI_LINT := $(TOOLS_DIR)/golangci-lint
DEADCODE := $(TOOLS_DIR)/deadcode
TOOLS_STAMP := $(TOOLS_DIR)/.versions
TOOLS_VERSION := gofumpt=v0.12.0;goimports=v0.52.0;golangci-lint=v2.15.0;deadcode=v0.52.0

# Allow passing CLI args as extra "targets":
#   make gogcli -- --help
#   make gogcli -- gmail --help
ifneq ($(filter gogcli gog,$(MAKECMDGOALS)),)
RUN_ARGS := $(wordlist 2,$(words $(MAKECMDGOALS)),$(MAKECMDGOALS))
$(eval $(RUN_ARGS):;@:)
endif

build:
	@mkdir -p $(BIN_DIR)
	@go build -ldflags "$(LDFLAGS)" -o $(BIN) $(CMD)

build-safe:
	@./build-safe.sh $${PROFILE:-safety-profiles/agent-safe.yaml} -o $${OUTPUT:-$(BIN_DIR)/gog-safe}

gog: build
	@if [ -n "$(RUN_ARGS)" ]; then \
		$(BIN) $(RUN_ARGS); \
	elif [ -z "$(ARGS)" ]; then \
		$(BIN) --help; \
	else \
		$(BIN) $(ARGS); \
	fi

gogcli: build
	@if [ -n "$(RUN_ARGS)" ]; then \
		$(BIN) $(RUN_ARGS); \
	elif [ -z "$(ARGS)" ]; then \
		$(BIN) --help; \
	else \
		$(BIN) $(ARGS); \
	fi

gog-help: build
	@$(BIN) --help

gogcli-help: build
	@$(BIN) --help

help: gog-help

docs-commands: build
	@scripts/gen-command-reference.sh docs/commands.generated.md

docs-site: docs-commands
	@node scripts/build-docs-site.mjs

docs-check: docs-site
	@node --test scripts/check-docs-coverage.test.mjs
	@node scripts/check-docs-coverage.mjs

quality:
	@scripts/quality/run-quality.sh

quality-metrics:
	@scripts/quality/bundle-metrics.sh

agent-skills: build
	@node scripts/gen-agent-skills.mjs

agent-skills-check: build
	@node scripts/gen-agent-skills.mjs --check

tools:
	@mkdir -p $(TOOLS_DIR)
	@if [ -x "$(GOFUMPT)" ] && [ -x "$(GOIMPORTS)" ] && [ -x "$(GOLANGCI_LINT)" ] && [ -x "$(DEADCODE)" ] && [ "$$(cat $(TOOLS_STAMP) 2>/dev/null)" = "$(TOOLS_VERSION)" ]; then \
		echo "tools up to date"; \
	else \
		set -e; \
		GOBIN=$(TOOLS_DIR) go install mvdan.cc/gofumpt@v0.12.0; \
		GOBIN=$(TOOLS_DIR) go install golang.org/x/tools/cmd/goimports@v0.52.0; \
		GOBIN=$(TOOLS_DIR) go install github.com/golangci/golangci-lint/v2/cmd/golangci-lint@v2.15.0; \
		GOBIN=$(TOOLS_DIR) go install golang.org/x/tools/cmd/deadcode@v0.52.0; \
		printf '%s\n' "$(TOOLS_VERSION)" > "$(TOOLS_STAMP)"; \
	fi

fmt: tools
	@$(GOIMPORTS) -local github.com/openclaw/gogcli -w .
	@$(GOFUMPT) -w .

fmt-check: tools
	@set -e; \
	tmp="$$(mktemp)"; \
	trap 'rm -f "$$tmp"' EXIT; \
	$(GOIMPORTS) -local github.com/openclaw/gogcli -l . > "$$tmp"; \
	$(GOFUMPT) -l . >> "$$tmp"; \
	unformatted="$$(sort -u "$$tmp")"; \
	if [ -n "$$unformatted" ]; then \
		printf 'formatting needed:\n%s\n' "$$unformatted"; \
		exit 1; \
	fi

lint: tools
	@$(GOLANGCI_LINT) run

deadcode: tools
	@set -e; \
	output_file="$$(mktemp)"; \
	trap 'rm -f "$$output_file"' EXIT; \
	$(DEADCODE) -test ./... > "$$output_file"; \
	if [ "$$(go env GOOS)" != "linux" ]; then \
		GOOS=linux GOARCH=amd64 $(DEADCODE) -test ./... >> "$$output_file"; \
	fi; \
	if [ -s "$$output_file" ]; then \
		cat "$$output_file"; \
		exit 1; \
	fi

docker-version-check:
	@set -e; \
	go_version="$$(awk '$$1 == "go" { print $$2; exit }' go.mod)"; \
	toolchain_version="$$(awk '$$1 == "toolchain" && $$2 != "default" { sub(/^go/, "", $$2); print $$2; exit }' go.mod)"; \
	build_version="$${toolchain_version:-$$go_version}"; \
	docker_version="$$(sed -n 's/^ARG GO_VERSION=//p' Dockerfile)"; \
	if [ -z "$$go_version" ] || [ -z "$$docker_version" ] || [ "$$docker_version" != "$$build_version" ]; then \
		printf 'Docker Go version %s must match go.mod build toolchain %s\n' "$$docker_version" "$$build_version" >&2; \
		exit 1; \
	fi

test:
	@go test $(GO_TEST_FLAGS) $(TEST_FLAGS) $(TEST_PKGS)
	@node --test scripts/eval-gws.test.mjs scripts/eval-gws-agents.test.mjs scripts/check-docker-go-version.test.mjs docs/hosted/google-ads-transfer/contract.test.mjs

eval-gws: build
	@node scripts/eval-gws.mjs --gog $(BIN) --gws $${GWS_BIN:-gws} --out $${OUT:-/tmp/gog-gws-eval.json}

eval-gws-agents: build
	@node scripts/eval-gws-agents.mjs --gog $(BIN) --gws $${GWS_BIN:-gws} --account "$${GOG_EVAL_ACCOUNT:?set GOG_EVAL_ACCOUNT}" $${GOG_EVAL_DRIVE_NAME:+--drive-name "$${GOG_EVAL_DRIVE_NAME}"} --out $${OUT:-/tmp/gog-gws-agent-eval.json}

eval-gws-test:
	@node --test scripts/eval-gws.test.mjs scripts/eval-gws-agents.test.mjs

build-acceptance:
	@mkdir -p $(BIN_DIR)
	@go build -ldflags "$(LDFLAGS)" -o $(BIN_DIR)/gog-acceptance ./cmd/gog-acceptance

acceptance-doctor: build-acceptance
	@ACCEPTANCE_JSON=1 $(BIN_DIR)/gog-acceptance doctor

acceptance-local: build-acceptance
	@scripts/acceptance-local.sh

acceptance-live: build-acceptance
	@$(BIN_DIR)/gog-acceptance live

acceptance-live-repeat: build-acceptance
	@scripts/acceptance-live-repeat.sh $(or $(N),3)

acceptance-guard:
	@scripts/check-acceptance-guard.sh

acceptance-bootstrap: build-acceptance
	@docker start gog-control-plane-postgres >/dev/null 2>&1 || docker run -d --name gog-control-plane-postgres -e POSTGRES_USER=gog -e POSTGRES_PASSWORD=gog-test -e POSTGRES_DB=gog_control_plane -p 55432:5432 postgres:17-alpine >/dev/null
	@$(BIN_DIR)/gog-acceptance bootstrap --database-url "postgres://gog:gog-test@127.0.0.1:55432/gog_control_plane?sslmode=disable" --owner-email "$${ACCEPTANCE_OWNER_EMAIL:?set ACCEPTANCE_OWNER_EMAIL}" --gmail-email "$${ACCEPTANCE_GMAIL_EMAIL:?set ACCEPTANCE_GMAIL_EMAIL}" --singulyr-email "$${ACCEPTANCE_SINGULYR_EMAIL:?set ACCEPTANCE_SINGULYR_EMAIL}" --google-client-secret-file "$${GOOGLE_CLIENT_SECRET_FILE:?set GOOGLE_CLIENT_SECRET_FILE}" --export-gog "$${GOG_STABLE_BIN:?set GOG_STABLE_BIN}"

ci: docker-version-check fmt-check lint deadcode test docs-check agent-skills-check acceptance-guard hosted-app-ci

worker-ci:
	@pnpm -C internal/tracking/worker lint
	@pnpm -C internal/tracking/worker typecheck
	@pnpm -C internal/tracking/worker build
	@pnpm -C internal/tracking/worker test

state-ci:
	@pnpm -C internal/hosted/state lint
	@pnpm -C internal/hosted/state typecheck
	@pnpm -C internal/hosted/state test

hosted-app-ci:
	@pnpm -C internal/hosted/app install --frozen-lockfile
	@pnpm -C internal/hosted/app design:check
	@pnpm -C internal/hosted/app lint
	@pnpm -C internal/hosted/app typecheck
	@pnpm -C internal/hosted/app build
	@pnpm -C internal/hosted/app test

provider-preflight:
	@mkdir -p $(BIN_DIR)
	@go build -o $(BIN_DIR)/hosted-preflight ./cmd/hosted-preflight
	@$(BIN_DIR)/hosted-preflight $(PREFLIGHT_FLAGS)

security-fast:
	@scripts/security/install-tools.sh fast
	@scripts/security/run-fast.sh

security-nightly:
	@scripts/security/install-tools.sh all
	@scripts/security/run-nightly.sh
