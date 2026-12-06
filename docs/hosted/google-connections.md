# Hosted Google account connections (#62)

The hosted Google OAuth connection lifecycle is separate from Clerk identity:
Clerk answers *who is signed in*; Google OAuth answers *which Google account
and which scopes gog-marketing may use*. The lifecycle lives in the existing
`gog-marketing` Worker (`internal/hosted/app/`) and persists state through the
existing D1 database (`internal/hosted/state/`).

## Flow

1. **Start** — `POST /api/google/connect` (Clerk-authenticated). The Worker
   creates a pending connection placeholder, generates a one-use OAuth state
   binding (server-side state hash, PKCE verifier, OIDC nonce) tied to the
   verified tenant, the exact Clerk session ID (`sid`), and the intended
   connection, then returns Google's authorization URL. Scopes are
   incremental and least-privilege: identity scopes (`openid email
   userinfo.email`) plus scopes for explicitly selected audit-free services;
   `writeServices` opts in to additional write consent for selected services.
   The exact 27-service scope boundary and executable/untested status are in
   [audit-free readiness](audit-free-readiness.md). Gmail, Google Ads, Drive
   Activity and restricted/transitive scopes are excluded, including historical
   owner-cohort grants. Public launch remains gated on scope review, Google
   verification and real hosted acceptance under #69.
2. **Consent** — the user completes Google's consent screen.
3. **Callback** — `GET /oauth/google/callback`. The canonical registered
   redirect URI is
   `https://gog-marketing.rajeev-sgill.workers.dev/oauth/google/callback`.
   The Worker re-authenticates the Clerk session, atomically consumes the
   one-use state record, verifies tenant/session/connection binding, exchanges
   the code with the stored PKCE verifier, verifies the returned Google
   identity (userinfo subject + verified email; OIDC `nonce`/`aud`
   defense-in-depth), and only then persists AES-GCM encrypted credentials and
   the verified identity.
4. **Discovery** — resource discovery runs through the #63 Go execution
   runner. Until that runner is configured, the outcome is explicitly
   `unavailable` (`runner_not_configured`): existing grants are never erased or
   expanded, and no inventory is fabricated. In the default `all` and
   `read-only` access modes new resources are available immediately; in
   `custom` they persist as grants defaulting to **disabled**, and existing
   enable/disable choices are always preserved on rediscovery.

## Access modes (approved onboarding default, 5 Dec 2026)

Each connection stores `access_mode`:

| Mode | Requested scopes | MCP catalogue | New assets |
| --- | --- | --- | --- |
| `all` (new default) | Every audit-free service and write scope | Every non-destructive tool for a consented service, plus destructive tools only after Advanced permission | Enabled |
| `read-only` | Every audit-free read scope | Read tools only | Enabled |
| `custom` | Explicit services/writes | Only explicit asset and tool grants | Disabled |

Consent is the authority in `all` and `read-only`: a read tool is listed when
all read scopes for its service appear in the encrypted grant's
`granted_scopes`; a write tool also needs the service's write scopes. Partial
Google consent therefore leaves those tools out instead of producing
"enabled but can't run" drift. Google still enforces the account's own access
to each resource.

Two boundaries remain server-side in direct modes:

- **Writes need a first-party approval.** Every public MCP write that consent
  auto-enabled returns `approval_required` with a URL before provider
  dispatch. The signed-in owner approves the exact canonical arguments in
  `hosted_mcp_action_approvals`; the client retries the identical call once,
  and a replay or changed argument is refused. The Chat bridge keeps its own
  durable approval and is never prompted twice.
- **Destructive tools are off by default.** `drive_share`, `appscript_run`,
  deletes, replaces, publishing and other runner-destructive operations use
  the runner's shared potential-destructive classification. That includes
  always-destructive tools and tools whose explicit arguments can replace or
  remove content (`docs_write` replace, `slides_replace_text` empty
  replacement, `forms_publish` unpublish, empty range/note replacement and
  wildcard Admin updates). They are absent until the account's Advanced
  "Allow delete, replace and publish tools" permission is on, and even then
  each call still needs the exact-argument approval. The runner still checks
  the exact arguments before provider dispatch.

`drive.file` keeps its selected-file boundary: Drive, Docs, Sheets and Slides
`file` tools require an enabled Picker-selected or app-created file grant even
in direct modes. A caller-supplied file ID never synthesizes a grant and is
denied unless that exact file was selected.

Scope categories are unchanged by this feature: identity (`openid`, `email`)
is always requested; `drive.file` is the non-sensitive Drive scope and remains
selected-file only; the existing sensitive read/write scopes in
`internal/hosted/policy/services.json` are requested only for their consented
services; restricted Gmail, full Drive (`drive`) and Drive Activity stay
excluded from the audit-free product.

Existing rows migrate to `custom`, so no account widens silently. Changing a
mode is an explicit settings action recorded as an audit event and never
changes Google scopes or rewrites saved Custom asset/tool grants (so
All -> Custom preserves earlier opt-outs). Reconnect applies the mode only
after Google confirms the grant, and uses `login_hint` so the same account is
preselected. Migration order is `0008_mcp_action_approvals.sql` then
`0009_access_mode.sql`.

## Binding and replay resistance

- The state token is 256-bit random; only its SHA-256 hash is stored.
- Callbacks must present the raw state, and the stored record must match the
  authenticated tenant, the exact Clerk session ID that started the flow, and
  an existing connection (compound FK cascades the record with its
  connection).
- Consumption is atomic (`UPDATE ... consumed_at IS NULL RETURNING`), so a
  second callback for the same state is rejected as a replay. Cross-tenant and
  sibling-session callbacks are rejected without consuming the binding.
- The same Google identity (subject or verified email) cannot be connected to
  two connections; reconnects require immutable subject equality on that
  connection. A conflicting callback never replaces another connection.

## Credentials at rest

Refresh credentials are stored as AES-256-GCM ciphertext + 12-byte nonce +
`key_version` only (`hosted_connection_credentials`). The root key is a
Worker secret, never D1/KV/git:

| Variable | Meaning |
| --- | --- |
| `GOG_HOSTED_CREDENTIAL_ENCRYPTION_KEY` | Standard base64 of 32 random bytes; provisioned as key_version `1`. |
| `GOG_HOSTED_CREDENTIAL_ENCRYPTION_KEYS` | Optional rotation map `{"<version>": "<base64 32B>"}`; encryption always uses the highest version, decryption resolves the stored version. |

Each ciphertext is authenticated against the tenant, connection, and key
version (AES-GCM AAD), so moving a ciphertext between connections fails.
Credential material never appears in API responses, logs, MCP payloads, or
audit rows; audit details stay inside the state package's allowlist.

## Environment

Set on the Worker by the coordinator (values never committed):

| Variable | Kind | Purpose |
| --- | --- | --- |
| `GOG_GOOGLE_OAUTH_CLIENT_ID` | non-secret | Central web OAuth client ID (project `gog-marketing-prod`). |
| `GOG_GOOGLE_OAUTH_CLIENT_SECRET` | secret | Central web OAuth client secret. |
| `GOG_GOOGLE_OAUTH_REDIRECT_URI` | non-secret | `https://gog-marketing.rajeev-sgill.workers.dev/oauth/google/callback` (must match the registered URI exactly). |
| `GOG_GOOGLE_OAUTH_AUTH_URL` / `_TOKEN_URL` / `_USERINFO_URL` / `_REVOKE_URL` | non-secret overrides | Staging/test endpoint overrides; defaults are Google's canonical endpoints. |
| `GOG_HOSTED_CREDENTIAL_ENCRYPTION_KEY` | secret | Root encryption key (32-byte base64, version 1). |
| `GOG_HOSTED_CREDENTIAL_ENCRYPTION_KEYS` | secret (optional) | Rotation map (see above). |
| `GOG_CLOUD_RUN_SERVICE_URL` | non-secret | #63 Go discovery runner endpoint (absent until #63). |
| `GOG_RUNNER_INVOCATION_TOKEN` | secret | Runner authentication token. |
| `GOG_HOSTED_OAUTH_STATE_TTL_SECONDS` | non-secret (optional) | State lifetime; default 600 s. |

## Routes

| Route | Auth | Behaviour |
| --- | --- | --- |
| `GET /api/google/connections` | required | Tenant-scoped connection list: verified identity, status, scopes, discovery outcome. No credentials, no tenant ID. |
| `POST /api/google/connect` | required | Starts the flow. Body: `{"services": [...], "writeServices": [...]}` (new connection) or `{"connectionId": "...", "services": [...]}` (reconnect). Returns the bound authorization URL. |
| `GET /oauth/google/callback` | required | Completes the flow; HTML browsers redirect home with a fixed safe outcome, API clients receive the connection view + discovery outcome. |
| `POST /api/google/connections/:id/disconnect` | required | Best-effort Google revocation, then deletes the connection, credentials, and grants. |
| `POST /api/google/connections/:id/refresh` | required | Validates/refreshes the stored credential. |

## Distinct user-facing outcomes

Every error carries both a human message and a machine code; provider
exception text is never echoed:

| Code | HTTP | Meaning |
| --- | --- | --- |
| `operator_config_missing` | 503 | Operator-side Google/encryption configuration missing (never "please reconnect"). |
| `consent_denied` | 403 | The user denied Google consent. |
| `state_unknown` / `state_expired` / `state_replayed` | 400/410/409 | Callback not bound, stale, or already used. |
| `callback_wrong_tenant` / `callback_wrong_session` / `callback_wrong_connection` | 403 | Callback does not match the starting tenant, Clerk session, or intended connection. |
| `google_api_error` / `google_unavailable` | 502 | Google service failure / unreachable. |
| `google_identity_failed` | 403 | Returned identity (or OIDC nonce) could not be verified. |
| `identity_conflict` | 409 | The Google account is already connected elsewhere (or a reconnect would change the account). |
| `connection_not_found` | 404 | The connection no longer exists. |
| `needs_reconnect` | 409 | Google grant expired or was revoked (credential dropped; grants preserved). |
| `scope_blocked` | 403 | Grant contains excluded or unknown scopes; never persisted or sent to the runner. Historical restricted grants require disconnect/revoke and fresh supported consent. |
| `discovery_unavailable` / `discovery_error` | — (informational) | Discovery runner not configured (#63) or failed; existing grants untouched. |
| `discovery.empty` (`status: "empty"`, detail `no_resources`) | — (informational) | Discovery succeeded with zero resources — distinct from failure. |

Clerk sign-in failures keep their #61 outcomes (503 not configured, 502
authentication service unavailable, 401 unauthenticated).

## Limitations / follow-ups

- Resource discovery is explicitly unavailable until the #63 Cloud Run Go
  execution service exists; the Worker never re-implements Google discovery.
- OIDC id_token signatures are not verified; the TLS-exchanged access token's
  userinfo call is the identity authority (matches the Go control-plane's
  provider). Nonce and audience claims are checked as defense-in-depth.
- Google revocation on disconnect is best-effort; local credentials are always
  removed, and connection records cascade-delete credentials, grants, and
  OAuth state.
- Real-browser owner acceptance (consent, multi-account, restart persistence)
  is the coordinator's #62 acceptance run against the deployed Worker; the
  unit/integration suites here use real Clerk SDK verification and real
  Miniflare D1 but no live Google consent.

### Repair security contracts

Cookie-bearing POST mutations require an exact same-origin Origin that is in
the configured Clerk authorized-party allowlist, plus application/json. Missing
or foreign Origin, simple forms, and malformed connect JSON fail before any
mutation/provider call. Bearer-only API requests may omit Origin; a supplied
Origin must match. Browser callbacks (Accept: text/html) redirect to the
protected home with only a fixed outcome code; API callbacks retain safe JSON.
When Clerk itself fails terminally (missing configuration 503, provider auth
service failure 502, rejected/expired session 401, inactive tenant 403, or an
unexpected 500), browser callbacks receive a static branded HTML notice — no
Clerk SDK load, no raw auth/provider errors, and the code/state query is
stripped client-side from the address bar — while API callbacks retain the
corresponding safe JSON status.
Reconnect uses immutable Google sub equality, not email, and retains eligible
hosted consent selections without adding excluded historical scopes. Actual
returned scope metadata is authoritative, including partial consent. Failed new consent/code exchange does not prove the old
stored grant revoked: operator/transient/denial failures leave its health and
credentials unchanged. Only invalid_grant from stored-credential refresh marks
needs_reconnect. Gmail gmail.readonly and Drive drive.readonly are RESTRICTED and now excluded;
read-only is not a Google verification classification. The current central app
is Testing with two owner test users, not a verified public beta; #69 remains
the public-launch gate.

## Google Picker selected-file onboarding (#79)

The authenticated UI offers **Choose Google files** for a connected account.
`POST /api/google/picker/start` takes only `connectionId`, returns a one-use bound
session plus the ephemeral token required by Google's JS Picker, and sends
no-store/no-referrer headers. This is the deliberate ephemeral-only exception to
credential-free API views; no refresh token/client secret is exposed.
`POST /api/google/picker/complete` accepts `connectionId`, `pickerSession` and up
to 20 exact `fileIds`; account, names, MIME claims and arbitrary URLs are rejected.
The trusted Go runner verifies each ID using the actual `drive.file` token.
New Drive/Docs/Sheets/Slides/Sites grants remain disabled; saved tools are separate.
A partial rejection count is surfaced without raw provider errors.

Operator variables: `GOG_GOOGLE_PICKER_API_KEY` (public restricted key) and
`GOG_GOOGLE_PICKER_APP_ID` (same OAuth project's number). Missing configuration
is not a request to use full Drive scopes. Production configuration and real
Picker acceptance remain unverified; see [readiness](audit-free-readiness.md).
