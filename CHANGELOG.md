# Changelog

## 0.41.1 - Unreleased

- Search Console diagnostics: add five read-only derived commands under `gog searchconsole diagnostics` (alias `diag`) plus matching read-only MCP tools: `striking-distance` ranks queries at 4–20 by estimated click gap, `ctr-leak` flags pages below a position-based CTR prior, `cannibalization` groups queries where multiple pages compete, `index-audit` diffs a previous window to find dropped pages (and can inspect a capped URL list), and `question-clusters` groups queries by intent for AEO planning. All reuse the existing `webmasters.readonly` scope with no new Google API, default to the 28-day window ending 3 days ago, auto-resolve a single visible property, and label the CTR curve and AEO flag as internal heuristic priors. Scoring, quotas and examples are documented in `docs/gsc-diagnostics.md`. (#167)

- Hosted BigQuery saved reports: add the read-only `bigquery_saved_report` tool and `gog bigquery reports run`. The first report, `google_ads_campaign_daily`, runs one fixed SQL template over the owner-curated `google_ads_reporting` view with bound `DATE` parameters, a 31-day inclusive window, `LIMIT 1000`, a dry run before execution and a 1 GiB hard `maximumBytesBilled` cap on both requests. The hosted runner recomputes the expected SQL, parameters and cap from the tool arguments and admits only `jobs.query` plus the result fetch for the job it created, so caller SQL, a second project or dataset, destination tables and sessions are denied. The existing `bigquery` scope is reused; no restricted scope or Ads API was added. The tool is Custom-only and requires an explicit persisted billable opt-in plus exactly one enabled project grant on the same connection, so All/Read-only consent never bills a caller-chosen project and an All-mode auto-enabled project needs a fresh opt-in after switching to Custom; the access diagnosis and Settings action report the same three requirements; results use a `LIMIT 1001` sentinel so 1000 rows succeed and 1001 fail with "narrow the date range" instead of truncating. Empty results are documented as coverage, not transfer failure, and currency stays unblended. GA4 is deferred pending an owner-approved view.

- Hosted chat recovery: when a turn fails after completed Google reads but before any reply text, the saved tool results stay on the thread and the failure card makes "Summarize what was fetched" the primary action, with Retry labelled as rerunning the Google tools. The summary re-prompts only the saved results with Google tools disabled server-side, so it cannot repeat a read or execute a write; it uses the same selected model, privacy filters and request budgets, never falls back to another model, and is refused while a tool call or approval is pending. A normal turn and the summary claim one instance-wide inference slot before auth or budget in both directions; every UI send path shares one gate and the socket refuses a new chat request before its user message is saved, so no tab can save a turn mid-summary; the refusal says not sent and the tab rolls the optimistic bubble back to the composer. A completion is discarded if the transcript tail changed, only a `stop` finish is saved (provider/HTTP failures keep their own code; a cut-off stream adds nothing), the whole request is bounded below the browser timeout, and summary turns log `where: summary`. A pre-text interruption also disables native auto-continuation, which would otherwise replay the reads. Workerd regressions cover persisted tool outputs, a provider error chunk, a truncated upstream body, a dropped tab transport, both two-tab orderings, a refused mid-summary send that saves no user message, stale discard, client stop and a length finish that adds nothing; the real built UI is browser-tested for the primary summary button and explicit retry label, and the combined #159 build is browser-tested with the same shared gate.
- Analytics method completion: add the remaining consented GA4 Admin v1alpha reads — full account resources, change history, account/property access reports, account data sharing, attribution, Google Signals, reporting identity, user-provided data, AdSense/DV360/Search Ads 360 links and proposals, calculated metrics, conversion events, expanded data sets, reporting annotations, rollup source links, subproperty filters/sync configs, Firebase links, data stream global site tag/enhanced measurement/data redaction, event edit rules and SKAdNetwork schemas — plus attribution/Google Signals/reporting-identity settings writes, account rename, expanded data sets, rollup source links, calculated metrics (with a validated client-assigned ID), conversion events, channel groups, event create/edit rules, Measurement Protocol secrets, subproperty filters, reporting annotations, SKAdNetwork schemas, subproperty sync mode and data-stream enhanced-measurement/data-redaction writes, GA4 Data v1beta audience export list/get/query/create, and a typed Data v1alpha REST adapter for property quotas, report tasks, audience lists and recurring audience lists (the generated Go client still omits those methods). Every tool has an exact property, stream or account path and fixed selectors; audience and report-task creates require one-use exact-argument approval in Custom as well as direct modes, and only the exact query POSTs are read-only. Measurement Protocol `secretValue` is never returned: list/get expose only name, display name and a presence marker. User-level audience, access-report and change-history commands stay CLI-only until a distinct exposure permission and revoke path ship with the #159 UI; delete/replace/publish consent never enables them. Rollup source-link and subproperty-filter writes also stay CLI-only until both property IDs can be authorized under one connection. Hosted change history, when re-enabled, is a single bounded page. No scope or consent changed. The remaining matrix classifies access-binding scope gaps, destructive/config writes, cross-party links, account provisioning, legal acknowledgements and the retired Search Console mobile-friendly method in `docs/hosted/analytics-method-coverage.md`.


- Hosted chat: add a read-only Google access diagnosis that explains missing account, service, property/site or tool access from the same tenant-scoped grants as hosted MCP, and returns one validated Settings action with an exact account/section focus, a single account choice when ambiguous, and a "Check again" reread. Opening the action never starts consent or changes grants. The same allowlisted actions register through browser-native WebMCP when the browser provides it; unsupported browsers are unaffected. The signed-in React workspace opens the exact account, asset or tool with a chat return link, fixture-tested at desktop and mobile widths. WebMCP registration is fixture-tested for sync and async denial and cleanup; no trial token is configured, so no live browser trial is claimed. (#155, thanks @Rajeev-SG)

- Add GA4 pivot, batch, funnel, compatibility and filtered reports, plus audience, property, channel group, BigQuery link and event rule tools. Add Search Console query filters, freshness and pagination, and site removal. Hosted MCP uses browser confirmation for GA4 property and audience changes and Search Console site addition and removal.
- Hosted onboarding: approved "ready by default" flow. Connecting an account now asks Google once for every audit-free service and ends on a ready screen with the MCP link and copy button; no Data access or AI tools screen is needed before an agent can read. Each connection stores `access_mode` (`all` for new accounts, `read-only`, or `custom`), MCP lists tools from the granted service scopes (so partial consent omits only the unshared services), and discovery enables new assets in the direct modes. Existing accounts migrate to `custom` and keep their choices until the owner opts in from Home; switching modes is audited and never changes Google scopes. Reconnect uses `login_hint` and applies the mode only after consent. Read-only and exact choices remain under each account's Advanced section; existing Settings destinations are unchanged. Every auto-enabled public MCP write now requires the first-party exact-argument, one-use browser approval; destructive tools use the runner's shared potential-destructive classification, including argument-dependent replacement/publish/clear cases, and stay off until an explicit Advanced permission (no implicit All permission), with Drive/Docs/Sheets/Slides file tools still limited to Picker-selected or app-created files. All -> Custom preserves saved Custom opt-outs. Chat keeps its own durable approval. Chat modules are untouched.

- Hosted chat reliability: the owner's default model is now the paid `deepseek/deepseek-v4.1-flash-1017` with verified ZDR/tool routing and independent free/paid request counters that still reserve against the monthly money caps. A saved model choice (including the old free default) is kept; only an absent or retired saved model uses the new default. Retryable provider start failures (including network errors) get one same-model retry before output, while failures after visible text are not retried and never fall back to free. Tool results are rebuilt from the MCP structured value with sample rows, complete totals and the paging cursor; long replayed histories are trimmed only for the model, transient Clerk outages hold outbound frames while inbound mutations fail closed, expired approvals recover as one typed notice with no dispatch, and redacted structured chat logs plus Workers observability are enabled.

- Marketing launch capabilities: add `searchconsole sites add`, DNS TXT domain ownership verification (`searchconsole verification token|verify`, using only the least-privilege `siteverification.verify_only` scope and never `owners` delegation), `analytics properties create` (typed account/display name/time zone/currency, dry-run aware), and the read-only `analytics realtime` report for `eventName`/`eventCount`. The signed-in hosted app exposes setup writes through Chat's one-use approval for the exact arguments and exposes realtime reads to external MCP; the existing `analytics datastreams create` stays available so a new property can be completed with its data stream. Re-authorize Search Console once to grant the added verification scope. (#149)

- Hosted workspace information architecture: the sidebar is now just Home, Chat and Settings, with a badge when something needs you. Settings is one hub with real sub-pages (Overview, Google accounts, Data access, AI tools, Activity, Connect AI apps). Overview lists what needs attention, most urgent first, each with the button that fixes it, then summarises every area; each section in the Settings nav is flagged when it needs attention. Each Google account is now managed in one place, and Data access and AI tools use an account picker instead of a second account list. AI tools shows only services the account shares, and enabled tools for unshared services are flagged "can't run". Old `/data`, `/access` and `/connect-ai` links redirect permanently. (#146 D05, D03 taxonomy)
- Hosted activity log: Settings › Activity shows real audit events from D1 in plain language (AI tool runs, blocked or failed requests and why, saves, connections), grouped by day, with Problems, AI tool use and Setting changes filters. `GET /api/activity` returns only allow-listed metadata for the signed-in tenant. (#146 N01)
- Hosted chat: the sidebar uses the shared navigation component (L09); rename and delete use the shared dialog and buttons from `src/ui`; "New chat" no longer creates another empty conversation when the open one is still empty, and a conversation still called "New chat" takes its name from the first message. The permissions note links to Settings. (#146 C07)
- Hosted Connect AI apps: plain-language set-up for ChatGPT, Claude and Codex replaces the Codex-only, engineering-worded panel. (#146 §3)
- Hosted hosting: browser pages on `workers.dev` redirect (308) to the canonical domain, where production Clerk sign-in works. MCP, OAuth, API and runner-identity routes are not redirected. Request-access shows a contact address when `GOG_CONTACT_EMAIL` is configured. (#146, P03)
- Hosted accessibility: new browser checks for reflow at 320 CSS px (400% zoom) on every workspace page and a keyboard-only walk-through (skip link, Settings sections, account picker, visible focus). (#146 §3)

- Hosted workspace: Home is now a React app split into real pages: Home (`/`), Google data (`/data`), Access (`/access`) and Connect AI (`/connect-ai`). Old `/#…` links still land on the right page. Controls come from a new component library (`src/ui`) built on React Aria Components and styled with the existing tokens: accessible dialogs replace every browser `confirm()` pop-up (disconnect, allow changes, allow deletion, discard changes), the account menu, checkboxes (with a tri-state select-all for assets), search fields, the Reads/Changes filter, tool-group disclosures and vertical service tabs all get full keyboard and screen-reader support. Workspace rules moved into a tested module (`src/workspace/model.ts`). (31 Oct audit D05, N04; #146)

- Hosted production: the Worker now also serves `gog-marketing.rajeevg.com` (a Worker custom domain; `rajeevg.com` DNS moved to Cloudflare on 2 Nov 2026) and uses the production Clerk instance there. `workers.dev` stays enabled for the runner WIF issuer. (#146)

- Hosted sign-in: keep the Clerk authentication-strategy badge inside the provider card edge and darken the GA service-mark and Clerk footer text for contrast. (#107, thanks @Rajeev-SG)

- Hosted live acceptance: clear the native Clerk loading placeholder and constrain its heading typography; show safe, actionable native failed-turn notices instead of blank chat replies, including on reconnect. No provider, privacy, paid-fallback or Google permission changes. (#107, #108, #110, thanks @Rajeev-SG)

- Hosted permissions: one save model. Asset and tool choices for an account are reviewed together in a single sticky save bar. It appears only while there are unsaved changes, summarises them, and offers Cancel (discards both) and Save (tools first, then assets; a failed tool save stops before the asset save so nothing is lost). The separate "Save tool permissions" button is removed. PRODUCT.md and DESIGN.md record the decision. (31 Oct UX audit D03)

- Hosted asset picker: rail labels are left-aligned with right-aligned counts. The footer is attached to the panel and shows "N assets selected" with Cancel (discard unsaved changes) and Save. Searching shows "Showing X of Y assets matching …". Identical "Available" pills are removed, tool groups say "can edit" rather than "change tools", and permission controls get 44px touch targets on phones. (31 Oct design review DR07, DR09, DR13; UX audit D03 wording, L06, L12)

- Hosted public pages: unknown browser routes now get an HTML "Page not found" page with recovery links, while API and protocol paths keep JSON 404s. /about is now a plain-language "Help & privacy" page in the shared public shell, with a #help FAQ that Home and chat Help link to. Draft policy and verification are still described as unfinished. Headings drop forced line breaks and use balanced wrapping. Sign-in has one page title, hides Clerk's duplicate header and uses flat brand controls. Request-access explains that there is no public sign-up. All pages get a favicon. (31 Oct UX audit P01, P02, P03, L07, L08; design review DR08, DR12)

- Hosted chat design: chat now uses the same button set, radii and neutral text colours as Home, with blue kept for links and actions. Your messages are right-aligned bubbles and Gog's replies are full-width prose; the visible "YOU/GOG" labels are now screen-reader text. There is one focus ring on the composer, the model picker is a quiet toolbar rather than a second card, and a disabled Send looks disabled. The delete dialog puts Cancel first and styles Delete as destructive. The permissions note is compact, non-covering and links to "Google data". The header gains Help. (31 Oct design review DR01, DR04, DR05, DR06, DR13; UX audit C04, C06, L09, L10, L11)

- Hosted design system: collapse 25+ type sizes and 7 radii into a six-step type scale (12/14/16/20/28/display), three weights and a 6/10/pill radius scale shared by Home and chat. Home follows render 02: KPIs first, a setup banner only while setup is incomplete, compact clickable service rows with neutral glyphs and correct per-service account counts, and a one-line access-model strip in place of the duplicate account list. Nav labels now name their real destinations ("Access", "Connect AI"). Phones use the bottom bar only. Account menus close on Escape, outside click and navigation, and name their account. (31 Oct design review DR02, DR03, DR07, DR10, DR11; UX audit D02, D04, D05, L01–L05, L13, N01–N04)

- Hosted chat UX: a failed reply now shows once, as a danger notice with Retry on the assistant turn, instead of a blank "GOG" bubble, a green status pill and a second alert. Provider rate limits (HTTP 429) get their own "free model service is busy" message, separate from our own usage limits. Model details show today's usage, shared free capacity and the local reset time in plain language. The model select keeps short option labels so it no longer pushes the composer and Send off-screen at 390px; unavailable-model reasons move into the details list. Upstream 402/403 responses are now reported as provider failures too, so "usage limit" only ever means our own counters: production D1 showed 3 of 100 daily requests used when the audit hit the limit message, so the limit came from OpenRouter, not from us. (31 Oct UX audit C01, C02, C03, C05)

- Hosted workspace: switching to an account with no assets now resets the asset summary instead of keeping the previous account's "selected / all services healthy" figures. The asset panel names the Google account, and the selected account card is highlighted. (31 Oct UX audit U03, D01)

- Code quality: add pinned Knip/duplication checks and repeatable bundle metrics for hosted app/state/tracking entry points. Remove only unreferenced type declarations and unnecessary export markers; no runtime logic, dependencies, tests or generated artifacts are removed, and the production bundle is unchanged. (#109, #110, thanks @Rajeev-SG)

- Security gates: add pinned local Gitleaks/zizmor PR checks and nightly Semgrep/OSV/Trivy source, dependency, config and local-image scans. Keep source private and CodeQL deferred; retain precise fixture/workflow exceptions with expiry and report unresolved dependency findings rather than silently suppressing them. (#106, #110, thanks @Rajeev-SG)

- Hosted workspace UX: add a marketer-first public entry, branded invitation/session/outage states, native Clerk sign-in framing, ordered onboarding and searchable service-grouped exact-tool permissions. Preserve account/file boundaries, explicit write/destructive consent and API errors; compact chat model details and keep mobile empty conversations readable. Fixture-tested, with live authentication acceptance separate. (#107, #110, thanks @Rajeev-SG)

- Hosted security: patch pgx protocol/SQL advisories with5.9.2, HTTP/2 advisories with x/net0.60.0, compression advisories with1.18.7, Node build/test dependency advisories with bounded patch pins, and Go runtime advisories with a1.27.3 toolchain/digest-pinned container build plus compatible pinned lint tools. Malformed pgx decoder regressions fail on the old package and pass after upgrade; server-side decoder exposure is not claimed for this PostgreSQL-client app. No production deploy or module language-minimum increase. (#106, #110, thanks @Rajeev-SG)

- Hosted security: patch the transitive MCP OAuth credential-forwarding advisory with agents0.28.1 and patched MCP peers; keep remote MCP management inaccessible to chat clients. Native-runtime regression covers denied inherited management/lifecycle RPCs and private routes while retaining model/history access. No production settings or Google scopes change. (#106, #110, thanks @Rajeev-SG)

- Hosted chat: add Xing4.0 Free as a tool-capable, listed-ZDR alternative; retain MiniMax/Nemotron choices as disabled with an explanation after public metadata showed no ZDR endpoints for those free variants. Keep existing thread selections visible rather than silently switching them. All privacy/price/budget controls remain unchanged; metadata is not live inference acceptance. (#108, #110, thanks @Rajeev-SG)

- Hosted chat: add a per-conversation model selector with openrouter/free default, curated free alternatives, preserved history/drafts/Google approvals, strict privacy and no automatic paid fallback. Count provider steps with atomic shared/tenant request, token and cost budgets. Paid models require explicit owner opt-in, verified existing provider hard caps and configured budgets; no production settings are changed. Fixture-verified native RPC/D1/SDK and mobile/desktop selector behavior; live provider acceptance remains separate. (#108, #110, thanks @Rajeev-SG)

- Hosted workspace: finish 68 remaining eligible Docs/Drive/Sheets/Slides operations in a coherent batch, preserving typed native handlers, selected-file and exact-tool grants, destructive approvals, existing scopes and no-replay writes. Includes structured editing, same-file table/value operations, raw reads, sharing and file workflows. Precisely classify two authorization-design blockers (Docs secondary file chips and copy-then-edit Slides templates); no eligible inventory is left unexplained. Fixture-tested, unverified live; chat starter allowlist unchanged. (#97, #110, thanks @Rajeev-SG)

- Hosted Docs/Drive: complete 14 selected-file comment lifecycle operations through native handlers, including quote location in Docs. Require existing drive.file scope, exact tool/file grants, write approval and destructive authority for deletion. Inline bounded text only; no raw anchors or local files, and uncertain writes are not retried. Fixture-tested, unverified live; not added to the integrated chat starter allowlist. (#97, thanks @Rajeev-SG)

- Hosted Docs: add 18 selected-document structural and table editing operations: headers/footers, footnotes, breaks, blank tables, person/date chips, row/column insertion/deletion, merge/unmerge and pinned headers. Exact tool/file grants and chat approval remain required; deletion requires destructive authority. Inline inputs only and uncertain writes are not retried. Fixture-tested, unverified live. (#97, thanks @Rajeev-SG)

- Hosted Drive: expose native permission listing, sharing audit and user-permission audit for one explicitly granted file under existing drive.file scope. Preserve pagination and local user/domain filtering; reject folder enumeration, alternate file paths and media downloads. Chat reads require no write approval and recheck fresh authority. Fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- Apps Script: add native and hosted deployment update to an immutable version, preserving omitted description/manifest settings and supporting explicit description clearing. Exact deployment GET/PUT, account-wide destructive permission, one-use chat approval and no-retry behavior remain enforced. No concurrency precondition is available. Fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- Apps Script: add native and hosted deployment deletion, with exact project/deployment DELETE guards, existing deployment scope, destructive permission and one-use chat approval. Native confirmation and no-retry semantics remain enforced. Fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- GA4: add native metadata retrieval and hosted `analytics_metadata_get` for an explicitly enabled property, using Analytics Data API read scopes and exact property/tool grants. No new OAuth scopes; fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- Hosted Slides: expose native slide new/duplicate/move/delete through exact `presentations.batchUpdate` methods, selected-deck/tool grants and chat approval. Preserve native zero indexes and predefined/exact layout choice; deletion requires destructive permission. All four mutation tools disable uncertain-response retries. Fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- Hosted Docs: expose native text/paragraph formatting, page layout and section columns with exact document/tool write grants and chat approval. Preserve explicit false/zero and margin-only mode; no files, raw masks or persisted batches. All three commands disable mutation retries. Live verification pending. (#96, #97, thanks @Rajeev-SG)

- Hosted Docs: add literal insert, range/anchor delete, default-body clear and first/all literal find-replace through native handlers, exact document grants and chat approval. Delete/clear/empty replacement require destructive authority. Text edits are single-attempt; clear bypasses sed's independent retry loop while preserving native body/no-op behavior. No files, stdin, markdown or arbitrary batch/sed inputs. Fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- Tasks: add task-list metadata get, title-only rename, irreversible list deletion and task move/reorder/reparent, including same-account destination lists. Use existing Tasks scopes/account tool grants and chat approval; default deletion is blocked, title limits preserved and mutation retries disabled. Explicit IDs only; no list-title lookup. Fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- GA4: add typed CLI, hosted MCP and chat retention-settings read/partial update using existing Analytics scopes and exact property/tool grants. Retention changes require destructive authority and chat approval; preserve explicit false, reject wildcard/raw updates and disable uncertain-write retries. Advanced event durations still require an existing GA4 360 property. Fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- Hosted Docs: add literal UTF-16 range search and named-range create/delete/plain-text replacement through native handlers, selected-document grants and existing scopes. Preserve ambiguity/revision checks, readback and one-use chat write approval; delete/empty clearing require destructive permission. No server-file or markdown inputs. Fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- Hosted coverage: review all 164 remaining non-deferred native operations against source and current official method scopes; distinguish eligible adapters, resource/runtime/billing design, owner exclusions and scope-boundary blocks from paid Google security assessments. Correct fixed raw-read false exclusions and map Forms raw to existing forms_get without duplicating a tool. No new consent or runtime permissions. (#96, #97, thanks @Rajeev-SG)

- Apps Script: expose deployed function execution through hosted MCP and all Apps Script tools through chat. Execution is an explicitly enabled, account-wide destructive capability, not a selected-file sandbox; reject BigQuery-authorised tokens and all scopes outside the existing audit-free allowlist. Preserve native deployment/parameter handling, add a no-network dry run, disable automatic execution retries, and retain exact one-use chat approval. Google API-executable/shared-standard-project setup and all required script scopes remain necessary; fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- Apps Script: add native and hosted all-file source push, immutable version creation, version-pinned deployment creation, and explicit bound-project creation. Hosted source replacement and deployment require destructive tool permission; bound creation requires an explicitly enabled parent-file grant. Native local pull remains available. Management uses existing script scopes; hosted execution remains separate work, not a blanket paid-audit requirement. (#96, #97, thanks @Rajeev-SG)

- Hosted Sheets: add native named-range creation, partial updates and destructive deletion, plus inline note set/clear under exact tool/file write grants. Empty notes additionally require destructive permission; note-file input stays unavailable. Preserve native resolution and POST cancellation. Fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- Hosted Sheets: expose fixed-size/auto-fit row and column resizing plus merge/unmerge via native handlers and exact selected-file/tool write grants. Merge additionally requires destructive permission; native range/type semantics and zero indexes are preserved. Fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- Hosted Sheets: expose selected-range notes, hyperlinks, user-entered/effective formatting and cell/table-derived validation reads through native handlers and exact tool/file grants. Preserve named-range handling and execution cancellation; returned links are not fetched. Fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- Hosted Sheets: add selected chart, named-range and table detail reads through native handlers, exact tool/file grants and existing read scopes. Preserve native ID/name resolution and chart-request cancellation; no arbitrary metadata proxy or mutations. Fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- Hosted Docs: expose native header/footer inventories and pending suggestion reads, including optional tab selection, under exact selected-document/tool read grants. No header/footer or suggestion mutations; fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- Hosted Drive: add bounded revision metadata listing and selected-revision retrieval through native handlers, exact selected-file/tool grants and drive.file only. No content downloads, broad Drive scopes or arbitrary request options. Fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- Hosted Docs: add native tab creation (optional title, position, parent and icon), renaming and destructive deletion under exact selected-document/tool write grants. Fixture-tested, unverified live; no arbitrary batch requests or new OAuth scopes. (#96, #97, thanks @Rajeev-SG)

- Hosted Forms: add native question creation across all eight types and quiz grading, selected-question moving and destructive deletion under exact tool/file write permissions. Append and zero indexes preserve native semantics; no arbitrary item JSON, publishing or watch mutations. Fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- Hosted Slides: add explicit all/page/object literal text replacement and selected-slide skip/unskip through existing native handlers and exact write-tool/file grants. Empty replacement additionally requires destructive permission; raw text, UTF-16 object edits and explicit false values are preserved. Fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- Hosted Slides: add selected-presentation metadata, slide reads and literal UTF-16 text locate through existing native handlers and exact tool/file grants. `slides_info` requires `drive.file` for its actual Drive metadata check; slide/page IDs do not create extra resource grants. Fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- Hosted Docs: add selected-document structure, headings, paragraphs, tables, images and named-range inventories through existing typed read handlers and exact tool/file grants. Fixed default views only; no new OAuth scopes, mutations, downloads or automatic grants. Fixture-tested, unverified live. (#96, #97, thanks @Rajeev-SG)

- Hosted Sheets: add explicitly selected-tab row/column freeze-unfreeze and tab reordering through native handlers, exact write-tool/file grants and existing approval controls. Zero values remain literal, unspecified freeze fields stay unchanged, and no duplication or arbitrary batch requests are exposed. Fixture-tested, live verification pending. (#96, #97, thanks @Rajeev-SG)

- Hosted Sheets: add selected-spreadsheet chart, named-range, table, banding and conditional-format inventories through existing typed read handlers and exact tool/file grants. No mutations, arbitrary field masks or OAuth changes; fixture-tested, live verification pending. (#96, #97, thanks @Rajeev-SG)

- Hosted Drive/Forms: add selected-file comment listing/retrieval and selected-form watch listing through native read handlers, exact tool/file grants and method-specific scopes. No broad Drive access, comment mutations or watch creation/renewal; fixture-tested, live verification pending. (#96, #97, thanks @Rajeev-SG)

- Hosted Docs: add selected-document metadata and tab-inventory reads through existing typed handlers and exact read-tool/file grants. No new OAuth scopes, content mutations or implicit resource permissions; fixture-tested, live verification pending. (#96, #97, thanks @Rajeev-SG)

- Hosted GA4: add account-summary discovery under an exact account-level tool grant and property inventory under one selected account grant. Fixed parent filters, native pagination and signed request guards preserve tenant/resource isolation; discovered properties remain ungranted. Fixture-tested, live verification pending. (#96, #97, thanks @Rajeev-SG)

- Hosted Workspace: add title-only blank Docs, Slides and Forms creation using existing native handlers and exact account-level write-tool grants. No parent/template/import/publish options or automatic file permissions are exposed; new-file reads still require explicit grants. (#96, #97, thanks @Rajeev-SG)

- Hosted Drive: add selected-file rename/copy and file-only trash through native handlers; preserve literal argument boundaries and reject folders, shortcuts, missing type or failed metadata verification before trash. Copies never gain automatic file grants. (#96, #97, thanks @Rajeev-SG)
- Hosted Sheets: add blank spreadsheet creation under an explicit account-level tool/write grant, with title-only input and no automatic permission on the returned file. Parent/template/source fields remain unavailable. (#96, #97, thanks @Rajeev-SG)

- Hosted inventory: generate native CLI-to-hosted and per-tool live-evidence matrices from canonical schemas/bindings; keep unaudited gaps explicit and existing-deployment representative proof separate from candidate acceptance. (#96, #97, thanks @Rajeev-SG)

- Readiness: distinguish infrastructure free tiers from separately paid OpenRouter chat inference; quota limits are not a monetary or £0 guarantee. (#69, thanks @Rajeev-SG)

- Hosted: expose native Apps Script deployment and version list reads with account/tool grants, official method scopes, exact project GET admission and bounded pagination. No OAuth changes, script execution or project mutations are enabled. Fixture pagination/denials are verified; live acceptance is pending. (#96)

- Hosted Sheets: add selected-spreadsheet tab creation, rename, destructive deletion and bounded number-format edits through existing native handlers and explicit account/tool/file permissions. Regenerated catalogue and signed transport/security fixtures pass; live Google acceptance remains separate. (#96, #97, thanks @Rajeev-SG)

- Hosted chat: add an explicit verified-user cohort while preserving owner history and live Clerk/tenant checks; isolate sidebar/history/drafts on account switches and cap model starts per tenant at 1,000 per UTC month. Malformed cohort configuration fails closed. Deterministic two-user/browser coverage is not live non-owner acceptance. (#98, thanks @Rajeev-SG)

- Hosted workspace: share desktop/mobile navigation with Chat; add independent saved chat threads, per-thread drafts, rename/delete and account-wide model budgets while preserving the original conversation. Prepare the Google verification scope packet/legal drafts and require privacy-preserving model routing. (#94, thanks @Rajeev-SG)

- Hosted chat: connect a bounded starter set of existing Google tools under saved account/tool/resource permissions; add exact-argument write approval, expiry/replay protection and visible tool results. Preserve owner-only Clerk access and the existing MCP execution/audit path. (#92, thanks @Rajeev-SG)

- Hosted chat: integrate the existing React/assistant-ui OpenRouter chatbot at `/chat` with shared Clerk sign-in, owner-only access and a fresh native conversation store; preserve standalone history and keep Google tools explicitly disconnected. (#90; imported from gog-marketing-chat PR #3, thanks @Rajeev-SG)

- Hosted onboarding: group the 13 priority service choices into readable Workspace/Marketing rows with labelled read/write controls, select-all services and clear-selection actions; keep deferred services out of new choices and writes separate. (#69, #79)

- Hosted: expose native Sheets spreadsheet metadata reads plus value-range appends and clears for a Picker-selected file under explicit tool grants; require USER_ENTERED import-source admission and destructive clear permission, with bounded inline values and no batch or validation-copy proxy. Fixture append/read/clear/metadata and denials verified; live acceptance pending. (#52, #79)

- Hosted: isolate the legacy asset-picker styles from Google Picker and preserve a sanitized Workspace-customer requirement for Drive Labels instead of a generic runner failure; retain account/resource/tool and credential-safety boundaries. (#52, #69, #79)

- Hosted UI: restore the approved marketer-facing application shell and reference states in the deployed Worker, with shared Go/Worker design tokens and components, quiet healthy-account actions, real loading and preserved-selection partial-failure states, onboarding completion, duplicate-account feedback and responsive asset management. (#50, #57)

- Hosted: isolate the app asset-layout CSS from Google Picker's own classes so real file selection is not squeezed by the page grid. Require destructive permission for GTM workspace version creation and surface compiler/sync failures. (#52, #79)

- Hosted: expose the complete 34-command native GTM surface with selected account/container grants, exact method/scope admission, inline-only mutation bodies and destructive deletion/publish permissions. Keep fixed catalogue permission batches usable beyond 128 tools; correct live Codex setup instructions and remove v2 consent prompts. (#52, #79)

- Hosted: discover customer BigQuery projects through the native paginated BigQuery API so project-granted tools can be selected in the product; exclude the platform project and keep discovered grants disabled. Preserve explicit-project local discovery. (#52, #79)

- Hosted: advertise enabled-account selectors in MCP schemas and require selection for ambiguous account-level tools; preserve tenant filtering and strip selectors before native dispatch. Follow pagination for GA4 Ads-link get. (#52, #79)

- Hosted: add native GA4 custom-dimension/custom-metric list/get/create/update/archive and GA4 Ads-link CRUD through selected-property/tool grants and exact method scopes; require destructive archive/delete permission without requesting adwords. Fixture persistence and denials verified; live acceptance pending. (#52, #79)

- Hosted: add six native BigQuery dataset/table metadata, schema and bounded row reads under explicit customer-project/tool grants and GET-only admission. Correct hosted consent to the official `bigquery` scope; exclude the platform project and SQL jobs pending billing/destructive safeguards. Fixture execution/denials verified, live acceptance pending. (#52, #79)

- Hosted v1: defer Photos Picker, Cloud Admin, Keep and Workspace Admin to v2; reject their consent/scopes while preserving the local CLI and selected-file Drive Picker. (#52, #79)

- Hosted: expose native Photos app-created media list/get/search with account/tool grants, photoslibrary.readonly.appcreateddata and exact library GET/search admission. Legacy general-library scopes/browsing and media writes remain excluded. Fixture reads/scope-path denials verified; download/Photos Picker and live acceptance remain pending. (#52, #79)

- Hosted: expose native People self-profile reads with account/tool grants, profile scope aliases and exact people/me admission. Disable legacy local-refresh-token fallback only for trusted hosted execution; normal CLI behavior remains unchanged. Fixture profile/unavailable-API handling verified; arbitrary-profile/directory/relations/raw adapters and real acceptance remain pending. (#52, #79)

- Hosted: expose native YouTube playlist list/create/delete with connected-account listing, approved youtube read/write scopes, exact playlist/query admission and destructive deletion permission. Preserve private creation defaults and avoid local API-key fallback. Fixture creation/list/deletion/scope denials verified; remaining YouTube families and live acceptance remain pending. (#52, #79)

- Hosted: expose native Classroom course list/get/create/update/delete with account/tool grants, approved course-method scopes, exact course endpoints and destructive deletion permission. Native planning/update masks remain intact; provider teacher/account privileges still apply. Fixture CRUD/scope-path denials verified; remaining Classroom families and live-role acceptance remain pending. (#52, #79)

- Hosted: expose native Chat space list/setup and text-message send with explicit account/tool grants, approved space/chat.messages.create scopes and exact endpoint admission. Restricted history/search/update/delete remain excluded; attachment/thread/member adapters are not implied. Fixture operations/scope-path denials verified; live Workspace acceptance and remaining partial Chat parity are pending. (#52, #79)

- Hosted: expose native Apps Script project metadata/content reads and standalone creation with account/tool grants, project-method scopes and exact project endpoint admission. No script execution, bound-file creation or local pull is enabled; indirect restricted target scopes remain excluded. Fixture reads/creation/scope-path denials verified; deployments/versions and live acceptance remain pending. (#52, #79)

- Hosted: expose native selected-form get/update/publish and response list/get with file/tool grants, exact Forms endpoints and destructive unpublish controls. Map authoritative Forms MIME from Picker and request audit-free drive.file for form selection; broad Drive access is unchanged/excluded. Fixture update/publish/unpublish/responses verified; creation/questions/watches and real acceptance remain pending. (#52, #79)

- Hosted: expose native Google Sites metadata/editor-URL reads only for enabled Picker-selected files using drive.file and exact file GET admission. No global Sites/Drive inventory, search or invented editor writes are enabled. Fixture file/scope denials verified; multi-file URL authorization and real Picker/Sites acceptance remain pending. (#52, #79)

- Hosted: expose native AdSense account list/get under account/tool grants, adsense.readonly and exact canonical-account GET admission. Preserve paging/all-pages controls; no Google Ads scope or mutations are enabled. Fixture reads/scope/path denials verified; remaining AdSense reporting/resources and live acceptance remain pending. (#52, #79)

- Hosted: expose native Meet space create/get/update/end with approved per-method scopes, account/tool grants, canonical space names and destructive conference-end controls. Preserve native config masks; browser opening stays disabled. Fixture creation/config persistence/end and scope denials verified; history/participants and live-role acceptance remain pending. (#52, #79)

- Hosted: expose native Groups member listing with explicit group-email lookup admission, validated provider-resolved membership paths and the existing read-only/account permissions. Both existing Groups command leaves now have callable tools; no writes are invented. Fixture success/malformed-name denials verified; actual Workspace role/live acceptance remains pending. (#52, #79)

- Hosted: expose native Workspace Groups listing with account/tool grants, cloud-identity.groups.readonly and fixed transitive-membership GET admission. Preserve native account query, pagination and Workspace prerequisites; no writes are registered. Fixture reads/scope denials verified; membership lookup and live-role acceptance remain pending. (#52, #79)

- Hosted: expose native Drive label-schema list/get with account/tool grants, drive.labels.readonly, exact label/revision GET admission and pagination/view controls. No broad Drive scope, schema writes or admin-scope bypass is added. Fixture reads/denials verified; selected-file label mutations and live acceptance remain pending. (#52, #79)

- Hosted: expose native Calendar event get/create/update/delete with selected-calendar grants, write scopes and destructive deletion controls. Reuse native field clearing, recurrence planning and explicit-ID execution without ambient aliases; foreign calendars and secondary-resource integrations remain denied. Fixture CRUD/read-back verified; full Calendar parity and live acceptance remain pending. (#52, #79)

- Hosted: fix Calendar event execution without local aliases or ambient configuration, reusing native listing/time-range logic with the explicitly selected calendar's timezone. Keep CLI aliases/user-timezone behavior unchanged and reject all-calendar/alternate selectors in hosted mode. Selected plus/hash IDs, date boundaries and foreign/disabled-calendar denials are fixture-tested; live acceptance and Calendar writes remain pending. (#52, #79)

- Hosted: discover calendars through the existing typed client with full pagination, deduplication, default-disabled grants and retained selections on rediscovery/failure. Support plus/hash calendar IDs in permission matching. Native Calendar event execution remains blocked by its local-alias config dependency; discovery is not event-functionality acceptance. (#52, #79)

- Hosted: expose native Contacts list/search/get/create/update/delete with explicit account/tool grants, contact IDs, supported scalar/list fields, etag-preserving updates and destructive deletion controls. Search honors Google's 30-result cap; file imports and etag bypass are not exposed. Fixture CRUD/clearing/persistence verified; full Contacts parity and live acceptance remain pending. (#52, #79)

- Tasks: serialize explicitly cleared titles/notes through the existing SDK's ForceSendFields without clearing omitted fields; remove the hosted rejection of these clears. Hosted status accepts Google's needsAction/completed values and uses undo for reset rather than pretending an empty status is valid. Native payload and fixture read-back regression tests pass; live acceptance remains unverified. (#52, #79)

- Hosted: expose native Search Console site/sitemap reads, search analytics, URL inspection and sitemap submit/delete with enabled-site grants, method scopes and destructive permission for deletion. URL-prefix and domain properties are supported; exact SDK-escaped URL segments prevent path-boundary ambiguity, and foreign sitemap/inspection URLs fail closed. Fixture-tested only; cross-site sitemap delegation, richer query options and live acceptance remain pending. (#52, #79)

- Hosted: expose native GA4 Admin data-stream/key-event list/get/create/update/delete tools with selected-property grants, analytics.edit for writes, destructive permission for deletes and exact method/child-path admission. Resource bodies are inline JSON only; foreign names and file references fail closed. Fixture CRUD/persistence verified; live Admin writes and remaining Analytics parity are pending. (#52, #79)

- Hosted: expose existing GTM version publishing with canonical enabled-container grants, publish scope, explicit destructive permission and exact version/method admission. Reuse the local MCP argument builder and native handler; HTTP-200 compiler failures are surfaced as errors. Fixture-tested only; live publication/persistence and remaining GTM coverage are pending. (#52, #79)

- Hosted: expose all eleven native Tasks command leaves, including task CRUD, completion, undo, raw reads, list pagination/filtering and bounded recurring creation. Delete/clear require destructive grants; exact selectors and method/path guards apply. Empty title/notes/status clearing remains blocked because the native patch omits those fields; no false success is returned. Fixture-tested only, with partial-write persistence evidence. (#52, #79)

- Hosted: authorize account-level native tools without synthetic asset grants; add Tasks task-list listing/creation with exact account tool grants, method scopes and fixed Google endpoint admission. Selected-resource tools retain their existing resource checks. Fixture evidence only; live Tasks acceptance and full parity remain pending. (#52, #79)

- Hosted: expose Slides slide listing and speaker-note replacement through the existing native handlers, selected-presentation request admission and explicit destructive permission. These two tools are fixture-tested, not live-verified; remaining Slides parity is pending. (#52, #79)

- Hosted: compose the existing typed native executor at binary entrypoints instead of importing the command layer from the private runner; missing executor wiring fails closed. Preserve the architecture contract and executable catalogue drift checks. (#52, #79)

- Hosted: implement account/session-bound Google Picker onboarding with ephemeral-only no-store responses, selected-file Drive verification through the existing Go client, default-disabled atomic file grants, replay/foreign-session/rate safeguards and explicit partial failures. Production Picker API-key/project configuration and real acceptance remain unverified; no broad Drive fallback or infrastructure provisioning. (#79)

- Hosted: persist exact account-scoped tool permissions separately from OAuth and resource grants, add their guarded API/UI and explicit write/destructive controls, and route nine guarded native bindings through a Go-generated MCP catalogue. Preserve only existing GA4 reads in the additive migration; new tools stay disabled. Picker, complete eligible parity and live acceptance remain pending. (#52, #79)

- Hosted: bind native SDK requests to operation deadlines and explicit resource/host/method admission before credential use; share the audit-free scope catalogue across Go and the Worker, and add a private signed native-tool operation for the initial GA4, selected-file Drive/Docs/Sheets and Calendar bindings. The Worker now routes three guarded GA4 reads; broader exposure, Picker, complete parity and live acceptance remain pending; local CLI transport defaults are unchanged. (#52, #79)

- Hosted: add a non-advertised in-process bridge reusing existing local MCP schemas, typed argument builders and native Go handlers, with no shell, subprocess, keyring, ADC or root-configuration execution; keep it off hosted tool discovery pending resource-policy and deadline wiring. Native Sheets write/read transport tests cover credential propagation and persistence; no live acceptance is claimed. (#52, #79)

- Hosted: introduce the #79 audit-free 27-service consent allowlist with explicit incremental write opt-in; exclude Gmail, Google Ads, Drive Activity and restricted/transitive scopes, reject unsafe historical and returned credentials before execution, and remove hosted Ads discovery/tools without changing the local CLI. Expanded executable coverage, Picker and real acceptance remain pending. (#52, #79)

- CI: run all gog-marketing Actions on the dedicated Oracle Linux ARM64 self-hosted runner; retain six Linux/product checks, retire irrelevant Windows/macOS coverage, protect public-fork execution, and replace upstream macOS release delegation with native Linux packaging.

- Hosted: add the real product control-plane UI and protected D1-backed resource/grant APIs for #64. The marketer workspace preserves the account/service-rail/asset-picker safety model, lists only owned persisted or discovered assets, saves tenant-scoped batch grants atomically, and keeps new discoveries disabled while preserving prior choices on discovery/refresh failure. It reuses the private Go/WIF discovery path and verified server tenant/owned connection authority. The AI panel exposes a copyable canonical `/mcp` HTTPS URL derived only from trusted operator configuration, with explicit guidance that MCP authentication is future #65 work. (#64)

- Hosted: add the hosted Google account connection lifecycle, separate from Clerk identity. Connect starts a one-use OAuth flow bound to the verified Clerk tenant, exact Clerk session, and intended connection (server-side state hash, PKCE S256, OIDC nonce; replay, cross-tenant, sibling-session, and wrong-connection callbacks are rejected without consuming the binding). Callbacks verify the returned Google identity before creating or replacing a connection, support multiple coexisting accounts, request incremental read-only scopes for the hosted service surface, encrypt refresh credentials at rest with AES-256-GCM versioned keys, and surface discovery through the #63 Go runner contract with distinct unavailable/failed/empty outcomes that never erase or expand grants. Reconnect cannot swap accounts, disconnect removes credentials and grants, and expired/revoked grants surface a distinct reconnect outcome. (#62) Reconnect uses immutable Google subject equality and a real account-specific UI action; cookie mutations enforce same-origin JSON requests, HTML callbacks return safely to the workspace, canonical runner bindings are used, and failed new authorization preserves existing grant health. At #62, Gmail/Drive read-only scopes were limited to the Testing owner cohort; the #79 boundary above now excludes these historical hosted grants.
- Hosted: add the private #63 Cloud Run execution runner as a fixed two-operation service (`POST /v1/execute` + `/healthz`) that packages the existing typed Google engine behind a worker capability JWT (dedicated >=32-byte signing secret, fixed issuer/audience, <=60s window, exact-body digest, and pre-Google tenant/connection/operation claim matching). Only canonical `discover` (reusing `controlplane.EngineDiscoverer.DiscoverReport`, with honest unavailable statuses for operator-dependent services and no BigQuery query surface) and one guarded analytics property read through the stored-token read-only/no-input googleapi contracts are executable, with anonymous/malformed/foreign-context/unknown-field/disabled-grant rejections before any Google call, finite 20s deadlines, request/output limits, secret-free audit lines, non-root container packaging, and scale-to-zero private-invocation deployment documentation. (#63)
- Hosted: add a Clerk-protected UI shell to the existing `gog-marketing` Worker. Uses the real `@clerk/backend` SDK for server-side session verification (signature, audience, authorized parties, and an explicit issuer check against the configured Clerk issuer), resolves the verified Clerk identity to a stable internal tenant idempotently via D1, and protects the home route and a product API endpoint that exposes user-safe status/identity only. Real Clerk sign-in/sign-out UI is served on both routes; suspended and deleted tenants are denied before any content is served; tampered foreign tenant hints (body/query/header) are rejected; expired, wrong-issuer, wrong-azp, tampered, and unauthenticated requests fail safely without echoing secrets, tokens, or the internal tenant UUID. (#61)

- Hosted: add the authoritative D1 schema, deterministic migration path, and typed state repository for hosted tenants, Google connections, encrypted credentials, resource grants, audit events, and quota counters. Enforces tenant ownership via compound foreign keys, represents credentials as ciphertext/nonce/key_version only, and provides safe audit metadata without codes, tokens, or secrets. (#60)

- Hosted: centralize provider resource and binding names for Cloudflare, Clerk, and Google Cloud, document clean-checkout provisioning, and add a read-only provider preflight that verifies Wrangler/Clerk/gcloud access and reports missing resources without exposing secret values. (#59)
- Authentication: recognise Google's canonical userinfo.email grant as equivalent to the email identity alias, avoiding unnecessary acceptance re-consent without widening service permissions. (#36)
- Product/UI: supply the Home browser-tab title; keep POSIX private-file permission checks on Unix while retaining Windows keyring provisioning/reuse coverage. (#50, #56)
- Product/UI: require server-confirmed review for whole-service saves and disconnects, and guard dirty asset-picker link navigation without relying on JavaScript-only prompts. (#36)

- Product/UI: improve status contrast, mobile navigation, keyboard focus, search recovery, safe save/disconnect feedback and retryable accessible read errors; correct current-account acceptance and mixed-service evidence guidance. (#50, #36, #43)
- Development: repair UI/keyring lint and stale keyring documentation checks, and isolate disposable backup test pushes from machine-wide hooks.

- Keyring: remove the macOS Keychain backend entirely. `auto`, `file`, and the legacy `keychain` settings all resolve to the encrypted file keyring; secrets stay in a `0600` `keyring-password` dotfile (or `GOG_KEYRING_PASSWORD`/`GOG_KEYRING_PASSWORD_FILE`) so rebuilt binaries and agents never trigger a Keychain prompt. Provisioning is atomic (O_CREAT|O_EXCL, fail fast on permission/IO errors), a one-time notice explains when legacy `keychain` maps to file (existing Keychain tokens are stranded and accounts reconnect once), and docs call out the colocated key/ciphertext threat model (exclude `keyring-password` from backups/sync; use `GOG_KEYRING_PASSWORD` for high-value deployments).

- Product/UI: rebuild the marketer product interface as a persistent shell with static design tokens, a service rail plus asset list, needs-attention and partial-service alerts, informational duplicate-account toast, onboarding completion route, and responsive mobile treatment; screenshots axe-checked at 1440/1280/390. (#50)

- Product/control plane: expose Workspace and Marketing services incrementally, persist service/tool grants without synthetic resources, guard representative Gmail, Calendar and Drive reads through the existing typed clients and policy/audit boundaries, and add product/command parity regressions. (#52)

- Product/docs: define `gog-marketing` as a superset of standard `gog`, retain the inherited Workspace command surface alongside marketing extensions, remove the five-service product boundary, and distinguish this fork's source build from upstream `openclaw/gogcli` packages. (#50, #52)

- Docs: rewrite the README for marketers, add the revised UI hero, and check in all 12 UI development references. (#50)

- Product: extend grant-controlled agent/API reads to GA4 accounts and properties, Tag Manager accounts and containers, Search Console sites, Google Ads customers, and BigQuery projects/datasets using the existing typed Google clients and read-only guards. (#36)

- Product: support independently connected personal and work Google accounts with stable connection identity, account-specific asset grants, duplicate-identity protection, reconnect/disconnect controls, and product-managed persistence. Keep Reconnect Google available for every managed account and keep raw connection identifiers out of default account copy. (#36)

- Product: report discovery readiness per Google service, keep successful inventories and saved selections usable when another service fails, persist service status across restarts, and surface safe customer-facing service states. (#36)

- Product: follow all Google Analytics account-summary and Tag Manager account/container discovery pages, deduplicate repeated resources, reject incomplete inventories after later-page failures, and preserve existing enabled/disabled choices in both stores during rediscovery. (#36)

- Product: add a session-authenticated, grant-controlled Google Analytics property read with central token refresh and credential-free allow/deny/error audit records. Other product tools remain unavailable. A local-only Portless callback bridge preserves the existing cookie/state/PKCE checks without a remote deployment. (#36)
- Product: preserve hidden asset permissions on filtered saves, reject out-of-selection resource IDs, and label service-wide selection actions explicitly. (#36)

- Acceptance: derive the central OAuth client ID and secret from the downloaded client JSON before bootstrap validation, fixing `bootstrap arguments are incomplete` for the documented one-command flow. (#14)
- Docs: make the acceptance Make targets location-independent and remove the stale manual reconnect step from the bootstrap instructions. (#14)
- Acceptance: add hermetic local, non-interactive doctor, unattended live/repeat commands, stable non-Keychain developer state, silent refresh and terminal auth-failure classification, bounded transient retries, safe manifests, and agent guidance banning authenticated `go run`/OAuth/Keychain fallback. (#14)
- Control plane: load the central Google OAuth client from a named `gog` credential/Keychain entry via `--google-client-name`, avoiding copied client secrets and repeated prompts from temporary binaries while retaining explicit secret-injection flags for deployments. Resource discovery skips Google Ads only when its developer token is unconfigured; configured service failures remain atomic. (#12)
- Control plane: add the first production SaaS slice for Postgres-backed users, organisations, memberships, named Google connections, managed token secret references, central web OAuth, resource discovery/grants, reusable asset policy, audit events, and a minimal authenticated admin UI. The command is `gog controlplane`; local tests use fakes and do not require live Google credentials. (#9)
- Tenants: add the hosted multi-account SaaS MVP — a tenant registry with per-tenant isolated gog homes, HKDF-derived per-tenant encrypted file keyrings, per-tenant audit logs, explicit allowlists, a read-only-by-default hosted API (`gog tenant add/list/get/remove/audit/serve`), and every hosted call routed through the same typed engine as the CLI. (#5)
- Cloud admin: add a narrow `gog cloudadmin` command surface — inventory of projects, billing links, enabled APIs, service accounts, and BigQuery scheduled transfer configs; reversible transfer-config disable; confirmed transfer-config delete; and typed API enable/disable via Service Usage that waits for the operation, validates API IDs, and requires `--force` for disable. There is no arbitrary `gcloud` passthrough, `--readonly` blocks every write, and the cloud-platform token blast radius is documented. (#5)
- Connections: add a named multi-account connection registry (`gog connection add/list/get/use/remove`) that makes the account, OAuth client, services, quota project, and explicit BigQuery execution/billing project explicit, with `--connection`/GOG_CONNECTION and default-connection routing that never overrides explicit flags or env vars. (#5)
- Marketing: fix bare GA4 property listing with account-summary fallback and explicit Admin filters, and run BigQuery dry-runs through `jobs.query` so `--readonly` works with `bigquery.readonly`. (#3)
- Marketing: add typed GA4 Admin, Google Tag Manager, Google Ads REST, and BigQuery commands with marketing auth/API aliases, explicit BigQuery billing projects, dry-run query estimates, and fixed-schema MCP tools. BigQuery SQL execution remains write-risk and tests stay offline. (#1)
- Groups: use the documented single-label membership query in listings and backups, preserving native pagination and escaping member identities correctly. (#1059) — thanks @hengshan.
- Docs: reject explicitly empty or whitespace-only `--batch` values before input or authentication, preventing accidental immediate edits when a batch variable is empty. (#1156)
- Docs: return a nonzero exit status when `batch end --continue-on-error` retains failed requests, while preserving its result summary and successfully applied edits. (#1154)
- Sheets: submit atomic structural request arrays with `sheets batch-request`, preserving explicit JSON values, previewing exact requests, and requiring explicit grants in restricted command policies. (#1108) — thanks @gurgeous.
- Contacts: add native batch get/create/update/delete commands with etag-checked field-specific updates, offline previews, and explicit partial progress; batch dedupe deletion while retaining changed-contact guards. (#1101) — thanks @sebsnyk.
- Sheets: preserve zero IDs, false flags, empty and null values, and unknown fields in lossless `sheets raw` output, including pretty and wrapped output. (#1155)
- CLI: reject comma-only runtime command lists instead of silently treating malformed allowlists as unrestricted access; preserve empty overrides and valid CSV lists. (#1157)
- Auth: return the documented `auth_required` exit code (`4`) for expired or revoked OAuth grants, preserving reauthorization advice in unattended and read-only commands. (#1152)
- MCP: add typed Gmail draft and mailbox tools with literal label entries, reject empty runtime tool allowlists, and require separate send and permanent-delete opt-ins that preserve account policies, no-send restrictions, and destructive confirmations. (#1137) — thanks @alex-strattab.
- Comments: clarify that quoted Drive API comments are unanchored in Google editors and warn on stderr, including dry runs, while preserving payloads and machine-readable output. (#1160) — thanks @ignacioreyna.
- Raw JSON: preserve explicit values and unknown fields across Docs, Slides, Drive, Gmail, Calendar, Forms, Tasks, and People/Contacts; retain Drive redaction and lossless Docs tab projection. (#1158)
- Gmail: optionally replace genuinely missing quoted inline images with visible placeholders in reply drafts, preserving strict defaults and valid resources and reporting degradation for review. (#1113) — thanks @hashtag1974.

## 0.41.0 - 2026-09-22

**Highlights:** Raw RFC822 drafts, Search Console URL inspection, automatic Slides image sizing, and fixes for lost Gmail results, cancellation, and Sheets crashes.

- Dependencies: retain patched gRPC 1.83.2 with Google API 0.298 to avoid GHSA-2v4p-qf9q-27wj; gog does not use the affected xDS server. (#1150)
- Gmail: stage and replace raw RFC822 drafts, retrieve their MIME, and preview safely offline; bound raw draft/send input to 35 MiB while preserving no-send policies. (#1126) — thanks @darkamenosa.
- Search Console: add `searchconsole inspect` for per-URL index status via the URL Inspection API (coverage state, indexing/page-fetch/robots.txt state, canonical, sitemaps, last crawl time), using the existing `webmasters` OAuth scope. (#1094) — thanks @laihenyi.
- Slides: derive either missing image dimension from local files or anonymously readable public HTTPS images, preserving explicit size pairs and documenting the public-fetch requirement. (#1112) — thanks @sebsnyk.
- Sheets: return an error instead of crashing when append responses omit update metadata, without retrying the potentially completed write. (#1142) — thanks @SebTardif.
- Calendar: show failed Zoom meeting cleanup alongside a failed Calendar write, preserving both causes through CLI error formatting. (#1144) — thanks @SebTardif.
- Gmail: fail thread searches when a detail fetch fails instead of silently returning partial results after a discarded retry. (#1138) — thanks @SebTardif.
- Gmail: accumulate repeated `--add` and `--remove` label flags across thread, message, batch, and label modifications while preserving literal comma/backslash splitting and normalization. (#1139) — thanks @ShacharBialick.
- Gmail: inspect Pub/Sub notifications matching the saved watch cursor so pending history changes can reach the hook. (#1140) — thanks @kazuyuki-eguchi.
- API: honor in-flight command cancellation in YouTube, Chat unread lookups and sends, and People profile and relation requests. (#1145) — thanks @SebTardif.
- API: honor `api list --plain` with stable, sanitized TSV columns while preserving default and JSON catalog responses. (#1141, #1146) — thanks @postoso and @goutamadwant.
- API: close upload bodies when the circuit breaker rejects a request or retry buffering fails, preventing leaked files and streams. (#1136)
- Apps Script: keep file names within one TSV field in `appscript content`, escaping line breaks instead of splitting output rows. (#1091) — thanks @haosdent.
- Docs: identify the queued batch UUID in revision-mismatch errors so it can be inspected or aborted. (#1143) — thanks @SebTardif.
- Search Console: preserve permission-denied exit codes when adding API setup or scope guidance. (#1094)
- Dependencies: refresh Google/MCP clients and protocol modules, gofumpt, Node 26/Corepack, pnpm 11, Docker build pins, and tracking-worker Vite, PostCSS, Undici, Nano ID, and tooling pins while retaining Go 1.26 compatibility and release-age limits. (#1134, #1148)
- CI: verify the Go 1.26 minimum, worker types, and generated skills; avoid duplicate pull-request test runs and repair remote validation setup. (#1131, #1147)

## 0.40.0 - 2026-09-11

**Highlights:** Preserve Slides styling, format paragraphs, and reuse cached Discovery documents; duplicate or inspect individual spreadsheet tabs and sort Drive files.

- Slides: preserve leading text styling during `insert-text --replace`, including template inheritance, with revision protection and correct empty-target and UTF-16 handling. (#1111, #1122) — thanks @sebsnyk.
- Slides: add `paragraph-style` for shape and table-cell alignment, spacing, indentation, and direction, with explicit field masks and zero-value support. (#1098, #1123) — thanks @sebsnyk.
- API: cache Discovery documents for 24 hours with bounded disk usage, isolated endpoint/version keys, and explicit `--no-cache` bypass; keep API responses and authorization checks uncached. (#1106, #1121) — thanks @gurgeous.
- Sheets: duplicate a tab within its spreadsheet, with an explicit destination name and optional insertion index. (#1102, #1116) — thanks @gurgeous.
- Sheets: filter raw API reads by exact tab title with `--sheet`, including A1-like names and apostrophes, while retaining spreadsheet metadata and the grid-data opt-in. (#1104, #1115) — thanks @gurgeous.
- Drive: add opt-in `ls --sort` and `--order` controls while preserving the existing modification-time default and native pagination. (#1105, #1117) — thanks @gurgeous.
- Slides: delete several page elements in one guarded API batch, retain single-element output compatibility, and document replacing WordArt elements. (#1109) — thanks @sebsnyk.
- Sheets: preserve zero-valued dimension indices so inserting before the first row or column succeeds. (#1107, #1114) — thanks @gurgeous.
- Docs: replace the reserved `default` alias command with the account manager's **Set default** action and explain account-selection precedence. (#1092, #1093) — thanks @gianpaj and @goutamadwant.
- Dependencies: refresh Go networking, authentication and cryptography modules and tracking-worker tooling, including the patched Sharp dependency, while retaining Go 1.26 compatibility and the worker's 24-hour release-age policy.
- Tooling: refresh goimports and deadcode to x/tools v0.50.0 while retaining the Go 1.26 minimum. (#1120)

## 0.39.1 - 2026-09-05

### Highlights

- Backups: stop repeated page tokens across Drive, Calendar, Contacts, Tasks, Groups, Admin, Keep, Workspace, and Apps Script without adding new page limits; retain earlier ACL and membership rows on ordinary API failures. (#1078, #1079, #1080, #1081, #1082, #1087) — thanks @SebTardif.
- Calendar: stop cyclic recurring-instance lookups while preserving success as soon as the requested occurrence is found. (#1084, #1087) — thanks @SebTardif.
- Gmail: stop cyclic query scans before bulk message changes or automatic replies, including empty result pages. (#1086, #1087) — thanks @SebTardif.
- Drive and Contacts: stop tree, inventory, disk-usage, and contact-dedupe scans on repeated page tokens before emitting a partial report or applying contact changes. (#1083, #1085, #1087) — thanks @SebTardif.
- Docs: stop open-comment scans when Drive repeats a page token, preserving first-open-page results. (#1087) — thanks @SebTardif.
- Dependencies: refresh Google API support modules, tracking worker tooling and Undici, pnpm, and the Pages deployment action while retaining Go 1.26 compatibility.
- MCP: update the protocol SDK to 1.0 while preserving existing stdio clients.

## 0.39.0 - 2026-09-03

### Highlights

- AdSense: add explicitly opted-in read-only account, inventory, and report commands, including saved reports and validated reporting timezones. (#1047) — thanks @ptz0n.
- Chat: search messages across Workspace spaces with paging, formatted text, optional read-state metadata, and read-only/untrusted-output support; unavailable read state stays unknown. (#1069, #1068) — thanks @wrgrant.
- Auth: explicitly select a Google Cloud quota project with `--quota-project` or `GOG_QUOTA_PROJECT`, preserving default auth behavior and forwarding the setting through Gmail watch and MCP requests. (#1056, #1055) — thanks @prateek.
- Gmail: expose flattened `reply_to` in message JSON and default metadata reads, including sanitized messages and threads, with untrusted-content wrapping support. (#1057) — thanks @hashtag1974.
- Docs: accept the A3 page-size preset in `docs page-layout` and `docs write`, preserving the current page mode unless explicitly changed. (#1050) — thanks @ryo-touch.

### Fixes and maintenance

- Chat: wrap `formattedText` in existing raw Chat and Discovery API JSON responses when `--wrap-untrusted` is enabled, preserving ordinary JSON output. (#1069) — thanks @wrgrant.
- Docs: preserve underscores in enum values and environment-variable names in rendered command references instead of treating them as emphasis. (#1073)
- Dependencies: refresh Google API clients, Goldmark, and Go cryptography dependencies while retaining Go 1.26 compatibility.

### Validation notes

- Live-tested Docs A3, Gmail Reply-To output, and quota-project opt-in boundaries with existing account grants. Successful Workspace Chat search, AdSense publisher reports, and valid quota-project requests remain unverified; their local regression coverage and expected account/scope failures were checked.

## 0.38.3 - 2026-09-02

- Chat: wrap flattened sender display names in message and thread listings when `--wrap-untrusted` is enabled, preserving ordinary JSON output. (#1069) — thanks @wrgrant.
- Releases: reject an existing generic `Unreleased` section before the post-release helper changes the changelog or development version.
- Build: update the preferred Go toolchain and pinned Docker builder to Go 1.27.1 while retaining Go 1.26 compatibility.
- Backup: stop Chat and Classroom pagination loops while preserving already-fetched Classroom child rows when a later ordinary API request fails. (#1063) — thanks @SebTardif.
- Drive: reject repeated page tokens during `drive sync push` scans before writing files or emitting a partial plan. (#1065) — thanks @SebTardif.
- Drive: stop permission audits and bulk permission preflights on repeated page tokens without partial audit output or permission writes. (#1066) — thanks @SebTardif.
- CLI: isolate baked safety-profile locked flags, output precedence, and diagnostic notes per command invocation, fixing shared locked-flag state races. (#1067)
- Gmail: document the HTML-body workaround for drafts that Gmail web rewraps when sending, without changing MIME defaults. (#1064, #1058) — thanks @daveotero.

## 0.38.2 - 2026-09-02

- Gmail: preserve direct `--access-token` / `GOG_ACCESS_TOKEN` authentication in `gmail watch serve` push handlers without requiring stored OAuth credentials; token expiry and refresh behavior remain unchanged. (#1042) — thanks @bill-starfoundry.
- Gmail: stop `--from-contact` fallback lookup with a clear error when Google repeats a page token, while preserving exact-match and ambiguity checks across all pages. (#1045) — thanks @SebTardif.
- People/Contacts: stop raw email-identifier lookup when Google repeats a page token, preserving unique-resource matching and ambiguity checks without partial output. (#1044) — thanks @SebTardif.
- Contacts: stop contact exports safely when group listings repeat a page token, preserving vCard categories across all pages without writing a partial export. (#1046) — thanks @SebTardif.
- Backup: update age encryption to reject headers larger than 2 MiB or containing more than 1024 recipient stanzas when reading encrypted shards. (#1053)
- Docs: validate page-layout sizes and margins before dry-run, and preview the resolved document-style request used for execution. (#1052, #1051) — thanks @ryo-touch.
- HTTP: cap Google Retry-After delays at 60 seconds per retry, including numeric values that exceed integer or duration limits. (#1043) — thanks @SebTardif.
- Sheets: preserve zero-valued sheet, row, and column indexes in Connected Sheets refresh status references, keeping A1 anchors identifiable. (#1041, #938) — thanks @ryo-touch.
- Dependencies: prefer Go 1.27 while retaining Go 1.26 compatibility, refresh Google and MCP SDKs, update tracking worker dependencies and Go tooling, and refresh Docker build actions. (#1040, #1053)
- API: resolve service-hosted Discovery documents such as Meet v2 after a default-directory 404, preserving explicit overrides and Google request-host safeguards. (#1049, #1048) — thanks @goutamadwant.

## 0.38.1 - 2026-08-25

- Gmail: send exact prebuilt RFC822 messages with verified sender/account guards, normalized thread IDs, and content-safe offline dry runs. (#1032, #1029) — thanks @higginz777.
- Auth: add least-privilege Gmail `send` and `read-send` authorization, reject read-only/send conflicts, and preserve narrow Gmail grants during reauthorization. (#1033) — thanks @higginz777.
- Downloads: honor explicit new output directories for Drive, Docs/Sheets/Slides exports, Docs tabs, Photos, and Photos Picker without changing existing defaults or overwrite protections. (#1036)
- Gmail: honor attachment-download dry runs for threads and drafts without opening account credentials, fetching messages, or writing files. (#1035)
- Security: redact authenticated Git remotes and configured API keys from backup/config command output and dry-run previews. (#1035)
- Sheets: reject missing Connected Sheets refresh replies without claiming success or retrying a potentially billable execution. (#1037)
- Backup: honor dry-run for all backup push commands without authenticating, fetching Google data, creating local caches or checkpoints, or changing Git repositories. (#1034)
- Auth: make remote authorization dry runs side-effect-free instead of creating OAuth state or exposing authorization URLs. (#1034)
- Config: preserve concurrent account aliases, client mappings, and security settings by keeping every configuration update inside its shared file lock. (#1034)

## 0.38.0 - 2026-08-25

- Sheets: add the full BigQuery Connected Sheets lifecycle—create, update, refresh, and safely delete data sources—with explicit billing and authorization, protected SQL previews, correct source matching, and reliable extract reads. (#938, #1001) — thanks @ryo-touch.
- Gmail: never silently drop a requested quoted message when sending, replying, forwarding, or creating drafts; surface fetch failures and warn when the original has no quotable text. (#996) — thanks @malob.
- Calendar: add `--no-reminders` when creating or updating events and correctly clear custom overrides when restoring calendar-default reminders. (#1002, #1016) — thanks @sorenisanerd.
- Gmail/Calendar: stop safely when Google repeats a pagination token, preventing stalled listings and resumed Gmail backups. (#1004) — thanks @SebTardif.
- Apps Script: pull project source and inspect deployments and versions without mutating remote projects. (#1018) — thanks @haosdent.
- Chat: include user mentions and emoji-reaction summaries in message-list JSON while preserving existing text output. (#1000) — thanks @Ben-Living.
- Slides: skip and unskip slides and expose their visibility without changing existing plain-text output. (#1009) — thanks @marnunez.
- Auth: explain Google Account and OAuth requirements, preserve enabled services during reauthorization, and provide client-specific repair guidance when credentials are missing. (#1014, #1015, #1017) — thanks @coeur-de-loup.
- Config: prevent intermittent Windows access-denied errors by safely serializing concurrent configuration updates.
- Output: clarify that `--results-only` unwraps command output before `--select` applies field projection. (#1007)
- Security: bound Google HTTP clients, Gmail watch listeners, and local OAuth callbacks so stalled, slow, or oversized requests cannot hang the CLI. (#995, #998)
- Security: harden HTML sanitization, untrusted-output allocation, tracking encryption, and live-evaluation session identifiers without changing public output formats. (#1011, #1012, #1013)
- Security: restrict GitHub Actions repository tokens to the minimum read-only permissions required by CI. (#1010)

## v0.37.0 - 2026-08-14

- Gmail: emit sanitized message headers and bodies once in `gmail get --json --sanitize-content`, while retaining the `message` envelope and `--results-only` unwrapping. (#986) — thanks @ronny-rentner.
- Sheets: add read-only Connected Sheets discovery, full data-source descriptions and execution status, plus bounded reads for anchored data-source tables (extracts) behind an explicitly opted-in BigQuery scope. (#938) — thanks @ryo-touch.
## v0.36.0 - 2026-08-13

**Highlight:** Gmail grows full draft-side reply workflows — reply, reply-all,
and forward compose real drafts (never auto-sending), with address-aware
recipient validation.

- Gmail: add draft-only reply, reply-all, and forward workflows with shared send-side composition, no-send compatibility, and address-aware recipient validation. (#977) — thanks @malob.
- Gmail: add opt-in exact-or-lower-bound match counts to thread and message searches without treating Gmail's result estimate as exact. (#983, #984) — thanks @chrischall.
- Auth: offer one-time re-authorization for expired or revoked stored OAuth refresh tokens after interactive confirmation, while preserving non-interactive recovery guidance. (#973) — thanks @inamiy.
- Calendar: anchor `--days` at an explicit `--from`, preserve calendar-day windows across DST, and reject conflicting window flags instead of silently discarding them. (#981) — thanks @frankhli843.
- Safety: allow custom baked profiles to lock boolean CLI flags against command-line, environment, and config overrides without echoing the locked value in override errors. (#976) — thanks @ronny-rentner.
- Dependencies: update Kong, Google protobuf/genproto, Cloudflare Workers types, and pnpm to their latest releases.

## 0.35.0 - 2026-08-09

- Install: move the Go module to `github.com/openclaw/gogcli`; new releases install with `go install github.com/openclaw/gogcli/cmd/gog@latest` instead of the former `github.com/steipete/gogcli` path.
- Security: carry forward the `golang.org/x/text` (GO-2026-5970) and gRPC-Go (GO-2026-6061) advisory remediations prepared for the tagged but unpublished 0.34.2 release.
- Docs: add opt-in `--locate` and `--tab` to `docs comments list`, resolving all comment locations from one shared document fetch. (#961, #965) — thanks @ryo-touch.
- Gmail: allow `GOG_GMAIL_AUTO_FROM_ADDRESSED_ALIAS` to enable the existing addressed-alias sender policy for replies and reply-context drafts. (#964) — thanks @ronny-rentner.
- Gmail: add opt-in compact 0-based attachment references across search, message, thread, draft, and download workflows. (#963) — thanks @ronny-rentner.
- Gmail: add opt-in attachment metadata to message search in JSON and text output without rendering decoded bodies. (#962) — thanks @ronny-rentner.
- Security: redact credentials embedded in Gmail watch hook URLs, including userinfo, path, query, and fragment components, unless `--show-secrets` is set. (#960) — thanks @bunlongheng.
- Gmail: add guarded single-message RFC822/EML import from a file or stdin, with labels, internal-date, spam, calendar-processing, and parse-only dry-run controls. (#956) — thanks @holgergruenhagen.
- Gmail: warn before a draft update replaces an existing rich-text body with plain text only, while keeping JSON stdout clean. (#955) — thanks @mcinteerj.
- Dependencies: update the Google API and OpenTelemetry stacks, Go developer tools, pnpm, and email-tracking worker toolchain to their latest policy-eligible releases.
- Docs: rewrite the README as a concise front door and move task examples into a dedicated guide.

## 0.34.2 - 2026-08-02

- Release: move tagging, signing, notarization, verification, and Homebrew handoff to the shared unified workflow.
- Dependencies: refresh the Google API, gRPC, Markdown, terminal, and email-tracking worker toolchains to their latest compatible releases.
- Gmail: add opt-in reply From alias selection for the verified send-as alias addressed by the original message. (#948) — thanks @ronny-rentner.
- Gmail: add configurable inline attachment byte limits while retaining the 3 MiB default and path fallback. (#947) — thanks @ronny-rentner.
- Gmail: preserve single-object result envelopes for attachment-bearing `--results-only` output. (#943) — thanks @hashtag1974.
- Sheets: keep positional updates within the requested range, preserving comma-bearing single-cell values and accurate named-range dry runs. (#941) — thanks @cathrynlavery.
- Gmail: add source-specific `internalDateIso` timestamps to message and thread listings while preserving the legacy sender-header `date`. (#945, #946) — thanks @chrischall.
- Gmail: prevent standalone draft updates from acquiring self-referential reply headers, with explicit recovery for affected drafts. (#942, #944) — thanks @chrischall.
- Security: update gRPC-Go, PostCSS, and Sharp/libvips to patched releases, clearing three high-severity dependency alerts. (#940)
- Drive: add opt-in `upload --replace --if-version` conflict protection using a fail-closed ETag precondition, without changing unconditional replacement. (#929) — thanks @karstenevers.
- Gmail: acknowledge terminal watch OAuth failures only after durably recording reauthentication recovery state, preserving the last processed history cursor for catch-up after renewal. (#930) — thanks @litang9.
- Gmail: mark unsent drafts in human-readable message and thread output while preserving JSON and plain output contracts. (#931, #932) — thanks @MaxGhenis.
- Gmail: report exact file-input byte counts in compose dry-run output, including forwarded-message notes with trailing newlines. (#936, #937) — thanks @chrischall.
- Setup: replace obsolete Google Cloud API enablement links with direct API Library URLs while preserving project-scoped recovery hints. (#933) — thanks @LinXunFeng.
- Docs: `docs write` now rejects an explicitly empty `--tab`/`--tab-id` value instead of silently targeting the whole document.

## 0.34.1 - 2026-07-16

- Drive: add non-destructive `drive sync push` for recursive local-directory uploads with checksum skips, ID-preserving updates, full conflict preflight, deterministic dry-run plans, and shared-drive support. (#925) — thanks @Avg8888.
- Gmail: add `gmail attachment --inline` for bounded base64 content output to remote callers while always fetching fresh bytes and retaining path-only fallback above 3 MiB. (#919) — thanks @chrischall.
- Docs: preserve external and internal text-run link targets in `docs cat --chips`, JSON, tab, table, and numbered output while keeping default text unchanged. (#917, #921) — thanks @neo-wanderer.
- Gmail: enforce per-account no-send guards before dry-run exits for first-class and Discovery send paths while preserving no-guard keyring avoidance. (#915, #916) — thanks @veteranbv.
- Gmail: accept padded Gmail API base64url payloads in `gmail get --format raw` while retaining unpadded compatibility. (#922, #923) — thanks @goutamadwant.
- MCP: add optional global and per-account capability ceilings in `config.json`, with narrow persistent write authorization, runtime-only restriction, and fail-closed selector validation. (#913) — thanks @mcaldas.

## 0.34.0 - 2026-07-11

- Calendar: add `--timezone` / `--tz` display overrides to `calendar events` and `calendar event`, including uniform multi-calendar output without changing range parsing. (#908) — thanks @bxxd.
- Calendar: render event-local fields in the event's own timezone when present, falling back to the containing calendar timezone. (#905) — thanks @Hilo-Hilo.
- Docs: add opt-in smart-chip rendering to `docs cat --chips` and structured person, date, and rich-link metadata to JSON output while preserving default text output. (#907, #909) — thanks @TurboTheTurtle.
- Release: sign and notarize macOS artifacts locally with the OpenClaw Foundation Developer ID while preserving the existing `com.steipete.gogcli.gog` identifier; ordinary builds and GitHub CI remain credential-free.

## 0.33.0 - 2026-07-06

- Sheets: add `sheets filter set` for creating basic filters, with guarded replacement of an existing sheet filter. (#902)
- Sheets: add gradient conditional formats through `--gradient-rule-json`, with strict nested color validation and rejection of unsupported alpha. (#901)
- Auth: trust Developer-ID-signed release binaries when creating macOS Keychain items so upgrades read tokens without repeated permission prompts and preserve credential removal, while leaving ad-hoc/source builds unchanged and allowing `GOG_KEYCHAIN_TRUST_APPLICATION` overrides.

## 0.32.0 - 2026-07-03

- Docs: add `docs suggestions list` for read-only pending text insertions and deletions, including exact UTF-16 ranges, segment context, and tab selection. (#876)
- Auth: retry one replayable Google API request after an `insufficient scopes` 403 by refreshing stored OAuth credentials, while preserving ordinary permission failures and non-replayable requests. (#889) — thanks @ortonom.
- CLI: add read-only `update status` / `update check` release metadata, platform asset, checksum, and install-method reporting. (#882) — thanks @titus7490.
- YouTube: add opt-in `videos list --parts all` full metadata while preserving the existing compact default and explicit owner-only part requests. (#871) — thanks @coeur-de-loup.
- Docs: add `docs format --spacing-mode` for setting paragraph spacing collapse behavior alongside `--space-above` and `--space-below`. (#885) — thanks @odyssey4me.

## 0.31.1 - 2026-06-26

- Calendar: add `calendar changed` for listing recently modified events, including cancellations, across one or more calendars. (#875) — thanks @sorenisanerd.
- Calendar: add a `;resource` attendee modifier for event create, attendee replacement, and additive attendee updates. (#881) — thanks @titus7490.

## 0.31.0 - 2026-06-24

- Gmail: preserve HTML fragments from `--signature-file` instead of escaping their markup, without broadening HTML detection for message display or reply quoting. (#879) — thanks @kesslerio.
- Docs: honor `--tab` when setting document layout so `page-layout --tab` (and `write --pageless --tab`) target the specified tab instead of always the default tab. Page layout is per-tab; previously these silently no-opped on secondary tabs of multi-tab documents. (#878) — thanks @atmasphere.
- Auth: recover from corrupt stored OAuth token payloads by routing only classified decode corruption through the normal re-authentication flow while preserving operational keyring errors. (#872, #874) — thanks @KrasimirKralev.
- Calendar: add repeatable or comma-separated `events --event-types` filtering across single, selected, and all-calendar listings while preserving the existing unfiltered default. (#870) — thanks @malob.
- Gmail: render quoted-reply and forwarded-message dates in Gmail's human-readable style using the configured account timezone. (#873) — thanks @malob.
- Evals: add reproducible structural and live Codex/OpenClaw gog/gws comparisons with correctness assertions, token/tool/latency metrics, cache-counterbalanced repetitions, methodology, and CI coverage.
- CLI: add `GOG_HELP=agent` compact root help with common read-only recipes and targeted schema guidance so agents can execute Gmail, Calendar, and Drive tasks without traversing multiple help levels.
- Auth: add `auth setup` for guided Google Cloud project/API preparation, OAuth client installation, and optional browser authorization.
- API: add Discovery-backed `api list`, `api describe`, and scoped `api call` access for Google methods outside the first-class command surface, with dry-run plans and explicit write opt-in.
- Safety: add global `--readonly` / `GOG_READONLY=1` runtime enforcement that blocks mutating Google and Zoom API requests before dispatch while preserving read-only query POSTs and least-privilege OAuth setup.
- Add schema-generated service skills and curated agent workflows for inbox triage, meeting prep, attachment archival, Drive audits, weekly digests, and contact cleanup.
- Docs: sharpen the README and overview around task-first workflows, predictable automation, identity routing, layered agent safety, and honest product boundaries.

## 0.30.0 - 2026-06-21

### Added

- Sheets: add structured formula-error verification to `sheets update --fail-on-formula-error`, using exact updated-range grid data and canonical `--values-json @file` input. (#849) — thanks @alexknowshtml.
- Docs: add first-class footnote, section-break, horizontal-rule, and section-column commands with shared index, anchor, tab, dry-run, and batch behavior where supported. (#856) — thanks @sebsnyk.
- Docs: add header/footer lifecycle commands plus segment-aware plain-text insert, update, delete, format, and range lookup across headers, footers, and footnotes. (#857) — thanks @sebsnyk.
- Docs: add table cell borders, padding, and vertical content alignment to `docs cell-style`. (#855) — thanks @sebsnyk.
- Docs: add minimum height and page-overflow controls to `docs table-row style`. (#855) — thanks @sebsnyk.
- Docs: add `docs table-row pin-header --rows N` for pinning or unpinning repeated table header rows. (#855) — thanks @sebsnyk.
- Docs: add paragraph bullet and numbering creation/removal plus indentation, spacing, and keep controls to `docs format` and plain-text `docs write`. (#852) — thanks @sebsnyk.
- Docs: add `replace-image` with exact object-ID, alt-text, single-image, tab, public-URL, and local-file targeting while preserving the original image position and bounds. (#853) — thanks @sebsnyk.
- Docs: add `insert --markdown` to convert markdown to Google Docs formatting and place the converted block at a position resolved by `--index`/`--at`/`--occurrence`, giving `insert` parity with the existing `update --markdown` and `write --markdown` paths. (#851, #854) — thanks @sebsnyk.

## 0.29.0 - 2026-06-19

### Added

- Auth: make keyring open/operation timeouts configurable with `GOG_KEYRING_OPEN_TIMEOUT`, using a `30s` macOS default for permission prompts while retaining `10s` elsewhere. (#845) — thanks @malob.
- Calendar: add `create --timezone`/`--tz` to apply one IANA timezone to both event endpoints while retaining granular start/end timezone flags. (#844) — thanks @malob.
- Docs: add non-destructive `insert-image --before` and `--after` anchors while clarifying that `--at` replaces its placeholder. (#839) — thanks @sebsnyk.
- Slides: allow `insert-image` and `replace-slide` to use public HTTPS image URLs without temporary Drive sharing. (#825) — thanks @sebsnyk.
- Slides: add structured element geometry, styled text runs, table-cell content, image source URLs, native presentation metadata, and read-only text location with exact UTF-16 ranges. (#822) — thanks @sebsnyk.
- Slides: add range-scoped styling, links, bullets, and object-scoped replacement; `replace-text` now requires explicit `--object`, `--page`, or `--all` scope instead of silently changing the whole deck. (#823, #835) — thanks @sebsnyk.
- Slides: add native table creation and zero-based table-cell targeting for `insert-text`, including atomic cell replacement. (#824, #834) — thanks @sebsnyk.
- Slides: add revision-locked native table row/column insertion and deletion plus merge/unmerge operations with provider bounds checks. (#824, #847) — thanks @sebsnyk.
- Slides: add revision-locked table row/column sizing, cell fill/alignment/text styling, and range-scoped border styling. (#824, #848) — thanks @sebsnyk.
- Slides: add native themed slide creation, duplication, and reordering with predefined or exact custom layouts and explicit zero-based positions. (#826, #833) — thanks @sebsnyk.
- Slides: add native shape and line creation plus element transforms, fill/outline styling, z-order, grouping, alt text, and guarded deletion. (#826) — thanks @sebsnyk.

### Changed

- Docs: expose all current Slides feature guides in the documentation site, enforce their coverage, and document table sizing and styling constraints.

### Fixed

- Docs: preserve the matched paragraph's list or heading structure on the first plain paragraph of a block Markdown replacement. (#838) — thanks @sebsnyk.
- Calendar: report multi-calendar event truncation on stderr for text output and as per-calendar page tokens in JSON. (#831) — thanks @TurboTheTurtle.
- Downloads: protect Drive downloads, Docs/Sheets/Slides exports, Docs tab exports, and Slides thumbnails from replacing existing files unless `--overwrite` is passed. (#827, #829) — thanks @WadydX.
- Docs: update the Docker authentication example to persist file-keyring tokens with `GOG_HOME`. (#828, #830) — thanks @WadydX.

## 0.28.0 - 2026-06-15

### Added

- Contacts: add guarded `contacts dedupe --apply` merging with exact dry-run plans, repeatable `--resource` scoping, confirmation, full updatable-field preservation, etag checks before deletion, and refusal of ambiguous or unmergeable groups. (#815) — thanks @privatenumber.
- Docs: expose heading IDs in `docs headings list --json` and `docs paragraphs list --json` for building in-document deep links. (#819, #820) — thanks @sebsnyk.

### Changed

- Gmail: show ordinary message bodies in full by default in text output, retain a generous cap for unusually large messages, and point truncated output to `--full` or `--json`. (#807) — thanks @privatenumber.

## 0.27.1 - 2026-06-15

### Fixed

- Calendar: accept relative and date-only `freebusy --from`/`--to` values using the same timezone-aware range parsing as events. (#806, #811) — thanks @privatenumber.
- Gmail: add `--reply-all` to draft create and update so reply drafts can infer original recipients while preserving explicit recipient overrides. (#804, #805) — thanks @privatenumber.
- Gmail: make truncated text bodies point to `--full` or `--json` and align thread help with full-body behavior. (#807, #809) — thanks @privatenumber.
- CLI: mention `--all` or `--all-pages` in next-page hints while retaining page-token guidance. (#808, #810) — thanks @privatenumber.
- Docs: validate local Markdown heading anchors during docs coverage checks, including Unicode and encoded fragments. (#812) — thanks @kiranmagic7.

## 0.27.0 - 2026-06-14

### Added

- Gmail: add first-class `gmail reply` and `gmail reply-all` commands with inherited `Re:` subjects, quoted originals by default, preserved display names and CID inline images, additive recipient placement, automatic moves between To/Cc/Bcc, and repeatable `--remove`; reply-mode `gmail send` also inherits omitted subjects, while forwards preserve inline images without incorrectly claiming the original reply thread.
- YouTube: add `playlists items list` for public and private playlist contents with pagination, and `videos list --my-rating like|dislike` for authenticated rating history. (#787) — thanks @coeur-de-loup.

### Fixed

- Docs: reject ambiguous `docs cat --tab ... --all-tabs` and MCP `docs_get` requests before contacting the Docs API. (#801) — thanks @kiranmagic7.

## 0.26.0 - 2026-06-14

### Added

- YouTube: add subscription listing and management plus playlist create, add, remove, and delete commands with least-privilege OAuth, dry-run support, structured output, and destructive-operation confirmation. (#767) — thanks @beezly.
- Calendar: add `unsubscribe` for removing calendar-list entries and `delete-calendar` for deleting owned secondary calendars, with dry-run, confirmation, and structured output.

### Fixed

- Contacts: remove the nonfunctional `contacts other delete` command; the public People API has no delete operation for Other Contacts, and its copy-then-delete workaround reported success without removing the source. Existing invocations now return unknown-command usage.
- Meet: return empty history and participant collections as JSON arrays, and make `participants --fail-empty` control the no-conference exit instead of misclassifying it as invalid usage.
- MCP: validate typed tool calls against their closed schemas before command execution, rejecting unknown fields, wrong types, and missing required fields.
- CLI: classify malformed OAuth token imports as usage errors and missing Gmail tracking setup as configuration errors.
- CLI: classify invalid Docs batch IDs and incomplete Gmail filter definitions as usage errors with exit code 2.
- Docs: keep batch list/show, batch target validation, and batch end dry-runs read-only without creating state directories or lock files.
- Docs: persist successful split and individual batch submissions before reporting a missing response revision, preventing retries from submitting already-applied requests again.
- Gmail: make `watch status` read atomic watch state without creating state directories or lock files.
- Gmail: make `watch serve --dry-run` return a secret-free daemon plan without creating/locking/updating watch state, saving hook settings, creating clients, or opening a socket.
- Backup: make status, verify, cat, and export use read-only repository setup and file-free dry-run plans, support pre-created empty repository directories, keep failed clones clean, disable Git credential prompts under `--no-input`, redact credentials from Git errors, preserve clone failures instead of initializing a new repository, and give status/verify the existing `--no-pull` flags while retaining hidden compatibility for legacy write-only options.
- Auth: make `auth manage --dry-run` preview the browser flow without touching the keyring or server, and fail fast when real execution uses `--no-input`.
- Docs: make `docs cell-style` table, row, and column coordinates one-based like adjacent table commands, with negative table indexes counting from the end.
- Docs: make positional `docs sed` image selectors deterministic by ordering anchored positioned images with document content and unanchored positioned images by object ID.
- Docs: make addressed `docs sed` substitutions honor nth-match flags, use UTF-16 document indices, and ignore table or table-of-contents preview text instead of producing invalid mutation ranges.
- Docs: keep `docs sed` formatting, footnote, break, and structural targets aligned when earlier image or text replacements change document length.
- Docs: avoid overlapping deletes when a `docs sed` addressed range includes the final paragraph.
- Docs: make `docs sed` table-cell substitutions use UTF-16 indices, honor nth-match flags, expand captures independently per wildcard cell, refetch before repeated same-cell expressions, and report the exact replacement count.
- Docs: make `docs sed` table-creation placeholders use UTF-16 indices and share cell-fill Markdown range planning with table-cell replacement.
- Docs: validate unaddressed `docs sed` delete/insert/append regexes before fetching and keep their top-level paragraph selection and reverse mutation ordering consistent with addressed commands.
- Auth: clarify that `auth import` always requires a refresh-token source and only optionally accepts a current access token plus expiry.
- Calendar: make alias set/unset dry-runs preview config changes without writing `config.json`.
- Dry-run safety: keep Drive, Contacts, Slides thumbnail, backup plaintext, OAuth token, Gmail filter, Photos, and Photos Picker downloads/exports offline and prevent local file or secret output.
- Auth: make `auth credentials set --dry-run` preview credential and domain writes without opening the keyring or changing files, and validate every domain before storing credentials.
- CLI: replace the stale hard-coded `--account` service list with concise email, alias, and auto-selection guidance that applies across authenticated Google API commands.
- Calendar: remove the dead `calendar appointments` command, which could only report an API limitation; existing invocations now return unknown-command usage, while the limitation remains documented.
- Drive: preserve repeated folder placements in tree, inventory, and size summaries; reject cyclic folder graphs instead of collapsing paths or scanning indefinitely.
- Backup: bind configuration, legacy fallback, and home expansion to the selected runtime layout instead of process-global path state.
- Backup: require the exact Gmail message selection and run identity before reusing or promoting encrypted checkpoints, preventing stale same-count mailbox checkpoints from becoming the completed snapshot.
- Classroom: require an archived course before deletion with actionable lifecycle guidance, and prevent live tests from leaving consumer-account courses behind.
- Classroom: wait for course state changes to become readable before reporting success, so immediate archive-then-delete workflows do not fail on stale state.
- Forms: validate scale question bounds locally and document the Forms API's accepted minimum and maximum values.
- Groups and Calendar team: reject consumer accounts and stored user OAuth before Cloud Identity API calls, require an explicit account for identity-based direct-token/ADC searches, keep ADC precedence consistent across services, and provide recovery guidance for service-account, direct-token, and ADC auth.
- Gmail: bind watch state to the selected runtime state directory and serialize atomic updates across concurrent watch processes.
- Gmail: bind tracking configuration to the selected runtime state directory and preserve concurrent account updates with shared atomic locking.
- Gmail: bind tracking encryption and admin keys to the active runtime secret store instead of reopening the ambient keyring.
- Auth: avoid repeated macOS Keychain prompts during token export and auth listing by keeping exports read-only and stopping fallback reads after keyring timeouts. (#772) — thanks @lox.
- Gmail: add `--body-html-file` to draft create and update, including stdin support, for parity with send. (#774, #776) — thanks @TurboTheTurtle.
- Zoom: bind credential metadata and encrypted secret/token storage to the selected runtime layout, with consistent alias canonicalization.
- Auth: bind temporary manual OAuth state to the selected runtime config directory and reject unsafe redirect state values before filesystem access.
- Auth: bind renamed-account alias, client, and default-account migration to the active runtime config store.
- Auth: bind OAuth client credential commands to the active runtime secret store instead of reopening the ambient keyring.
- Auth: bind Google API and OAuth flows to the active runtime credential and token repositories instead of reopening ambient config and keyring state.
- Auth: capture keyring backend, password, service, platform, D-Bus, terminal, and lock policy once per runtime instead of rereading ambient process state.
- Auth: bind service-account lookup, storage, listing, and legacy Keep fallback to the active runtime repository; bound raw legacy paths and treat case-insensitive same-principal Keep credentials as pure service-account auth.
- Time: honor the runtime-selected `default_timezone` in `time now`, Gmail timestamps, watch output, Calendar time, and generated email Date headers instead of reading ambient config.
- Config: bind account and calendar alias management and resolution to the active runtime config store.
- Docs: document publishing personal External OAuth apps before authorization to avoid Google's seven-day Testing refresh-token expiry.

## 0.25.0 - 2026-06-12

### Added

- Photos: add an explicit-opt-in Google Photos Picker workflow for creating selection sessions, waiting for completion, listing chosen media, and downloading selected files. (#754)
- Docs: add persisted, revision-locked request batches for composing supported mutations locally and submitting them atomically, with explicit split and partial-recovery modes. (#755)
- CLI: remove the separate `gog agent` and `exit-codes` helpers; expose stable exit codes and effective automation safety state through `gog schema --json`, and summarize the contract in root help. (#677)
- CLI: add Git-style `gog help <command>`, make explicit output flags override environment defaults, validate color and JSON-only transforms before command execution, report early usage errors on stderr, and reject contradictory schema plain output.
- Docs: prevent multi-paragraph Markdown range replacements from inheriting the matched paragraph's heading or list style. (#756) — thanks @sebsnyk.
- Docs: preserve nested Markdown list levels as native bullets inside imported and updated table cells. (#749) — thanks @sebsnyk.
- Gmail: add explicit `gmail archive --thread` semantics so IDs from thread search can archive every message in each thread. (#752) — thanks @sebsnyk.
- Drive/Docs: add persisted polling for Drive changes and Docs comments, with bounded runs, filters, retry-safe cursors, and sequential JSON hooks. (#690, #751)
- Drive: expose shortcut targets in JSON and human-readable folder reports without changing stable `--plain` columns, classify shortcuts distinctly, keep tree scans from following folder targets, and add `drive shortcut create`. (#763)
- Drive: add a secure push-notification receiver with persisted cursors, authenticated callbacks, sequential hooks, and optional channel auto-renewal. (#689, #764)

### Fixed

- Gmail: preflight the broader OAuth grant required by permanent batch deletion and report an exact reauthorization command instead of a generic API 403.
- CLI: classify Photos Library, Photos Picker, and Places HTTP failures with the documented stable exit codes instead of generic exit code 1.

- Docs: recognize valid one-column Markdown tables, while preserving separator-shaped rows after the delimiter as table data.
- Docs: scope default-tab named-range replace and delete requests correctly in multi-tab documents.
- Forms: serialize `--quiz=false` explicitly so updating a form can disable quiz mode.

## 0.24.0 - 2026-06-11

### Added

- Calendar: add repeatable `--attachment` to `calendar update` for replacing or clearing event attachments. (#738) — thanks @TreyLawrence.
- Sheets: add `sheets validation` get/set/clear commands for dropdown, checkbox, number, date, range, and custom-formula rules, and preserve table-managed dropdowns during validation-only copy/paste. (#710) — thanks @chrischall.
- Sheets: add table-aware `sheets delete-dimension` for deleting row or column spans while preserving intersecting table objects and remaining data. (#711) — thanks @chrischall.
- Docs: add direct `docs table-row`, `docs table-column`, `docs table-merge`, and `docs table-unmerge` commands with index, header-text, all-table, and tab-aware selection. (#686) — thanks @sebsnyk.
- Docs: add `docs named-range` create/list/delete/replace commands for durable, tab-aware document anchors. (#692) — thanks @sebsnyk.
- Gmail: report attached filenames and byte sizes in JSON results for send and draft create/update. (#716) — thanks @chrischall.
- Gmail: add `gmail watch pull` for Pub/Sub pull subscription consumers with hook retry support. (#700) — thanks @joshp123.
- Docs: add `--tab` and `--all-tabs` to `docs raw` for inspecting specific or complete multi-tab document content. (#697) — thanks @sebsnyk.
- Docs: add tab-aware table, image, heading, and paragraph enumerators with structured and plain output. (#719) — thanks @sebsnyk.
- Docs: style locally rendered fenced Markdown blocks with Roboto Mono, dark-green text, and existing paragraph shading. (#676, #724) — thanks @TurboTheTurtle.
- Docs: add `docs insert-image --url` for inserting public HTTPS images directly without Drive upload or temporary public sharing. (#675) — thanks @sebsnyk.
- Docs: expose paragraph emptiness and text-run ranges, styles, and links in `docs paragraphs list --json`. (#734) — thanks @sebsnyk.
- Docs: add opt-in `--check-orphans` to Markdown replacement writes so open comments whose quoted text would disappear block the mutation with orphaned exit code 11. (#691) — thanks @sebsnyk.
- Drive: add `drive revisions list|get` for paged revision metadata and provider export links. (#672) — thanks @aaroneden.

### Fixed

- Auth: bind browser, manual, remote, and account-manager OAuth exchanges with S256 PKCE; unfinished pre-PKCE manual flows must restart at step 1. (#693, #725) — thanks @TurboTheTurtle.
- Docs: reset inherited text styles before applying Markdown find-replace formatting so leading bold spans and later inline styles stay paired correctly. (#735) — thanks @sebsnyk.
- Docs: accept leading-dash Markdown list values in `docs cell-update --content` and reject nonempty Markdown that produces no editable cell text. (#733) — thanks @sebsnyk.
- Docs: keep inline Markdown find-replace fragments inside their existing paragraph unless the replacement explicitly ends with a newline. (#736) — thanks @sebsnyk.
- Docs: render HTML `<br>` variants as line breaks inside Markdown table cells while preserving protected literals. (#730) — thanks @sebsnyk.
- Docs: avoid duplicate empty paragraphs adjacent to Markdown headings while preserving body paragraph spacing. (#717, #720) — thanks @TurboTheTurtle.
- Auth: repair duplicate macOS Keychain writes for legacy and subject token aliases without weakening primary token persistence. (#718, #721) — thanks @TurboTheTurtle.

## 0.23.0 - 2026-06-09

### Added

- CI: enforce a pinned Go dead-code check and remove the unreachable helpers it identified. (#714) — thanks @vincentkoc.
- Chat: add repeatable `--attach` to `chat messages send` for sending local files with Google Chat messages. (#694) — thanks @omothm.
- Docs: add `docs comments locate` to resolve comment quotes to Docs API index ranges and report orphaned comments. (#687) — thanks @sebsnyk.
- Docs: add `docs find-range` to map matched text to Docs API UTF-16 index ranges. (#682) — thanks @sebsnyk.
- Docs: add `--at`, `--occurrence`, and `--match-case` anchors to `docs insert`, `docs delete`, `docs update`, `docs insert-person`, and `docs insert-page-break`. (#683) — thanks @sebsnyk.
- Docs: add `--link` and `--no-link` to `docs format` for setting or clearing hyperlinks on matched text. (#684) — thanks @sebsnyk.
- Sheets: add `sheets links set` to write single-cell, multi-link rich-text, and batch hyperlinks. (#713) — thanks @chrischall.
- Slides: add `slides insert-image` to place a positioned, sized local image on an existing slide. (#695) — thanks @Czaruno.

### Fixed

- Docs: avoid duplicate empty paragraphs around Markdown tables written into a specific tab. (#715) — thanks @sebsnyk.
- Sheets: prevent accidental table data loss by requiring explicit `--discard-data` for `sheets table delete`, matching the Sheets API's destructive table-delete semantics. (#709) — thanks @chrischall.

## 0.22.0 - 2026-06-07

### Added

- Docs: add `--code` to `docs format` and plain-text `docs write` for the existing monospace grey code style. (#685) — thanks @sebsnyk.
- Drive/Docs: add `--since` to `drive comments list` and `docs comments list` for server-side comment modified-time filtering. (#688) — thanks @sebsnyk.
- Gmail: add `--thread-id` to `gmail drafts create` and `gmail drafts update` so drafts can reply within a thread using the latest message headers. (#673, #674) — thanks @chrischall.

### Fixed

- Docs: preserve nested list levels when writing markdown into a specific tab with `docs write --replace --markdown --tab`. (#696)
- Docs: fix `docs export --tab` tab resolution against the live Docs API field mask. (#696)
- Docs: strip Pandoc-style explicit heading anchors like `{#slug}` from rendered markdown headings and resolve matching same-document links. (#703)
- Docs: render GFM `~~strikethrough~~` spans in the local markdown writer used by `docs write --tab --markdown`. (#702)
- Docs: batch table-cell writes for `docs write --tab --markdown` to avoid per-cell Docs API quota bursts on table-heavy documents. (#699) — thanks @sebsnyk.
- Gmail: preserve existing `gmail drafts update` attachments when `--attach` is omitted, add `--clear-attachments` for intentional removal, and keep `--attach` as explicit replacement. (#680, #681) — thanks @chrischall.

## 0.21.0 - 2026-06-01

### Added

- MCP: add a typed, allowlisted `gog mcp` stdio server with read-only defaults and explicit write-tool opt-in. (#637) — thanks @auroracapital.
- Docs: add `docs table-column-width` to set fixed native table column widths or reset columns to evenly distributed sizing. (#631) — thanks @sebsnyk.

### Fixed

- Agent/MCP: fix command-allowlist docs so examples include `mcp`, keep wildcard tool selectors shell-safe, and report public dry-run op paths for service-account, Calendar, Forms, Meet, Sheets named ranges, and Docs/Sheets/Slides copy commands.
- Auth/credentials: return usage errors for unknown `--services` values and invalid service-account key JSON, keep `auth keep --dry-run` file-free, and make `zoom auth setup --dry-run` emit a redacted no-write plan.
- Backup/config: make backup init/export/push validation fail before repository or OAuth side effects, keep `backup init --dry-run` and `--no-push` offline/local-only, preserve semantic manifest counts during verify/export, and return usage errors for invalid config keys or values.
- CLI: preserve command-local `--fields` API masks, keep `open --type` shortcuts from rewriting unsupported URLs into malformed Google editor links, and stop advertising `ads` as an API command service while retaining it as an auth-only scope.
- Validation: consistently return usage exit code 2 before auth, API-key lookup, dry-run success, or mutation for invalid list limits, empty IDs/queries, malformed dates/timezones/recurrence, invalid enum flags, invalid resource paths, malformed JSON, unsupported formats, immutable labels, and unsafe local-file Markdown image references across Admin, Calendar, Chat, Contacts, Docs, Drive, Drive Activity, Drive Labels, Forms, Gmail, Groups, Keep, Maps, People, Photos, Search Console, Sheets, Slides, Tasks, Time, and YouTube.
- Dry-run safety: validate Gmail/Contacts/Chat/Admin email inputs, Drive share targets, Drive changes watch URLs/expiration, Docs comment anchors, Sheets chart anchors/ranges, and Search Console sitemap URLs before reporting dry-run success.
- JSON output: return empty arrays instead of null for empty Calendar conflicts, Classroom lists, Forms responses/watches, Gmail settings/filter/thread-attachment results, People relations, blank Sheets ranges, blank Slides text/image lists, and empty YouTube list responses.
- Calendar: make `calendar conflicts` check all calendars by default, reject explicit one-calendar conflict checks, reject unsupported all-day/date-only Out of Office payloads locally, and return usage errors when response/propose-time actions cannot be applied.
- Contacts: warm the People API contact-search cache before contact, other-contact, and Gmail `--from-contact` searches; resolve `contacts raw <email>` and `people raw <email>` to contact resources; and use an other-contact-safe read mask for other-contact list/search.
- Classroom: reject unfiltered `classroom invitations list` locally, report the canonical hyphenated dry-run op for `guardian-invitations create`, and normalize empty list output.
- Docs: validate `docs sed`, `docs cell-style`, and `docs table-column-width` table targets locally; reject malformed sed expressions; and fail Markdown writes with local image references that must be public HTTPS URLs.
- Drive: validate download/export/upload combinations before API calls, validate comment/permission limits, validate reporting/audit/bulk scan bounds, and reject invalid Drive Label field values including fractional integers, malformed dates/users, malformed `--fields-json`, and trailing JSON tokens.
- Gmail: validate vacation, auto-forward, forwarding, send-as, delegation, filter forwarding, compose headers, message formats, batch-modify labels, history cursors, tracked-send setup options, and immutable label operations locally; keep `gmail track setup --dry-run` offline and make tracking setup/status/key rotation honor `--json` without leaking generated secrets.
- Maps: validate mode, units, and reverse-geocode coordinates before API-key lookup, and share a generic Maps/Places API-key setup error with Calendar Places commands.
- Sheets: infer `sheets format --format-fields` from `--format-json`, validate update/append/table values and JSON specs locally, reject invalid field masks/ranges/anchors/type flags, and reject explicit negative freeze counts instead of treating `-1` as an unset sentinel.
- Slides: make local-image insertion/replacement use stable Drive download URLs and retry while sharing propagates, avoid invalid speaker-notes `deleteText` requests on blank notes pages, make notes/slide deletion commands return valid JSON, and require `--force` for non-interactive slide deletion.
- YouTube: let `activities list --channel-id`, `playlists list --channel-id`, and `channels list --id` honor `--account` OAuth; filter `youtube search list --type` to requested resource kinds; and validate blank IDs/type lists/chart regions before auth or API-key setup.

## 0.20.0 - 2026-05-30

### Fixed

- Gmail: keep label IDs case-sensitive during label resolution and duplicate-name checks while still matching label names case-insensitively.
- Gmail: clarify that `gmail drafts delete` permanently deletes drafts and cannot be recovered. (#656, #659) — thanks @chrischall.
- Sheets: add `--inherit-from-before` to `sheets insert` so callers can choose whether inserted rows/columns inherit formatting from the preceding or following neighbor. (#655, #658) — thanks @chrischall.
- Sheets: add `sheets copy-paste` / `fill` for range-level CopyPasteRequest fills of values, formulas, formatting, and related paste types. (#661, #663) — thanks @chrischall.
- CLI: add `--enable-commands-exact` / `GOG_ENABLE_COMMANDS_EXACT` for strict command allowlists without prefix expansion. (#652) — thanks @jason-allen-oneal.
- Auth: update stored OAuth scope metadata from observed granted scopes during refresh so `auth list` reflects newly usable services. (#649)
- Docs: preserve paragraph-separating blank lines when replacing a single tab from Markdown. (#644)
- Docs: add `docs cell-update` for non-destructive table-cell content replacement by table, row, and column. (#646)
- Docs: add `docs update --markdown` and `--replace-range` for formatted insertion and range replacement. (#642) — thanks @rel.
- Gmail: pause watch push Gmail API fetches per account while a 429 Retry-After circuit is open. (#643)
- YouTube: let `videos list` and `comments list` use OAuth when `--account` is supplied, preserving the API-key fallback for unauthenticated public reads. (#664)
- YouTube: add `youtube search list` / `yt search ls` for YouTube Data API search across videos, channels, and playlists. (#650, #651) — thanks @BRO3886.
- Gmail: add `gmail search --from-contact` to resolve a contact's email addresses into a `from:(...)` OR query. (#657) — thanks @chrischall.
- Docs: add named `--page-size` presets for `docs write` and `docs page-layout`. (#640) — thanks @sebsnyk.
- Docs: add smart-chip insertion commands for person, Drive file, and date chips. (#638) — thanks @sebsnyk.
- Docs: add `docs cell-style` for table-cell background color and inline cell text styling. (#645) — thanks @sebsnyk.
- Docs: add `docs insert-image` to upload a local image, temporarily share it for Docs insertion, and revoke the public permission afterward. (#648) — thanks @sebsnyk.
- Docs: update the bundled `gog` agent skill to preserve broad user OAuth scopes during reauth and rely on command guards for scoped execution.

## 0.19.0 - 2026-05-22

### Added

- Auth: store Google OAuth `client_secret` values in the keyring by default while leaving only client metadata on disk; legacy plaintext credentials still read and `auth credentials set --insecure` preserves the old write shape. (#596)
- Auth: add `auth credentials set --expand-env` for strict environment placeholder expansion in OAuth client JSON. (#599)
- Auth: let `auth import` seed an initial access token and expiry, and round-trip cached access tokens through token export/import. (#598)
- CLI: add XDG kind-aware config/data/state/cache paths with `GOG_HOME`, per-kind `GOG_*_DIR` overrides, and `--home` while preserving legacy auth/keyring/service-account reads. (#621, #622) — thanks @alexminza.
- Docs: add explicit `--page-width`, `--page-height`, and page margin flags to `docs write` and `docs page-layout`, keeping `--pageless` width unchanged unless requested. (#629, #630) — thanks @sebsnyk.

### Fixed

- People: fall back to token identity when `gog me` / `gog whoami` hit a disabled People API on the OAuth client project. (#460, #461)
- Docs: drop all-whitespace Markdown table header rows during Docs markdown writes, and rewrite same-document `#heading-slug` links to native Google Docs heading links after Drive markdown import. (#632, #633) — thanks @sebsnyk.
- Gmail: include attachment metadata in `gmail messages search --include-body --json` results. (#620)
- Auth: let `auth service-account set` read service account keys from stdin (`--key=-` or `--key-stdin`) or an environment variable (`--key-env`). (#600)
- Auth: serialize file-keyring reads and writes with a shared lock so concurrent `gog` processes cannot observe partial keyring entries or clobber multi-key token updates. (#597)
- Release: verify the OpenClaw Homebrew tap checkout when checking `gogcli` formula assets.

## 0.18.0 - 2026-05-22

### Added

- Docs: add `VISION.md` with project fit, discussion, and live-test merge guidance.
- Calendar: add --with-zoom / --regenerate-zoom / --remove-zoom that create, regenerate, and remove Zoom meetings and attach the join URL + meeting ID + passcode to the Calendar event description. Google's Calendar API rejects conferenceData writes asserting `conferenceSolution.key.type="addOn"` from non-Workspace-Marketplace OAuth clients, so the description-mode integration is the path that round-trips through Google's storage; trade-off is no native "Join with Zoom" conference card. (#589, #590) — thanks @alexisperumal and @mvanhorn.
- Auth: add gog zoom auth setup / doctor for Zoom S2S OAuth credential storage. (#590) — thanks @mvanhorn.
- Drive: add `--action=resolve|reopen` to `drive comments reply` and sibling `drive comments resolve|reopen` verbs (also `docs comments reopen`) to post a reply that atomically flips the parent comment's resolved state via the Drive API's `Reply.action` field. Avoids the previous workaround of `drive comments delete` (which destroys review-thread context) for batch-resolving inline doc-review feedback. (#623) — thanks @sebsnyk.
- Sheets: add `gog sheets batch-update <spreadsheetId> --data-json ...` for updating multiple value ranges in one Sheets API request. Alias: `batch`. (#601) — thanks @Tsopic.
- Docs: add `gog docs insert-page-break <docId> [--index N | --at-end] [--tab=STRING]` to insert a Google Docs page break directly via `InsertPageBreakRequest` — markdown has no native page-break construct, so this is the only path for multi-page deliverables. Aliases: `page-break`, `pb`. (#604)
- Docs: add `gog docs page-layout <docId> [--layout=pageless|pages]` to toggle the page layout of an existing Google Doc via `updateDocumentStyle` on `documentFormat.documentMode`. Sibling to the existing `--pageless` flag on `docs create`/`write`/`update` for the case where the doc was created upstream (e.g. by Drive markdown conversion) without the desired layout. Defaults to `pageless`. Aliases: `set-page-layout`, `page-setup`. (#593)
- Docs: add `--heading-level N` (1..6 shortcut) and `--named-style NAME` (full enum) to `gog docs format` so existing paragraphs can be promoted to `HEADING_1`..`HEADING_6`, `TITLE`, `SUBTITLE`, or `NORMAL_TEXT`. Both set `paragraphStyle.namedStyleType` on the existing UpdateParagraphStyle request and compose cleanly with `--alignment` / `--line-spacing`. (#605)
- Sheets: add `gog sheets reorder-tab <spreadsheetId> --tab=<name|sheetId> --to=N` to move a tab to a specific 0-based position via `updateSheetProperties` with field mask `index`. `--tab` accepts a title or a numeric sheet ID; `--to=0` is force-sent so the leftmost target reaches the wire as `"index":0`. Aliases: `move-tab`, `reorder-sheet`, `move-sheet`. (#603)
- Docs: add `gog docs insert-table <docId> --rows N --cols M [--index N | --at-end] [--values-json [[...]]] [--tab=STRING]` to insert a native Google Docs table directly via `InsertTableRequest`, bypassing the markdown writer. `--values-json` takes a JSON 2D string array whose dimensions must match `--rows`x`--cols`. Empty `--values-json` produces an empty table structure. (#602)
- Docs: `gog docs write --replace --markdown --tab=<tab>` now performs a whole-tab re-render — the targeted tab's existing body is wiped via `DeleteContentRange` and the markdown is re-rendered locally via the same Docs `batchUpdate` path used by `--append --markdown`, so other tabs are untouched. Previously this combination errored because Drive's markdown converter operates on entire documents only. (#595)

### Fixed

- Docs: make generated command references ignore local keyring config so `make ci` stays clean across developer machines.
- CLI: harden backup writes, config/credentials atomic saves, keyring write verification, line input buffering, disabled-API hints, JSON transform number handling, and untrusted-content wrapping after ClawPatch review.
- CLI: bound retry request replay buffering, recover failed async backup pushes, ignore global git commit signing in backup snapshots, and protect account manager OAuth redirects with CSRF checks.
- Release: update the Homebrew handoff to publish through `openclaw/tap`.
- Version: `gog --version` now reports an informative fallback (for example, `v0.17.0-dev`) when built from source with plain `go build` instead of returning `dev`.
- Docs: `gog docs insert` now defaults to end-of-doc when `--index` is omitted, instead of always inserting at position 1 (which silently reversed iterative inserts across multiple calls). Pass `--index 1` explicitly to keep the previous behaviour. (#606)
- Docs: `docs write --append --markdown` with three or more markdown tables in a single render no longer drifts the per-table insertion offset by one character per table — the trailing punctuation of the paragraph immediately before the third (and any subsequent) table is preserved instead of being split into a standalone paragraph after the table. (#607)
- Docs: `docs write --append --markdown` now expands inline markdown markers (`**bold**`, `*italic*`, `` `code` ``, `[link](url)`) inside table cells into character runs, matching the behaviour outside of tables — previously the markers rendered as literal characters because the table inserter bypassed the inline-formatting pass. (#608)
- Docs: markdown empty-header table rows (e.g. `|   |   |`) no longer collide with the separator detection — previously `docs write --append --markdown` swallowed both the empty header and the real `|---|---|` separator, leaving the last data row re-parsed as a literal pipe paragraph after the table. (#609)
- Docs: `docs write --append --markdown` no longer silently drops tables with `insert native table: table not found near index N`. The native-table inserter's post-write search used a ±2 code-unit window, but the Docs API's actual table StartIndex can drift further (auto-newline + placeholder paragraph combine to a several-unit shift); the search now picks the closest forward Table element with matching dimensions and a small backward tolerance instead. The `docs create --file --markdown` path was unaffected because it uses Drive's native markdown import end-to-end. (#592) — thanks @sebsnyk.
- Docs: `docs write --append --markdown` now renders bullet lists as native `BULLET` paragraphs (via `CreateParagraphBullets`) and fenced code blocks as a single contiguous shaded paragraph (joining lines with vertical-tab soft breaks). Previously bullets came through as `NORMAL_TEXT` paragraphs with a literal `•` glyph in the text run, and each code-block line became its own one-line `Courier New` paragraph with no paragraph-level background. (#594) — thanks @sebsnyk.

## 0.17.0 - 2026-05-15

### Added

- `slides create-from-markdown`: import slidey-flavored decks with per-slide YAML frontmatter (`layout:`, `content:`), `## Notes` speaker notes, Font Awesome icon shortcodes, mermaid diagrams, `::cols::`/`::col2::`/`::col3::`/`::right::` columns, and `::boxes::`/`::arrows::` icon-row blocks. New flags: `--fa-style`, `--mmdc`, `--strict`, `--keep-temp-images`, `--no-notes` — thanks @njreid.
- Calendar: add `calendar events --sort=start|end|summary|calendar` and `--order=asc|desc` so `--all` output can be returned chronologically across calendars instead of per-calendar API iteration order. Also documents `now` in the `--from`/`--to` help strings (already accepted by `timeparse`) — the relative form agents need when planning "from now on" — thanks @gado-ships-it.
- Calendar: add `calendar events --location` to include event locations in table output. Embedded newlines in the location string are collapsed so multi-line addresses still render on one row — thanks @gado-ships-it.
- Auth: add `gog auth import --client --email` with `--refresh-token-stdin`, `--refresh-token-file`, or `--refresh-token-env` for non-interactive token import without exposing secrets in argv — thanks @jcarnegie.
- Drive: add `drive share --notify` for invite targets that require a Drive notification email.
- Calendar: keep `calendar appointments` as an explicit diagnostic because the Calendar API still rejects `eventTypes=appointmentSchedule`. (#329)
- CLI: add nested `docs tabs ...` and `forms questions ...` aliases for consistent sub-item command patterns while preserving existing flat commands. (#433)
- Drive: add `drive audit sharing|user` plus guarded `drive bulk remove-public|update-role` permission operations with dry-run and confirmation support. (#336)
- Drive: add `drive labels file list|apply|remove` alongside Drive Labels API v2 discovery. (#339)
- Maps: add directions, distance matrix, geocode, and reverse-geocode commands alongside Places search/details. (#571)
- Photos: add read-only `photos list|search|get|download` for app-created Google Photos media. (#381)

### Fixed

- CLI: make mutating dry-runs for contacts, Docs, Drive, Meet, and Slides stop before auth/API calls while still validating local inputs; harden live smoke tests for self-sharing, disabled Meet, Gmail filter labels, and forced batch deletes.
- CLI: make `drive upload`, `drive bulk remove-public/update-role`, `calendar subscribe`, `docs clear`, `slides create-from-markdown`, `slides insert-text`, `slides replace-text`, `auth tokens import`, and Gmail tracking key rotation dry-runs use the standard parseable dry-run envelope without auth/API access.
- CLI: keep additional Docs write/update/delete/format/find-replace, Drive mkdir/changes, Gmail label create/modify, and Slides add/delete/replace/update-notes dry-runs offline before auth/API calls.
- CLI: give destructive Classroom, Gmail, Keep, and Tasks dry-runs stable JSON operation names and structured request payloads instead of prose `op` values with null requests.
- CLI: keep Docs tab edits, Sheets tab deletes, Drive deletes, comment deletes, auth removals, Gmail delegate/watch removals, Classroom guardian deletes, and other-contact deletes dry-run parseable without auth/API access.
- CLI: make dry-runs for Gmail label edits, Sheets table deletes, Sheets banding/conditional clears, and Forms deletes stop before auth/API calls, and make Forms dry-runs validate choice, scale, quiz, and empty update inputs locally.
- CLI: make dry-runs for Calendar secondary calendars, Forms create/publish/watch/move, Gmail label delete, Sheets table append/clear, Sheets named-range edits, Apps Script create, and Slides template creation stay offline before auth/API calls.
- Calendar: keep `calendar create/update --dry-run` with `--location-search` or `--place-id` offline before Places API lookup while still validating the requested lookup.
- CLI: make dry-runs for Admin group/user/org-unit edits, Contacts delete, Docs tab export, Drive tab download/share/unshare, and Gmail watch renew stay offline before auth/API calls; redact Admin user create passwords in dry-run output.
- Auth: keep fresh OAuth saves working even when old file-keyring token entries are unreadable, and clarify that `--services all` means all user OAuth services while Workspace-only services use service accounts.
- Auth: include Chat reaction scopes in `--services chat` and keep the generated auth scope table freshness-tested.
- Auth: keep the accounts manager bound to loopback addresses, generate callback URLs from the actual listener host, and avoid deleting renamed-account tokens before replacements are stored.
- Gmail: reject off-palette `gmail labels style` colors locally instead of forwarding an opaque Gmail API error.
- Drive: make `drive share --dry-run` stop before permission creation for user and domain shares, including `--notify`.
- Forms: make `forms create --description` apply the description with a follow-up batch update, and preserve zero-valued indexes in `forms move-question`.
- Analytics: show Analytics Admin/Data API enablement hints instead of an Admin SDK hint for GA API-disabled errors.
- Docs: make `docs find-replace --format markdown` strip inline and block Markdown markers while preserving nested bold/italic/code/link formatting in the inserted Google Doc content. (#586) — thanks @sebsnyk.
- YouTube: preserve API-key authentication when wrapping requests with the retry transport, so public `youtube`/`yt` reads no longer fail as unregistered callers. (#578) — thanks @adityarya24.
- Docs: update OAuth success/accounts GitHub links to the `openclaw/gogcli` repository. (#561)

## 0.16.0 - 2026-05-10

### Added

- Admin: expand `admin users create` with GAM-style aliases, generated passwords, suspended/archived creation, recovery contact fields, and password hash metadata; add `admin users delete` for cleanup.
- Admin: add `admin orgunits` commands to list, inspect, create, update, and delete Workspace organizational units.
- Sites: add Drive-backed `sites` commands to list, search, inspect, and open New Google Sites. (#574) — thanks @thewilloftheshadow.
- Analytics/Search Console: add GA4 `analytics accounts|report` plus Search Console site, search analytics, and sitemap commands. (#402) — thanks @haresh-seenivasagan.
- Gmail: add `gmail send --body-html-file` for sending HTML email bodies from files without shell command substitution. (#575) — thanks @toruvieI.
- YouTube: add `youtube` (alias `yt`) command group for YouTube Data API v3 — list activities, videos, playlists, comment threads, and channels; API key via config `youtube_api_key` or `GOG_YOUTUBE_API_KEY`; OAuth for `--mine` with `gog auth add ... --services youtube`. (#313) — thanks @satputekuldip.
- Forms: add quiz grading flags to `forms add-question` so choice and short-answer questions can set answer keys and point values when created. (#570) — thanks @dbernaltbn.
- Calendar: resolve event locations through Places API with `--location-search` / `--place-id`, storing the resolved Place ID in private extended properties. (#140 / #138) — thanks @salmonumbrella.
- Drive: add `drive changes` start-token/list/watch/stop commands for incremental sync and webhook automation. (#335)
- Drive: add `drive activity query` for Drive Activity API v2 audit trails with item, folder, time, and action filters. (#337)
- CLI: add `--wrap-untrusted` / `GOG_WRAP_UNTRUSTED` to mark fetched JSON/raw
  free-text fields with external untrusted-content wrappers for agent/LLM use. (#577) — thanks @VACInc.
- Meet: add `meet create/get/update/end/history/participants` commands for Google Meet meeting spaces and conference records. (#468) — thanks @regaw-leinad.
- Forms: add `forms publish` to publish/unpublish existing forms and return the responder URL for automated form creation flows. (#565 / #564) — thanks @bogdanovich.

### Fixed

- Auth: make `auth service-account status` show `stored`, a clear missing-key message, and the exact setup hint when no service-account key is configured.
- Admin: retry the post-create state update so `admin users create --suspended` and `--archived` remain reliable while the Admin SDK finishes provisioning the new user.
- Calendar: make `calendar update --with-meet` idempotent when an event already has conference data, add explicit `--regenerate-meet`, and show `recurringEventId` in plain event output. (#576 / #573) — thanks @alexisperumal and @NodeJSmith.
- Release: fail closed when macOS signing secrets are missing and verify Darwin release assets are not ad-hoc signed, so Homebrew upgrades keep stable Keychain trust. (#569) — thanks @aaroneden.
- Auth: list one row per OAuth client when the same account is authorized under multiple clients, and let `auth list --client` filter that token bucket. (#563) — thanks @UnPractical91.
- Docs: clarify how to pass file-keyring environment into headless OpenClaw/systemd agent processes. (#566) — thanks @chsbusch-dot.
- Docs: avoid infinite loops when local Markdown parsing ends on Thai, CJK, emoji, or other multi-byte runes. (#560 / #559) — thanks @ninyawee.
- Agent skill: replace stale bundled `gog` skill paths with the current docs and auth package locations. (#558 / #557) — thanks @WadydX.
- CI: run the docs validation gate in GitHub Actions and the local `make ci` target. (#562 / #561) — thanks @WadydX.

## 0.15.0 - 2026-05-05

### Added
- Export exact Google API JSON when the normal CLI view is too lossy: `docs raw`, `sheets raw`, `slides raw`, `drive raw`, `gmail raw`, `calendar raw`, `people raw`, `contacts raw`, `tasks raw`, and `forms raw`, with `--pretty`, safer Drive defaults, Sheets grid-data warnings, and a raw-output security audit. (#495, #496) — thanks @karbassi.
- Audit Drive storage without changing files: `drive tree`, `drive du`, and `drive inventory` now report folder contents, sizes, and inventory data for cleanup/review workflows. (#116) — thanks @rohan-patnaik.
- Find duplicate contacts safely: `contacts dedupe` is preview-only, matches by email/phone by default, supports opt-in name matching, and emits JSON/table merge plans without applying changes. (#116) — thanks @rohan-patnaik.
- Read Gmail messages in agent-safe form: `gmail get --sanitize-content` / `--safe` and `gmail thread get --sanitize-content` return sanitized content without exposing raw Gmail payloads in JSON. (#238, #220) — thanks @urasmutlu.
- Ship official container images: release tags now publish a non-root GHCR Docker image, with file-keyring docs for container automation. (#539, #444) — thanks @HuckOps and @rdehuyss.
- Request custom Drive fields: `drive ls --fields` and `drive get --fields` pass Drive API field masks for data beyond the default JSON set. (#495) — thanks @karbassi.
- Format Google Docs from the CLI: `docs format` and plain-text `docs write` formatting flags cover fonts, colors, bold/italic/underline/strikethrough, alignment, and line spacing. (#479) — thanks @mmaghsoodnia.
- Manage Google Docs tabs: `docs add-tab`, `docs rename-tab`, `docs delete-tab`, plus tab-scoped Markdown append and find-replace flows. (#547, #541) — thanks @chopenhauer and @donbowman.
- Work with structured Google Sheets tables: `sheets table` list/get/create/delete, `sheets table append`, and header-safe `sheets table clear`. (#470) — thanks @Pedrohgv.
- Format Sheets visually: `sheets conditional-format` and `sheets banding` add rule-based formatting and alternating color banded ranges. (#378) — thanks @codBang.
- Add Meet links to existing calendar events with `calendar update --with-meet`. (#538) — thanks @alexisperumal.
- Move calendar events between calendars with `calendar move` / `calendar transfer`, including organizer changes. (#448) — thanks @markusbkoch.
- Export Gmail filters as Gmail WebUI-importable Atom XML, while keeping API JSON export via `--format json`. (#174) — thanks @gwpl.
- Build safer agent binaries with baked `agent-safe`, `readonly`, and `full` safety profiles, fail-closed command filtering, filtered help/schema output, docs, and build tooling. (#366, #239) — thanks @drewburchfield.
- Use gog from coding agents more safely with the bundled `gog` skill for JSON-first Google Workspace automation. (#353, #451) — thanks @TimPietrusky and @sluramod.

### Fixed
- Make full-mailbox backups survive large Gmail exports by promoting completed checkpoint shards into the final manifest and byte-splitting fallback message shards before GitHub rejects oversized blobs.
- Make backup exports more resumable and fault-tolerant by streaming decrypted shards, preserving Gmail Markdown mirrors, handling very large JSONL rows, and writing Markdown fallbacks for malformed MIME messages instead of aborting.
- Keep agent safety profiles harder to patch by compiling baked policies into generated hash switches instead of embedding raw allow/deny YAML strings. (#540) — thanks @drewburchfield.
- Show correct versions for `go install ...@tag` binaries by inferring module versions from Go build info when linker metadata is absent. (#545, #544) — thanks @joshavant.
- Accept the documented `calendar events list` / `ls` selector forms, including positional calendar IDs, `--cal`, `--calendars`, and `--all`. (#546) — thanks @BCudeOpenClaw.
- Keep `docs find-replace --dry-run` read-only while still reporting match counts, and allow empty replacement strings to delete matches safely. (#542) — thanks @chrismdp.

## 0.14.0 - 2026-04-28

### Added
- Backup: add `gog backup` with age-encrypted Git shards, Gmail labels/raw message export, Calendar/Contacts/Tasks/Drive metadata adapters, manifest status, full decrypt-and-verify, shard `cat`, local plaintext export, docs, and security-focused regression coverage.
- Backup: expand `gog backup push --services all` with Drive content export/download, Gmail settings, native Workspace Docs/Sheets/Slides/Form data, Apps Script projects, Chat, Classroom, best-effort optional service error shards, and plaintext Drive file export.
- Backup: extend `--services all` with Drive permissions/comments/revisions, Calendar ACL/settings/colors, contact groups, Cloud Identity groups, Workspace Admin Directory users/groups/members, Keep notes, and local Gmail message caching for resumable full-mailbox fetches.
- Backup: add `gog backup export --gmail-format markdown` for local readable Gmail mirrors with Markdown notes and extracted attachment files.
- Gmail: add `gmail messages search --body-format html` for returning HTML message bodies when `--include-body` is used. (#520) — thanks @alexknowshtml.
- Contacts: add `contacts export` for vCard 4.0 `.vcf` exports by resource, email/name search, or all contacts, including best-effort label categories. (#519, #500) — thanks @dinakars777.
- Docs: add experimental `docs export --tab` / `drive download --tab` to export a single Google Docs tab as PDF, DOCX, text, Markdown, or HTML. (#535) — thanks @johnbenjaminlewis.
- Slides: add `slides insert-text` and `slides replace-text` for editing existing slide text elements and replacing template tokens. (#521) — thanks @chrissanchez-iops.
- Drive: add `drive search --drive` and `--parent` for scoping search to a shared drive or folder. (#525) — thanks @LeanSheng.
- Calendar: add `--start-timezone` / `--end-timezone` to `calendar create` and `calendar update` for preserving named IANA event timezones when RFC3339 inputs only carry numeric offsets. (#422)
- Contacts: include birthdays in `contacts list` and `contacts search` text and JSON output. (#441)
- Auth: add `gog auth doctor` to diagnose keyring backend/password drift, unreadable file-keyring tokens, and refresh-token failures such as Workspace `invalid_rapt`. (#377, #338)
- Backup: bound individual Drive content exports with `--drive-content-timeout` so one stuck Google export records an encrypted error row instead of blocking the full backup.
- Backup: add Gmail message-list checkpoints, streaming shard construction, and stderr progress counters so full-mailbox backups can resume cleanly after interruption without keeping every raw message in RAM.
- Backup: push encrypted incomplete Gmail checkpoint commits during long cached fetches so day-scale mailbox backups have offsite progress before the final manifest is committed.
- Backup: push Gmail checkpoint commits through a single ordered background queue so cached fetches continue while GitHub uploads run.
- Slides docs: document the Markdown structure accepted by `slides create-from-markdown`. (#497)
- Google API: expose a reusable authenticated HTTP client for commands that need custom HTTP policies. (#534) — thanks @johnbenjaminlewis.

### Fixed
- Auth: keep `gog auth list` and `gog auth tokens list` useful when one file-keyring token cannot be decrypted; unreadable entries are now reported instead of aborting the whole listing. (#377)
- Auth: time out Linux D-Bus keyring write operations and report when OAuth completed but saving the refresh token failed, so manual auth no longer looks like a stuck paste when token persistence is blocked. (#130)
- Auth: store Google OIDC `sub` claims with OAuth tokens and migrate matching subject-keyed accounts when a Google email rename is reauthorized. (#504)
- Gmail: build outbound `Date` headers with the configured timezone so replies do not inherit a wrong host-local offset. (#514, #472) — thanks @dinakars777.
- Gmail: auto-fill draft reply subjects from the original message when `gmail drafts create --reply-to-message-id` omits `--subject`. (#488) — thanks @jbowerbir.
- Gmail: fall back to the People profile name for primary-account `From` headers when Gmail send-as settings omit a display name. (#431) — thanks @moeedahmed.
- Gmail: expose reply threading headers in default `gmail get --format metadata` output and fail explicit reply targets that cannot provide a `Message-ID`. (#528, #512) — thanks @solomonneas.
- Gmail: apply Gmail system-label filters for searches like `in:spam is:unread` so thread, message, and batch message searches do not return read spam. (#449)
- Gmail: preserve renewed watch expiration fields when a long-running `gmail watch serve` process records push delivery state after `gmail watch renew` runs separately. (#526)
- Gmail: reuse the shared paginated list runner for thread and message search so `--all`, `--page`, text, and JSON output stay consistent.
- Gmail: clarify that `gmail batch delete` is permanent and point default-scope workflows at `gmail trash`. (#151)
- Drive/Docs/Sheets/Slides: treat `--out -` as stdout for downloads and exports instead of creating `-`/`-.ext` files; reject `--json --out -` to keep byte streams parseable. (#286)
- Docs: deprecate editing-command `--tab-id` in favor of `--tab`, and resolve tab titles to canonical tab IDs before mutations. (#533) — thanks @johnbenjaminlewis.
- Docs: convert Markdown formatting for `docs write --append --markdown` instead of appending raw Markdown syntax. (#530, #272) — thanks @eric-x-liu.
- Docs: include available tab names when `docs cat --tab` / structure lookup cannot find the requested tab. (#532) — thanks @johnbenjaminlewis.
- Docs: size remote Markdown images consistently for `docs write --replace --markdown` by reusing the Docs image insertion path after Drive conversion, and return a clear error for local image paths that the Docs API cannot fetch directly. (#518) — thanks @vinothd-oai.
- Drive: print large upload progress to stderr while keeping JSON output parseable. (#529)
- Drive: include `hasThumbnail` and `thumbnailLink` in `drive ls`, `drive search`, and `drive get` JSON responses. (#486) — thanks @gtapps.
- Drive: include `driveId` in `drive ls`, `drive search`, and `drive get` field masks so Shared Drive files can be identified in JSON output. (#524) — thanks @LeanSheng.
- Calendar: display `calendar events` times and JSON local fields in the calendar timezone instead of preserving arbitrary event offsets. (#493)
- Email tracking: add versioned tracking-key rotation so new pixels use the current key while old tracking ids keep decrypting through prior keys. (#293)
- Email tracking: deduplicate repeated pixel opens and cap recorded opens per IP per hour to reduce D1 abuse from replay or high-volume requests. (#294)
- Email tracking: add daily Worker retention cleanup for open rows older than 90 days and cap admin `/opens` responses at 500 rows. (#292)
- Email tracking: make `gmail track setup --deploy` reusable with existing D1 databases and valid temporary Wrangler configs.
- Backup: split Gmail checkpoint commits by row count and plaintext byte size so large messages stay below GitHub's blob limit.
- Secrets: time out macOS Keychain read/write/list operations with a clear recovery hint instead of hanging indefinitely when a permission prompt cannot surface. (#515, #513) — thanks @sardoru.
- Secrets: encode file-backend key names so stored tokens work on Windows, while still reading/removing legacy raw entries. (#527, #502) — thanks @solomonneas.
- CLI: show direct Google Cloud API enablement links and matching `auth add --services ...` hints when Google returns API-not-enabled errors.
- Install docs: document Windows release ZIP/PATH setup and clarify that source builds require the Go version declared in `go.mod`, not Ubuntu 24.04's Go 1.22 package. (#157, #135)
- Auth docs: clarify that consumer Gmail refresh tokens expire after 7 days when the OAuth app remains External + Testing, and that publishing the personal OAuth app is the long-lived-token path. (#121)
- CI: pin GitHub Actions workflow dependencies to immutable commit SHAs. (#288)

## 0.13.0 - 2026-04-20

### Highlights
- Gmail: safer sending and richer message workflows, with no-send guardrails, forwarding, autoreplies, full-body search output, label styling, and better MIME/body handling. (#454, #482, #447, #457, #476, #477, #511) — thanks @veteranbv, @spencer-c-reed, @GodsBoy, @iskw9973, @shashankkr9, @yeager, and @dinakars777.
- Drive/Docs/Slides: smoother content round-trips with Markdown-to-Docs upload conversion, restored Markdown replace writes, rendered slide thumbnails, commenter sharing, and better Docs sed formatting. (#487, #501, #498, #443, #483) — thanks @johnbenjaminlewis, @twilsher, @gianpaj, @pavelzak, and @bill492.
- Sheets: chart management lands, including list/inspect/create/update/delete and a chart-range fix for sheet ID 0. (#434) — thanks @andybergon.
- Calendar: create secondary calendars and get more predictable timezone/day-bound behavior. (#455, #492, #509, #510) — thanks @alexknowshtml, @RaphaelRUzan, and @dinakars777.
- Auth and agent safety: credential cleanup, Google Ads auth, keyring namespace overrides, command denylists, and safer send-operation controls. (#473, #264, #463, #218, #173, #454) — thanks @yamagucci, @ufkhan97, @mkurz, @EricYangTL, @spookyuser, and @veteranbv.

### Added
- Gmail: add `--gmail-no-send`, `GOG_GMAIL_NO_SEND`, `gmail_no_send`, and per-account `config no-send` guards for blocking send operations. (#454) — thanks @veteranbv.
- Gmail: add `gmail forward` / `gmail fwd` to forward a message with optional note, verified send-as alias, and original attachments. (#482) — thanks @spencer-c-reed.
- Gmail: add `gmail autoreply` to reply once to matching messages, label the thread for dedupe, and optionally archive/mark read.
- Gmail: add `gmail messages search --full` to print complete message bodies instead of truncating text output. (#447) — thanks @GodsBoy.
- Gmail: add `gmail labels style` to update user label colors and list/message visibility. (#457) — thanks @iskw9973.
- Drive: convert Markdown uploads to Google Docs and strip leading YAML frontmatter by default, with `--keep-frontmatter` to opt out. (#487) — thanks @johnbenjaminlewis.
- Drive: allow `drive share --role commenter` for comment-only sharing. (#443) — thanks @pavelzak.
- Drive: show owner email in `drive ls` and `drive search` table output. (#458) — thanks @laihenyi.
- Slides: add `slides thumbnail` / `slides thumb` to fetch rendered slide thumbnail URLs or download PNG/JPEG images. (#498) — thanks @gianpaj.
- Sheets: add `sheets chart` to list, inspect, create, update, and delete embedded charts. (#434) — thanks @andybergon.
- Sheets: add `add-sheet`, `rename-sheet`, and `delete-sheet` tab aliases plus `sheets add-tab --index`. (#442) — thanks @alexknowshtml.
- Calendar: add `calendar create-calendar` / `new-calendar` to create secondary calendars with description, timezone, and location. (#455) — thanks @alexknowshtml.
- Auth: add `auth credentials remove` to delete stored OAuth client credentials and associated refresh tokens. (#473) — thanks @yamagucci.
- Auth: add `ads` as an auth service for Google Ads API tokens. (#264) — thanks @ufkhan97.
- Secrets: allow `GOG_KEYRING_SERVICE_NAME` to override the keyring namespace. (#463) — thanks @mkurz.
- Agent safety: allow dotted command paths in `--enable-commands` and add `--disable-commands` / `GOG_DISABLE_COMMANDS` denylist support. (#218, #173) — thanks @EricYangTL and @spookyuser.
- Contacts: add `--gender` to `contacts create` and `contacts update`, and include gender in `contacts get` text output. (#438) — thanks @klodr.
- Chat: make `chat spaces find` use case-insensitive substring matching by default, with `--exact` for legacy exact lookup. (#506) — thanks @mvanhorn.

### Fixed
- Calendar: avoid ambiguous timezone guessing from offset-only event times, preserve timezones for focus-time events, and use exclusive next-midnight bounds for full-day ranges. (#492, #509, #510) — thanks @RaphaelRUzan and @dinakars777.
- Gmail: preserve sent and received body content by using quoted-printable plain text, non-`7bit` non-ASCII HTML, and safer UTF-8 charset handling. (#476, #477, #511) — thanks @shashankkr9, @yeager, and @dinakars777.
- Docs: restore `docs write --replace --markdown` conversion and preserve sed formatting ranges, UTF-16 offsets, and `&` whole-match replacements. (#501, #483) — thanks @twilsher and @bill492.
- Sheets: preserve valid chart ranges that target sheet ID 0 while still remapping sample-style zero IDs when the spreadsheet has no zero-ID sheet. (#434) — thanks @andybergon.
- Auth: remove stale aliases and account-client mappings from config when `auth remove` deletes an account. (#467) — thanks @mvanhorn.
- Contacts: reject all individual update flags when `contacts update --from-file` is used. (#439) — thanks @klodr.
- Tasks: clear task due dates when `tasks update --due=` is provided. (#507) — thanks @dinakars777.
- CLI: generate native zsh completions without relying on `bashcompinit`. (#481) — thanks @piiq.
- Windows: expand `~\...` paths and run the integration live-test wrapper through PowerShell. (#452) — thanks @gagradebnath.
- Tracking: prefer file-stored tracking secrets over stale keyring values unless keyring storage is configured. (#469) — thanks @alexuser.
- Time parsing: accept `tues`, `thur`, and `thurs` as weekday expressions. (#440) — thanks @sjhddh.

## 0.12.0 - 2026-03-09

### Highlights
- Admin: full Workspace Admin users/groups coverage for common directory operations. (#403) — thanks @dl-alexandre.
- Auth: new headless/cloud auth paths with ADC, direct access tokens, custom callbacks, proxy-safe loopback settings, and extra-scope controls. (#357, #419, #227, #398, #421) — thanks @tengis617, @mmkal, @cyberfox, @salmonumbrella, and @peteradams2026.
- Docs: much stronger document editing and export flow with tab targeting, richer find-replace, pageless mode, and native Markdown/HTML export. (#330, #305, #300, #282, #141) — thanks @ignacioreyna, @chparsons, @shohei-majima, @fprochazka, and @in-liberty420.
- Sheets: spreadsheet editing/formatting expands significantly with named ranges, tab management, notes, find-replace, formatting controls, inserts, links, and format inspection. (#278, #309, #430, #341, #320, #203, #374, #284) — thanks @TheCrazyLex, @JulienMalige, @andybergon, @Shehryar, @omothm, and @nilzzzzzz.
- Calendar: aliases, subscribe, and selector parity make multi-calendar workflows much easier. (#393, #327, #319) — thanks @salmonumbrella and @cdthompson.
- Forms/Slides/Keep: forms management + watches, slides from templates, and first write/delete coverage for Keep. (#274, #273, #413) — thanks @alexknowshtml, @penguinco, and @jgwesterlund.

### Added
- Admin: add Workspace Admin Directory commands for users and groups, including user list/get/create/suspend and group membership list/add/remove. (#403) — thanks @dl-alexandre.
- Auth: add Application Default Credentials mode via `GOG_AUTH_MODE=adc` for Workload Identity, Cloud Run, and local `gcloud` ADC flows without stored OAuth refresh tokens. (#357) — thanks @tengis617.
- Auth: add `--access-token` / `GOG_ACCESS_TOKEN` for direct access-token auth in headless or CI flows, bypassing stored refresh tokens. (#419) — thanks @mmkal.
- Auth: add `auth add|manage --listen-addr` plus `--redirect-host` for browser OAuth behind proxies or remote loopback forwarding. (#227) — thanks @cyberfox.
- Auth: add `auth add --redirect-uri` for manual/remote OAuth flows, so custom callback hosts can be reused across the printed auth URL, state cache, and code exchange. (#398) — thanks @salmonumbrella.
- Auth: add `--extra-scopes` to `auth add` for appending custom OAuth scope URIs beyond the built-in service scopes. (#421) — thanks @peteradams2026.
- Docs: add `--tab-id` to editing commands so write/update/insert/delete/find-replace can target a specific Google Docs tab. (#330) — thanks @ignacioreyna.
- Docs: extend `docs find-replace` with `--first`, `--content-file`, Markdown replacement, inline image insertion, and image sizing syntax. (#305) — thanks @chparsons.
- Docs: add `--pageless` to `docs create`, `docs write`, and `docs update` to switch documents into pageless mode after writes. (#300) — thanks @shohei-majima.
- Docs: add native Google Docs Markdown export via `docs export --format md`. (#282) — thanks @fprochazka.
- Docs: add native Google Docs HTML export via `docs export --format html`. (#141) — thanks @in-liberty420.
- Sheets: add named range management (`sheets named-ranges`) and let range-based Sheets commands accept named range names where GridRange-backed operations are needed. (#278) — thanks @TheCrazyLex.
- Sheets: add `add-tab`, `rename-tab`, and `delete-tab` commands for managing spreadsheet tabs, with delete dry-run/confirmation guardrails. (#309) — thanks @JulienMalige.
- Sheets: add `merge`, `unmerge`, `number-format`, `freeze`, `resize-columns`, and `resize-rows` commands for spreadsheet layout/format control. (#320) — thanks @Shehryar.
- Sheets: add `sheets update-note` / `set-note` to write or clear cell notes across a range. (#430) — thanks @andybergon.
- Sheets: add `sheets find-replace` to replace text across a spreadsheet or a specific tab, with exact-match, regex, and formula search options. (#341) — thanks @Shehryar.
- Sheets: add `sheets insert` to insert rows/columns into a sheet. (#203) — thanks @andybergon.
- Sheets: add `sheets create --parent` to place new spreadsheets in a Drive folder. (#424) — thanks @ManManavadaria.
- Sheets: add `sheets read-format` to inspect `userEnteredFormat` / `effectiveFormat` per cell. (#284) — thanks @nilzzzzzz.
- Sheets: add `sheets links` (alias `hyperlinks`) to list cell links from ranges, including rich-text links. (#374) — thanks @omothm.
- Forms: add form update/question-management commands plus response watch create/list/delete/renew, with delete-question validation and confirmation guardrails. (#274) — thanks @alexknowshtml.
- Slides: add `create-from-template` with `--replace` / `--replacements`, dry-run support, and template placeholder replacement stats. (#273) — thanks @penguinco.
- Calendar: add `calendar alias list|set|unset`, and let calendar commands resolve configured aliases before API/name lookup. (#393) — thanks @salmonumbrella.
- Calendar: let `calendar freebusy` / `calendar conflicts` accept `--cal`, names, indices, and `--all` like `calendar events`. (#319) — thanks @salmonumbrella.
- Calendar: add `calendar subscribe` (aliases `sub`, `add-calendar`) to add a shared calendar to the current account’s calendar list. (#327) — thanks @cdthompson.
- Gmail: add `gmail send --signature`, `--signature-from`, and `--signature-file` to append Gmail send-as or local signatures before sending. (#180, #183) — thanks @kesslerio and @salmonumbrella.
- Gmail: add `watch serve --history-types` filtering (`messageAdded|messageDeleted|labelAdded|labelRemoved`) and include `deletedMessageIds` in webhook payloads. (#168) — thanks @salmonumbrella.
- Gmail: add `gmail labels rename` to rename user labels by ID or exact name, with system-label guards and wrong-case ID safety. (#391) — thanks @adam-zethraeus.
- Gmail: add `gmail messages modify` for single-message label changes, complementing thread- and batch-level modify flows. (#281) — thanks @zerone0x.
- Gmail: add `gmail filters export` to dump filter definitions as JSON to stdout or a file for backup/script workflows. (#119) — thanks @Jeswang.
- Keep: add `keep create` for text/checklist notes and `keep delete` for note removal. (#413) — thanks @jgwesterlund.
- Contacts: support `--org`, `--title`, `--url`, `--note`, and `--custom` on create/update; include custom fields in get output with deterministic ordering. (#199) — thanks @phuctm97.
- Contacts: add `--relation type=person` to contact create/update, include relations in text `contacts get`, and cover relation payload updates. (#351) — thanks @karbassi.
- Contacts: add `--address` to contact create/update and include addresses in text `contacts get`. (#148) — thanks @beezly.
- Drive: add `drive ls --all` (alias `--global`) to list across all accessible files; make `--all` and `--parent` mutually exclusive. (#107) — thanks @struong.
- Chat: add `chat messages reactions create|list|delete` to manage emoji reactions on messages; `chat messages react <message> <emoji>` as a shorthand for creating reactions; `reaction` is an alias for `reactions`. (#426) — thanks @fernandopps.
- Tasks: add `--recur` / `--recur-rrule` aliases for repeat materialization, including RRULE `INTERVAL` support for generated occurrences. (#408) — thanks @salmonumbrella.

### Fixed
- Google API: use transport-level response-header timeouts for API clients while keeping token exchanges bounded, so large downloads are not cut short by `http.Client.Timeout`. (#425) — thanks @laihenyi.
- Timezone: embed the IANA timezone database so Windows builds can resolve calendar timezones correctly. (#388) — thanks @visionik.
- Auth: persist rotated OAuth refresh tokens returned during API calls so later commands keep working without re-auth. (#373) — thanks @joshp123.
- Auth: allow pure service-account mode when the configured subject matches the service account itself, instead of forcing domain-wide delegation impersonation. (#399) — thanks @carrotRakko.
- Auth: keep Keep-only service-account fallback isolated to Keep commands so other Google services do not accidentally pick it up. (#414) — thanks @jgwesterlund.
- Auth: add `--gmail-scope full|readonly`, and disable `include_granted_scopes` for readonly/limited auth requests to avoid Drive/Gmail scope accumulation. (#113) — thanks @salmonumbrella.
- Auth: preserve scope-shaping flags in the remote step-2 replay guidance for `auth add --remote`. (#427) — thanks @doodaaatimmy-creator.
- Calendar: preserve full RRULE values and recurring-event timezones during updates so recurrence edits don’t lose BYDAY lists or hit missing-timezone API errors. (#392) — thanks @salmonumbrella.
- Calendar: let recurring `calendar update --scope=future` and `calendar delete --scope=future` start from an instance event ID by resolving the parent series first. (#319) — thanks @salmonumbrella.
- Calendar: use `Calendars.Get` for timezone lookups so service-account flows don’t 404 on `calendarList/primary`. (#325) — thanks @markwatson.
- Calendar: hide cancelled/deleted events from `calendar events` list output by explicitly setting `showDeleted=false`. (#362) — thanks @sharukh010.
- Calendar: reject ambiguous calendar-name selectors for `calendar events` instead of guessing. (#131) — thanks @salmonumbrella.
- Calendar: respond patches only attendees to avoid custom reminders validation errors. (#265) — thanks @sebasrodriguez.
- Calendar: force-send `minutes=0` for `--reminder popup:0m` so zero-minute popup reminders survive Google Calendar API JSON omission rules. (#316) — thanks @salmonumbrella.
- Calendar: clarify that RFC3339 `--from/--to` timestamps must include a timezone while keeping date and relative-time help intact. (#409) — thanks @dbhurley.
- Gmail: add a fetch delay in `watch serve` so History API reads don't race message indexing. (#397) — thanks @salmonumbrella.
- Gmail: preserve the selected `--client` during `watch serve` push handling instead of falling back to the default client. (#411) — thanks @chrysb.
- Gmail: allow Workspace-managed send-as aliases with empty verification status in `send` and `drafts create`. (#407) — thanks @salmonumbrella.
- Gmail: fall back to `MimeType` charset hints when `Content-Type` headers are missing so GBK/GB2312 message bodies decode correctly. (#428) — thanks @WinnCook.
- Gmail: `drafts update --quote` now picks a non-draft, non-self message from thread fallback (or errors clearly), avoiding self-quote loops and wrong reply headers. (#394) — thanks @salmonumbrella.
- Gmail: preserve `Cc` metadata output in plain `gmail get --format metadata` even when Gmail returns uppercase `CC` headers. (#343) — thanks @salmonumbrella.
- Gmail: `gmail archive|read|unread|trash` convenience commands now honor `--dry-run` and emit action-specific dry-run ops. (#385) — thanks @yeager.
- Gmail: retry transient `failedPrecondition` errors during `gmail filters create` and return the existing matching filter on duplicate creates, so reruns stay idempotent.
- Sheets: harden `sheets format` against `boarders` typo (JSON and field mask), with clearer error messages. (#284) — thanks @nilzzzzzz.
- Sheets: force-send empty note values so `sheets update-note --note ''` reliably clears notes via the API. (#341) — thanks @Shehryar.
- Contacts: send the required `copyMask` when deleting "other contacts", avoiding People API 400 errors. (#384) — thanks @rbansal42.
- Groups: include required label filters in transitive group searches so `groups list` doesn’t 400 on Cloud Identity. (#315) — thanks @salmonumbrella.
- Sheets: make `sheets metadata --plain` emit real TSV tab delimiters, with regression coverage for plain tabular sheet output. (#298) — thanks @mahsumaktas.
- CLI: show root help instead of a parse error when `gog` is run with no arguments. (#342) — thanks @cstenglein.
- CLI: include the current partial token in fish shell completion so `gog __complete` sees the active word under the cursor. (#123) — thanks @GiGurra.

### Security & Reliability
- Secrets: verify keyring token writes by reading them back, so macOS headless Keychain failures return an actionable error instead of silently storing 0 bytes. (#270) — thanks @zerone0x.
- Secrets: respect empty `GOG_KEYRING_PASSWORD` (treat set-to-empty as intentional; avoids headless prompts). (#269) — thanks @zerone0x.
- Security: require confirmation before public Drive shares, Gmail forwarding filters, and Gmail delegate grants in no-input/agent flows. (#317) — thanks @salmonumbrella.
- Security: redact stored Gmail watch webhook bearer tokens in `gmail watch status` text and JSON output unless `--show-secrets` is set. (#136) — thanks @paveg.

### Tooling & Docs
- Docs: update install docs to use the official Homebrew core formula (`brew install gogcli`). (#361) — thanks @zeldrisho.
- Contacts: fix grouped parameter types in CRUD helpers to restore builds on newer Go toolchains. (#355) — thanks @laihenyi.
- CI: validate release tags and quote the checkout ref in the release workflow to block tag-script injection on manual releases. (#299) — thanks @salmonumbrella.
- Build: refresh the dependency stack to Go 1.26.1, current Go indirects, GitHub Actions v6/v7 pins, and current Cloudflare worker dependencies.
- Keep: request the writable Keep service-account scope now that note create/delete is supported. (#413) — thanks @jgwesterlund.

## 0.11.0 - 2026-02-15

### Added
- Apps Script: add `appscript` command group (create/get projects, fetch content, run deployed functions).
- Forms: add `forms` command group (create/get forms, list/get responses).
- Docs: add `docs comments` for listing and managing Google Doc comments. (#263) — thanks @alextnetto.
- Sheets: add `sheets notes` to read cell notes. (#208) — thanks @andybergon.
- Gmail: add `gmail send --quote` to include quoted original message in replies. (#169) — thanks @terry-li-hm.
- Drive: add `drive ls|search --no-all-drives` to restrict queries to "My Drive" for faster/narrower results. (#258)
- Contacts: update contacts from JSON via `contacts update --from-file` (PR #200 — thanks @jrossi).

### Fixed
- Drive: make `drive delete` move files to trash by default; add `--permanent` for irreversible deletion. (#262) — thanks @laihenyi.
- Drive/Gmail: pass through Drive API filter queries in `drive search`; RFC 2047-encode non-ASCII display names in mail headers (`From`/`To`/`Cc`/`Bcc`/`Reply-To`). (#260) — thanks @salmonumbrella.
- Calendar: allow opting into attendee notifications for updates and cancellations via `calendar update|delete --send-updates all|externalOnly|none`. (#163) — thanks @tonimelisma.
- Calendar: fall back to fixed-offset timezones (`Etc/GMT±N`) for recurring events when given RFC3339 offset datetimes; harden Gmail attachment output paths and cache validation; honor proxy defaults for Google API transports. (#228) — thanks @salmonumbrella.
- Auth: manual OAuth flow uses an ephemeral loopback redirect port (avoids unsafe/privileged ports in browsers). (#172) — thanks @spookyuser.
- Gmail: include primary display name in `gmail send` From header when using service account impersonation (domain-wide delegation). (#184) — thanks @salmonumbrella.
- Gmail: when `gmail attachment --out` points to a directory (or ends with a trailing slash), combine with `--name` and avoid false cache hits on directories. (#248) — thanks @zerone0x.
- Drive: include shared drives in `drive ls` and `drive search`; reject `drive download --format` for non-Google Workspace files. (#256) — thanks @salmonumbrella.
- Drive: validate `drive download --format` values and error early for unknown formats. (#259)

## 0.10.0 - 2026-02-14

### Added
- Docs/Slides: add `docs update` markdown formatting + table insertion, plus markdown-driven slides creation and template-based slide creation. (#219) — thanks @maxceem.
- Slides: add add-slide/list-slides/delete-slide/read-slide/update-notes/replace-slide for image decks, including --before insertion and --notes '' clear behavior. (#214) — thanks @chrismdp.
- Docs: add tab support (`docs list-tabs`, `docs cat --tab`, `docs cat --all-tabs`) and editing commands (`docs write|insert|delete|find-replace`). (#225) — thanks @alexknowshtml.
- Docs: add `docs create --file` to import Markdown into Google Docs with inline image support and hardened temp-file cleanup. (#244) — thanks @maxceem.
- Drive: add `drive upload --replace` to update files in-place (preserves `fileId`/shared link). (#232) — thanks @salmonumbrella.
- Drive: add upload conversion flags `--convert` (auto) and `--convert-to` (`doc|sheet|slides`). (#240) — thanks @Danielkweber.
- Drive: share files with an entire Workspace domain via `drive share --to domain`. (#192) — thanks @Danielkweber.
- Gmail: add `--exclude-labels` to `watch serve` (defaults: `SPAM,TRASH`). (#194) — thanks @salmonumbrella.
- Gmail: add `gmail labels delete <labelIdOrName>` with confirm + system-label guardrails and case-sensitive ID handling. (#231) — thanks @Helmi.
- Contacts: support `contacts update --birthday` and `--notes`; unify shared date parsing and docs. (#233) — thanks @rosssivertsen.

### Fixed
- Live tests: make `scripts/live-test.sh` and `scripts/live-chat-test.sh` CWD-safe (repo-root aware builds and sourcing).
- Calendar: interpret date-only and relative day `--to` values as inclusive end-of-day while keeping `--to now` as a point-in-time bound. (#204) — thanks @mjaskolski.
- Auth: improve remote/server-friendly manual OAuth flow (`auth add --remote`). (#187) — thanks @salmonumbrella.
- Gmail: avoid false quoted-printable detection for already-decoded URLs with uppercase hex-like tokens while still decoding unambiguous markers (`=3D`, chained escapes, soft breaks). (#186) — thanks @100menotu001.
- Sheets: preserve TSV tab delimiters for `sheets get --plain` output. (#212) — thanks @salmonumbrella.
- CLI: land PR #201 with conflict-resolution fixes for `--fields` rewrite, calendar `--all` paging, schema command-path parsing, and case-sensitive Gmail watch exclude-label IDs. (#201) — thanks @salmonumbrella.
- Secrets: set keyring item labels to `gogcli` so macOS security prompts show a clear item name. (#106) — thanks @maxceem.

## 0.9.0 - 2026-01-22

### Highlights

- Auth: multi-org login with per-client OAuth credentials + token isolation. (#96)

### Added

- Calendar: show event timezone and local times; add --weekday output. (#92) — thanks @salmonumbrella.
- Gmail: show thread message count in search output. (#99) — thanks @jeanregisser.
- Gmail: message-level search with optional body decoding. (#88) — thanks @mbelinky.

### Fixed

- Auth: fix Gmail search example in auth success template. (#89) — thanks @rvben.
- CLI: remove redundant newlines in text output for calendar, chat, Gmail, and groups commands. (#91) — thanks @salmonumbrella.
- Gmail: include primary account display name in send From header when available. (#93) — thanks @salmonumbrella.
- Keyring: persist OAuth tokens across Homebrew upgrades. (#94) — thanks @salmonumbrella.
- Docs: update Gmail command examples in README. (#95) — thanks @chrisrodz.
- Contacts: include birthdays in contact get output. (#102) — thanks @salmonumbrella.
- Calendar: force custom reminders payload to send UseDefault=false. (#100) — thanks @salmonumbrella.
- Gmail: add read alias + default thread get. (#103) — thanks @salmonumbrella.

## 0.8.0 - 2026-01-19

### Added

- Chat: spaces, messages, threads, and DM commands (Workspace only). (#84) — thanks @salmonumbrella.
- People: profile lookup, directory search, and relations commands. (#84) — thanks @salmonumbrella.

### Fixed

- Chat: normalize thread IDs and show a clearer error for consumer accounts. (#84)

## 0.7.0 - 2026-01-17

### Highlights

- Classroom: full command suite (courses, roster, coursework/materials, announcements, topics, invitations, guardians, profiles) plus course URLs. (#73) — thanks @salmonumbrella.
- Calendar: propose-time command and enterprise event types (Focus Time/Out of Office/Working Location). (#75) — thanks @salmonumbrella.
- Gmail: attachment details in `gmail get` (humanized sizes + JSON fields). (#83) — thanks @jeanregisser.

### Added

- Auth: permission upgrade UI in the account manager + missing service icons. (#73) — thanks @salmonumbrella.
- CLI: auth aliases, `time now`, `--enable-commands` allowlist, and day-of-week JSON fields. (#75) — thanks @salmonumbrella.
- Tasks: repeat schedules + `tasks get` command. (#75) — thanks @salmonumbrella.

### Fixed

- Calendar: propose-time decline sends updates, default events to primary, and improved error guidance. (#75)
- Gmail: resync on stale history 404s and skip missing message fetches without masking non-404 failures. (#70) — thanks @antons.
- Gmail: include `gmail.settings.sharing` scope for filter operations to avoid 403 insufficientPermissions. (#69) — thanks @ryanh-ai.
- Auth: request Gmail settings scopes so settings commands work reliably.
- Auth: account manager upgrade respects managed services and skips Keep OAuth scopes. (#73) — thanks @salmonumbrella.
- Classroom: normalize assignee updates + fix grade update masks; scan pages when filtering coursework/materials by topic; add leave confirmation. (#73, #74) — thanks @salmonumbrella.
- Tasks: normalize due dates to RFC3339 so date-only inputs work reliably (including repeat).
- Timezone: honor `--timezone local` and allow env/config defaults for Gmail + Calendar output. (#79) — thanks @salmonumbrella.
- CLI: enable shell completions and stop flag suggestions after `--`. (#77) — thanks @salmonumbrella.
- Groups: friendlier Cloud Identity errors for consumer accounts and missing scopes.

### Build

- Deps: update Go modules and JS worker dev deps; bump pinned dev tools; switch WSL to v5.

### Tests

- Live: add `scripts/live-test.sh` wrapper and expand smoke coverage across services.
- Calendar: add integration tests for propose-time.
- Gmail: add attachment output tests for `gmail get`.
- Classroom: add integration smoke tests and command coverage.
- Drive: expand `drive drives` coverage (formatting + query/paging params).
- Auth: use `net.ListenConfig.Listen` in tests to satisfy newer lint.

## 0.6.1 - 2026-01-15

### Added

- Gmail: `--body-file` for `send`, `drafts create`, and `drafts update` (use `-` for stdin) to send multi-line plain text.
- Drive: `gog drive drives` lists shared drives (Team Drives). (#67) — thanks @pasogott.
- Sheets: `gog sheets format` applies cell formatting via `--format-json` + `--format-fields`. (#72) — thanks @nilzzzzzz.

### Changed

- Tasks: `gog tasks list` now defaults to `--show-assigned`. (#59) — thanks @tompson.

## 0.6.0 - 2026-01-11

### Added

- Auth: Workspace service accounts (domain-wide delegation) for all services via `gog auth service-account ...` (preferred when configured). (#54) — thanks @pvieito.

### Fixed

- Keep: use `keep.readonly` scope (service account). (#64) — thanks @jeremys.
- Sheets: `gog auth add --services sheets --readonly` now includes Drive read-only scope so `gog sheets export` works. (#62)

### Tests

- Auth: expand scope matrix regression tests for `--readonly` and `--drive-scope`. (#63)

## 0.5.4 - 2026-01-10

### Changed

- Gmail: allow drafts without a recipient; drafts update preserves existing `To` when `--to` is omitted. (#57) — thanks @antons.

### Added

- Auth: `gog auth add --readonly` and `--drive-scope` for least-privilege tokens. (#58) — thanks @jeremys.

### Fixed

- Paths: expand leading `~` in user-provided file paths (e.g. `--out "~/Downloads/file.pdf"`). (#56) — thanks @salmonumbrella.
- Calendar: accept ISO 8601 timezones without colon (e.g. `-0800`) and add `gog calendar list` alias. (#56) — thanks @salmonumbrella.

## 0.5.3 - 2026-01-10

### Fixed

- CLI: infer account when `--account`/`GOG_ACCOUNT` not set (uses keyring default or single stored token).

## 0.5.2 - 2026-01-10

### Fixed

- Release builds: embed version/commit/date so `gog --version` is correct (Homebrew/tap installs too).

## 0.5.1 - 2026-01-09

### Added

- Build: Windows arm64 release binary.

## 0.5.0 - 2026-01-09

### Highlights

- Email open tracking: `gog gmail send --track` + `gog gmail track ...` (Cloudflare Worker backend; optional per-account setup + `--track-split`) (#35) — thanks @salmonumbrella.
- Calendar parity + Workspace: recurrence rules/reminders, Focus Time/OOO/Working Location event types, workspace users list, and Groups/team helpers (#41) — thanks @salmonumbrella.
- Auth + config: JSON5 `config.json`, improved `gog auth status`, `gog auth keyring ...`, and refresh token validation via `gog auth list --check`.
- Secrets UX: safer keyring behavior (headless Linux guard; keychain unlock guidance).
- Keep: Workspace-only Google Keep support — thanks @koala73.

### Features

- Calendar:
  - `gog calendar create|update --rrule/--reminder` for recurrence rules and custom reminders — thanks @salmonumbrella.
  - `gog calendar update --add-attendee ...` to add attendees without losing existing RSVP state.
  - Workspace users list + timezone-aware time windows and flags like `--week-start`.
- Gmail:
  - `gog gmail thread attachments` list/download attachments (#27) — thanks @salmonumbrella.
  - `gog gmail thread get --full` shows complete bodies (default truncates) (#25) — thanks @salmonumbrella.
  - `gog gmail labels create`, reply-all support, thread search date display, and thread-id replies.
  - `gog gmail get --json` includes flattened headers, `unsubscribe`, and extracted `body` (for `--format full`).
  - `gog gmail settings ...` reorg + filter operations now request the right settings scope (thanks @camerondare).
- Keep: list/search/get notes and download attachments (Workspace only; service account via `gog auth keep ...`) — thanks @koala73.
- Contacts: `gog contacts other delete` for removing other contacts (thanks @salmonumbrella).
- Drive: comments subcommand.
- Sheets: `sheets update|append --copy-validation-from ...` copies data validation (#29) — thanks @mahmoudashraf93.
- Auth/services:
  - `docs` service support + service metadata/listing (thanks @mbelinky).
  - `groups` service support for Cloud Identity (Workspace only): `gog auth add <email> --services groups`.
  - `gog auth keyring <auto|keychain|file>` writes `keyring_backend` to `config.json`.
  - `GOG_KEYRING_BACKEND={auto|keychain|file}` to force a backend (use `file` to avoid Keychain prompts; pair with `GOG_KEYRING_PASSWORD`).
- Docs: `docs info`/`docs cat` now use the Docs API (Drive still used for exports/copy/create).
- Build: linux_arm64 release target.

### Fixed

- Calendar: recurring event creation now sets an IANA `timeZone` inferred from `--from/--to` offsets (#53) — thanks @visionik.
- Secrets:
  - Headless Linux no longer hangs on D-Bus; auto-fallback to file backend and timeout guidance for edge cases (fixes #45) — thanks @salmonumbrella.
  - Keyring backend normalization/validation and clearer errors — thanks @salmonumbrella.
  - macOS Keychain: detect “locked” state and offer unlock guidance.
- Auth: OAuth browser flow now finishes immediately after callback; manual OAuth paste accepts EOF; verify requested account matches authorized email; store tokens under the real account email (Google userinfo).
- Auth: `gog auth tokens list` filters non-token keyring entries.
- Gmail: watch push dedupe/historyId sync improvements; List-Unsubscribe extraction; MIME normalization + padded base64url support (#52) — thanks @antons.
- Gmail: drafts update preserves thread/reply headers when updating existing drafts (#55) — thanks @antons.

### Changed

- CLI: help output polish (grouped by default, optional full expansion via `GOG_HELP=full`); colored headings/command names; more flag aliases like `--output`/`--output-dir` (#47) — thanks @salmonumbrella.
- Homebrew/DX: tap installs GitHub release binaries (macOS) to reduce Keychain prompt churn; remove pnpm wrapper in favor of `make gog` targets; `make gog <args>` works without `ARGS=`.
- Auth: `gog auth add` now defaults to `--services user` (`--services all` remains accepted for backwards compatibility).

## 0.4.2 - 2025-12-31

- Gmail: `thread modify` subcommand + `thread get` split (#21) — thanks @alexknowshtml.
- Auth: refreshed account manager + success UI (#20) — thanks @salmonumbrella.
- CLI: migrate from Cobra to Kong (same commands/flags; help/validation wording may differ slightly).
- DX: tighten golangci-lint rules and fix new findings.
- Security: config/attachment/export dirs now created with 0700 permissions.

## 0.4.1 - 2025-12-28

- macOS: release binaries now built with cgo so Keychain backend works (no encrypted file-store fallback / password prompts; Issue #19).

## 0.4.0 - 2025-12-26

### Added

- Resilience: automatic retries + circuit breaker for Google API calls (429/5xx).
- Gmail: batch ops + settings commands (autoforward, delegates, filters, forwarding, send-as, vacation).
- Gmail: `gog gmail thread --download --out-dir ...` for saving thread attachments to a specific directory.
- Calendar: colors, conflicts, search, multi-timezone time.
- Sheets: read/write/update/append/clear + create spreadsheets.
- Sheets: copy spreadsheets via Drive (`gog sheets copy ...`).
- Drive: `gog drive download --format ...` for Google Docs exports (e.g. Sheets to PDF/XLSX, Docs to PDF/DOCX/TXT, Slides to PDF/PPTX).
- Drive: copy files (`gog drive copy ...`).
- Docs/Slides/Sheets: dedicated export commands (`gog docs export`, `gog slides export`, `gog sheets export`).
- Docs: create/copy (`gog docs create`, `gog docs copy`) and print plain text (`gog docs cat`).
- Slides: create/copy (`gog slides create`, `gog slides copy`).
- Auth: browser-based accounts manager (`gog auth manage`).
- DX: shell completion (`gog completion ...`) and `--verbose` logging.

### Fixed

- Gmail: `gog gmail attachment` download now works reliably; avoid re-fetching payload for filename inference and accept padded base64 responses.
- Gmail: `gog gmail thread --download` now saves attachments to the current directory by default and creates missing output directories.
- Sheets: avoid flag collision with global `--json`; values input flag is now `--values-json` for `sheets update|append`.

### Changed

- Internal: reduce duplicate code for Drive-backed exports and tabular/paging output; embed auth UI templates as HTML assets.

## 0.3.0 - 2025-12-26

### Added

- Calendar: `gog calendar calendars` and `gog calendar acl` now support `--max` and `--page` (JSON includes `nextPageToken`).
- Drive: `gog drive permissions` now supports `--max` and `--page` (JSON includes `nextPageToken`).

### Changed

- macOS: stop trying to modify Keychain ACLs (“trust gog”); removed `GOG_KEYCHAIN_TRUST_APPLICATION`.
- BREAKING: remove positional/legacy flags; normalize paging and file output flags.
- BREAKING: replace `--output` with `--json` and `--plain` (and env `GOG_OUTPUT` with `GOG_JSON`/`GOG_PLAIN`).
- BREAKING: destructive commands now require `--force` in non-interactive contexts (or they prompt on TTY).
- BREAKING: `gog calendar create|update` uses `--from/--to` (removed `--start/--end`).
- BREAKING: `gog gmail send|drafts create` uses `--reply-to-message-id` (removed `--reply-to` for message IDs) and `--reply-to` (removed `--reply-to-address`).
- BREAKING: `gog gmail attachment` uses `--name` (removed `--filename`).
- BREAKING: Drive: `drive ls` uses `--parent` (removed positional `folderId`), `drive upload` uses `--parent` (removed `--folder`), `drive move` uses `--parent` (removed positional `newParentId`).
- BREAKING: `gog drive download` uses `--out` (removed positional `destPath`).
- BREAKING: `gog auth tokens export` uses `--out` (removed positional `outPath`).
- BREAKING: `gog auth tokens export` uses `--overwrite` (removed `--force`).

## 0.2.1 - 2025-12-26

### Fixed

- macOS: reduce repeated Keychain password prompts by trusting the `gog` binary by default (set `GOG_KEYCHAIN_TRUST_APPLICATION=0` to disable).

## 0.2.0 - 2025-12-24

### Added

- Gmail: watch + Pub/Sub push handler (`gog gmail watch start|status|renew|stop|serve`) with optional webhook forwarding, include-body, and max-bytes.
- Gmail: history listing via `gog gmail history --since <historyId>`.
- Gmail: HTML bodies for `gmail send` and `gmail drafts create` via `--body-html` (multipart/alternative when combined with `--body`, PR #16 — thanks @shanelindsay).
- Gmail: `--reply-to-address` (sets `Reply-To` header, PR #16 — thanks @shanelindsay).
- Tasks: manage tasklists and tasks (`lists`, `list`, `add`, `update`, `done`, `undo`, `delete`, `clear`, PR #10 — thanks @shanelindsay).
### Changed

- Build: `make` builds `./bin/gog` by default (adds `build` target, PR #12 — thanks @advait).
- Docs: local build instructions now use `make` (PR #12 — thanks @advait).

### Fixed

- Secrets: keyring file-backend fallback now stores encrypted entries in `$(os.UserConfigDir())/gogcli/keyring/` and supports non-interactive via `GOG_KEYRING_PASSWORD` (PR #13 — thanks @advait).
- Gmail: decode base64url attachment/message-part payloads (PR #15 — thanks @shanelindsay).
- Auth: add `people` service (OIDC `profile` scope) so `gog people me` works with `gog auth add --services all`.

## 0.1.1 - 2025-12-17

### Added

- Calendar: respond to invites via `gog calendar respond <calendarId> <eventId> --status accepted|declined|tentative` (optional `--send-updates`).
- People: `gog people me` (quick “me card” / `people/me`).
- Gmail: message get via `gog gmail get <messageId> [--format full|metadata|raw]`.
- Gmail: download a single attachment via `gog gmail attachment <messageId> <attachmentId> [--out PATH]`.

## 0.1.0 - 2025-12-12

Initial public release of `gog`: a single Go CLI that unifies Gmail, Calendar, Drive, and Contacts (People API).

### Added

- Unified CLI (`gog`) with service subcommands: `gmail`, `calendar`, `drive`, `contacts`, plus `auth`.
- OAuth setup and account management:
  - Store OAuth client credentials: `gog auth credentials <credentials.json>`.
  - Authorize accounts and store refresh tokens securely via OS keychain using `github.com/99designs/keyring`.
  - List/remove accounts: `gog auth list`, `gog auth remove <email>`.
  - Token management helpers: `gog auth tokens list|delete|export|import`.
- Consistently parseable output:
  - `--output=text` (tab-separated lists on stdout) and `--output=json` (JSON on stdout).
  - Human hints/progress/errors go to stderr.
- Colorized output in rich TTY (`--color=auto|always|never`), automatically disabled for JSON output.
- Gmail features:
  - Search threads, show thread, generate web URLs.
  - Label listing/get (including counts) and thread label modify.
  - Send mail (supports reply headers + attachments).
  - Drafts: list/get/create/send/delete.
- Calendar features:
  - List calendars, list ACL rules.
  - List/get/create/update/delete events and free/busy queries.
- Drive features:
  - List/search/get files, download (including Google Docs export), upload, mkdir, delete, move, rename.
  - Sharing helpers: share/unshare/permissions, and web URL output.
- Contacts / People API features:
  - Contacts list/search/get/create/update/delete.
  - “Other contacts” list/search.
  - Workspace directory list/search (Workspace accounts only).
- Developer experience:
  - Formatting via `gofumpt` + `goimports` (and `gofmt` implicitly) using `make fmt` / `make fmt-check`.
  - Linting via pinned `golangci-lint` with repo config.
  - Tests using stdlib `testing` + `httptest`, with steadily increased unit coverage.
  - GitHub Actions CI running format checks, tests, and lint.
  - `make` builds `./bin/gog` for local dev (`make && ./bin/gog auth add you@gmail.com`).

### Notes / Known Limitations

- Importing tokens into macOS Keychain may require a local (GUI) session; headless/SSH sessions can fail due to Keychain user-interaction restrictions.
- Workspace directory commands require a Google Workspace account; `@gmail.com` accounts will not work for directory endpoints.
