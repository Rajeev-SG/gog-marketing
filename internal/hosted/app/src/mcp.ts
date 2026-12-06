/**
 * Remote MCP Streamable HTTP for hosted v1 (#65).
 *
 * This is deliberately a small protocol surface: initialize, ping, tools/list,
 * and policy-checked tools/call routing. Tool execution is limited to the
 * typed mappings supported by the private Go runner. Tenant and resource
 * authority comes only from the verified Clerk identity and tenant-scoped D1
 * grants.
 *
 * Clerk DCR is proxied only when Clerk's public OAuth metadata advertises a
 * same-origin HTTPS registration endpoint. When it does not, /oauth/register
 * returns `registration_unavailable`; an operator must manually configure a
 * public OAuth client with PKCE S256 (or enable Clerk CIMD/DCR) before clients
 * can register.
 */
import {
  authenticateBearer,
  bearerToken,
  validateIssuer,
  type AuthSession,
  type ClerkEnv,
} from "./auth.js";
import {
  googleGrantForConnection,
  buildConnectDeps,
  ConnectError,
  type ConnectEnv,
  type ConnectSession,
} from "./connect.js";
import { EXECUTABLE_TOOLS } from "./tool-permissions.js";
import { BILLABLE_TOOL_NAMES } from "./billable-tools.js";
import { billableToolEligibility, directToolPermission, effectiveDirectGrant } from "./access.js";
import { HostedRepository } from "../../state/src/repository.js";
import type {
  GoogleConnection,
  McpObservableSignal,
  ResourceGrant,
  Tenant,
  ToolGrant,
} from "../../state/src/types.js";
import {
  ANALYTICS_PROPERTY_READ,
  NATIVE_TOOL_CALL,
  type ToolExecutionOutcome,
} from "./tool-runner.js";
import { requireActionApproval } from "./mcp-approvals.js";

const MCP_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
const CURRENT_MCP_PROTOCOL_VERSION = MCP_PROTOCOL_VERSIONS[0];
const JSONRPC_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
} as const;
const DEFAULT_MCP_TOOL_CALL_DAILY_LIMIT = 100;
const DEFAULT_MCP_REQUESTS_PER_MINUTE_LIMIT = 60;
const TOOL_CALL_QUOTA_COUNTER = "mcp_tool_calls";
const REQUEST_RATE_LIMITED_CODE = -32029;

export interface McpEnv extends ClerkEnv, ConnectEnv {
  GOG_HOSTED_CANONICAL_ORIGIN?: string;
  GOG_MCP_TOOL_CALL_DAILY_LIMIT?: string;
  GOG_MCP_REQUESTS_PER_MINUTE_LIMIT?: string;
  __testFetch?: typeof fetch;
  __testNow?: () => number;
}

type JsonRpcId = string | number | null;
interface JsonRpcMessage {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
  result?: unknown;
  error?: unknown;
}

interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, boolean>;
}

const TOOL_CATALOG: Record<string, McpTool[]> = {};
for (const entry of EXECUTABLE_TOOLS) {
  (TOOL_CATALOG[entry.service] ??= []).push(entry.tool);
}

interface ToolResourceMapping {
  service: string;
  resourceType: string;
  resourceArgument: string;
  resourcePattern: RegExp;
  operation: typeof ANALYTICS_PROPERTY_READ | typeof NATIVE_TOOL_CALL;
}
const TOOL_RESOURCE_MAPPINGS: Record<string, ToolResourceMapping> = Object.fromEntries(
  EXECUTABLE_TOOLS.map((entry) => [
    entry.name,
    {
      service: entry.service,
      resourceType: entry.resource_type,
      resourceArgument: entry.resource_argument,
      resourcePattern:
        entry.resource_type === "property"
          ? /^properties\/[0-9]+$/
          : entry.resource_type === "account"
            ? /^accounts\/[0-9]+$/
            : entry.resource_type === "container"
              ? /^accounts\/[0-9]+\/containers\/[0-9]+$/
              : entry.resource_type === "site"
                ? /^(?:sc-domain:[A-Za-z0-9.-]+|https?:\/\/[^\s?#]+)$/
                : entry.resource_type === "calendar"
                  ? /^[A-Za-z0-9._@#+-]{1,256}$/
                  : /^[A-Za-z0-9_-]{1,256}$/,
      operation:
        entry.name === "analytics_properties_get" ? ANALYTICS_PROPERTY_READ : NATIVE_TOOL_CALL,
    },
  ]),
);
const MAX_RESOURCE_IDENTIFIER_LENGTH = 256;

/**
 * Google's public Analytics demo properties cannot use the Data API
 * (support.google.com/analytics/answer/6367342): attempts end in a permissions
 * error. Google's permission check takes ~10s, which the runner maps to a 502
 * before the app can surface the reason, so fail fast with the documented limit.
 */
const ANALYTICS_DEMO_PROPERTIES = new Set(["properties/153293282", "properties/213025502"]);
const ANALYTICS_DEMO_BLOCKED_TOOLS = new Set([
  "analytics_report",
  "analytics_pivot",
  "analytics_realtime",
  "analytics_batch",
  "analytics_batch_pivot",
  "analytics_funnel",
  "analytics_compatibility",
]);

export function analyticsDemoReportBlocked(toolName: string, resourceId: string): boolean {
  return ANALYTICS_DEMO_BLOCKED_TOOLS.has(toolName) && ANALYTICS_DEMO_PROPERTIES.has(resourceId);
}

// These setup tools require the existing durable, per-action approval in Chat.
// The public MCP transport cannot present or consume that approval.
const CHAT_APPROVAL_ONLY_TOOLS = new Set([
  "analytics_properties_create",
  "searchconsole_verification_token",
  "searchconsole_verification_verify",
]);

type ToolDenialReason =
  | "unknown_tool"
  | "unsupported_tool_mapping"
  | "resource_mapping_unknown"
  | "foreign_tenant"
  | "connection_not_found"
  | "connection_ambiguous"
  | "grant_denied"
  | "approval_required_in_chat";

function jsonRpcResult(id: JsonRpcId, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}

function jsonRpcError(
  id: JsonRpcId,
  code: number,
  message: string,
  data?: Record<string, unknown>,
) {
  return {
    jsonrpc: "2.0",
    id,
    error: { code, message, ...(data ? { data } : {}) },
  };
}

type McpLimits = {
  toolCallDaily: number;
  requestsPerMinute: number;
};

function configuredPositiveInteger(raw: string | undefined, fallback: number): number | null {
  if (raw === undefined) return fallback;
  if (raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 1 ? value : null;
}

function mcpLimits(env: McpEnv): McpLimits | null {
  const toolCallDaily = configuredPositiveInteger(
    env.GOG_MCP_TOOL_CALL_DAILY_LIMIT,
    DEFAULT_MCP_TOOL_CALL_DAILY_LIMIT,
  );
  const requestsPerMinute = configuredPositiveInteger(
    env.GOG_MCP_REQUESTS_PER_MINUTE_LIMIT,
    DEFAULT_MCP_REQUESTS_PER_MINUTE_LIMIT,
  );
  return toolCallDaily !== null && requestsPerMinute !== null
    ? { toolCallDaily, requestsPerMinute }
    : null;
}

function configuredNow(env: McpEnv): number {
  const value = env.__testNow?.() ?? Date.now();
  return Number.isFinite(value) ? value : Date.now();
}

function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

function utcMinute(now: number): string {
  return new Date(now).toISOString().slice(0, 16);
}

async function recordMcpSignal(
  repo: HostedRepository,
  env: McpEnv,
  signal: McpObservableSignal,
): Promise<void> {
  try {
    await repo.incrementMcpSignal(signal, utcDay(configuredNow(env)));
  } catch {
    // Observability storage failure never changes the protocol response.
  }
}

function secondsUntilNextUtcDay(now: number): number {
  const next = Date.UTC(
    new Date(now).getUTCFullYear(),
    new Date(now).getUTCMonth(),
    new Date(now).getUTCDate() + 1,
  );
  return Math.max(1, Math.ceil((next - now) / 1000));
}

function secondsUntilNextUtcMinute(now: number): number {
  const next = (Math.floor(now / 60_000) + 1) * 60_000;
  return Math.max(1, Math.ceil((next - now) / 1000));
}

async function hashIp(ip: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function jsonResponse(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return Response.json(body, {
    status,
    headers: { ...JSONRPC_HEADERS, ...Object.fromEntries(new Headers(headers)) },
  });
}

function sseResponse(body: unknown): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      controller.enqueue(encoder.encode("id: 1\nretry: 1000\n\n"));
      controller.enqueue(
        encoder.encode(`id: 2\nevent: message\ndata: ${JSON.stringify(body)}\n\n`),
      );
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

function canonicalMcpUrl(env: McpEnv): string | null {
  try {
    const url = new URL((env.GOG_HOSTED_CANONICAL_ORIGIN ?? "").trim());
    if (url.protocol !== "https:" || (url.pathname !== "/" && url.pathname !== "")) return null;
    return `${url.origin}/mcp`;
  } catch {
    return null;
  }
}

function oauthError(error: string, description: string, status = 400): Response {
  return jsonResponse({ error, error_description: description }, status);
}

function allowMetadataCors(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type, MCP-Protocol-Version");
  headers.set("Access-Control-Expose-Headers", "WWW-Authenticate");
  return new Response(response.body, { status: response.status, headers });
}

async function clerkMetadata(
  env: McpEnv,
): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; response: Response }> {
  const issuer = validateIssuer(env.CLERK_ISSUER ?? "", env.CLERK_PUBLISHABLE_KEY ?? "");
  const resource = canonicalMcpUrl(env);
  if (!issuer || !resource) {
    return {
      ok: false,
      response: oauthError("server_error", "OAuth metadata is not configured.", 503),
    };
  }
  try {
    const fetchImpl = env.__testFetch ?? fetch.bind(globalThis);
    const upstream = await fetchImpl(`${issuer}/.well-known/openid-configuration`, {
      headers: { Accept: "application/json" },
    });
    if (!upstream.ok) throw new Error("metadata unavailable");
    const value = (await upstream.json()) as Record<string, unknown>;
    if (value.issuer !== issuer) throw new Error("issuer mismatch");
    return { ok: true, value };
  } catch {
    return {
      ok: false,
      response: oauthError("server_error", "Authorization-server metadata is unavailable.", 502),
    };
  }
}

export async function handleMcpMetadata(
  request: Request,
  env: McpEnv,
  path: string,
): Promise<Response | null> {
  const publicPaths = [
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-authorization-server",
    "/oauth/register",
  ];
  if (!publicPaths.includes(path)) return null;
  if (request.method === "OPTIONS") return allowMetadataCors(new Response(null, { status: 204 }));

  if (path === "/.well-known/oauth-protected-resource") {
    if (request.method !== "GET")
      return allowMetadataCors(jsonResponse({ error: "method_not_allowed" }, 405));
    const resource = canonicalMcpUrl(env);
    const issuer = validateIssuer(env.CLERK_ISSUER ?? "", env.CLERK_PUBLISHABLE_KEY ?? "");
    if (!resource || !issuer) {
      return allowMetadataCors(
        oauthError("server_error", "Protected-resource metadata is not configured.", 503),
      );
    }
    return allowMetadataCors(
      jsonResponse({
        resource,
        resource_name: "gog-marketing",
        authorization_servers: [issuer],
        bearer_methods_supported: ["header"],
        scopes_supported: ["openid", "profile", "email", "offline_access"],
      }),
    );
  }

  if (path === "/.well-known/oauth-authorization-server") {
    if (request.method !== "GET")
      return allowMetadataCors(jsonResponse({ error: "method_not_allowed" }, 405));
    const metadata = await clerkMetadata(env);
    if (!metadata.ok) return allowMetadataCors(metadata.response);
    const resource = canonicalMcpUrl(env)!;
    return allowMetadataCors(
      jsonResponse({
        ...metadata.value,
        registration_endpoint: `${new URL(resource).origin}/oauth/register`,
      }),
    );
  }

  if (request.method !== "POST")
    return allowMetadataCors(oauthError("invalid_request", "Registration requires POST.", 405));
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return allowMetadataCors(
      oauthError("invalid_client_metadata", "A JSON registration document is required."),
    );
  }
  let registration: unknown;
  try {
    registration = await request.json();
    if (!registration || typeof registration !== "object" || Array.isArray(registration))
      throw new Error();
  } catch {
    return allowMetadataCors(
      oauthError("invalid_client_metadata", "The client registration document is invalid."),
    );
  }
  const metadata = await clerkMetadata(env);
  if (!metadata.ok) return allowMetadataCors(metadata.response);
  const registrationRaw =
    typeof metadata.value.registration_endpoint === "string"
      ? metadata.value.registration_endpoint
      : "";
  let registrationUrl: URL | null = null;
  try {
    registrationUrl = new URL(registrationRaw);
  } catch {
    registrationUrl = null;
  }
  const issuer = validateIssuer(env.CLERK_ISSUER ?? "", env.CLERK_PUBLISHABLE_KEY ?? "")!;
  if (
    !registrationUrl ||
    registrationUrl.protocol !== "https:" ||
    registrationUrl.origin !== new URL(issuer).origin
  ) {
    return allowMetadataCors(
      oauthError(
        "registration_unavailable",
        "Clerk dynamic client registration is not enabled. Manually register a public OAuth client with PKCE S256, or enable Clerk CIMD/DCR.",
        501,
      ),
    );
  }
  const fetchImpl = env.__testFetch ?? fetch.bind(globalThis);
  try {
    const upstream = await fetchImpl(registrationUrl, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(registration),
    });
    const text = await upstream.text();
    return allowMetadataCors(
      new Response(text, {
        status: upstream.status,
        headers: {
          ...JSONRPC_HEADERS,
          "Content-Type": upstream.headers.get("content-type") ?? "application/json",
        },
      }),
    );
  } catch {
    return allowMetadataCors(
      oauthError("server_error", "Client registration is unavailable.", 502),
    );
  }
}

export async function policyTools(repo: HostedRepository, tenant: Tenant): Promise<McpTool[]> {
  if (tenant.status !== "active") return [];
  const permitted = new Map<string, string[]>();
  const add = (name: string, connectionId: string) => {
    const accounts = permitted.get(name) ?? [];
    if (!accounts.includes(connectionId)) accounts.push(connectionId);
    permitted.set(name, accounts);
  };
  for (const connection of await repo.listConnections(tenant.id)) {
    if (connection.status !== "active") continue;
    const resources = await repo.listResourceGrants(tenant.id, connection.id);
    if (connection.accessMode !== "custom") {
      // Approved default: consent, not a second grant layer, decides what the
      // agent can call. File tools still need a selected/app-created grant,
      // and destructive tools need the explicit Advanced permission.
      for (const definition of EXECUTABLE_TOOLS) {
        if (BILLABLE_TOOL_NAMES.has(definition.name)) continue;
        if (!directToolPermission(connection, definition, resources)) continue;
        add(definition.name, connection.id);
      }
      continue;
    }
    for (const grant of await repo.listToolGrants(tenant.id, connection.id)) {
      const definition = EXECUTABLE_TOOLS.find(
        (entry) => entry.name === grant.toolName && entry.service === grant.service,
      );
      if (
        BILLABLE_TOOL_NAMES.has(grant.toolName) &&
        billableToolEligibility(connection, resources, grant).status !== "ready"
      )
        continue;
      if (
        grant.enabled &&
        definition &&
        (definition.resource_type === "" ||
          resources.some(
            (resource) =>
              resource.enabled &&
              resource.service === definition.service &&
              resource.resourceType === definition.resource_type,
          ))
      ) {
        add(grant.toolName, connection.id);
      }
    }
  }
  return EXECUTABLE_TOOLS.filter((entry) => permitted.has(entry.name)).map((entry) => {
    const tool: McpTool = entry.tool;
    const accounts = permitted.get(entry.name)!;
    const properties = isRecord(tool.inputSchema.properties) ? tool.inputSchema.properties : {};
    const required = Array.isArray(tool.inputSchema.required) ? tool.inputSchema.required : [];
    return {
      ...tool,
      inputSchema: {
        ...tool.inputSchema,
        properties: {
          ...properties,
          connectionId: {
            type: "string",
            enum: accounts,
            description:
              "Select an enabled Google connection ID from the enum; required when multiple accounts enable this account-level tool.",
          },
        },
        ...(entry.resource_type === "" && accounts.length > 1
          ? { required: [...required, "connectionId"] }
          : {}),
      },
    };
  });
}

/** An explicit tool grant row, or the implicit grant of a direct access mode. */
function effectiveToolGrant(
  connection: GoogleConnection,
  service: string,
  toolName: string,
  stored: ToolGrant[],
  definition: { write: boolean; destructive: boolean },
): ToolGrant | null {
  if (connection.accessMode !== "custom") {
    const grant = effectiveDirectGrant(connection, {
      service,
      write: definition.write,
      destructive: definition.destructive,
      resource_type: "",
    });
    return grant ? { ...grant, toolName } : null;
  }
  return (
    stored.find(
      (entry) => entry.toolName === toolName && entry.service === service && entry.enabled,
    ) ?? null
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function catalogTool(name: string): McpTool | undefined {
  return Object.values(TOOL_CATALOG)
    .flat()
    .find((candidate) => candidate.name === name);
}

function auditErrorFor(reason: ToolDenialReason): string {
  return reason === "resource_mapping_unknown" ? "invalid_request" : "permission_denied";
}

function auditIdentifiers(
  toolName: string,
  mapping: ToolResourceMapping | undefined,
  resourceId: string,
): { operation: string; service: string; resourceType: string; resource: string } {
  const resourceMatches =
    resourceId.length <=
      (mapping?.resourceType === "site" ? 2048 : MAX_RESOURCE_IDENTIFIER_LENGTH) &&
    (mapping?.resourcePattern.test(resourceId) ?? false);
  return {
    operation: catalogTool(toolName)?.name ?? "unknown",
    service: mapping?.service ?? "",
    resourceType: mapping?.resourceType ?? "",
    resource: resourceMatches ? resourceId : "unknown",
  };
}

async function writeAudit(
  repo: HostedRepository,
  session: AuthSession,
  action: string,
  result: "allow" | "deny" | "error",
  detailJson: string,
  latencyMs: number,
): Promise<void> {
  try {
    await repo.appendAudit({
      id: crypto.randomUUID(),
      tenantId: session.tenant.id,
      connectionId: "",
      actorClerkUserId: session.userId,
      action,
      result,
      detailJson,
      latencyMs,
    });
  } catch {
    // Audit storage failure never exposes its contents or converts a policy
    // denial into an execution opportunity.
  }
}

async function writeToolAudit(
  repo: HostedRepository,
  session: AuthSession,
  connectionId: string,
  result: "allow" | "deny" | "error",
  identifiers: ReturnType<typeof auditIdentifiers>,
  latencyMs: number,
  error?: string,
): Promise<void> {
  try {
    await repo.appendAudit({
      id: crypto.randomUUID(),
      tenantId: session.tenant.id,
      connectionId,
      actorClerkUserId: session.userId,
      action: "mcp.tools.call",
      result,
      detailJson: JSON.stringify({
        ...identifiers,
        ...(error ? { error } : {}),
      }),
      latencyMs,
    });
  } catch {
    // Audit storage failure never exposes its contents or converts a policy
    // denial into an execution opportunity.
  }
}

async function writeRequestAudit(
  repo: HostedRepository,
  session: AuthSession,
  result: "deny" | "error",
  scope: "tenant" | "ip",
  error: "rate_limited" | "internal_error",
  count: number | null,
  latencyMs: number,
): Promise<void> {
  await writeAudit(
    repo,
    session,
    result === "deny" ? "mcp.request.rate_limited" : "mcp.request",
    result,
    JSON.stringify({
      operation: scope,
      error,
      ...(count === null ? {} : { count }),
    }),
    latencyMs,
  );
}

function toolCallDenial(id: JsonRpcId, reason: ToolDenialReason) {
  return {
    body: jsonRpcError(id, -32602, "Tool call is not permitted.", {
      reason: "policy_denied",
      detail: reason,
    }),
    status: 200,
  };
}

type GrantedResource =
  | { kind: "ok"; connection: GoogleConnection; grant: ResourceGrant | null; toolGrant: ToolGrant }
  | { kind: "deny"; reason: ToolDenialReason };

async function resolveGrantedResource(
  repo: HostedRepository,
  tenantId: string,
  mapping: ToolResourceMapping,
  resourceId: string,
  connectionId: string | null,
  toolName: string,
): Promise<GrantedResource> {
  const definition = EXECUTABLE_TOOLS.find(
    (entry) => entry.name === toolName && entry.service === mapping.service,
  );
  const write = definition?.write === true;
  const billable = BILLABLE_TOOL_NAMES.has(toolName);
  const storedGrant = async (connection: GoogleConnection) => {
    const definitionInfo = {
      write,
      destructive: definition?.destructive === true,
    };
    if (connection.accessMode !== "custom")
      return effectiveToolGrant(connection, mapping.service, toolName, [], definitionInfo);
    return effectiveToolGrant(
      connection,
      mapping.service,
      toolName,
      await repo.listToolGrants(tenantId, connection.id),
      definitionInfo,
    );
  };
  if (mapping.resourceType === "") {
    const candidates: Array<{ connection: GoogleConnection; grant: null; toolGrant: ToolGrant }> =
      [];
    const connections =
      connectionId === null
        ? await repo.listConnections(tenantId)
        : [await repo.getConnection(tenantId, connectionId)];
    for (const connection of connections) {
      if (!connection || connection.status !== "active") continue;
      const toolGrant = await storedGrant(connection);
      if (toolGrant) candidates.push({ connection, grant: null, toolGrant });
    }
    if (candidates.length === 1) return { kind: "ok", ...candidates[0]! };
    return {
      kind: "deny",
      reason: candidates.length > 1 ? "connection_ambiguous" : "grant_denied",
    };
  }
  const matches = (grant: ResourceGrant) =>
    grant.service === mapping.service &&
    grant.resourceType === mapping.resourceType &&
    grant.resourceId === resourceId;

  if (connectionId !== null) {
    const connection = await repo.getConnection(tenantId, connectionId);
    if (!connection || connection.status !== "active") {
      return { kind: "deny", reason: "connection_not_found" };
    }
    const toolGrant = await storedGrant(connection);
    if (!toolGrant) return { kind: "deny", reason: "grant_denied" };
    // A billable job is never authorized by consent alone: it needs Custom
    // access, the owner's opt-in and one explicitly shared project.
    if (billable) {
      const connectionResources = await repo.listResourceGrants(tenantId, connection.id);
      const eligibility = billableToolEligibility(connection, connectionResources, toolGrant);
      if (eligibility.status !== "ready" || eligibility.projectId !== resourceId)
        return { kind: "deny", reason: "grant_denied" };
      const projectGrant = connectionResources.find(matches);
      if (!projectGrant?.enabled) return { kind: "deny", reason: "grant_denied" };
      return { kind: "ok", connection, grant: projectGrant, toolGrant };
    }
    // Direct modes hand the caller's resource ID to Google, which enforces the
    // account's own access. Custom keeps the explicit asset grant.
    if (connection.accessMode !== "custom" && mapping.resourceType !== "file") {
      return { kind: "ok", connection, grant: null, toolGrant };
    }
    const grant = (await repo.listResourceGrants(tenantId, connection.id)).find(matches);
    if (!grant || !grant.enabled) return { kind: "deny", reason: "grant_denied" };
    return { kind: "ok", connection, grant, toolGrant };
  }

  const candidates: Array<{
    connection: GoogleConnection;
    grant: ResourceGrant | null;
    toolGrant: ToolGrant;
  }> = [];
  for (const connection of await repo.listConnections(tenantId)) {
    if (connection.status !== "active") continue;
    const toolGrant = await storedGrant(connection);
    if (!toolGrant) continue;
    const connectionResources = await repo.listResourceGrants(tenantId, connection.id);
    if (billable) {
      const eligibility = billableToolEligibility(connection, connectionResources, toolGrant);
      if (eligibility.status !== "ready" || eligibility.projectId !== resourceId) continue;
      const projectGrant = connectionResources.find((grant) => grant.enabled && matches(grant));
      if (projectGrant) candidates.push({ connection, grant: projectGrant, toolGrant });
      continue;
    }
    if (connection.accessMode !== "custom" && mapping.resourceType !== "file") {
      candidates.push({ connection, grant: null, toolGrant });
      continue;
    }
    for (const grant of connectionResources) {
      if (grant.enabled && matches(grant)) candidates.push({ connection, grant, toolGrant });
    }
  }
  if (candidates.length === 1) return { kind: "ok", ...candidates[0]! };
  if (candidates.length > 1) return { kind: "deny", reason: "connection_ambiguous" };
  return { kind: "deny", reason: "grant_denied" };
}

function authChallenge(
  resource: string,
  error = "invalid_token",
  reason: string = error,
): Response {
  const resourceMetadata = `${new URL(resource).origin}/.well-known/oauth-protected-resource`;
  return jsonResponse(
    jsonRpcError(null, -32001, "Bearer authentication is required.", { reason }),
    401,
    {
      "WWW-Authenticate": `Bearer resource_metadata="${resourceMetadata}", error="${error}"`,
    },
  );
}

function originRejected(request: Request, resource: string): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  return origin !== new URL(resource).origin && origin !== new URL(request.url).origin;
}

function toolCallResult(id: JsonRpcId, result: unknown) {
  return {
    body: jsonRpcResult(id, {
      content: [{ type: "text", text: JSON.stringify(result) }],
      ...(isRecord(result) ? { structuredContent: result } : {}),
    }),
    status: 200,
  };
}

function toolExecutionError(id: JsonRpcId, reason: string, diagnostics?: Record<string, unknown>) {
  return {
    body: jsonRpcError(id, -32002, "Tool execution failed.", {
      reason,
      ...diagnostics,
    }),
    status: 200,
  };
}

/**
 * MCP 2025-11-25 URL elicitation: this write cannot start until the signed-in
 * owner opens the first-party page and approves the exact arguments. The
 * client retries the identical call; the approval is then consumed once.
 */
function approvalRequiredError(id: JsonRpcId, url: string, elicitationId: string) {
  return {
    body: jsonRpcError(id, -32042, "User approval is required before this change can run.", {
      reason: "approval_required",
      retryable: true,
      elicitations: [
        {
          mode: "url",
          elicitationId,
          url,
          message:
            "Open this link, sign in to your workspace, and approve this exact change. Then retry the same call.",
        },
      ],
    }),
    status: 200,
  };
}

function approvalTerminalError(id: JsonRpcId, reason: string) {
  return {
    body: jsonRpcError(id, -32002, "This action was not executed.", {
      reason,
      retryable: false,
    }),
    status: 200,
  };
}

function rateLimitError(scope: "tenant" | "ip", retryAfterSeconds: number) {
  return jsonResponse(
    jsonRpcError(null, REQUEST_RATE_LIMITED_CODE, "Request rate limit exceeded.", {
      reason: "rate_limited",
      scope,
      retryAfterSeconds,
    }),
    429,
    { "Retry-After": String(retryAfterSeconds) },
  );
}

function rateLimiterUnavailable() {
  return jsonResponse(
    jsonRpcError(null, -32603, "Request rate limiting is unavailable.", {
      reason: "rate_limiter_unavailable",
    }),
    503,
  );
}

function quotaExceededError(id: JsonRpcId, limit: number, retryAfterSeconds: number) {
  return {
    body: jsonRpcError(id, -32003, "Daily tool-call quota exceeded.", {
      reason: "quota_exceeded",
      limit,
      retryAfterSeconds,
    }),
    status: 429,
  };
}

function quotaUnavailableError(id: JsonRpcId) {
  return {
    body: jsonRpcError(id, -32603, "Tool-call quota is unavailable.", {
      reason: "quota_unavailable",
    }),
    status: 503,
  };
}

async function enforceIpRequestRateLimit(
  request: Request,
  env: McpEnv,
  repo: HostedRepository,
  limit: number,
): Promise<Response | null> {
  const now = configuredNow(env);
  const period = utcMinute(now);
  try {
    const ip = request.headers.get("cf-connecting-ip")?.trim();
    if (ip) {
      const ipHash = await hashIp(ip);
      const count = await repo.incrementRateLimit("ip_hash", ipHash, period);
      if (count > limit) {
        await recordMcpSignal(repo, env, "mcp_request_rate_limited");
        return rateLimitError("ip", secondsUntilNextUtcMinute(now));
      }
    }
    return null;
  } catch {
    await recordMcpSignal(repo, env, "mcp_internal_error");
    return rateLimiterUnavailable();
  }
}

async function enforceTenantRequestRateLimit(
  env: McpEnv,
  repo: HostedRepository,
  session: AuthSession,
  limit: number,
): Promise<Response | null> {
  const startedAt = Date.now();
  const now = configuredNow(env);
  const period = utcMinute(now);
  try {
    const count = await repo.incrementRateLimit("tenant", session.tenant.id, period);
    if (count > limit) {
      await writeRequestAudit(
        repo,
        session,
        "deny",
        "tenant",
        "rate_limited",
        count,
        Date.now() - startedAt,
      );
      await recordMcpSignal(repo, env, "mcp_request_rate_limited");
      return rateLimitError("tenant", secondsUntilNextUtcMinute(now));
    }
    return null;
  } catch {
    await writeRequestAudit(
      repo,
      session,
      "error",
      "tenant",
      "internal_error",
      null,
      Date.now() - startedAt,
    );
    await recordMcpSignal(repo, env, "mcp_internal_error");
    return rateLimiterUnavailable();
  }
}

export async function handleToolCall(
  id: JsonRpcId,
  params: Record<string, unknown>,
  env: McpEnv,
  repo: HostedRepository,
  session: AuthSession,
  // The public OAuth transport needs the D1 browser approval. The Chat bridge
  // already consumed its own durable exact-argument approval and must not be
  // prompted twice.
  options: { publicTransport?: boolean } = {},
): Promise<{ body: unknown; status: number }> {
  const startedAt = Date.now();
  const latencyMs = () => Math.max(0, Math.round(Date.now() - startedAt));
  const name = typeof params.name === "string" ? params.name : "";
  const mapping = Object.prototype.hasOwnProperty.call(TOOL_RESOURCE_MAPPINGS, name)
    ? TOOL_RESOURCE_MAPPINGS[name]
    : undefined;
  const unknownIdentifiers = auditIdentifiers(name, mapping, "");
  const limits = mcpLimits(env);
  if (!limits) {
    await writeToolAudit(
      repo,
      session,
      "",
      "error",
      unknownIdentifiers,
      latencyMs(),
      "internal_error",
    );
    return quotaUnavailableError(id);
  }

  let quotaValue: number | null;
  try {
    quotaValue = await repo.incrementQuotaWithinLimit(
      session.tenant.id,
      utcDay(configuredNow(env)),
      TOOL_CALL_QUOTA_COUNTER,
      limits.toolCallDaily,
    );
  } catch {
    await writeToolAudit(
      repo,
      session,
      "",
      "error",
      unknownIdentifiers,
      latencyMs(),
      "internal_error",
    );
    return quotaUnavailableError(id);
  }
  if (quotaValue === null) {
    await writeToolAudit(
      repo,
      session,
      "",
      "deny",
      unknownIdentifiers,
      latencyMs(),
      "quota_exceeded",
    );
    return quotaExceededError(id, limits.toolCallDaily, secondsUntilNextUtcDay(configuredNow(env)));
  }

  if (!name || !catalogTool(name)) {
    await writeToolAudit(
      repo,
      session,
      "",
      "deny",
      unknownIdentifiers,
      latencyMs(),
      "permission_denied",
    );
    return toolCallDenial(id, "unknown_tool");
  }
  if (!mapping) {
    await writeToolAudit(
      repo,
      session,
      "",
      "deny",
      unknownIdentifiers,
      latencyMs(),
      "permission_denied",
    );
    return toolCallDenial(id, "unsupported_tool_mapping");
  }

  const args = params.arguments === undefined ? {} : params.arguments;
  if (!isRecord(args)) {
    await writeToolAudit(
      repo,
      session,
      "",
      "deny",
      auditIdentifiers(name, mapping, ""),
      latencyMs(),
      "invalid_request",
    );
    return toolCallDenial(id, "resource_mapping_unknown");
  }

  const assertedTenant = params.tenantId ?? args.tenantId;
  if (
    assertedTenant !== undefined &&
    (typeof assertedTenant !== "string" || assertedTenant !== session.tenant.id)
  ) {
    await writeToolAudit(
      repo,
      session,
      "",
      "deny",
      auditIdentifiers(name, mapping, ""),
      latencyMs(),
      "permission_denied",
    );
    return toolCallDenial(id, "foreign_tenant");
  }

  const assertedConnection = params.connectionId ?? args.connectionId;
  let connectionId: string | null = null;
  if (assertedConnection !== undefined) {
    if (typeof assertedConnection !== "string" || !assertedConnection.trim()) {
      await writeToolAudit(
        repo,
        session,
        "",
        "deny",
        auditIdentifiers(name, mapping, ""),
        latencyMs(),
        "permission_denied",
      );
      return toolCallDenial(id, "connection_not_found");
    }
    connectionId = assertedConnection.trim();
  }

  const rawResource = args[mapping.resourceArgument];
  const resourceId = typeof rawResource === "string" ? rawResource.trim() : "";
  if (
    resourceId.length > (mapping.resourceType === "site" ? 2048 : MAX_RESOURCE_IDENTIFIER_LENGTH) ||
    (mapping.resourceType !== "" && !mapping.resourcePattern.test(resourceId))
  ) {
    await writeToolAudit(
      repo,
      session,
      "",
      "deny",
      auditIdentifiers(name, mapping, resourceId),
      latencyMs(),
      "invalid_request",
    );
    return toolCallDenial(id, "resource_mapping_unknown");
  }

  const resolved = await resolveGrantedResource(
    repo,
    session.tenant.id,
    mapping,
    resourceId,
    connectionId,
    name,
  );
  const resolvedIdentifiers = auditIdentifiers(name, mapping, resourceId);
  if (resolved.kind === "deny") {
    await writeToolAudit(
      repo,
      session,
      "",
      "deny",
      resolvedIdentifiers,
      latencyMs(),
      auditErrorFor(resolved.reason),
    );
    return toolCallDenial(id, resolved.reason);
  }

  const policy = await policyTools(repo, session.tenant);
  if (!policy.some((candidate) => candidate.name === name)) {
    await writeToolAudit(
      repo,
      session,
      resolved.connection.id,
      "deny",
      resolvedIdentifiers,
      latencyMs(),
      "permission_denied",
    );
    return toolCallDenial(id, "grant_denied");
  }

  // Requested GA4 Admin / Search Console writes need the signed-in owner to
  // approve the exact canonical arguments in the first-party workspace. This
  // runs only after the quota, grant and policy checks above; a missing or
  // broken approval store fails closed and never reaches Google.
  if (options.publicTransport) {
    let approval: Awaited<ReturnType<typeof requireActionApproval>>;
    try {
      approval = await requireActionApproval({
        repo,
        env,
        tenantId: session.tenant.id,
        userId: session.userId,
        connectionId: resolved.connection.id,
        toolName: name,
        args,
        now: configuredNow(env),
        // Consent can auto-enable every write in a direct mode; each one
        // still needs the owner's exact one-use browser approval.
        gateAllWrites: resolved.connection.accessMode !== "custom",
      });
    } catch {
      await writeToolAudit(
        repo,
        session,
        resolved.connection.id,
        "error",
        resolvedIdentifiers,
        latencyMs(),
        "approval_unavailable",
      );
      return approvalTerminalError(id, "approval_unavailable");
    }
    if (approval.kind === "invalid_arguments") {
      await writeToolAudit(
        repo,
        session,
        resolved.connection.id,
        "deny",
        resolvedIdentifiers,
        latencyMs(),
        "invalid_request",
      );
      return toolCallDenial(id, "resource_mapping_unknown");
    }
    if (approval.kind === "required") {
      await writeToolAudit(
        repo,
        session,
        resolved.connection.id,
        "deny",
        resolvedIdentifiers,
        latencyMs(),
        "approval_pending",
      );
      return approvalRequiredError(id, approval.url, approval.elicitationId);
    }
    if (approval.kind === "denied") {
      await writeToolAudit(
        repo,
        session,
        resolved.connection.id,
        "deny",
        resolvedIdentifiers,
        latencyMs(),
        "approval_denied",
      );
      return approvalTerminalError(id, "approval_denied");
    }
    if (approval.kind === "expired") {
      await writeToolAudit(
        repo,
        session,
        resolved.connection.id,
        "deny",
        resolvedIdentifiers,
        latencyMs(),
        "approval_expired",
      );
      return approvalTerminalError(id, "approval_expired");
    }
    if (approval.kind === "consumed") {
      await writeToolAudit(
        repo,
        session,
        resolved.connection.id,
        "deny",
        resolvedIdentifiers,
        latencyMs(),
        "approval_consumed",
      );
      return approvalTerminalError(id, "approval_consumed");
    }
    if (approval.kind === "too_many_pending") {
      await writeToolAudit(
        repo,
        session,
        resolved.connection.id,
        "deny",
        resolvedIdentifiers,
        latencyMs(),
        "approval_limit",
      );
      return approvalTerminalError(id, "approval_limit");
    }
    if (approval.kind === "unavailable") {
      await writeToolAudit(
        repo,
        session,
        resolved.connection.id,
        "error",
        resolvedIdentifiers,
        latencyMs(),
        "approval_unavailable",
      );
      return approvalTerminalError(id, "approval_unavailable");
    }
  }

  const connectSession: ConnectSession = {
    userId: session.userId,
    sessionId: session.sessionId,
    tenantId: session.tenant.id,
  };
  const depsOutcome = buildConnectDeps(env, repo);
  if (!depsOutcome.ok) {
    await writeToolAudit(
      repo,
      session,
      resolved.connection.id,
      "error",
      resolvedIdentifiers,
      latencyMs(),
      "provider_unavailable",
    );
    return toolExecutionError(id, "execution_unavailable");
  }
  const toolRunner = depsOutcome.deps.tools;
  if (!toolRunner) {
    await writeToolAudit(
      repo,
      session,
      resolved.connection.id,
      "error",
      resolvedIdentifiers,
      latencyMs(),
      "provider_unavailable",
    );
    return toolExecutionError(id, "execution_unavailable");
  }

  if (analyticsDemoReportBlocked(name, resourceId)) {
    await writeToolAudit(
      repo,
      session,
      resolved.connection.id,
      "deny",
      resolvedIdentifiers,
      latencyMs(),
      "demo_account_unsupported",
    );
    return toolExecutionError(id, "demo_account_unsupported", {
      message:
        "Data API reports are unavailable for these known Analytics demo properties. Metadata remains available; use a property you own for reports.",
    });
  }

  let accessToken: string;
  let grantedScopes: string[] = [];
  try {
    const grant = await googleGrantForConnection(
      depsOutcome.deps,
      connectSession,
      resolved.connection,
    );
    accessToken = grant.accessToken;
    grantedScopes = grant.scopes;
  } catch (error) {
    if (error instanceof ConnectError && error.code === "scope_blocked") {
      await writeToolAudit(
        repo,
        session,
        resolved.connection.id,
        "deny",
        resolvedIdentifiers,
        latencyMs(),
        "permission_denied",
      );
      return toolExecutionError(id, "scope_blocked");
    }
    const reconnect = error instanceof ConnectError && error.code === "needs_reconnect";
    await writeToolAudit(
      repo,
      session,
      resolved.connection.id,
      "error",
      resolvedIdentifiers,
      latencyMs(),
      reconnect ? "needs_reconnect" : "provider_unavailable",
    );
    return toolExecutionError(id, reconnect ? "needs_reconnect" : "execution_unavailable");
  }

  // This explicitly granted account-wide capability is not a selected-file
  // sandbox. Never send a token that could bypass native BigQuery billing guards.
  if (name === "appscript_run") {
    const billableScope = grantedScopes.includes("https://www.googleapis.com/auth/bigquery");
    if (!resolved.toolGrant.allowDestructive || billableScope) {
      await writeToolAudit(
        repo,
        session,
        resolved.connection.id,
        "deny",
        resolvedIdentifiers,
        latencyMs(),
        "permission_denied",
      );
      return billableScope
        ? toolExecutionError(id, "script_execution_scope_blocked", {
            instruction:
              "Use a connection without BigQuery scope; arbitrary scripts cannot enforce max-bytes-billed.",
          })
        : toolCallDenial(id, "grant_denied");
    }
  }

  let outcome: ToolExecutionOutcome;
  try {
    outcome = await toolRunner.execute({
      tenantId: session.tenant.id,
      connectionId: resolved.connection.id,
      service: mapping.service,
      resourceType: mapping.resourceType,
      resourceId: resolved.grant?.resourceId ?? resourceId,
      accessToken,
      googleEmail: resolved.connection.email,
      googleSubject: resolved.connection.googleSubject,
      ...(mapping.operation === NATIVE_TOOL_CALL
        ? {
            nativeTool: {
              name,
              arguments: {
                ...Object.fromEntries(
                  Object.entries(args).filter(
                    ([key]) => key !== "tenantId" && key !== "connectionId",
                  ),
                ),
                ...(mapping.resourceArgument ? { [mapping.resourceArgument]: resourceId } : {}),
              },
              scopes: grantedScopes,
              allowedTools: [resolved.toolGrant.toolName],
              allowWrite: EXECUTABLE_TOOLS.find((entry) => entry.name === name)!.write,
              allowDestructive: resolved.toolGrant.allowDestructive,
              allowBillable: resolved.toolGrant.allowBillable,
            },
          }
        : {}),
    });
  } catch {
    await writeToolAudit(
      repo,
      session,
      resolved.connection.id,
      "error",
      resolvedIdentifiers,
      latencyMs(),
      "internal_error",
    );
    return toolExecutionError(id, "execution_failed");
  }

  if (outcome.status !== "ok") {
    await writeToolAudit(
      repo,
      session,
      resolved.connection.id,
      "error",
      resolvedIdentifiers,
      latencyMs(),
      outcome.status === "unavailable" ? "provider_unavailable" : "internal_error",
    );
    return toolExecutionError(
      id,
      outcome.status === "unavailable" ? "execution_unavailable" : "execution_failed",
      outcome.detail === "" ? undefined : { runner_detail: outcome.detail },
    );
  }

  await writeToolAudit(
    repo,
    session,
    resolved.connection.id,
    "allow",
    resolvedIdentifiers,
    latencyMs(),
  );
  return toolCallResult(id, outcome.result);
}

async function handleRpc(
  message: JsonRpcMessage,
  env: McpEnv,
  repo: HostedRepository,
  session: AuthSession,
): Promise<{ body: unknown; status: number } | { accepted: true }> {
  const hasId = Object.hasOwn(message, "id");
  const id = hasId ? (message.id as JsonRpcId) : null;
  if (message.jsonrpc !== "2.0") {
    return { body: jsonRpcError(null, -32600, "Invalid JSON-RPC request."), status: 400 };
  }
  if (!hasId && typeof message.method !== "string") return { accepted: true };
  if (
    typeof message.method !== "string" ||
    (hasId && typeof message.id !== "string" && typeof message.id !== "number")
  ) {
    return { body: jsonRpcError(null, -32600, "Invalid JSON-RPC request."), status: 400 };
  }
  if (!hasId) return { accepted: true };

  const method = message.method;
  const params = (message.params ?? {}) as Record<string, unknown>;
  const tenant = session.tenant;
  if (method === "initialize") {
    const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
    const protocolVersion = (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
      ? requested
      : CURRENT_MCP_PROTOCOL_VERSION;
    return {
      body: jsonRpcResult(id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "gog-marketing", title: "gog-marketing", version: "1.0.0" },
      }),
      status: 200,
    };
  }
  if (method === "ping") return { body: jsonRpcResult(id, {}), status: 200 };
  if (method === "tools/list") {
    const tools = (await policyTools(repo, tenant)).filter(
      (tool) => !CHAT_APPROVAL_ONLY_TOOLS.has(tool.name),
    );
    return { body: jsonRpcResult(id, { tools }), status: 200 };
  }
  if (method === "tools/call") {
    if (typeof params.name === "string" && CHAT_APPROVAL_ONLY_TOOLS.has(params.name)) {
      return toolCallDenial(id, "approval_required_in_chat");
    }
    return handleToolCall(id, params, env, repo, session, { publicTransport: true });
  }
  await recordMcpSignal(repo, env, "mcp_method_not_found");
  return { body: jsonRpcError(id, -32601, "Method not found."), status: 200 };
}

export async function handleMcp(
  request: Request,
  env: McpEnv,
  repo: HostedRepository,
  path: string,
): Promise<Response | null> {
  if (path !== "/mcp") return null;
  const resource = canonicalMcpUrl(env);
  if (!resource) {
    await recordMcpSignal(repo, env, "mcp_internal_error");
    return jsonResponse(jsonRpcError(null, -32603, "MCP endpoint is not configured."), 503);
  }
  if (originRejected(request, resource)) {
    await recordMcpSignal(repo, env, "mcp_invalid_origin");
    return jsonResponse(jsonRpcError(null, -32600, "Invalid request origin."), 403);
  }
  if (request.method === "GET" || request.method === "HEAD" || request.method === "DELETE") {
    await recordMcpSignal(repo, env, "mcp_method_not_found");
    return jsonResponse(jsonRpcError(null, -32600, "Streamable GET/SSE is not enabled."), 405, {
      Allow: "POST, OPTIONS",
    });
  }
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers: { Allow: "POST, OPTIONS" } });
  if (request.method !== "POST") {
    await recordMcpSignal(repo, env, "mcp_method_not_found");
    return jsonResponse(jsonRpcError(null, -32600, "Unsupported HTTP method."), 405, {
      Allow: "POST, OPTIONS",
    });
  }
  const limits = mcpLimits(env);
  if (!limits) {
    await recordMcpSignal(repo, env, "mcp_internal_error");
    return jsonResponse(
      jsonRpcError(null, -32603, "MCP limits are not configured correctly.", {
        reason: "invalid_server_configuration",
      }),
      503,
    );
  }
  const ipRateLimited = await enforceIpRequestRateLimit(
    request,
    env,
    repo,
    limits.requestsPerMinute,
  );
  if (ipRateLimited) return ipRateLimited;

  if (!bearerToken(request)) {
    await recordMcpSignal(repo, env, "auth_missing_bearer");
    return authChallenge(resource, "invalid_request");
  }
  const auth = await authenticateBearer(request, env, repo, resource);
  if (auth.kind === "unauthenticated") {
    await recordMcpSignal(repo, env, "auth_invalid_bearer");
    return authChallenge(resource, "invalid_token", auth.reason ?? "invalid_token");
  }
  if (auth.kind === "error") {
    await recordMcpSignal(repo, env, "auth_error");
    return jsonResponse(jsonRpcError(null, -32603, auth.message), auth.status);
  }
  if (auth.session.tenant.status !== "active") {
    await recordMcpSignal(repo, env, "auth_tenant_denied");
    return jsonResponse(jsonRpcError(null, -32003, "Tenant access is not available."), 403);
  }
  const rateLimited = await enforceTenantRequestRateLimit(
    env,
    repo,
    auth.session,
    limits.requestsPerMinute,
  );
  if (rateLimited) return rateLimited;
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    await recordMcpSignal(repo, env, "mcp_invalid_request");
    return jsonResponse(jsonRpcError(null, -32600, "A JSON-RPC message is required."), 400);
  }

  let message: unknown;
  try {
    message = await request.json();
  } catch {
    await recordMcpSignal(repo, env, "mcp_parse_error");
    return jsonResponse(jsonRpcError(null, -32700, "Parse error."), 400);
  }
  if (Array.isArray(message) || !message || typeof message !== "object") {
    await recordMcpSignal(repo, env, "mcp_invalid_request");
    return jsonResponse(jsonRpcError(null, -32600, "Invalid JSON-RPC request."), 400);
  }
  const rpcMessage = message as JsonRpcMessage;
  const hasId = Object.hasOwn(rpcMessage, "id");
  const id = hasId ? (rpcMessage.id as JsonRpcId) : null;
  if (
    rpcMessage.jsonrpc !== "2.0" ||
    typeof rpcMessage.method !== "string" ||
    (hasId && typeof rpcMessage.id !== "string" && typeof rpcMessage.id !== "number")
  ) {
    await recordMcpSignal(repo, env, "mcp_invalid_request");
    return jsonResponse(jsonRpcError(id, -32600, "Invalid JSON-RPC request."), 400);
  }

  let outcome: Awaited<ReturnType<typeof handleRpc>>;
  try {
    outcome = await handleRpc(rpcMessage, env, repo, auth.session);
  } catch {
    await recordMcpSignal(repo, env, "mcp_internal_error");
    return jsonResponse(jsonRpcError(id, -32603, "Internal error."), 500);
  }
  if ("accepted" in outcome) return new Response(null, { status: 202 });
  return outcome.status === 200
    ? sseResponse(outcome.body)
    : jsonResponse(outcome.body, outcome.status);
}
