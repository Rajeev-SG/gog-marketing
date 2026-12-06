/**
 * Public MCP per-action browser approval.
 *
 * The MCP transport is stateless and POST-only, so an external client cannot
 * present the Chat Durable Object approval. This module adds a narrow,
 * D1-backed, one-use approval for exactly these requested Google writes:
 *
 * - GA4 Admin property update and audience create/update/archive
 * - Search Console site add/remove
 *
 * MCP can only request (and later atomically consume) an approval for the
 * exact canonical arguments it sent. Only the cookie-authenticated,
 * same-origin first-party approval page can move a pending request to
 * approved or denied; a bearer-authenticated MCP client is refused outright.
 */
import { accessDocument, renderNotFound } from "./access-pages.js";
import type { AuthSession } from "./auth.js";
import { securityHeaders } from "./html.js";
import { EXECUTABLE_TOOLS, executableTool } from "./tool-permissions.js";
import { HostedRepository } from "../../state/src/repository.js";

export interface ActionApprovalEnv {
  GOG_HOSTED_CANONICAL_ORIGIN?: string;
  CLERK_AUTHORIZED_PARTIES?: string;
}

export const ACTION_APPROVAL_TTL_MS = 10 * 60_000;
const MAX_PENDING_PER_USER = 20;
const MAX_ARGS_LENGTH = 65_536;
const MAX_STRING_LENGTH = 4_096;
const MAX_BODY_LENGTH = 65_536;
const APPROVAL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const APPROVAL_PATH = /^\/approvals\/([0-9a-f-]{36})$/;

type CatalogueEntry = (typeof EXECUTABLE_TOOLS)[number];

/**
 * Return the catalogue entry only when this exact tool is one of the requested
 * actions and is genuinely a write. Unknown/renamed tools are not silently
 * widened into the approval path.
 */
function actionApprovalTool(toolName: string): CatalogueEntry | null {
  const entry = executableTool(toolName);
  if (!entry || !entry.write) return null;
  // Every Analytics write requires the owner's exact one-use approval,
  // regardless of account/property/stream resource type or legacy status.
  if (entry.service === "analytics" && entry.write) return entry;
  if (
    entry.service === "searchconsole" &&
    /^searchconsole_sites_(?:add|remove|delete)$/.test(toolName)
  )
    return entry;
  return null;
}

export function approvalScopedTool(toolName: string): boolean {
  return actionApprovalTool(toolName) !== null;
}

export function actionApprovalId(path: string): string | null {
  const match = APPROVAL_PATH.exec(path);
  return match && APPROVAL_ID.test(match[1]!) ? match[1]! : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Object-key order is not authority: equal arguments must hash equally. */
export function canonicalActionArguments(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonicalActionArguments).join(",") + "]";
  if (isRecord(value)) {
    return (
      "{" +
      Object.keys(value)
        .sort()
        .map((key) => JSON.stringify(key) + ":" + canonicalActionArguments(value[key]))
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(value);
}

function validString(key: string, value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  return value.length <= (key === "body_json" ? MAX_BODY_LENGTH : MAX_STRING_LENGTH);
}

function validProperty(key: string, property: Record<string, unknown>, value: unknown): boolean {
  const type = property.type;
  if (type === "string") return validString(key, value);
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  if (type === "integer") return Number.isSafeInteger(value);
  if (type === "boolean") return typeof value === "boolean";
  if (type === "array")
    return (
      Array.isArray(value) && value.length <= 64 && value.every((item) => typeof item === "string")
    );
  if (type === "object") return isRecord(value);
  return false;
}

/**
 * Validate the client-supplied arguments against the catalogued schema and
 * strip routing fields. The page and the approval hash both use this exact
 * normalized object, so a changed value can never match an existing approval.
 */
function validateActionApprovalArguments(
  entry: CatalogueEntry,
  raw: Record<string, unknown>,
): Record<string, unknown> | null {
  const schema = entry.tool.inputSchema as unknown as {
    properties?: Record<string, Record<string, unknown>>;
    required?: string[];
  };
  const properties = schema.properties ?? {};
  const args: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "tenantId" || key === "connectionId") continue;
    if (!Object.hasOwn(properties, key)) return null;
    if (!validProperty(key, properties[key]!, value)) return null;
    args[key] = value;
  }
  for (const key of schema.required ?? []) if (!Object.hasOwn(args, key)) return null;
  // Tool-specific boundaries that the flat JSON schema cannot express. The
  // approving page must never show a change that the runner will reject as
  // empty or structurally different.
  if (entry.name === "analytics_properties_update") {
    if (
      !["display_name", "time_zone", "currency", "industry_category"].some((key) =>
        Object.hasOwn(args, key),
      )
    )
      return null;
  }
  if (/^analytics_audiences_(?:create|update)$/.test(entry.name)) {
    if (typeof args.body_json !== "string") return null;
    let body: unknown;
    try {
      body = JSON.parse(args.body_json);
    } catch {
      return null;
    }
    if (!isRecord(body)) return null;
    if (typeof args.update_mask === "string" && args.update_mask.includes("*")) return null;
  }
  return canonicalActionArguments(args).length <= MAX_ARGS_LENGTH ? args : null;
}

/**
 * Exact-argument gate for every direct-mode public write. The runner still
 * validates the schema; this only bounds the JSON, strips routing fields and
 * fails closed on values the approval page cannot show faithfully.
 */
function validateDirectWriteArguments(
  entry: CatalogueEntry,
  raw: Record<string, unknown>,
): Record<string, unknown> | null {
  const args: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "tenantId" || key === "connectionId") continue;
    args[key] = value;
  }
  const schema = entry.tool.inputSchema as unknown as { required?: unknown };
  const required = Array.isArray(schema.required)
    ? schema.required.filter(
        (key): key is string =>
          typeof key === "string" && key !== "tenantId" && key !== "connectionId",
      )
    : [];
  if (!required.every((key) => Object.hasOwn(args, key))) return null;
  if (!jsonSafe(args, 0)) return null;
  return canonicalActionArguments(args).length <= MAX_ARGS_LENGTH ? args : null;
}

function jsonSafe(value: unknown, depth: number): boolean {
  if (depth > 16) return false;
  if (value === null || typeof value === "boolean" || typeof value === "number")
    return typeof value !== "number" || Number.isFinite(value);
  if (typeof value === "string") return value.length <= MAX_BODY_LENGTH;
  if (Array.isArray(value))
    return value.length <= 512 && value.every((item) => jsonSafe(item, depth + 1));
  if (isRecord(value)) {
    return (
      Object.keys(value).length <= 256 &&
      Object.entries(value).every(
        ([key, item]) => key.length <= MAX_STRING_LENGTH && jsonSafe(item, depth + 1),
      )
    );
  }
  return false;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function iso(now: number): string {
  return new Date(now).toISOString();
}

type ActionApprovalState = "pending" | "approved" | "denied" | "consumed" | "expired";

export interface ActionApprovalRecord {
  id: string;
  tenantId: string;
  userId: string;
  connectionId: string;
  service: string;
  toolName: string;
  argsHash: string;
  argsJson: string;
  state: ActionApprovalState;
  createdAt: string;
  expiresAt: string;
  decidedAt: string | null;
  consumedAt: string | null;
}

type ApprovalRow = {
  id: string;
  tenant_id: string;
  clerk_user_id: string;
  connection_id: string;
  service: string;
  tool_name: string;
  args_hash: string;
  args_json: string;
  state: ActionApprovalState;
  created_at: string;
  expires_at: string;
  decided_at: string | null;
  consumed_at: string | null;
};

function mapRow(row: ApprovalRow): ActionApprovalRecord {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    userId: row.clerk_user_id,
    connectionId: row.connection_id,
    service: row.service,
    toolName: row.tool_name,
    argsHash: row.args_hash,
    argsJson: row.args_json,
    state: row.state,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    decidedAt: row.decided_at,
    consumedAt: row.consumed_at,
  };
}

/** D1 access for the approval state machine. Every query is tenant/user bound. */
export class ActionApprovals {
  constructor(private repo: HostedRepository) {}

  async findLive(input: {
    tenantId: string;
    userId: string;
    connectionId: string;
    toolName: string;
    argsHash: string;
    now: number;
  }): Promise<ActionApprovalRecord | null> {
    const row = await this.repo.db
      .prepare(
        `SELECT * FROM hosted_mcp_action_approvals
         WHERE tenant_id = ?1 AND clerk_user_id = ?2 AND connection_id = ?3
           AND tool_name = ?4 AND args_hash = ?5 AND expires_at > ?6
         ORDER BY created_at DESC, id DESC LIMIT 1`,
      )
      .bind(
        input.tenantId,
        input.userId,
        input.connectionId,
        input.toolName,
        input.argsHash,
        iso(input.now),
      )
      .first<ApprovalRow>();
    return row ? mapRow(row) : null;
  }

  async create(input: {
    tenantId: string;
    userId: string;
    connectionId: string;
    service: string;
    toolName: string;
    argsHash: string;
    argsJson: string;
    now: number;
  }): Promise<ActionApprovalRecord | "capacity"> {
    // A stale live row still holds the partial unique index slot. Retire it as
    // expired before minting a fresh prompt for the same exact action.
    await this.repo.db
      .prepare(
        `UPDATE hosted_mcp_action_approvals SET state = 'expired'
         WHERE tenant_id = ?1 AND clerk_user_id = ?2 AND connection_id = ?3
           AND tool_name = ?4 AND args_hash = ?5
           AND state IN ('pending', 'approved') AND expires_at <= ?6`,
      )
      .bind(
        input.tenantId,
        input.userId,
        input.connectionId,
        input.toolName,
        input.argsHash,
        iso(input.now),
      )
      .run();
    const pending = await this.repo.db
      .prepare(
        `SELECT COUNT(*) AS count FROM hosted_mcp_action_approvals
         WHERE tenant_id = ?1 AND clerk_user_id = ?2 AND state = 'pending' AND expires_at > ?3`,
      )
      .bind(input.tenantId, input.userId, iso(input.now))
      .first<{ count: number }>();
    if (Number(pending?.count ?? 0) >= MAX_PENDING_PER_USER) return "capacity";

    const record: ActionApprovalRecord = {
      id: crypto.randomUUID(),
      tenantId: input.tenantId,
      userId: input.userId,
      connectionId: input.connectionId,
      service: input.service,
      toolName: input.toolName,
      argsHash: input.argsHash,
      argsJson: input.argsJson,
      state: "pending",
      createdAt: iso(input.now),
      expiresAt: iso(input.now + ACTION_APPROVAL_TTL_MS),
      decidedAt: null,
      consumedAt: null,
    };
    try {
      await this.repo.db
        .prepare(
          `INSERT INTO hosted_mcp_action_approvals
             (id, tenant_id, clerk_user_id, connection_id, service, tool_name,
              args_hash, args_json, state, created_at, expires_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'pending', ?9, ?10)`,
        )
        .bind(
          record.id,
          record.tenantId,
          record.userId,
          record.connectionId,
          record.service,
          record.toolName,
          record.argsHash,
          record.argsJson,
          record.createdAt,
          record.expiresAt,
        )
        .run();
      return record;
    } catch (error) {
      // A parallel identical call won the partial unique index; its row is the
      // one live prompt. Anything else is a real storage failure.
      const existing = await this.findLive(input);
      if (existing) return existing;
      throw error;
    }
  }

  async get(id: string): Promise<ActionApprovalRecord | null> {
    const row = await this.repo.db
      .prepare("SELECT * FROM hosted_mcp_action_approvals WHERE id = ?1")
      .bind(id)
      .first<ApprovalRow>();
    return row ? mapRow(row) : null;
  }

  /**
   * Browser decision. Guarded on pending + unexpired + owning tenant/user so
   * a stale tab cannot overwrite a terminal state. Repeating the same decision
   * is idempotent; reversing it is refused.
   */
  async decide(input: {
    id: string;
    tenantId: string;
    userId: string;
    decision: "approve" | "deny";
    now: number;
  }): Promise<"approved" | "denied" | "expired" | "not_found" | "already_decided" | "unavailable"> {
    const record = await this.get(input.id);
    if (!record || record.tenantId !== input.tenantId || record.userId !== input.userId)
      return "not_found";
    const target = input.decision === "approve" ? "approved" : "denied";
    if (record.state === target) return target;
    if (record.state !== "pending") return "already_decided";
    if (record.expiresAt <= iso(input.now)) return "expired";
    const updated = await this.repo.db
      .prepare(
        `UPDATE hosted_mcp_action_approvals SET state = ?1, decided_at = ?2
         WHERE id = ?3 AND tenant_id = ?4 AND clerk_user_id = ?5
           AND state = 'pending' AND expires_at > ?6
         RETURNING id`,
      )
      .bind(target, iso(input.now), input.id, input.tenantId, input.userId, iso(input.now))
      .first<{ id: string }>();
    if (updated) return target;
    const latest = await this.get(input.id);
    if (latest?.state === target) return target;
    if (latest && latest.state === "pending" && latest.expiresAt <= iso(input.now))
      return "expired";
    return latest && latest.tenantId === input.tenantId && latest.userId === input.userId
      ? "unavailable"
      : "not_found";
  }

  /**
   * Atomic one-use consume. Only an approved, unexpired row matching every
   * bound identity and the exact canonical arguments may flip to consumed.
   */
  async consume(input: {
    id: string;
    tenantId: string;
    userId: string;
    connectionId: string;
    toolName: string;
    argsHash: string;
    now: number;
  }): Promise<boolean> {
    const updated = await this.repo.db
      .prepare(
        `UPDATE hosted_mcp_action_approvals SET state = 'consumed', consumed_at = ?1
         WHERE id = ?2 AND tenant_id = ?3 AND clerk_user_id = ?4 AND connection_id = ?5
           AND tool_name = ?6 AND args_hash = ?7 AND state = 'approved' AND expires_at > ?1
         RETURNING id`,
      )
      .bind(
        iso(input.now),
        input.id,
        input.tenantId,
        input.userId,
        input.connectionId,
        input.toolName,
        input.argsHash,
      )
      .first<{ id: string }>();
    return Boolean(updated);
  }
}

export type ActionApprovalOutcome =
  | { kind: "not_required" }
  | { kind: "invalid_arguments" }
  | { kind: "required"; url: string; elicitationId: string }
  | { kind: "approved" }
  | { kind: "denied" }
  | { kind: "expired" }
  | { kind: "consumed" }
  | { kind: "too_many_pending" }
  | { kind: "unavailable" };

function approvalUrl(env: ActionApprovalEnv, id: string): string | null {
  try {
    const origin = new URL((env.GOG_HOSTED_CANONICAL_ORIGIN ?? "").trim());
    if (origin.protocol !== "https:" || (origin.pathname !== "/" && origin.pathname !== ""))
      return null;
    return `${origin.origin}/approvals/${id}`;
  } catch {
    return null;
  }
}

/**
 * Gate a requested write. Call only after the existing catalogue, tenant,
 * connection, resource-grant and policy checks have passed, and after the
 * request/tool quota has been charged.
 */
export async function requireActionApproval(input: {
  repo: HostedRepository;
  env: ActionApprovalEnv;
  tenantId: string;
  userId: string;
  connectionId: string;
  toolName: string;
  args: Record<string, unknown>;
  now?: number;
  /** Direct-mode writes are all gated, not only the #154 named actions. */
  gateAllWrites?: boolean;
}): Promise<ActionApprovalOutcome> {
  const scoped = actionApprovalTool(input.toolName);
  const entry = scoped ?? (input.gateAllWrites ? executableTool(input.toolName) : undefined);
  if (!entry || !entry.write) return { kind: "not_required" };
  const validated = scoped
    ? validateActionApprovalArguments(entry, input.args)
    : validateDirectWriteArguments(entry, input.args);
  if (!validated) return { kind: "invalid_arguments" };

  const now = input.now ?? Date.now();
  const argsJson = canonicalActionArguments(validated);
  const argsHash = await sha256Hex(argsJson);
  const store = new ActionApprovals(input.repo);
  const identity = {
    tenantId: input.tenantId,
    userId: input.userId,
    connectionId: input.connectionId,
    toolName: input.toolName,
    argsHash,
    now,
  };

  const existing = await store.findLive(identity);
  if (existing) {
    if (existing.state === "pending") {
      const url = approvalUrl(input.env, existing.id);
      return url ? { kind: "required", url, elicitationId: existing.id } : { kind: "unavailable" };
    }
    if (existing.state === "denied") return { kind: "denied" };
    if (existing.state === "consumed") return { kind: "consumed" };
    const consumed = await store.consume({ ...identity, id: existing.id });
    return consumed ? { kind: "approved" } : { kind: "consumed" };
  }

  const created = await store.create({
    tenantId: input.tenantId,
    userId: input.userId,
    connectionId: input.connectionId,
    service: entry.service,
    toolName: input.toolName,
    argsHash,
    argsJson,
    now,
  });
  if (created === "capacity") return { kind: "too_many_pending" };
  if (created.state === "approved") {
    const consumed = await store.consume({ ...identity, id: created.id });
    return consumed ? { kind: "approved" } : { kind: "consumed" };
  }
  if (created.state === "denied") return { kind: "denied" };
  if (created.state === "consumed") return { kind: "consumed" };
  const url = approvalUrl(input.env, created.id);
  return url ? { kind: "required", url, elicitationId: created.id } : { kind: "unavailable" };
}

// ─── First-party approval page ──────────────────────────────────────────────

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const ACTION_LABELS: Record<string, string> = {
  analytics_properties_update: "Update a GA4 property",
  analytics_audience_create: "Create a GA4 audience",
  analytics_audiences_create: "Create a GA4 audience",
  analytics_audience_update: "Update a GA4 audience",
  analytics_audiences_update: "Update a GA4 audience",
  analytics_audience_archive: "Archive a GA4 audience",
  analytics_audiences_archive: "Archive a GA4 audience",
  analytics_audience_delete: "Archive a GA4 audience",
  analytics_audiences_delete: "Archive a GA4 audience",
  searchconsole_sites_add: "Add a Search Console site",
  searchconsole_sites_remove: "Remove a Search Console site",
  searchconsole_sites_delete: "Remove a Search Console site",
};

function prettyArgs(record: ActionApprovalRecord): string {
  try {
    return JSON.stringify(JSON.parse(record.argsJson) as unknown, null, 2);
  } catch {
    return record.argsJson;
  }
}

function pageResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      ...securityHeaders(),
    },
  });
}

function renderApproval(
  record: ActionApprovalRecord,
  connectionEmail: string | null,
  now: number,
): string {
  const expired =
    record.state !== "consumed" && record.state !== "denied" && record.expiresAt <= iso(now);
  const state = expired ? "expired" : record.state;
  const action = ACTION_LABELS[record.toolName] ?? record.toolName;
  const account = connectionEmail ?? "the selected Google connection";
  const details = `<dl class="approval-summary"><dt>Action</dt><dd>${escapeHtml(action)}</dd><dt>Account</dt><dd>${escapeHtml(account)}</dd><dt>Tool</dt><dd><code>${escapeHtml(record.toolName)}</code></dd><dt>Expires</dt><dd>${escapeHtml(record.expiresAt)}</dd></dl><h2>Exact arguments</h2><pre class="approval-args" style="white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(prettyArgs(record))}</pre>`;
  let answer: string;
  if (state === "pending") {
    answer = `<p>Nothing has been sent to Google yet. Approving runs this one change once; denying leaves Google unchanged. The approval is single-use and belongs to this signed-in account.</p><form method="post" action="/approvals/${escapeHtml(record.id)}"><button type="submit" class="button primary" name="decision" value="approve">Approve this change</button> <button type="submit" class="button secondary-action" name="decision" value="deny">Deny</button></form>`;
  } else if (state === "approved") {
    answer = `<p role="status">Approved. Return to the client that requested this change and retry the same action. It can be used once and expires at ${escapeHtml(record.expiresAt)}.</p>`;
  } else if (state === "denied") {
    answer = `<p role="status">Denied. Nothing was sent to Google. The client's retry will be refused.</p>`;
  } else if (state === "consumed") {
    answer = `<p role="status">This approval was already used. Nothing further will run from it.</p>`;
  } else {
    answer = `<p role="status">This approval expired before it was used. Nothing was sent to Google. Request the change again from the client to get a fresh approval.</p>`;
  }
  return accessDocument(
    "Approve a Google change",
    `<main id="main-content" tabindex="-1" class="access-main access-prose"><h1>Approve a Google change</h1><p class="access-lead">An app is asking to change your Google data. Check the exact action and arguments first; this request was created only after your saved permissions and usage limits were checked.</p>${details}${answer}<p><a href="/">Back to your workspace</a></p></main>`,
  );
}

/**
 * The only route that can decide an approval. It refuses bearer credentials,
 * requires a same-origin form POST, and matches the Clerk tenant/user before
 * exposing any record data.
 */
export async function handleActionApprovalPage(
  request: Request,
  env: ActionApprovalEnv,
  repo: HostedRepository,
  session: AuthSession,
  id: string,
  url: URL,
): Promise<Response> {
  if (request.headers.has("authorization"))
    return Response.json(
      { error: "browser_session_required" },
      { status: 403, headers: securityHeaders() },
    );
  if (request.method !== "GET" && request.method !== "POST")
    return new Response(null, {
      status: 405,
      headers: { Allow: "GET, POST", ...securityHeaders() },
    });

  if (request.method === "POST") {
    const origin = request.headers.get("origin");
    const parties = (env.CLERK_AUTHORIZED_PARTIES ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    if (!origin || origin !== url.origin || !parties.includes(origin))
      return Response.json({ error: "csrf_rejected" }, { status: 403, headers: securityHeaders() });
    if (
      request.headers.get("content-type")?.split(";")[0].trim() !==
      "application/x-www-form-urlencoded"
    )
      return Response.json(
        { error: "invalid_request" },
        { status: 400, headers: securityHeaders() },
      );
    const body = await request.text();
    if (body.length > 512)
      return Response.json(
        { error: "invalid_request" },
        { status: 400, headers: securityHeaders() },
      );
    const decision = new URLSearchParams(body).get("decision");
    if (decision !== "approve" && decision !== "deny")
      return Response.json(
        { error: "invalid_request" },
        { status: 400, headers: securityHeaders() },
      );
    const outcome = await new ActionApprovals(repo).decide({
      id,
      tenantId: session.tenant.id,
      userId: session.userId,
      decision,
      now: Date.now(),
    });
    if (outcome === "not_found") return pageResponse(renderNotFound(), 404);
    const auditCode =
      outcome === "approved"
        ? "none"
        : outcome === "denied"
          ? "approval_denied"
          : outcome === "expired"
            ? "approval_expired"
            : "approval_unavailable";
    try {
      await repo.appendAudit({
        id: crypto.randomUUID(),
        tenantId: session.tenant.id,
        connectionId: "",
        actorClerkUserId: session.userId,
        action: "mcp.approval.decide",
        result: outcome === "approved" ? "allow" : outcome === "denied" ? "deny" : "error",
        detailJson: JSON.stringify({ operation: "approval", error: auditCode }),
        latencyMs: null,
      });
    } catch {
      // Auditing never changes the decision the owner already made.
    }
    return new Response(null, {
      status: 303,
      headers: {
        Location: `/approvals/${id}`,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        ...securityHeaders(),
      },
    });
  }

  const record = await new ActionApprovals(repo).get(id);
  if (!record || record.tenantId !== session.tenant.id || record.userId !== session.userId)
    return pageResponse(renderNotFound(), 404);
  const connection = await repo.getConnection(session.tenant.id, record.connectionId);
  return pageResponse(renderApproval(record, connection?.email ?? null, Date.now()));
}
