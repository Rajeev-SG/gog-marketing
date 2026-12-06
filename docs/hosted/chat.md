# Integrated private chat

Chat is part of gog-marketing at `/chat`, using the same Clerk sign-in as
Google account settings. Chat remains owner-only unless the operator explicitly
configures the first verified cohort. It can now invoke a bounded starter set of
existing Google tools, only when the account, exact tool and
resource are enabled in the original Google settings. Nothing is enabled merely
by signing in. Every write requires a separate approval card.

## Implementation and boundaries

The imported UI/runtime comes from `Rajeev-SG/gog-marketing-chat` PR #3,
commit `3825044ce66dd201eacc527b61af18243e5cae22`, including its UX fixes.
React + assistant-ui use Cloudflare's native `useAgentChat`/`AIChatAgent`;
AI SDK invokes OpenRouter server-side. No parallel Google client, chat store,
agent framework, or model-provider browser credential is added.

The existing `gog-marketing` Worker serves the product, `/chat`, the chat
asset bundle, and protected agent history/WebSocket routes on the same origin.
The existing `Chat` Durable Object namespace now stores one independent native
conversation per thread. The original tenant-derived object and draft key remain
unchanged as “Original conversation”; no transcript is copied or migrated.
A tenant-scoped D1 index (`0007_chat_threads.sql`) stores only thread identity,
title and timestamps. Separate DOs isolate messages, streams and approvals.
The existing D1 database remains authoritative for Clerk-to-tenant identity
and Google connections. Chat transcripts are not duplicated into D1. Shared
model-start quotas are account-wide in D1; creating/deleting a thread cannot
multiply allowances, and existing legacy counters are carried forward.

`CHAT_OWNER_USER_ID` must name the verified Clerk owner in the deployed Clerk
instance. Missing owner configuration fails closed. For the first cohort only,
operators may set `CHAT_COHORT_USER_IDS` to a comma-separated list of exact
Clerk user ids; omit or leave it empty for owner-only chat. A non-empty list must
contain only valid, duplicate-free `user_*` Clerk ids. A malformed list is a hard
chat outage, never an implicit fallback. Allowlisting only admits the user: each
request still needs a server-derived active D1 tenant, a live Clerk session, and
a tenant-owned conversation before HTML, metadata, threads, history, sockets,
inference or tools. There is no open-signup inference. Other users, anonymous
requests, foreign conversations, inactive tenants, expired/revoked sessions and
untrusted origins cannot access the conversation or start inference. Clerk
authentication and live session status checks happen server-side. No
browser-supplied identity can select another conversation. Drafts are tab-local
and account-scoped.

The owner's model defaults to the paid `deepseek/deepseek-v4.1-flash-1017`
(DeepSeek V4.1 Flash, 1017 snapshot). Cohort accounts default to the curated
free pool. Each conversation saves its server-validated model choice; the
selector also offers curated free tool-capable alternatives. A saved model choice
(including `free-router`) is kept; only a missing or retired saved model resolves
to the current default. `OPENROUTER_MODEL` can still select a curated
free initial preference, never authorize a paid model. A missing paid gate fails
visibly; no turn silently falls back to free or to a different model. Free and
paid requests use independent counters: free remains 10 model starts per minute,
100 per UTC day and 1,000 per UTC month per tenant (20/minute and 50/day for the
application); paid allows 10/minute, 200/day and 2,000/month per tenant
(20/minute and 400/day application-wide) but additionally reserves every step
against the tenant/application monthly money caps. Creating threads or changing
sessions cannot multiply those allowances. Current legacy
daily usage is conservatively carried into the new monthly counter. Requests
denied by a later budget may still consume earlier budget reservations; denial
never authorizes inference. Other limits remain a 100 KB model-context budget,
8,000 characters per user message, 2,048 output tokens, and a 90-second response
timeout. Text limits are enforced per native conversation; model-start limits are enforced
account-wide in D1, separate from the legacy standalone app.
Provider failures are redacted. Native streaming, stop, reconnect and saved
messages are retained, including after a failure that arrives after visible text.
A retryable start failure (429/5xx/network) gets one SDK retry of the same model
before any output; a failure after the first delta is never retried. A failure
that arrives after completed tool calls but before any reply text keeps those
saved results, and native auto-continuation is declined so the reads are not
replayed. The failed turn offers Retry and "Summarize what was fetched": the
latter is one server-authorized, budgeted inference turn over the saved results
with no Google tools, the same selected model and privacy filters, and no model
fallback, so it cannot repeat a read or execute a write. It is refused while a
tool call or approval is pending, and it never runs on a turn with no completed
result. A normal turn and this summary claim the same instance-wide inference
slot before authentication or budget work, so two tabs cannot run them at once
in either direction; a completion whose original message tail changed while it
ran is discarded instead of appended. Every UI send path uses one gate while a
summary runs, and the socket refuses a new chat request before the native
handler can persist its user message, so no tab can save a turn mid-summary. The
refusal says the message was not sent; the tab rolls that optimistic bubble back
locally and restores the text to the composer. A summary is only saved after a
`stop` finish; an explicit provider/HTTP failure keeps its own code, while a
length or other clean-but-incomplete finish returns `truncated`, and neither
adds anything. The whole recovery request, preflight
included, is bounded at 75 seconds inside the browser's 90-second call timeout.
A provider that ends cleanly after completed tools without any text is recorded
as an empty failure, not success, and the saved results keep the summary action.
Summary terminal logs carry `where: summary` for deployed acceptance. Tool results
are capped for the model and transcript from the MCP structured value (not the
serialized envelope), keeping sample rows, complete totals and the original
paging cursor; older persisted tool output is trimmed to totals/sample only for
the model request, so a long result cannot strand the thread. Recipient sessions are
rechecked before native outbound
batches, including idle sockets; expired/revoked recipients are closed before
new conversation data is delivered. Delivery is coalesced to at most one fresh
recipient check per 250 ms, respecting Clerk's development-instance limit of
[100 Backend API requests per 10 seconds](https://clerk.com/docs/guides/how-clerk-works/system-limits#backend-api-requests).
This is delivery batching, not a positive-authorization cache: each batch is
checked immediately before release and the release set is recomputed from live
connections, so a socket opened during the check never receives an older frame.
A temporary auth outage/rate limit holds already-validated outbound frames for up
to five seconds, then closes with retryable 1013 if it persists. Inbound mutations
(chat requests, saves, clears, stop, tool results) fail closed with 1013 while
authorization is unavailable; an approval decision gets a fixed, data-free notice
on only the requesting tab and is never dispatched. Definitive revocation or
expiry closes with 4401. This bounded, in-memory authorization buffer
does not replace the SDK protocol or store a second transcript. Size limits use
UTF-8 bytes, and stopped-message annotations retain the full conversation snapshot.
A failed Clerk sign-out closes the local chat but shows an explicit retry rather
than claiming the server session was revoked. If the SDK stops reconnection after
a terminal close, a new successful owner-session check may restart its native
transport. This retry is throttled; a 401/403 instead unmounts chat, and no retry
uses a stale cached permission result. Clerk identity changes invalidate in-flight
metadata responses before rechecking, so a late response cannot revive the prior
account's chat or unsent draft.

## Build and operate

From `internal/hosted/app`:

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
pnpm test
pnpm dev
```

The build creates only public frontend files in ignored `dist/client`.
The Worker serves authenticated chat HTML; requests to APIs and agent routes
must never fall back to the frontend's HTML. Existing Google OAuth callback,
connection, grant and external `/mcp` routes retain their original behaviour.

See the operator runbook for provisioning `OPENROUTER_API_KEY`, setting
`CHAT_OWNER_USER_ID`, optionally setting
`CHAT_COHORT_USER_IDS`, preserving existing Worker variables, and deploying.
Never copy `.dev.vars`, `.owner-access.txt`, credentials or
standalone conversation data into this repository or its public assets.

## Verification and work tracking

Integration and its acceptance evidence are tracked in
[issue #90](https://github.com/Rajeev-SG/gog-marketing/issues/90).
Implementation, deterministic test results and real deployed acceptance are
separate claims; a successful build alone does not establish a working login
or model response. Record real verification against the deployed commit before
closing the integration issue.

GitHub prevents transferring issues from the private source repository to this
public repository. The original discussions remain intact in the source repo;
no private issue discussion is published as a workaround without approval.
The source app and its original saved conversation remain privately available.
No Durable Object transfer or deletion is part of this integration.

## Google tools and approvals (#92)

`src/chat/tools.ts` selects a bounded starter surface (`CHAT_GOOGLE_TOOLS`), not
full CLI parity. The model first calls `google_access` to see enabled accounts,
exact tools and selected resource IDs. Unavailable services are not advertised.
The same `policyTools` and `handleToolCall` functions used by external `/mcp`
resolve current grants, enforce quotas, acquire ephemeral Google credentials,
audit and invoke the existing fixed private runner mappings. No parallel Google
client, generic HTTP/CLI proxy, new bearer token or duplicate permissions UI exists.
Every execution rechecks the live Clerk session, then the existing MCP path
rechecks account/tool/resource authority, including changes made after approval.

AI SDK 7's native `toolApproval` flow and assistant-ui tool cards provide inline
**Approve Google action / Don't run** controls, showing exact account/resource
arguments. A separate server-side Durable Object approval binds the generated
call ID, owner, tenant, tool and canonical arguments. It expires after 10 minutes
(configurable shorter with `CHAT_APPROVAL_TTL_SECONDS`, 1–600);
authenticated approval is one-use and is consumed before dispatch. Denied,
expired, changed or replayed approvals cannot execute. Browser-invented approvals
or tool results cannot authorize Google actions. Approved calls may resume through
the native SDK after reload without losing the gate. If a write's outcome is
uncertain, it must not be automatically retried. After success the model uses an
available read tool to verify, otherwise it explicitly reports that verification
is unavailable. Stop cancels further dispatch, but cannot roll back a write that
has already reached Google.

The 10/minute, 100/UTC-day and 1,000/UTC-month model-start budgets, 100 KB conversation cap,
2,048-token per-step output limit and 90-second run timeout remain. A run is bounded
to six model/tool steps; each approval continuation is authenticated and budgeted.
Saved transcripts include tool arguments/results: use only accounts/data you are
comfortable passing to the configured OpenRouter model.

The MCP OAuth credential-forwarding dependency advisory GHSA-6qxp-vccf-f47h is
addressed by agents0.28.1 with MCP client/core/server2.3.1 and SDK1.32.1 (#106).
The bridge still does **not** configure a remote MCP/OAuth client. A native-runtime
regression rejects inherited MCP/lifecycle management RPCs and private endpoint
paths while preserving legitimate model/history access. No credential compromise
or reachable credential-forwarding exploit was demonstrated. Adding remote MCP
OAuth would require a separate issuer/credential-migration review; dependency
patching alone is not authorization to enable it. Other advisories are not
silently suppressed; see [the targeted audit](security-audit-2026-10-20.md).

Implementation/fixture proof and real Google acceptance are recorded separately
in [issue #92](https://github.com/Rajeev-SG/gog-marketing/issues/92). A passing fixture
is not a claim of a real approved write. Existing Google permissions are never
changed as a testing shortcut.

Self-service provider keys, billing, memory, broader task management and additional
command coverage remain later work.


## Workspace navigation and threads (#94)

Settings and Chat use the same canonical navigation destinations and generated
product-shell stylesheet. Desktop navigation includes Home, Google data, Chat,
Activity and Settings; mobile navigation retains those destinations and a
keyboard-accessible conversations drawer. Links back to settings use absolute
product paths, not chat-local hash fragments.

`GET/POST /api/chat/threads`, `PATCH/DELETE /api/chat/threads/:id` and
`GET /api/chat/session?thread=:id` derive ownership from the verified live Clerk
owner. Mutation requests require the trusted same-origin Origin and JSON content
type. Titles are plain text, 1–100 characters. Up to100 active threads are allowed.
New threads get server UUIDs and opaque server-derived conversation/draft keys;
clients cannot choose another owner's namespace. The original conversation is
registered lazily without changing its historical native object or draft key.

New chat, thread links/back-forward/reload, automatic first-message titles,
rename and confirmed deletion are supported. Drafts are tab-local and independent
per account/thread. Deletion tombstones the owner index before native destruction,
blocks subsequent history/upgrades/messages/model/tools immediately, cancels native
work and removes transcript/approval storage. A failed purge returns a retryable
error, not a false success. Pending cleanup stays discoverable in the owner sidebar
across rechecks/reloads; Finish deletion retries that same immutable ID. Deleted
bookmarks recover to surviving/new owner threads instead of trapping the workspace.
The pending list is served in batches of100; remaining items appear as cleanup
completes. Minimal opaque tombstones remain to prevent resurrection;
deleted titles are removed. Other threads and standalone storage are untouched.
An already-executed Google operation cannot be rolled back by deleting its chat.

Thread deletion is reached only through the authenticated product API. Native
budget/purge suffixes are internal namespace requests and are never routed from
public `/agents` URLs or exposed as browser-callable methods.

## Explain missing Google access (#155)

`google_access_diagnose` is a read-only chat tool. It resolves an optional
service, account, resource and tool reference against the signed-in tenant's
connections, granted scopes, discovered resource grants and tool grants — the
same state that gates hosted MCP access. It never calls Google, starts OAuth,
changes a grant or performs a write.

Results use one stable reason (`not_connected`, `account_needs_reconnect`,
`missing_service_scope`, `no_assets`, `discovery_unavailable`/`failed`,
`asset_disabled`, `tool_disabled`, `ambiguous_account`, `ambiguous_asset`,
`unknown_reference`, `provider_failure` or `ready`). A successful empty
discovery is reported as `no_assets`, separate from an unavailable account or
API, and does not send the user through consent. Ambiguous names return one
account choice.

A property or site reference does not need an ID. Inside the account and
service, the diagnosis matches the exact ID first, then only exact canonical
spellings: a bare Analytics property number and an exact Search Console site
URL/host, plus an exact case-insensitive display name. Analytics also accepts
the example's harmless trailing "property"/"properties". There is no word
subset, parent-domain or near-name matching: "Singulyr staging" or
`https://blog.singulyr.com/` is not the Singulyr property.

When the account is omitted and several connected accounts share the service,
an exact named asset narrows the account first: one match resolves to that
account, several matches return `ambiguous_account` choices, and no match is
`unknown_reference`. An explicit account always bounds the lookup. A
discovered-but-disabled match is `asset_disabled` with the exact asset, even
though `google_access` lists only enabled IDs; several distinct exact matches
return `ambiguous_asset` choices and are never guessed.

A service-only question, or a named asset without a specific tool, is `ready`
only when at least one of that service's tools can actually run; otherwise it
names the blocking asset or points at the service's tool permissions. A named
enabled asset with no tool, or only a disabled tool, is `tool_disabled`.

Direct access modes (`all`, `read-only`) are diagnosed from the same
`directToolPermission` decision as public `tools/list` and `tools/call`:
service consent, write scopes, the explicit destructive permission and the
selected-file boundary decide readiness, with no tool-grant rows required.
Canonical non-file ids go to Google for its own check; files still need a
Picker/app-created grant. A direct read-only or destructive denial returns one
action to Settings › Google accounts › Advanced, which the deep link expands
before highlighting. Custom accounts keep their exact grant layer and saved
choices.
References that are stale or belong to another tenant are indistinguishable
from not found, and raw tokens/provider errors never enter model-visible
output.

At most one action is returned, with an allowlisted Settings section
(`connect`, `accounts`, `assets`, `tools`, `settings`) plus the exact account,
service, resource or tool. `src/chat/ui-actions.ts` is the shared contract;
`settingsActionHref` rebuilds a same-origin product path, and
`src/settings-deep-link.ts` validates it again on the server before
`src/workspace/focus.ts` maps it to the React workspace. The focus keeps the
exact `resource` in the replaced history URL, so a reload still highlights the
same asset. Direct-mode controls live under each account's Advanced disclosure:
a tool-denial deep link expands it before the highlight lands, including after
a reload or browser Back. The stable selectors (`data-settings-account`,
`data-settings-resource`, `data-settings-tool`) and section aliases
(`data-settings-alias`) stay on the normal Settings pages, and a tool link
prefills search so its group is expanded before the highlight. A
chat-originated action carries `from=chat&thread=<id>` so Back and the rendered
return link restore the same conversation, and `Check again` rereads state
without changing the conversation.

The same two actions are registered through the WebMCP imperative API on the
signed-in chat view: `diagnose_google_access` (read-only) and
`open_google_access_settings` (navigation only). Registration accepts only the
four bounded opaque fields, ignores any caller-supplied href/origin, and cleans
up with `AbortController` (with optional `unregisterTool`). Missing
`document.modelContext` leaves chat unchanged. A synchronous or asynchronous
registration denial unregisters every tool, clears `names` and settles the
registration as `denied`; it never reaches the UI as enabled.

Trial delivery is optional and server-side. Set
`GOG_WEBMCP_ORIGIN_TRIAL_TOKEN` to a token enrolled for the canonical origin;
when set, the signed-in app and chat HTML responses for that exact origin carry
Chrome's documented `Origin-Trial` response header. The token is never
interpolated into HTML, and unset, malformed or non-canonical requests receive
no header. The production origin must be enrolled in the active WebMCP trial
before a stable-Chrome claim is possible; the local
`chrome://flags/#enable-webmcp-testing` (or `--enable-features=WebMCP`) path is
development evidence only, not enrollment. Current code feature-detects
`document.modelContext` (Chrome 150+); the Chrome 149 `navigator.modelContext`
spelling is not handled. Unsupported or non-enrolled browsers keep the normal
UI.

Fixture coverage: reason mapping (including named and ambiguous properties and
service-only readiness), tenant isolation, route auth/selection, action
validation, WebMCP registration/cleanup/unsupported/sync+async-denied paths,
and Playwright chat-card styling plus exact account/asset/tool navigation and
reload. Real Google reads on signed-in accounts remain parent-verified
acceptance.

Google verification preparation is in [google-verification/README.md](google-verification/README.md).

It distinguishes checked console facts, prepared drafts and genuine owner/external
gates. Do not call Testing status or draft legal text Google production approval.

## Model selection and hard limits (#108)

The code defaults the owner to the paid `deepseek/deepseek-v4.1-flash-1017`
when the server gates below are present, and fails visibly when they are not.
Cohort accounts keep the curated free default. Deploy still owns the actual
production owner/model configuration. Model IDs are owned by
the server catalogue, not browser text. Switching preserves messages, drafts,
thread identity and one-use Google approvals. Choices are thread-scoped, while
budgets are tenant/application-wide and never reset on model/thread switches.
A saved model key (including `free-router`) is preserved; only an absent or
retired key resolves to the current default.

Every actual OpenRouter completion HTTP request—including native tool steps and
approval continuations—reserves capacity atomically in existing D1 rate counters.
Free requests use 10/minute, 100/UTC day and 1000/UTC month per tenant;
20/minute and 50/UTC day for the application. Paid requests use independent
counters at 10/minute, 200/day and 2000/month per tenant; 20/minute and 400/day
application-wide. Both lanes reserve 2 million tokens/day per tenant and 10
million/day for the application, and paid requests also reserve against the
tenant/global monthly cost caps. Request tokens are conservatively reserved from
serialized UTF-8 bytes plus framing and the 2048-token output cap, not
billed-token telemetry. Failed/cancelled requests can retain conservative
reservations. A retryable start failure may be retried once by the SDK against the
same model, filters and budget checks. Failures after the first delta are never
retried, and errors never trigger an automatic model or paid/free fallback.

Privacy remains `zdr: true`, `data_collection: deny`, strict parameter support,
and zero prompt/completion/request/image/audio price filters for free models.
On 2026-12-05, unauthenticated GETs to OpenRouter official
[`endpoints/zdr`](https://openrouter.ai/api/v1/endpoints/zdr) listed 54
zero-retention, tool-capable endpoints for
`deepseek/deepseek-v4.1-flash-1017`; the paid policy keeps `zdr`, `deny`,
`require_parameters`, a 0.15/0.6 USD per million prompt/completion ceiling, and
same-model provider fallbacks inside those filters. No inference or key access was
used for that check. Earlier (2026-10-20) the same endpoint listed
Phala/Xing4.0 Free with tool support; neither curated MiniMax/Nemotron free
variant had a listed ZDR endpoint, so those choices remain visible but disabled.
Existing saved keys are not silently replaced; users can explicitly choose
Automatic or Xing Free. Provider capacity and live end-to-end success
remain unverified. Curated availability is a dated snapshot, not a runtime health
promise. Re-evaluate the catalogue when providers change; never relax privacy to
make a choice appear available.

A free model may have no privacy-compatible endpoint or available capacity;
that produces a visible, zero-paid fallback error rather than relaxed privacy.
Provider limits may be lower than these local ceilings. These are shared free
allowances, not a claim of unlimited production capacity.

Paid models are enabled for the owner only when all these server-side conditions hold:

- `CHAT_PAID_MODELS_ENABLED=true`;
- positive integer `CHAT_TENANT_MONTHLY_BUDGET_MICRO_USD` and
  `CHAT_GLOBAL_MONTHLY_BUDGET_MICRO_USD` (one USD = 1000000 micro-USD);
- a read-only `GET /api/v1/key` preflight verifies an **existing** finite monthly
  or lifetime key ceiling no higher than the smaller configured tenant/app cap,
  with BYOK spend included and remaining capacity;
- the request passes atomic tenant/global monthly cost reservations, fixed text
  model/provider and per-unit price ceilings, token bounds, and fresh live Clerk
  and thread authorization before dispatch.

No key, credit, subscription, provider or production setting is changed by this
feature. Using one shared key deliberately means the provider ceiling may be
stricter than the application ceiling. The paid selection requires an additional
explicit UI confirmation; the backend checks apply even if the UI is bypassed.
Key-limit/price-policy checks fail closed. The paid choice is the curated
DeepSeek V4.1 Flash 1017 text endpoint with same-model provider fallbacks inside
the ZDR/price filters; media, caching directives, web-search plugins and
model-list fallbacks are not accepted in completion payloads. Each paid response
is reported through redacted structured logs (`chat.turn`, `chat.model`,
`chat.auth`, `chat.approval`, `chat.socket`).

Validation uses real native Workerd/Agents RPC and D1 with explicit synthetic
Clerk/OpenRouter fixtures, installed SDK request serialization, and isolated
browser interaction of the real selector component at 390/1280px. This is not
live OpenRouter or Google verification. Strict free-provider availability,
production key-limit configuration and real-user production acceptance remain
operator-dependent; never claim a paid call or deployment from fixture success.
