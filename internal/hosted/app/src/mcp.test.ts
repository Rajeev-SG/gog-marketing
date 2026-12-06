/**
 * Remote MCP Streamable HTTP contracts (#65).
 *
 * Uses real Clerk JWT verification with a generated RSA key and native D1.
 * No request field is allowed to select tenant, connection, or resource
 * authority.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { loadMigrationSql, splitMigrationStatements } from "../../state/src/dev-migrations.js";
import { HostedRepository } from "../../state/src/repository.js";
import type { Database } from "../../state/src/types.js";
import {
  CredentialCipher,
  parseCredentialKeys,
  type StoredGoogleCredential,
} from "./credential-crypto.js";
import worker from "./index.js";
import type { Env } from "./index.js";
import { ActionApprovals, approvalScopedTool } from "./mcp-approvals.js";
import {
  buildCookieRequest,
  generateTestKey,
  signTestToken,
  type TestKeyPair,
} from "./test-helpers.js";
import { EXECUTABLE_TOOLS } from "./tool-permissions.js";
import type { ToolExecutionRequest, ToolRunner } from "./tool-runner.js";

const RESOURCE = "https://mcp.example.test/mcp";
const ORIGIN = "https://mcp.example.test";
const CLERK_ISSUER = "https://oriented-wombat-2813.clerk.accounts.dev";
const CLERK_PUBLISHABLE_KEY = `pk_test_${Buffer.from(new URL(CLERK_ISSUER).host + "$")
  .toString("base64")
  .replace(/=+$/, "")}`;
const CREDENTIAL_KEY = Buffer.alloc(32, 7).toString("base64");
const ACCESS_TOKEN = "ya29.hosted-tool-secret-access-token";
const REFRESH_TOKEN = "1//hosted-tool-secret-refresh-token";

let mf: Miniflare | undefined;
let keys: TestKeyPair;

beforeEach(async () => {
  keys = await generateTestKey();
});

afterEach(async () => {
  await mf?.dispose();
  mf = undefined;
});

async function createEnv(overrides: Partial<Env> = {}): Promise<Env> {
  mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: "mcp-test",
          compatibilityDate: "2024-12-01",
          d1Databases: { DB: "mcp-test" },
          script: "export default {};",
          modules: true,
        },
      ],
    }),
  );
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of [
    "0001_initial_schema.sql",
    "0002_oauth_states_discovery.sql",
    "0003_rate_limit_counters.sql",
    "0004_mcp_signal_counters.sql",
    "0005_tool_grants.sql",
    "0008_mcp_action_approvals.sql",
    "0009_access_mode.sql",
    "0010_tool_billable_project.sql",
  ]) {
    for (const statement of splitMigrationStatements(loadMigrationSql(file))) {
      const result = await db.batch([db.prepare(statement)]);
      if (!result[0]?.success) throw new Error(`migration failed: ${statement}`);
    }
  }
  return {
    DB: db,
    CLERK_SECRET_KEY: "sk_test_dummy_for_tests",
    CLERK_PUBLISHABLE_KEY,
    CLERK_ISSUER,
    CLERK_AUTHORIZED_PARTIES: ORIGIN,
    CLERK_JWT_KEY: keys.publicPem,
    GOG_HOSTED_CANONICAL_ORIGIN: ORIGIN,
    GOG_GOOGLE_OAUTH_CLIENT_ID: "test-client-id",
    GOG_GOOGLE_OAUTH_CLIENT_SECRET: "test-client-secret",
    GOG_GOOGLE_OAUTH_REDIRECT_URI: `${ORIGIN}/oauth/google/callback`,
    GOG_HOSTED_CREDENTIAL_ENCRYPTION_KEY: CREDENTIAL_KEY,
    ...overrides,
  };
}

async function tokenFor(
  sub: string,
  options: {
    aud?: string;
    exp?: number;
    iss?: string;
    typ?: "at+jwt" | "application/at+jwt";
  } = {},
): Promise<string> {
  return signTestToken(
    {
      sub,
      azp: "codex-client",
      typ: options.typ ?? "at+jwt",
      aud: options.aud ?? RESOURCE,
      exp: options.exp,
      iss: options.iss ?? CLERK_ISSUER,
    },
    keys.privateJwk,
  );
}

async function rpc(
  env: Env,
  method: string,
  params?: unknown,
  options: {
    token?: string | null;
    id?: string | number | null;
    body?: string;
    ip?: string;
  } = {},
): Promise<Response> {
  const id = options.id === undefined ? "req-1" : options.id;
  const body =
    options.body ??
    JSON.stringify({
      jsonrpc: "2.0",
      ...(id === null ? {} : { id }),
      method,
      ...(params === undefined ? {} : { params }),
    });
  return worker.fetch(
    new Request(RESOURCE, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(options.ip ? { "cf-connecting-ip": options.ip } : {}),
        ...(options.token === null
          ? {}
          : { Authorization: `Bearer ${options.token ?? (await tokenFor("user_rpc"))}` }),
      },
      body,
    }),
    env,
  );
}

async function rpcJson(response: Response): Promise<any> {
  const text = await response.text();
  const data = text
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)));
  return data.at(-1) ?? JSON.parse(text);
}

async function grantService(
  env: Env,
  user: string,
  service: string,
  enabled = true,
): Promise<void> {
  const repo = new HostedRepository(env.DB as unknown as Database);
  const tenant = await repo.bootstrapTenant(user);
  const connection = await repo.createConnection(
    tenant.id,
    `sub-${user}-${service}`,
    `${user}-${service}@example.test`,
    "",
    "[]",
  );
  await repo.upsertResourceGrant(
    tenant.id,
    connection.id,
    service,
    `resource-${service}`,
    service === "analytics" ? "property" : "resource",
    service,
    enabled,
    "{}",
  );
  if (service === "analytics")
    await repo.saveToolGrants(
      tenant.id,
      connection.id,
      ["analytics_properties_get", "analytics_report", "analytics_datastreams_list"].map(
        (toolName) => ({
          service,
          toolName,
          enabled: true,
          allowDestructive: false,
          allowBillable: false,
        }),
      ),
    );
}

interface ToolFixture {
  repo: HostedRepository;
  tenantId: string;
  connectionId: string;
  resourceId: string;
}

async function createToolFixture(
  env: Env,
  user: string,
  enabled = true,
  resourceId = "properties/123",
): Promise<ToolFixture> {
  const repo = new HostedRepository(env.DB as unknown as Database);
  const tenant = await repo.bootstrapTenant(user);
  const connection = await repo.createConnection(
    tenant.id,
    `google-${user}`,
    `${user}@google.example.test`,
    "Test account",
    "[]",
  );
  await repo.upsertResourceGrant(
    tenant.id,
    connection.id,
    "analytics",
    resourceId,
    "property",
    "Test property",
    enabled,
    "{}",
  );
  await repo.saveToolGrants(
    tenant.id,
    connection.id,
    ["analytics_properties_get", "analytics_report", "analytics_datastreams_list"].map(
      (toolName) => ({
        service: "analytics",
        toolName,
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      }),
    ),
  );
  const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));
  const credential: StoredGoogleCredential = {
    access_token: ACCESS_TOKEN,
    refresh_token: REFRESH_TOKEN,
    token_type: "Bearer",
    expiry: new Date(Date.now() + 3_600_000).toISOString(),
    granted_scopes: ["openid", "https://www.googleapis.com/auth/analytics.readonly"],
  };
  const encrypted = await cipher.encrypt(tenant.id, connection.id, credential);
  await repo.upsertCredential({
    tenantId: tenant.id,
    connectionId: connection.id,
    ciphertext: encrypted.ciphertext,
    nonce: encrypted.nonce,
    keyVersion: Number(encrypted.keyVersion),
  });
  return { repo, tenantId: tenant.id, connectionId: connection.id, resourceId };
}

async function connectWithAccessMode(
  env: Env,
  user: string,
  mode: "all" | "read-only" | "custom",
  scopes: string[],
  allowDestructive = false,
): Promise<{ connectionId: string; tenantId: string }> {
  const repo = new HostedRepository(env.DB as unknown as Database);
  const tenant = await repo.bootstrapTenant(user);
  const connection = await repo.createConnection(
    tenant.id,
    `google-${user}`,
    `${user}@google.example.test`,
    "Test account",
    "[]",
  );
  await repo.updateConnectionIdentity(tenant.id, connection.id, {
    googleSubject: `google-${user}`,
    email: `${user}@google.example.test`,
    displayName: "Test account",
    grantedScopesJson: JSON.stringify(scopes),
  });
  await repo.updateConnectionAccessMode(tenant.id, connection.id, mode);
  if (allowDestructive)
    await repo.updateConnectionDestructivePermission(tenant.id, connection.id, true);
  const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));
  const credential: StoredGoogleCredential = {
    access_token: ACCESS_TOKEN,
    refresh_token: REFRESH_TOKEN,
    token_type: "Bearer",
    expiry: new Date(Date.now() + 3_600_000).toISOString(),
    granted_scopes: scopes,
  };
  const encrypted = await cipher.encrypt(tenant.id, connection.id, credential);
  await repo.upsertCredential({
    tenantId: tenant.id,
    connectionId: connection.id,
    ciphertext: encrypted.ciphertext,
    nonce: encrypted.nonce,
    keyVersion: Number(encrypted.keyVersion),
  });
  return { connectionId: connection.id, tenantId: tenant.id };
}

function mockToolRunner(): {
  runner: ToolRunner;
  requests: ToolExecutionRequest[];
} {
  const requests: ToolExecutionRequest[] = [];
  const runner: ToolRunner = {
    async execute(request) {
      requests.push(request);
      return {
        status: "ok",
        result: {
          name: request.resourceId,
          displayName: "Test property",
          timeZone: "Europe/London",
          currencyCode: "GBP",
        },
      };
    },
  };
  return { runner, requests };
}

describe("remote MCP discovery and dynamic registration (#65)", () => {
  it("publishes protected-resource metadata and proxies Clerk authorization metadata", async () => {
    const metadata = {
      issuer: CLERK_ISSUER,
      authorization_endpoint: `${CLERK_ISSUER}/oauth/authorize`,
      token_endpoint: `${CLERK_ISSUER}/oauth/token`,
      jwks_uri: `${CLERK_ISSUER}/.well-known/jwks.json`,
      code_challenge_methods_supported: ["S256"],
    };
    const env = await createEnv({
      __testFetch: (async (input: RequestInfo | URL) => {
        expect(String(input)).toBe(`${CLERK_ISSUER}/.well-known/openid-configuration`);
        return Response.json(metadata);
      }) as typeof fetch,
    });

    const protectedResource = await worker.fetch(
      new Request(`${ORIGIN}/.well-known/oauth-protected-resource`),
      env,
    );
    expect(protectedResource.status).toBe(200);
    expect(await protectedResource.json()).toMatchObject({
      resource: RESOURCE,
      authorization_servers: [CLERK_ISSUER],
      bearer_methods_supported: ["header"],
    });

    const authorizationServer = await worker.fetch(
      new Request(`${ORIGIN}/.well-known/oauth-authorization-server`),
      env,
    );
    expect(authorizationServer.status).toBe(200);
    expect(await authorizationServer.json()).toMatchObject({
      ...metadata,
      registration_endpoint: `${ORIGIN}/oauth/register`,
    });
  });

  it("returns a structured registration error when Clerk DCR is not advertised", async () => {
    const env = await createEnv({
      __testFetch: (async () =>
        Response.json({
          issuer: CLERK_ISSUER,
          authorization_endpoint: `${CLERK_ISSUER}/oauth/authorize`,
        })) as typeof fetch,
    });
    const response = await worker.fetch(
      new Request(`${ORIGIN}/oauth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Codex",
          redirect_uris: ["https://client.example/cb"],
        }),
      }),
      env,
    );
    expect(response.status).toBe(501);
    expect(await response.json()).toMatchObject({
      error: "registration_unavailable",
      error_description: expect.stringContaining("Manually register a public OAuth client"),
    });
  });

  it("proxies DCR only to Clerk's same-origin advertised registration endpoint", async () => {
    const calls: string[] = [];
    const env = await createEnv({
      __testFetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push(url);
        if (url.endsWith("/openid-configuration")) {
          return Response.json({
            issuer: CLERK_ISSUER,
            registration_endpoint: `${CLERK_ISSUER}/oauth/register`,
          });
        }
        expect(init?.method).toBe("POST");
        return Response.json({ client_id: "registered-client" }, { status: 201 });
      }) as typeof fetch,
    });
    const response = await worker.fetch(
      new Request(`${ORIGIN}/oauth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_name: "Codex" }),
      }),
      env,
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ client_id: "registered-client" });
    expect(calls).toEqual([
      `${CLERK_ISSUER}/.well-known/openid-configuration`,
      `${CLERK_ISSUER}/oauth/register`,
    ]);
  });
});

describe("MCP Streamable HTTP and bearer authority (#65)", () => {
  it("rejects GET/SSE with 405 and serves stream-capable POST responses", async () => {
    const env = await createEnv();
    const get = await worker.fetch(
      new Request(RESOURCE, { headers: { Accept: "text/event-stream" } }),
      env,
    );
    expect(get.status).toBe(405);
    expect(((await get.json()) as { error: { code: number } }).error.code).toBe(-32600);

    const initialized = await rpc(env, "initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "Codex", version: "1" },
    });
    expect(initialized.status).toBe(200);
    expect(initialized.headers.get("content-type")).toContain("text/event-stream");
    expect(await rpcJson(initialized)).toMatchObject({
      jsonrpc: "2.0",
      id: "req-1",
      result: {
        protocolVersion: "2025-11-25",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "gog-marketing" },
      },
    });
    expect(await rpcJson(await rpc(env, "ping"))).toEqual({
      jsonrpc: "2.0",
      id: "req-1",
      result: {},
    });
    const notification = await rpc(env, "notifications/initialized", undefined, { id: null });
    expect(notification.status).toBe(202);
    expect(await notification.text()).toBe("");
  });

  it("accepts Clerk OAuth JWT access-token types and rejects invalid bearer tokens structurally", async () => {
    const env = await createEnv();
    const missing = await rpc(env, "ping", undefined, { token: null });
    expect(missing.status).toBe(401);
    expect(missing.headers.get("www-authenticate")).toContain(
      `resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource"`,
    );
    const missingBody = await missing.json();
    expect(missingBody).toMatchObject({
      jsonrpc: "2.0",
      error: { code: -32001, data: { reason: "invalid_request" } },
    });
    expect(
      (missingBody as { error: { data: Record<string, unknown> } }).error.data,
    ).not.toHaveProperty("retryAfterSeconds");

    for (const typ of ["at+jwt", "application/at+jwt"] as const) {
      const response = await rpc(env, "ping", undefined, {
        token: await tokenFor(`user_${typ}`, { typ }),
      });
      expect(response.status).toBe(200);
      expect(await rpcJson(response)).toMatchObject({
        jsonrpc: "2.0",
        result: {},
      });
    }

    for (const token of [
      await tokenFor("expired", { exp: Math.floor(Date.now() / 1000) - 60 }),
      await tokenFor("wrong-issuer", { iss: "https://other.example.test" }),
      await tokenFor("wrong-audience", { aud: "https://other-resource.example.test" }),
    ]) {
      const response = await rpc(env, "ping", undefined, { token });
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({
        jsonrpc: "2.0",
        error: { code: -32001, data: { reason: "invalid_token" } },
      });
    }

    const opaque = await rpc(env, "ping", undefined, { token: "oat_opaque_access_token" });
    expect(opaque.status).toBe(401);
    expect(opaque.headers.get("www-authenticate")).toContain('error="invalid_token"');
    expect(await opaque.json()).toMatchObject({
      jsonrpc: "2.0",
      error: { code: -32001, data: { reason: "opaque_token_unsupported" } },
    });
  });

  it("resolves tenant only from the verified bearer subject and filters tools by D1 grants", async () => {
    const env = await createEnv();
    await grantService(env, "user_a", "analytics", true);
    await grantService(env, "user_a", "googleads", false);
    await grantService(env, "user_b", "tagmanager", true);

    const tokenA = await tokenFor("user_a");
    const tokenB = await tokenFor("user_b");
    const listA = await rpcJson(
      await rpc(
        env,
        "tools/list",
        { tenantId: "user_b", connectionId: "foreign", resourceId: "foreign" },
        { token: tokenA },
      ),
    );
    const namesA = listA.result.tools.map((tool: { name: string }) => tool.name);
    expect(namesA).toEqual([
      "analytics_report",
      "analytics_properties_get",
      "analytics_datastreams_list",
    ]);
    expect(namesA).not.toContain("googleads_query");
    expect(namesA).not.toContain("tagmanager_accounts_list");
    expect(JSON.stringify(listA)).not.toContain("user_a");

    const listB = await rpcJson(await rpc(env, "tools/list", undefined, { token: tokenB }));
    const namesB = listB.result.tools.map((tool: { name: string }) => tool.name);
    expect(namesB).toEqual([]);
    expect(namesB).not.toContain("analytics_report");
  });

  it("makes consented services usable without asset or tool toggles (all mode)", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    await connectWithAccessMode(env, "user_all", "all", [
      "openid",
      "https://www.googleapis.com/auth/analytics.readonly",
      "https://www.googleapis.com/auth/analytics.edit",
    ]);
    const token = await tokenFor("user_all");

    const listed = await rpcJson(await rpc(env, "tools/list", undefined, { token }));
    const names = listed.result.tools.map((tool: { name: string }) => tool.name);
    expect(names).toContain("analytics_report");
    expect(names).toContain("analytics_properties_get");
    expect(names.length).toBeGreaterThan(3);
    expect(names.some((name: string) => name.startsWith("tagmanager_"))).toBe(false);

    const called = await rpcJson(
      await rpc(
        env,
        "tools/call",
        {
          name: "analytics_report",
          arguments: {
            property: "properties/999",
            dateRanges: [{ startDate: "2026-01-01", endDate: "2026-01-02" }],
            metrics: [{ name: "sessions" }],
          },
        },
        { token },
      ),
    );
    expect(called.error).toBeUndefined();
    expect(mock.requests).toHaveLength(1);
    expect(mock.requests[0]).toMatchObject({
      service: "analytics",
      resourceId: "properties/999",
    });
  });

  it("omits write tools whose Google scope was withheld in partial consent", async () => {
    const env = await createEnv();
    await connectWithAccessMode(env, "user_partial_scope", "all", [
      "openid",
      "https://www.googleapis.com/auth/analytics.readonly",
    ]);
    const listed = await rpcJson(
      await rpc(env, "tools/list", undefined, { token: await tokenFor("user_partial_scope") }),
    );
    const names = listed.result.tools.map((tool: { name: string }) => tool.name);
    expect(names).toContain("analytics_report");
    expect(names).not.toContain("analytics_datastreams_delete");
    expect(names).not.toContain("tagmanager_tags_delete");
  });

  it("requires an exact one-use browser approval for every direct-mode write", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const fixture = await connectWithAccessMode(env, "user_approve", "all", [
      "openid",
      "https://www.googleapis.com/auth/tasks.readonly",
      "https://www.googleapis.com/auth/tasks",
    ]);
    const token = await tokenFor("user_approve");
    const params = {
      name: "tasks_add",
      arguments: { tasklist_id: "list-1", title: "Approve exactly this" },
    };

    // A client that sends no elicitation capability still gets the URL gate.
    const first = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(first.error.data.reason).toBe("approval_required");
    expect(first.error.data.elicitations?.[0]?.url).toMatch(
      /^https:\/\/mcp\.example\.test\/approvals\//,
    );
    expect(mock.requests).toHaveLength(0);
    const approvalId = first.error.data.elicitations[0].elicitationId as string;

    const approvals = new ActionApprovals(new HostedRepository(env.DB as unknown as Database));
    expect(
      await approvals.decide({
        id: approvalId,
        tenantId: fixture.tenantId,
        userId: "user_approve",
        decision: "approve",
        now: Date.now(),
      }),
    ).toBe("approved");

    // Changed arguments never reuse the approved row.
    const changed = await rpcJson(
      await rpc(
        env,
        "tools/call",
        { name: "tasks_add", arguments: { tasklist_id: "list-1", title: "Different" } },
        { token },
      ),
    );
    expect(changed.error.data.reason).toBe("approval_required");
    expect(mock.requests).toHaveLength(0);

    const approved = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(approved.result).toBeDefined();
    expect(mock.requests).toHaveLength(1);
    expect(mock.requests[0]).toMatchObject({
      nativeTool: {
        name: "tasks_add",
        arguments: { tasklist_id: "list-1", title: "Approve exactly this" },
      },
    });

    const replay = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(replay.error.data.reason).toBe("approval_consumed");
    expect(mock.requests).toHaveLength(1);
  });

  it("keeps destructive tools off until the explicit Advanced permission", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const fixture = await connectWithAccessMode(env, "user_destructive", "all", [
      "openid",
      "https://www.googleapis.com/auth/tasks.readonly",
      "https://www.googleapis.com/auth/tasks",
    ]);
    const token = await tokenFor("user_destructive");
    const list = await rpcJson(await rpc(env, "tools/list", undefined, { token }));
    const names = list.result.tools.map((tool: { name: string }) => tool.name);
    expect(names).toContain("tasks_add");
    expect(names).not.toContain("tasks_delete");

    const denied = await rpcJson(
      await rpc(
        env,
        "tools/call",
        { name: "tasks_delete", arguments: { tasklist_id: "list-1", task_id: "task-1" } },
        { token },
      ),
    );
    expect(denied.error).toBeDefined();
    expect(mock.requests).toHaveLength(0);

    const repo = new HostedRepository(env.DB as unknown as Database);
    await repo.updateConnectionDestructivePermission(fixture.tenantId, fixture.connectionId, true);
    const after = await rpcJson(await rpc(env, "tools/list", undefined, { token }));
    expect(after.result.tools.map((tool: { name: string }) => tool.name)).toContain("tasks_delete");
    const gated = await rpcJson(
      await rpc(
        env,
        "tools/call",
        { name: "tasks_delete", arguments: { tasklist_id: "list-1", task_id: "task-1" } },
        { token },
      ),
    );
    expect(gated.error.data.reason).toBe("approval_required");
    expect(mock.requests).toHaveLength(0);
  });

  it("routes argument-dependent destructive docs_write only with Advanced permission and approval", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const fixture = await connectWithAccessMode(env, "user_docs_destructive", "all", [
      "openid",
      "https://www.googleapis.com/auth/documents.readonly",
      "https://www.googleapis.com/auth/documents",
      "https://www.googleapis.com/auth/drive.file",
    ]);
    const repo = new HostedRepository(env.DB as unknown as Database);
    await repo.upsertResourceGrant(
      fixture.tenantId,
      fixture.connectionId,
      "docs",
      "selected-doc",
      "file",
      "Selected doc",
      true,
      "{}",
    );
    const token = await tokenFor("user_docs_destructive");
    const before = await rpcJson(await rpc(env, "tools/list", undefined, { token }));
    expect(before.result.tools.map((tool: { name: string }) => tool.name)).not.toContain(
      "docs_write",
    );

    await repo.updateConnectionDestructivePermission(fixture.tenantId, fixture.connectionId, true);
    const after = await rpcJson(await rpc(env, "tools/list", undefined, { token }));
    expect(after.result.tools.map((tool: { name: string }) => tool.name)).toContain("docs_write");

    const params = {
      name: "docs_write",
      arguments: { document_id: "selected-doc", text: "replacement", replace: true },
    };
    const pending = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(pending.error.data.reason).toBe("approval_required");
    expect(mock.requests).toHaveLength(0);

    const approvalId = pending.error.data.elicitations[0].elicitationId as string;
    const approvals = new ActionApprovals(repo);
    expect(
      await approvals.decide({
        id: approvalId,
        tenantId: fixture.tenantId,
        userId: "user_docs_destructive",
        decision: "approve",
        now: Date.now(),
      }),
    ).toBe("approved");

    const approved = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(approved.result).toBeDefined();
    expect(mock.requests).toHaveLength(1);
    expect(mock.requests[0]?.nativeTool).toMatchObject({
      name: "docs_write",
      allowDestructive: true,
      arguments: { document_id: "selected-doc", text: "replacement", replace: true },
    });
  });

  it("keeps Drive/Docs file tools behind a real selected-file grant", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const fixture = await connectWithAccessMode(env, "user_files", "all", [
      "openid",
      "https://www.googleapis.com/auth/drive.file",
    ]);
    const token = await tokenFor("user_files");
    const list = await rpcJson(await rpc(env, "tools/list", undefined, { token }));
    expect(list.result.tools.map((tool: { name: string }) => tool.name)).not.toContain("drive_get");

    const unselected = await rpcJson(
      await rpc(
        env,
        "tools/call",
        { name: "drive_get", arguments: { file_id: "not-picked" } },
        { token },
      ),
    );
    expect(unselected.error).toBeDefined();
    expect(mock.requests).toHaveLength(0);

    const repo = new HostedRepository(env.DB as unknown as Database);
    await repo.upsertResourceGrant(
      fixture.tenantId,
      fixture.connectionId,
      "drive",
      "picked-file",
      "file",
      "Picked file",
      true,
      "{}",
    );
    const selected = await rpcJson(
      await rpc(
        env,
        "tools/call",
        { name: "drive_get", arguments: { file_id: "picked-file" } },
        { token },
      ),
    );
    expect(selected.result).toBeDefined();
    expect(mock.requests[0]).toMatchObject({ resourceId: "picked-file" });
  });

  it("keeps read-only direct accounts free of write tools and leaves custom unchanged", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    await connectWithAccessMode(env, "user_readonly", "read-only", [
      "openid",
      "https://www.googleapis.com/auth/analytics.readonly",
    ]);
    await connectWithAccessMode(env, "user_custom", "custom", [
      "openid",
      "https://www.googleapis.com/auth/analytics.readonly",
    ]);

    const readOnlyToken = await tokenFor("user_readonly");
    const readOnly = await rpcJson(
      await rpc(env, "tools/list", undefined, { token: readOnlyToken }),
    );
    const readOnlyNames = readOnly.result.tools.map((tool: { name: string }) => tool.name);
    expect(readOnlyNames).toContain("analytics_report");
    expect(readOnlyNames).not.toContain("analytics_datastreams_delete");
    const writeCall = await rpcJson(
      await rpc(
        env,
        "tools/call",
        { name: "analytics_datastreams_delete", arguments: { property: "properties/999" } },
        { token: readOnlyToken },
      ),
    );
    expect(writeCall.error).toBeDefined();
    expect(writeCall.result).toBeUndefined();
    expect(mock.requests).toHaveLength(0);

    const custom = await rpcJson(
      await rpc(env, "tools/list", undefined, { token: await tokenFor("user_custom") }),
    );
    expect(custom.result.tools).toEqual([]);
  });

  it("fails closed and audits the full tool-call denial matrix before provider calls", async () => {
    const mock = mockToolRunner();
    let providerCalls = 0;
    const env = await createEnv({
      __testToolRunner: mock.runner,
      __testFetch: (async () => {
        providerCalls += 1;
        throw new Error("unexpected provider call");
      }) as typeof fetch,
    });
    const fixture = await createToolFixture(env, "user_denials", false);
    const foreignFixture = await createToolFixture(
      env,
      "user_foreign_resource_owner",
      true,
      "properties/456",
    );
    const token = await tokenFor("user_denials");
    const cases = [
      {
        detail: "unknown_tool",
        params: {
          name: "not_a_tool",
          arguments: {
            access_token: ACCESS_TOKEN,
            refresh_token: REFRESH_TOKEN,
            client_secret: "test-client-secret",
          },
        },
      },
      {
        detail: "resource_mapping_unknown",
        params: {
          name: "analytics_properties_get",
          arguments: { resourceId: fixture.resourceId },
        },
      },
      {
        detail: "grant_denied",
        params: {
          name: "analytics_accounts",
          arguments: {},
        },
      },
      {
        detail: "grant_denied",
        params: {
          name: "analytics_properties_get",
          arguments: { property: fixture.resourceId },
        },
      },
      {
        detail: "grant_denied",
        params: {
          name: "analytics_properties_get",
          arguments: { property: "properties/999" },
        },
      },
      {
        detail: "foreign_tenant",
        params: {
          name: "analytics_properties_get",
          arguments: { property: fixture.resourceId, tenantId: foreignFixture.tenantId },
        },
      },
      {
        detail: "connection_not_found",
        params: {
          name: "analytics_properties_get",
          arguments: {
            property: fixture.resourceId,
            connectionId: crypto.randomUUID(),
          },
        },
      },
      {
        detail: "connection_not_found",
        params: {
          name: "analytics_properties_get",
          arguments: {
            property: fixture.resourceId,
            connectionId: foreignFixture.connectionId,
          },
        },
      },
      {
        detail: "grant_denied",
        params: {
          name: "analytics_properties_get",
          arguments: { property: foreignFixture.resourceId },
        },
      },
    ];

    const bodies: unknown[] = [];
    for (const testCase of cases) {
      const response = await rpc(env, "tools/call", testCase.params, { token });
      const body = await rpcJson(response);
      bodies.push(body);
      expect(body).toMatchObject({
        jsonrpc: "2.0",
        id: "req-1",
        error: {
          code: -32602,
          data: { reason: "policy_denied", detail: testCase.detail },
        },
      });
    }

    expect(providerCalls).toBe(0);
    expect(mock.requests).toHaveLength(0);
    const audit = await fixture.repo.listAudit(fixture.tenantId, 20);
    expect(audit).toHaveLength(cases.length);
    expect(audit.every((event) => event.action === "mcp.tools.call")).toBe(true);
    expect(audit.every((event) => event.result === "deny")).toBe(true);
    for (const event of audit) {
      expect(event.latencyMs).toEqual(expect.any(Number));
      expect(Number.isInteger(event.latencyMs)).toBe(true);
    }
    const serialized = JSON.stringify({ bodies, audit });
    expect(serialized).not.toContain(ACCESS_TOKEN);
    expect(serialized).not.toContain(REFRESH_TOKEN);
    expect(serialized).not.toContain("test-client-secret");
  });

  it("denies inherited property tool names and audits each attempt", async () => {
    const mock = mockToolRunner();
    let providerCalls = 0;
    const env = await createEnv({
      __testToolRunner: mock.runner,
      __testFetch: (async () => {
        providerCalls += 1;
        throw new Error("unexpected provider call");
      }) as typeof fetch,
    });
    const fixture = await createToolFixture(env, "user_unknown_names", false);
    const token = await tokenFor("user_unknown_names");

    for (const name of ["__proto__", "constructor", "toString"]) {
      const body = await rpcJson(await rpc(env, "tools/call", { name }, { token }));
      expect(body).toMatchObject({
        jsonrpc: "2.0",
        id: "req-1",
        error: {
          code: -32602,
          data: { reason: "policy_denied", detail: "unknown_tool" },
        },
      });
    }

    expect(providerCalls).toBe(0);
    expect(mock.requests).toHaveLength(0);
    const audit = await fixture.repo.listAudit(fixture.tenantId, 10);
    expect(audit).toHaveLength(3);
    expect(audit.every((event) => event.action === "mcp.tools.call")).toBe(true);
    expect(audit.every((event) => event.result === "deny")).toBe(true);
    for (const event of audit) {
      expect(JSON.parse(event.detailJson)).toEqual({
        operation: "unknown",
        service: "",
        resourceType: "",
        resource: "unknown",
        error: "permission_denied",
      });
      expect(event.latencyMs).toEqual(expect.any(Number));
      expect(Number.isInteger(event.latencyMs)).toBe(true);
    }
  });

  it("denies oversized resource ids with an audit record", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const fixture = await createToolFixture(env, "user_oversized_resource", true);
    const resourceId = `properties/${"9".repeat(256)}`;

    const body = await rpcJson(
      await rpc(
        env,
        "tools/call",
        { name: "analytics_properties_get", arguments: { property: resourceId } },
        { token: await tokenFor("user_oversized_resource") },
      ),
    );
    expect(body).toMatchObject({
      jsonrpc: "2.0",
      id: "req-1",
      error: {
        code: -32602,
        data: { reason: "policy_denied", detail: "resource_mapping_unknown" },
      },
    });
    expect(mock.requests).toHaveLength(0);
    const audit = await fixture.repo.listAudit(fixture.tenantId, 10);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ result: "deny" });
    expect(JSON.parse(audit[0]!.detailJson)).toEqual({
      operation: "analytics_properties_get",
      service: "analytics",
      resourceType: "property",
      resource: "unknown",
      error: "invalid_request",
    });
  });

  // This multi-step native D1/JWT case competes with Go builds on the two-CPU
  // Oracle runner. Keep every assertion and a finite, test-only deadline.
  it(
    "routes the added GA4 reads with encrypted scope authority and rejects disabled properties",
    { timeout: 20_000 },
    async () => {
      const requests: ToolExecutionRequest[] = [];
      const env = await createEnv({
        __testToolRunner: {
          async execute(request) {
            requests.push(request);
            return { status: "ok", result: { verifiedFixture: true } };
          },
        },
      });
      const fixture = await createToolFixture(env, "user_native_reads", true);
      const token = await tokenFor("user_native_reads");
      for (const name of ["analytics_report", "analytics_datastreams_list"]) {
        const result = await rpcJson(
          await rpc(
            env,
            "tools/call",
            {
              name,
              arguments: { property: fixture.resourceId, connectionId: fixture.connectionId },
            },
            { token },
          ),
        );
        expect(result.result.structuredContent).toEqual({ verifiedFixture: true });
        expect(requests.at(-1)!.nativeTool).toEqual({
          name,
          arguments: { property: fixture.resourceId },
          scopes: ["openid", "https://www.googleapis.com/auth/analytics.readonly"],
          allowedTools: [name],
          allowWrite: false,
          allowDestructive: false,
          allowBillable: false,
        });
        expect(requests.at(-1)!.tenantId).toBe(fixture.tenantId);
      }
      await fixture.repo.setResourceGrantsEnabled(fixture.tenantId, fixture.connectionId, [
        { service: "analytics", resourceId: fixture.resourceId, enabled: false },
      ]);
      const denied = await rpcJson(
        await rpc(
          env,
          "tools/call",
          { name: "analytics_report", arguments: { property: fixture.resourceId } },
          { token },
        ),
      );
      expect(denied.error.data.detail).toBe("grant_denied");
      expect(requests).toHaveLength(2);
    },
  );

  it("blocks known Analytics demo reports before the runner or token and audits the denial", async () => {
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          return { status: "ok", result: { name: request.resourceId } };
        },
      },
    });
    const demo = await createToolFixture(env, "user_demo_report", true, "properties/153293282");
    const demoToken = await tokenFor("user_demo_report");
    // No stored Google credential: the guard must decide before any token fetch.
    await env.DB.prepare(
      "DELETE FROM hosted_connection_credentials WHERE tenant_id = ? AND connection_id = ?",
    )
      .bind(demo.tenantId, demo.connectionId)
      .run();
    for (const property of ["properties/153293282", " properties/153293282 "]) {
      const response = await rpcJson(
        await rpc(
          env,
          "tools/call",
          {
            name: "analytics_report",
            arguments: { property, connectionId: demo.connectionId },
          },
          { token: demoToken },
        ),
      );
      expect(response.error.data.reason).toBe("demo_account_unsupported");
      expect(response.error.data.message).toContain("Metadata remains available");
    }
    expect(requests).toHaveLength(0);
    const demoAudit = await demo.repo.listAudit(demo.tenantId, 10);
    expect(demoAudit).toHaveLength(2);
    expect(demoAudit.every((event) => event.result === "deny")).toBe(true);
    expect(
      demoAudit.every((event) => JSON.parse(event.detailJson).error === "demo_account_unsupported"),
    ).toBe(true);

    const owned = await createToolFixture(env, "user_demo_owned", true, "properties/498363924");
    const ownedToken = await tokenFor("user_demo_owned");
    const allowed = await rpcJson(
      await rpc(
        env,
        "tools/call",
        {
          name: "analytics_report",
          arguments: { property: owned.resourceId, connectionId: owned.connectionId },
        },
        { token: ownedToken },
      ),
    );
    expect(allowed.error).toBeUndefined();
    expect(requests).toHaveLength(1);

    const ungranted = await createToolFixture(env, "user_demo_ungranted", true, "properties/123");
    const ungrantedToken = await tokenFor("user_demo_ungranted");
    const denied = await rpcJson(
      await rpc(
        env,
        "tools/call",
        {
          name: "analytics_report",
          arguments: { property: "properties/999", connectionId: ungranted.connectionId },
        },
        { token: ungrantedToken },
      ),
    );
    expect(denied.error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(1);
  });

  it("routes Calendar event creation only for an enabled calendar and tool", async () => {
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          return { status: "ok", result: { event: { id: "created" } } };
        },
      },
    });
    const fixture = await createToolFixture(env, "calendar-owner", true);
    const calendar = "owner+beta@example.test";
    await fixture.repo.upsertResourceGrant(
      fixture.tenantId,
      fixture.connectionId,
      "calendar",
      calendar,
      "calendar",
      "Calendar",
      true,
      "{}",
    );
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));
    const encrypted = await cipher.encrypt(fixture.tenantId, fixture.connectionId, {
      access_token: ACCESS_TOKEN,
      refresh_token: REFRESH_TOKEN,
      token_type: "Bearer",
      expiry: new Date(Date.now() + 3600000).toISOString(),
      granted_scopes: ["https://www.googleapis.com/auth/calendar"],
    });
    await fixture.repo.upsertCredential({
      tenantId: fixture.tenantId,
      connectionId: fixture.connectionId,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      keyVersion: Number(encrypted.keyVersion),
    });
    const token = await tokenFor("calendar-owner");
    const params = {
      name: "calendar_event_create",
      arguments: {
        calendar_id: calendar,
        summary: "Beta test",
        from: "2026-10-12T10:00:00Z",
        to: "2026-10-12T11:00:00Z",
      },
      connectionId: fixture.connectionId,
    };
    const denied = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(denied.error.data.detail).toBe("grant_denied");
    await fixture.repo.saveToolGrants(fixture.tenantId, fixture.connectionId, [
      {
        service: "calendar",
        toolName: params.name,
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);
    const created = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(created.result.structuredContent).toEqual({ event: { id: "created" } });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ resourceType: "calendar", resourceId: calendar });
    expect(requests[0]!.nativeTool).toMatchObject({
      name: params.name,
      arguments: params.arguments,
      allowWrite: true,
    });
    const foreign = await rpcJson(
      await rpc(
        env,
        "tools/call",
        { ...params, arguments: { ...params.arguments, calendar_id: "foreign@example.test" } },
        { token },
      ),
    );
    expect(foreign.error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(1);
  });

  it("routes account Contacts writes without fabricated contact assets", async () => {
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          return { status: "ok", result: { contact: { resourceName: "people/c7" } } };
        },
      },
    });
    const fixture = await createToolFixture(env, "contacts-owner", true);
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));
    const encrypted = await cipher.encrypt(fixture.tenantId, fixture.connectionId, {
      access_token: ACCESS_TOKEN,
      refresh_token: REFRESH_TOKEN,
      token_type: "Bearer",
      expiry: new Date(Date.now() + 3600000).toISOString(),
      granted_scopes: ["https://www.googleapis.com/auth/contacts"],
    });
    await fixture.repo.upsertCredential({
      tenantId: fixture.tenantId,
      connectionId: fixture.connectionId,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      keyVersion: Number(encrypted.keyVersion),
    });
    const token = await tokenFor("contacts-owner");
    const params = {
      name: "contacts_create",
      arguments: { given: "Hosted", email: "test@example.test" },
      connectionId: fixture.connectionId,
    };
    const denied = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(denied.error.data.detail).toBe("grant_denied");
    await fixture.repo.saveToolGrants(fixture.tenantId, fixture.connectionId, [
      {
        service: "contacts",
        toolName: params.name,
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);
    const created = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(created.result.structuredContent).toEqual({ contact: { resourceName: "people/c7" } });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      service: "contacts",
      resourceType: "",
      resourceId: "",
      connectionId: fixture.connectionId,
    });
    expect(requests[0]!.nativeTool).toMatchObject({
      arguments: params.arguments,
      allowWrite: true,
      scopes: ["https://www.googleapis.com/auth/contacts"],
    });
  });

  it("routes sitemap submission only for an enabled Search Console site", async () => {
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          return { status: "ok", result: { submitted: true } };
        },
      },
    });
    const fixture = await createToolFixture(env, "search-owner", true);
    const site = "https://example.test/";
    await fixture.repo.upsertResourceGrant(
      fixture.tenantId,
      fixture.connectionId,
      "searchconsole",
      site,
      "site",
      "Site",
      true,
      "{}",
    );
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));
    const encrypted = await cipher.encrypt(fixture.tenantId, fixture.connectionId, {
      access_token: ACCESS_TOKEN,
      refresh_token: REFRESH_TOKEN,
      token_type: "Bearer",
      expiry: new Date(Date.now() + 3600000).toISOString(),
      granted_scopes: ["https://www.googleapis.com/auth/webmasters"],
    });
    await fixture.repo.upsertCredential({
      tenantId: fixture.tenantId,
      connectionId: fixture.connectionId,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      keyVersion: Number(encrypted.keyVersion),
    });
    const token = await tokenFor("search-owner");
    const params = {
      name: "searchconsole_sitemaps_submit",
      arguments: { site_url: site, feed_path: "https://example.test/sitemap.xml" },
      connectionId: fixture.connectionId,
    };
    const denied = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(denied.error.data.detail).toBe("grant_denied");
    await fixture.repo.saveToolGrants(fixture.tenantId, fixture.connectionId, [
      {
        service: "searchconsole",
        toolName: params.name,
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);
    const submitted = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(submitted.result.structuredContent).toEqual({ submitted: true });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ resourceType: "site", resourceId: site });
    expect(requests[0]!.nativeTool).toMatchObject({
      name: params.name,
      arguments: params.arguments,
      scopes: ["https://www.googleapis.com/auth/webmasters"],
      allowWrite: true,
    });
    const foreign = await rpcJson(
      await rpc(
        env,
        "tools/call",
        { ...params, arguments: { ...params.arguments, site_url: "https://foreign.test/" } },
        { token },
      ),
    );
    expect(foreign.error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(1);
  });

  it("routes explicit GA4 Admin writes only within an enabled property", async () => {
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          return { status: "ok", result: { name: "properties/123/keyEvents/7" } };
        },
      },
    });
    const fixture = await createToolFixture(env, "admin-owner", true);
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));
    const encrypted = await cipher.encrypt(fixture.tenantId, fixture.connectionId, {
      access_token: ACCESS_TOKEN,
      refresh_token: REFRESH_TOKEN,
      token_type: "Bearer",
      expiry: new Date(Date.now() + 3600000).toISOString(),
      granted_scopes: ["https://www.googleapis.com/auth/analytics.edit"],
    });
    await fixture.repo.upsertCredential({
      tenantId: fixture.tenantId,
      connectionId: fixture.connectionId,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      keyVersion: Number(encrypted.keyVersion),
    });
    const token = await tokenFor("admin-owner");
    const params = {
      name: "analytics_keyevents_create",
      arguments: { property: fixture.resourceId, body_json: '{"eventName":"hosted_test"}' },
      connectionId: fixture.connectionId,
    };
    const denied = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(denied.error.data.detail).toBe("grant_denied");
    await fixture.repo.saveToolGrants(fixture.tenantId, fixture.connectionId, [
      {
        service: "analytics",
        toolName: params.name,
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);
    const pending = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(pending.error.data.reason).toBe("approval_required");
    const approvalId = pending.error.data.elicitations[0].elicitationId as string;
    expect(
      await new ActionApprovals(fixture.repo).decide({
        id: approvalId,
        tenantId: fixture.tenantId,
        userId: "admin-owner",
        decision: "approve",
        now: Date.now(),
      }),
    ).toBe("approved");
    const created = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(created.result.structuredContent).toEqual({ name: "properties/123/keyEvents/7" });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.nativeTool).toMatchObject({
      name: params.name,
      arguments: params.arguments,
      scopes: ["https://www.googleapis.com/auth/analytics.edit"],
      allowWrite: true,
    });
    const foreign = await rpcJson(
      await rpc(
        env,
        "tools/call",
        { ...params, arguments: { ...params.arguments, property: "properties/999" } },
        { token },
      ),
    );
    expect(foreign.error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(1);
  });

  it("routes GTM publishing only for an enabled canonical container and tool", async () => {
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          return { status: "ok", result: { published: true } };
        },
      },
    });
    const fixture = await createToolFixture(env, "gtm-owner", true);
    const container = "accounts/111/containers/222";
    await fixture.repo.upsertResourceGrant(
      fixture.tenantId,
      fixture.connectionId,
      "tagmanager",
      container,
      "container",
      "GTM",
      true,
      "{}",
    );
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));
    const encrypted = await cipher.encrypt(fixture.tenantId, fixture.connectionId, {
      access_token: ACCESS_TOKEN,
      refresh_token: REFRESH_TOKEN,
      token_type: "Bearer",
      expiry: new Date(Date.now() + 3600000).toISOString(),
      granted_scopes: ["https://www.googleapis.com/auth/tagmanager.publish"],
    });
    await fixture.repo.upsertCredential({
      tenantId: fixture.tenantId,
      connectionId: fixture.connectionId,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      keyVersion: Number(encrypted.keyVersion),
    });
    const token = await tokenFor("gtm-owner");
    const params = {
      name: "tagmanager_versions_publish",
      arguments: { container_path: container, version: "7" },
      connectionId: fixture.connectionId,
    };
    const denied = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(denied.error.data.detail).toBe("grant_denied");
    await fixture.repo.saveToolGrants(fixture.tenantId, fixture.connectionId, [
      {
        service: "tagmanager",
        toolName: "tagmanager_versions_publish",
        enabled: true,
        allowDestructive: true,
        allowBillable: false,
      },
    ]);
    const published = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(published.result.structuredContent).toEqual({ published: true });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      service: "tagmanager",
      resourceType: "container",
      resourceId: container,
    });
    expect(requests[0]!.nativeTool).toMatchObject({
      name: params.name,
      arguments: params.arguments,
      allowWrite: true,
      allowDestructive: true,
    });
    const foreign = await rpcJson(
      await rpc(
        env,
        "tools/call",
        {
          ...params,
          arguments: { ...params.arguments, container_path: "accounts/111/containers/333" },
        },
        { token },
      ),
    );
    expect(foreign.error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(1);
  });

  it("routes account Tasks without fake resources and rejects a foreign account", async () => {
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          return { status: "ok", result: { id: "new-list" } };
        },
      },
    });
    const fixture = await createToolFixture(env, "tasks-owner", true);
    const foreign = await createToolFixture(env, "tasks-foreign", true);
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));
    const encrypted = await cipher.encrypt(fixture.tenantId, fixture.connectionId, {
      access_token: ACCESS_TOKEN,
      refresh_token: REFRESH_TOKEN,
      token_type: "Bearer",
      expiry: new Date(Date.now() + 3600000).toISOString(),
      granted_scopes: ["https://www.googleapis.com/auth/tasks"],
    });
    await fixture.repo.upsertCredential({
      tenantId: fixture.tenantId,
      connectionId: fixture.connectionId,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      keyVersion: Number(encrypted.keyVersion),
    });
    const token = await tokenFor("tasks-owner");
    const params = {
      name: "tasks_lists_create",
      arguments: { title: "New list" },
      connectionId: fixture.connectionId,
    };
    const denied = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(denied.error.data.detail).toBe("grant_denied");
    await fixture.repo.saveToolGrants(fixture.tenantId, fixture.connectionId, [
      {
        service: "tasks",
        toolName: "tasks_lists_create",
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);
    const created = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(created.result.structuredContent).toEqual({ id: "new-list" });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      connectionId: fixture.connectionId,
      service: "tasks",
      resourceType: "",
      resourceId: "",
    });
    expect(requests[0]!.nativeTool!.arguments).toEqual({ title: "New list" });
    const rejected = await rpcJson(
      await rpc(env, "tools/call", { ...params, connectionId: foreign.connectionId }, { token }),
    );
    expect(rejected.error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(1);

    const sibling = await fixture.repo.createConnection(
      fixture.tenantId,
      "tasks-sibling",
      "sibling@example.test",
      "Sibling",
      "[]",
    );
    await fixture.repo.saveToolGrants(fixture.tenantId, sibling.id, [
      {
        service: "tasks",
        toolName: "tasks_lists_create",
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);
    const ambiguous = await rpcJson(
      await rpc(
        env,
        "tools/call",
        {
          name: params.name,
          arguments: params.arguments,
        },
        { token },
      ),
    );
    expect(ambiguous.error.data.detail).toBe("connection_ambiguous");
    expect(requests).toHaveLength(1);
    const listed = await rpcJson(await rpc(env, "tools/list", {}, { token }));
    const schema = listed.result.tools.find(
      (tool: { name: string }) => tool.name === params.name,
    ).inputSchema;
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.connectionId.enum.sort()).toEqual(
      [fixture.connectionId, sibling.id].sort(),
    );
    expect(schema.properties.connectionId.enum).not.toContain(foreign.connectionId);
    expect(schema.required).toContain("connectionId");
    const siblingEncrypted = await cipher.encrypt(fixture.tenantId, sibling.id, {
      access_token: ACCESS_TOKEN,
      refresh_token: REFRESH_TOKEN,
      token_type: "Bearer",
      expiry: new Date(Date.now() + 3600000).toISOString(),
      granted_scopes: ["https://www.googleapis.com/auth/tasks"],
    });
    await fixture.repo.upsertCredential({
      tenantId: fixture.tenantId,
      connectionId: sibling.id,
      ciphertext: siblingEncrypted.ciphertext,
      nonce: siblingEncrypted.nonce,
      keyVersion: Number(siblingEncrypted.keyVersion),
    });
    for (const selected of schema.properties.connectionId.enum) {
      const response = await rpcJson(
        await rpc(
          env,
          "tools/call",
          {
            name: params.name,
            arguments: { title: "New list", connectionId: selected },
          },
          { token },
        ),
      );
      expect(response.result.structuredContent).toEqual({ id: "new-list" });
      expect(requests.at(-1)!.connectionId).toBe(selected);
      expect(requests.at(-1)!.nativeTool!.arguments).toEqual({ title: "New list" });
    }
    expect(requests).toHaveLength(3);
  });

  it("routes an explicitly permitted selected-file write and denies after tool disable", async () => {
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          return { status: "ok", result: { written: true } };
        },
      },
    });
    const fixture = await createToolFixture(env, "docs-owner", true);
    await fixture.repo.upsertResourceGrant(
      fixture.tenantId,
      fixture.connectionId,
      "docs",
      "selected-doc",
      "file",
      "Doc",
      true,
      "{}",
    );
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));
    const encrypted = await cipher.encrypt(fixture.tenantId, fixture.connectionId, {
      access_token: ACCESS_TOKEN,
      refresh_token: REFRESH_TOKEN,
      token_type: "Bearer",
      expiry: new Date(Date.now() + 3600000).toISOString(),
      granted_scopes: ["https://www.googleapis.com/auth/drive.file"],
    });
    await fixture.repo.upsertCredential({
      tenantId: fixture.tenantId,
      connectionId: fixture.connectionId,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      keyVersion: Number(encrypted.keyVersion),
    });
    const token = await tokenFor("docs-owner");
    const params = {
      name: "docs_write",
      arguments: { document_id: "selected-doc", text: "hello" },
      connectionId: fixture.connectionId,
    };
    const denied = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(denied.error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(0);
    await fixture.repo.saveToolGrants(fixture.tenantId, fixture.connectionId, [
      {
        service: "docs",
        toolName: "docs_write",
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);
    const written = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(written.result.structuredContent).toEqual({ written: true });
    expect(requests[0]!.nativeTool).toEqual({
      name: "docs_write",
      arguments: { document_id: "selected-doc", text: "hello" },
      scopes: ["https://www.googleapis.com/auth/drive.file"],
      allowedTools: ["docs_write"],
      allowWrite: true,
      allowDestructive: false,
      allowBillable: false,
    });
    await fixture.repo.saveToolGrants(fixture.tenantId, fixture.connectionId, [
      {
        service: "docs",
        toolName: "docs_write",
        enabled: false,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);
    const disabled = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(disabled.error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(1);
  });

  it("executes the mapped read through the runner and rechecks disabled grants", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const fixture = await createToolFixture(env, "user_allow", true);
    const token = await tokenFor("user_allow");

    const first = await rpcJson(
      await rpc(
        env,
        "tools/call",
        { name: "analytics_properties_get", arguments: { property: fixture.resourceId } },
        { token },
      ),
    );
    expect(first).toMatchObject({
      jsonrpc: "2.0",
      id: "req-1",
      result: {
        content: [{ type: "text" }],
        structuredContent: {
          name: fixture.resourceId,
          displayName: "Test property",
          timeZone: "Europe/London",
          currencyCode: "GBP",
        },
      },
    });
    expect(mock.requests).toEqual([
      {
        tenantId: fixture.tenantId,
        connectionId: fixture.connectionId,
        service: "analytics",
        resourceType: "property",
        resourceId: fixture.resourceId,
        accessToken: ACCESS_TOKEN,
        googleEmail: "user_allow@google.example.test",
        googleSubject: "google-user_allow",
      },
    ]);

    await fixture.repo.setResourceEnabled(
      fixture.tenantId,
      fixture.connectionId,
      "analytics",
      fixture.resourceId,
      false,
    );
    const disabled = await rpcJson(
      await rpc(
        env,
        "tools/call",
        { name: "analytics_properties_get", arguments: { property: fixture.resourceId } },
        { token },
      ),
    );
    expect(disabled).toMatchObject({
      error: {
        code: -32602,
        data: { reason: "policy_denied", detail: "grant_denied" },
      },
    });
    expect(mock.requests).toHaveLength(1);

    await fixture.repo.setResourceEnabled(
      fixture.tenantId,
      fixture.connectionId,
      "analytics",
      fixture.resourceId,
      true,
    );
    const restored = await rpcJson(
      await rpc(
        env,
        "tools/call",
        { name: "analytics_properties_get", arguments: { property: fixture.resourceId } },
        { token },
      ),
    );
    expect(restored.result.structuredContent.name).toBe(fixture.resourceId);
    expect(mock.requests).toHaveLength(2);

    const audit = await fixture.repo.listAudit(fixture.tenantId, 20);
    expect(audit).toHaveLength(3);
    expect(audit.map((event) => event.result).sort()).toEqual(["allow", "allow", "deny"]);
    for (const event of audit) {
      expect(event).toMatchObject({
        tenantId: fixture.tenantId,
        actorClerkUserId: "user_allow",
        action: "mcp.tools.call",
      });
      expect(event.connectionId).toBe(event.result === "allow" ? fixture.connectionId : "");
      expect(event.latencyMs).toEqual(expect.any(Number));
      expect(Number.isInteger(event.latencyMs)).toBe(true);
    }
    const allowDetails = audit
      .filter((event) => event.result === "allow")
      .map((event) => JSON.parse(event.detailJson));
    expect(allowDetails).toEqual([
      {
        operation: "analytics_properties_get",
        service: "analytics",
        resourceType: "property",
        resource: fixture.resourceId,
      },
      {
        operation: "analytics_properties_get",
        service: "analytics",
        resourceType: "property",
        resource: fixture.resourceId,
      },
    ]);
    const serialized = JSON.stringify({ first, disabled, restored, audit });
    expect(serialized).not.toContain(ACCESS_TOKEN);
    expect(serialized).not.toContain(REFRESH_TOKEN);
    expect(serialized).not.toContain("test-client-secret");
  });

  it("sanitizes runner failures and records only stable audit error codes", async () => {
    const runner: ToolRunner = {
      async execute() {
        throw new Error(`raw runner failure ${ACCESS_TOKEN} ${REFRESH_TOKEN}`);
      },
    };
    const env = await createEnv({ __testToolRunner: runner });
    const fixture = await createToolFixture(env, "user_runner_error", true);
    const response = await rpc(
      env,
      "tools/call",
      { name: "analytics_properties_get", arguments: { property: fixture.resourceId } },
      { token: await tokenFor("user_runner_error") },
    );
    const body = await rpcJson(response);
    expect(body).toMatchObject({
      error: { code: -32002, data: { reason: "execution_failed" } },
    });
    const audit = await fixture.repo.listAudit(fixture.tenantId, 10);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ result: "error", latencyMs: expect.any(Number) });
    expect(Number.isInteger(audit[0]!.latencyMs)).toBe(true);
    expect(JSON.parse(audit[0]!.detailJson)).toMatchObject({ error: "internal_error" });
    const serialized = JSON.stringify({ body, audit });
    expect(serialized).not.toContain(ACCESS_TOKEN);
    expect(serialized).not.toContain(REFRESH_TOKEN);
    expect(serialized).not.toContain("raw runner failure");
  });

  it("preserves structured runner diagnostics in execution errors", async () => {
    const runner: ToolRunner = {
      async execute() {
        return {
          status: "error",
          detail: { runnerStatus: 502, runnerBodyJson: true },
        };
      },
    };
    const env = await createEnv({ __testToolRunner: runner });
    const fixture = await createToolFixture(env, "user_runner_diagnostics", true);
    const body = await rpcJson(
      await rpc(
        env,
        "tools/call",
        { name: "analytics_properties_get", arguments: { property: fixture.resourceId } },
        { token: await tokenFor("user_runner_diagnostics") },
      ),
    );

    expect(body).toMatchObject({
      error: {
        code: -32002,
        data: {
          reason: "execution_failed",
          runner_detail: { runnerStatus: 502, runnerBodyJson: true },
        },
      },
    });
    expect(JSON.stringify(body)).not.toContain("[object Object]");
  });

  it("returns JSON-RPC parse, invalid-request, and method-not-found errors", async () => {
    const now = Date.UTC(2026, 9, 8, 12, 0, 0);
    const env = await createEnv({ __testNow: () => now });
    const token = await tokenFor("user_errors");
    const parse = await rpc(env, "", undefined, { token, body: "{" });
    expect(parse.status).toBe(400);
    expect(((await parse.json()) as { error: { code: number } }).error.code).toBe(-32700);

    const invalid = await rpc(env, "ping", undefined, {
      token,
      body: JSON.stringify({ jsonrpc: "1.0", id: 1, method: "ping" }),
    });
    expect(invalid.status).toBe(400);
    expect(((await invalid.json()) as { error: { code: number } }).error.code).toBe(-32600);

    const emptyDocument = await rpc(env, "", undefined, {
      token,
      body: JSON.stringify({ jsonrpc: "2.0" }),
    });
    expect(emptyDocument.status).toBe(400);
    expect(await emptyDocument.json()).toMatchObject({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600 },
    });

    const missingMethod = await rpcJson(await rpc(env, "unknown/method", undefined, { token }));
    expect(missingMethod.error.code).toBe(-32601);

    const repo = new HostedRepository(env.DB as unknown as Database);
    expect(await repo.getMcpSignal("mcp_parse_error", "2026-10-08")).toMatchObject({ value: 1 });
    expect(await repo.getMcpSignal("mcp_invalid_request", "2026-10-08")).toMatchObject({
      value: 2,
    });
    expect(await repo.getMcpSignal("mcp_method_not_found", "2026-10-08")).toMatchObject({
      value: 1,
    });
  });

  it("returns a sanitized JSON-RPC internal error carrying the request id", async () => {
    const env = await createEnv();
    const db = env.DB;
    env.DB = new Proxy(db, {
      get(target, property, receiver) {
        if (property === "prepare") {
          return (sql: string) => {
            if (sql.includes("hosted_google_connections")) {
              throw new Error("forced D1 failure detail");
            }
            return target.prepare(sql);
          };
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const response = await rpc(env, "tools/list", undefined, {
      token: await tokenFor("user_internal_error"),
      id: "failed-op",
    });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      jsonrpc: "2.0",
      id: "failed-op",
      error: { code: -32603, message: "Internal error." },
    });
  });
});

describe("MCP quota, abuse limits, and observability (#67)", () => {
  it("rate-limits repeated missing-bearer requests and records tenant-independent signals", async () => {
    const now = Date.UTC(2026, 9, 8, 12, 30, 0);
    const ip = "203.0.113.10";
    const env = await createEnv({
      GOG_MCP_REQUESTS_PER_MINUTE_LIMIT: "2",
      __testNow: () => now,
    });
    const repo = new HostedRepository(env.DB as unknown as Database);

    for (const expectedStatus of [401, 401]) {
      expect((await rpc(env, "ping", undefined, { token: null, ip })).status).toBe(expectedStatus);
    }
    const rejected = await rpc(env, "ping", undefined, { token: null, ip });
    const rejectedBody = await rpcJson(rejected);
    expect(rejected.status).toBe(429);
    expect(rejected.headers.get("www-authenticate")).toBeNull();
    expect(rejectedBody).toMatchObject({
      error: { code: -32029, data: { reason: "rate_limited", scope: "ip" } },
    });

    expect(await repo.getMcpSignal("auth_missing_bearer", "2026-10-08")).toMatchObject({
      value: 2,
    });
    expect(await repo.getMcpSignal("mcp_request_rate_limited", "2026-10-08")).toMatchObject({
      value: 1,
    });
    expect(
      JSON.stringify({
        body: rejectedBody,
        signals: [
          await repo.getMcpSignal("auth_missing_bearer", "2026-10-08"),
          await repo.getMcpSignal("mcp_request_rate_limited", "2026-10-08"),
        ],
      }),
    ).not.toContain(ip);
  });

  it("rate-limits repeated invalid-bearer requests and records tenant-independent signals", async () => {
    const now = Date.UTC(2026, 9, 8, 12, 31, 0);
    const ip = "203.0.113.11";
    const invalidBearer = "invalid-bearer-test-value";
    const env = await createEnv({
      GOG_MCP_REQUESTS_PER_MINUTE_LIMIT: "2",
      __testNow: () => now,
    });
    const repo = new HostedRepository(env.DB as unknown as Database);

    for (const expectedStatus of [401, 401]) {
      expect((await rpc(env, "ping", undefined, { token: invalidBearer, ip })).status).toBe(
        expectedStatus,
      );
    }
    const rejected = await rpc(env, "ping", undefined, { token: invalidBearer, ip });
    const rejectedBody = await rpcJson(rejected);
    expect(rejected.status).toBe(429);
    expect(rejectedBody).toMatchObject({
      error: { code: -32029, data: { reason: "rate_limited", scope: "ip" } },
    });

    expect(await repo.getMcpSignal("auth_invalid_bearer", "2026-10-08")).toMatchObject({
      value: 2,
    });
    expect(await repo.getMcpSignal("mcp_request_rate_limited", "2026-10-08")).toMatchObject({
      value: 1,
    });
    expect(
      JSON.stringify({
        body: rejectedBody,
        signals: [
          await repo.getMcpSignal("auth_invalid_bearer", "2026-10-08"),
          await repo.getMcpSignal("mcp_request_rate_limited", "2026-10-08"),
        ],
      }),
    ).not.toContain(ip);
    expect(
      JSON.stringify(await repo.getMcpSignal("auth_invalid_bearer", "2026-10-08")),
    ).not.toContain(invalidBearer);
  });

  it("allows the configured daily quota, denies exhaustion, and resets in the next UTC day", async () => {
    let now = Date.UTC(2026, 9, 8, 12, 0, 0);
    const mock = mockToolRunner();
    const env = await createEnv({
      GOG_MCP_TOOL_CALL_DAILY_LIMIT: "2",
      GOG_MCP_REQUESTS_PER_MINUTE_LIMIT: "100",
      __testNow: () => now,
      __testToolRunner: mock.runner,
    });
    const fixture = await createToolFixture(env, "user_quota", true);
    const token = await tokenFor("user_quota");
    const params = {
      name: "analytics_properties_get",
      arguments: {
        property: fixture.resourceId,
        access_token: ACCESS_TOKEN,
        refresh_token: REFRESH_TOKEN,
      },
    };

    const first = await rpc(env, "tools/call", params, { token });
    const second = await rpc(env, "tools/call", params, { token });
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect((await rpcJson(first)).result.structuredContent.name).toBe(fixture.resourceId);
    expect((await rpcJson(second)).result.structuredContent.name).toBe(fixture.resourceId);

    const exhausted = await rpc(env, "tools/call", params, { token });
    const exhaustedBody = await rpcJson(exhausted);
    expect(exhausted.status).toBe(429);
    expect(exhausted.headers.get("www-authenticate")).toBeNull();
    expect(exhaustedBody).toMatchObject({
      jsonrpc: "2.0",
      id: "req-1",
      error: {
        code: -32003,
        message: "Daily tool-call quota exceeded.",
        data: {
          reason: "quota_exceeded",
          limit: 2,
          retryAfterSeconds: expect.any(Number),
        },
      },
    });
    expect(exhaustedBody.error.data.retryAfterSeconds).toBeGreaterThan(0);
    expect(mock.requests).toHaveLength(2);

    const firstDayQuota = await fixture.repo.getQuota(
      fixture.tenantId,
      "2026-10-08",
      "mcp_tool_calls",
    );
    expect(firstDayQuota?.value).toBe(2);

    now = Date.UTC(2026, 9, 9, 0, 0, 1);
    const reset = await rpc(env, "tools/call", params, { token });
    expect(reset.status).toBe(200);
    expect((await rpcJson(reset)).result.structuredContent.name).toBe(fixture.resourceId);
    const nextDayQuota = await fixture.repo.getQuota(
      fixture.tenantId,
      "2026-10-09",
      "mcp_tool_calls",
    );
    expect(nextDayQuota?.value).toBe(1);

    const audit = await fixture.repo.listAudit(fixture.tenantId, 10);
    expect(audit.map((event) => event.result).sort()).toEqual(["allow", "allow", "allow", "deny"]);
    expect(audit.find((event) => event.result === "deny")).toMatchObject({
      action: "mcp.tools.call",
    });
    expect(JSON.parse(audit.find((event) => event.result === "deny")!.detailJson)).toMatchObject({
      error: "quota_exceeded",
    });
    for (const event of audit) {
      expect(event.latencyMs).toEqual(expect.any(Number));
      expect(Number.isInteger(event.latencyMs)).toBe(true);
      expect(event.latencyMs!).toBeGreaterThanOrEqual(0);
    }

    const serialized = JSON.stringify({ exhaustedBody, audit });
    expect(serialized).not.toContain(ACCESS_TOKEN);
    expect(serialized).not.toContain(REFRESH_TOKEN);
    expect(serialized).not.toContain(CREDENTIAL_KEY);
    expect(serialized).not.toContain("test-client-secret");
    expect(serialized).not.toContain(token);
  });

  it("rate-limits repeated tenant requests and records each 429 without secrets", async () => {
    const now = Date.UTC(2026, 9, 8, 12, 34, 0);
    const env = await createEnv({
      GOG_MCP_REQUESTS_PER_MINUTE_LIMIT: "2",
      __testNow: () => now,
    });
    const repo = new HostedRepository(env.DB as unknown as Database);
    const tenant = await repo.bootstrapTenant("user_rate_tenant");
    const token = await tokenFor("user_rate_tenant");

    expect((await rpc(env, "ping", undefined, { token })).status).toBe(200);
    expect((await rpc(env, "ping", undefined, { token })).status).toBe(200);

    const rejectedBodies: unknown[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const response = await rpc(env, "ping", undefined, { token });
      const body = await rpcJson(response);
      rejectedBodies.push(body);
      expect(response.status).toBe(429);
      expect(response.headers.get("retry-after")).toMatch(/^\d+$/);
      expect(body).toMatchObject({
        jsonrpc: "2.0",
        error: {
          code: -32029,
          message: "Request rate limit exceeded.",
          data: {
            reason: "rate_limited",
            scope: "tenant",
            retryAfterSeconds: expect.any(Number),
          },
        },
      });
    }

    const audit = await repo.listAudit(tenant.id, 10);
    expect(audit).toHaveLength(3);
    expect(audit.every((event) => event.action === "mcp.request.rate_limited")).toBe(true);
    expect(audit.every((event) => event.result === "deny")).toBe(true);
    for (const event of audit) {
      expect(JSON.parse(event.detailJson)).toMatchObject({
        operation: "tenant",
        error: "rate_limited",
        count: expect.any(Number),
      });
    }

    const serialized = JSON.stringify({ rejectedBodies, audit });
    expect(serialized).not.toContain(token);
    expect(serialized).not.toContain(CREDENTIAL_KEY);
    expect(serialized).not.toContain("test-client-secret");
  });

  it("rate-limits a shared source IP across tenants without storing the raw IP", async () => {
    const now = Date.UTC(2026, 9, 8, 12, 35, 0);
    const ip = "203.0.113.42";
    const env = await createEnv({
      GOG_MCP_REQUESTS_PER_MINUTE_LIMIT: "2",
      __testNow: () => now,
    });
    const repo = new HostedRepository(env.DB as unknown as Database);
    const tokenA = await tokenFor("user_ip_a");
    const tokenB = await tokenFor("user_ip_b");

    expect((await rpc(env, "ping", undefined, { token: tokenA, ip })).status).toBe(200);
    expect((await rpc(env, "ping", undefined, { token: tokenB, ip })).status).toBe(200);

    const rejected = await rpc(env, "ping", undefined, { token: tokenA, ip });
    const body = await rpcJson(rejected);
    expect(rejected.status).toBe(429);
    expect(body).toMatchObject({
      error: {
        code: -32029,
        data: { reason: "rate_limited", scope: "ip" },
      },
    });

    const signal = await repo.getMcpSignal("mcp_request_rate_limited", "2026-10-08");
    expect(signal).toMatchObject({ value: 1 });
    const serialized = JSON.stringify({ body, signal });
    expect(serialized).not.toContain(ip);
    expect(serialized).not.toContain(tokenA);
    expect(serialized).not.toContain(tokenB);
  });

  it("fails closed and audits when request rate counters error", async () => {
    const env = await createEnv({ GOG_MCP_REQUESTS_PER_MINUTE_LIMIT: "60" });
    const repo = new HostedRepository(env.DB as unknown as Database);
    const tenant = await repo.bootstrapTenant("user_rate_failure");
    const token = await tokenFor("user_rate_failure");
    const db = env.DB;
    env.DB = new Proxy(db, {
      get(target, property, receiver) {
        if (property === "prepare") {
          return (sql: string) => {
            if (sql.includes("hosted_rate_limit_counters")) {
              throw new Error(`forced rate counter failure ${ACCESS_TOKEN}`);
            }
            return target.prepare(sql);
          };
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const response = await rpc(env, "ping", undefined, { token });
    const body = await rpcJson(response);
    expect(response.status).toBe(503);
    expect(body).toMatchObject({
      jsonrpc: "2.0",
      error: {
        code: -32603,
        message: "Request rate limiting is unavailable.",
        data: { reason: "rate_limiter_unavailable" },
      },
    });

    const audit = await repo.listAudit(tenant.id, 10);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: "mcp.request", result: "error" });
    expect(JSON.parse(audit[0]!.detailJson)).toMatchObject({ error: "internal_error" });
    const serialized = JSON.stringify({ body, audit });
    expect(serialized).not.toContain(ACCESS_TOKEN);
    expect(serialized).not.toContain(token);
  });

  it("fails closed and audits when the tool-call quota counter errors", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const fixture = await createToolFixture(env, "user_quota_failure", true);
    const token = await tokenFor("user_quota_failure");
    const db = env.DB;
    env.DB = new Proxy(db, {
      get(target, property, receiver) {
        if (property === "prepare") {
          return (sql: string) => {
            if (sql.includes("hosted_quota_counters")) {
              throw new Error(`forced quota counter failure ${REFRESH_TOKEN}`);
            }
            return target.prepare(sql);
          };
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const response = await rpc(
      env,
      "tools/call",
      {
        name: "analytics_properties_get",
        arguments: { property: fixture.resourceId, access_token: ACCESS_TOKEN },
      },
      { token },
    );
    const body = await rpcJson(response);
    expect(response.status).toBe(503);
    expect(body).toMatchObject({
      jsonrpc: "2.0",
      id: "req-1",
      error: {
        code: -32603,
        message: "Tool-call quota is unavailable.",
        data: { reason: "quota_unavailable" },
      },
    });
    expect(mock.requests).toHaveLength(0);

    const audit = await fixture.repo.listAudit(fixture.tenantId, 10);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: "mcp.tools.call",
      result: "error",
      latencyMs: expect.any(Number),
    });
    expect(JSON.parse(audit[0]!.detailJson)).toMatchObject({ error: "internal_error" });
    const serialized = JSON.stringify({ body, audit });
    expect(serialized).not.toContain(ACCESS_TOKEN);
    expect(serialized).not.toContain(REFRESH_TOKEN);
    expect(serialized).not.toContain(token);
  });
});

// The in-product chat uses the very same MCP authorization/runner path, not an OAuth client.
describe("chat Google tools and durable write approvals", () => {
  async function chatFixture(
    scriptTool?: string,
    docTool?: string,
    analyticsTool?: string,
    taskTool?: string,
    slidesTool?: string,
    driveTool?: string,
  ) {
    const { googleTools, GoogleApprovals } = await import("./chat/tools.js");
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          if (slidesTool && request.nativeTool?.name === slidesTool) {
            return {
              status: "ok",
              result: {
                content: [{ type: "text", text: `${slidesTool} fixture` }],
                structuredContent: { ok: true },
              },
            };
          }
          return { status: "ok", result: { id: "fixture-result" } };
        },
      },
    });
    const { repo, tenantId, connectionId } = await createToolFixture(env, "chat-tools-owner");
    const tenant = (await repo.getTenant(tenantId))!;
    const session = { userId: "chat-tools-owner", sessionId: "session-owner", tenant };
    const values = new Map<string, unknown>();
    let tail: Promise<unknown> = Promise.resolve();
    const storage = {
      get: async (key: string) => structuredClone(values.get(key)),
      put: async (key: string, value: unknown) => {
        values.set(key, structuredClone(value));
      },
      list: async ({ prefix }: { prefix: string }) =>
        new Map([...values].filter(([key]) => key.startsWith(prefix))),
      delete: async (keys: string[]) => {
        for (const key of keys) values.delete(key);
      },
      transaction: (fn: (tx: unknown) => Promise<unknown>) => {
        const result = tail.then(() => fn(storage));
        tail = result.catch(() => {});
        return result;
      },
    } as unknown as DurableObjectStorage;
    const approvals = new GoogleApprovals(storage);
    let active = true;
    const authorize = async () => {
      if (!active) throw new Error("Session revoked");
    };
    await repo.saveToolGrants(tenantId, connectionId, [
      {
        service: driveTool
          ? "drive"
          : slidesTool
            ? "slides"
            : analyticsTool
              ? "analytics"
              : docTool
                ? "docs"
                : scriptTool
                  ? "appscript"
                  : "tasks",
        toolName:
          driveTool ??
          slidesTool ??
          analyticsTool ??
          docTool ??
          scriptTool ??
          taskTool ??
          "tasks_lists_create",
        enabled: true,
        allowDestructive: driveTool
          ? false
          : slidesTool
            ? slidesTool === "slides_delete_slide"
            : analyticsTool
              ? analyticsTool === "analytics_retention_update"
              : docTool
                ? docTool !== "docs_find_range"
                : taskTool
                  ? taskTool === "tasks_lists_delete"
                  : Boolean(scriptTool),
        allowBillable: false,
      },
    ]);
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));
    const encrypted = await cipher.encrypt(tenantId, connectionId, {
      access_token: ACCESS_TOKEN,
      refresh_token: REFRESH_TOKEN,
      token_type: "Bearer",
      expiry: new Date(Date.now() + 3600000).toISOString(),
      granted_scopes: driveTool
        ? ["https://www.googleapis.com/auth/drive.file"]
        : slidesTool
          ? ["https://www.googleapis.com/auth/presentations"]
          : analyticsTool
            ? ["https://www.googleapis.com/auth/analytics.edit"]
            : docTool
              ? ["https://www.googleapis.com/auth/documents"]
              : scriptTool
                ? [
                    "https://www.googleapis.com/auth/userinfo.email",
                    "https://www.googleapis.com/auth/script.projects",
                    "https://www.googleapis.com/auth/script.deployments",
                  ]
                : [
                    "https://www.googleapis.com/auth/tasks",
                    "https://www.googleapis.com/auth/analytics.readonly",
                  ],
    });
    await repo.upsertCredential({
      tenantId,
      connectionId,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      keyVersion: Number(encrypted.keyVersion),
    });
    if (scriptTool === "appscript_bound_create")
      await repo.upsertResourceGrant(
        tenantId,
        connectionId,
        "appscript",
        "parent-1",
        "file",
        "Parent",
        true,
        "{}",
      );
    if (docTool)
      await repo.upsertResourceGrant(
        tenantId,
        connectionId,
        "docs",
        "selected-doc",
        "file",
        "Selected doc",
        true,
        "{}",
      );
    if (analyticsTool)
      await repo.upsertResourceGrant(
        tenantId,
        connectionId,
        "analytics",
        "properties/123",
        "property",
        "Property",
        true,
        "{}",
      );
    if (slidesTool)
      await repo.upsertResourceGrant(
        tenantId,
        connectionId,
        "slides",
        "selected-presentation",
        "file",
        "Selected presentation",
        true,
        "{}",
      );
    if (driveTool)
      await repo.upsertResourceGrant(
        tenantId,
        connectionId,
        "drive",
        "selected-drive",
        "file",
        "Selected Drive file",
        true,
        "{}",
      );
    const tools = await googleTools(env, repo, session, approvals, authorize);
    const run = async (name: string, input: Record<string, unknown>, id = "call-1") =>
      tools[name]!.execute!(input, {
        toolCallId: id,
        messages: [],
        abortSignal: new AbortController().signal,
        context: undefined,
      });
    return {
      repo,
      tenantId,
      connectionId,
      session,
      approvals,
      values,
      tools,
      run,
      requests,
      revoke: () => {
        active = false;
      },
    };
  }

  it.each(["drive_permissions", "drive_audit_sharing", "drive_audit_user"])(
    "Drive permission chat read %s needs no approval and fresh file authority",
    async (name) => {
      const f = await chatFixture(undefined, undefined, undefined, undefined, undefined, name);
      const args = {
        file_id: "selected-drive",
        ...(name === "drive_audit_user" ? { user: "guest@outside.test" } : {}),
        connectionId: f.connectionId,
      };
      expect(f.tools).toHaveProperty(name);
      expect(await f.run(name, args)).toHaveProperty("structuredContent");
      expect(f.requests).toHaveLength(1);
      expect(f.requests[0]!.nativeTool!.allowWrite).toBe(false);
      expect(f.requests[0]!.resourceId).toBe("selected-drive");
      expect(f.requests[0]!.tenantId).toBe(f.tenantId);
      expect(f.values.size).toBe(0);
      await f.repo.upsertResourceGrant(
        f.tenantId,
        f.connectionId,
        "drive",
        "selected-drive",
        "file",
        "Selected Drive file",
        false,
        "{}",
      );
      await expect(f.run(name, args)).resolves.toMatchObject({ isError: true });
      expect(f.requests).toHaveLength(1);
      expect(f.values.size).toBe(0);
    },
  );

  it("lists only enabled account tools/resources and executes real shared-MCP reads", async () => {
    const f = await chatFixture();
    expect(f.tools).toHaveProperty("analytics_properties_get");
    expect(f.tools).not.toHaveProperty("gmail_send");
    const other = await f.repo.createConnection(
      f.tenantId,
      "second-google",
      "second@example.test",
      "Second account",
      "[]",
    );
    await f.repo.saveToolGrants(f.tenantId, other.id, [
      {
        service: "analytics",
        toolName: "analytics_properties_get",
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);
    // A tool-grant alone on B cannot borrow A's selected resource availability.
    const access = (await f.run("google_access", {})) as { accounts: { connectionId: string }[] };
    expect(access.accounts.map((a) => a.connectionId)).toEqual([f.connectionId]);
    const read = await f.run("analytics_properties_get", {
      property: "properties/123",
      connectionId: f.connectionId,
    });
    expect(read).toHaveProperty("structuredContent");
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]!.tenantId).toBe(f.tenantId);
    expect(JSON.stringify(read)).not.toContain(ACCESS_TOKEN);
  });

  it.each([
    {
      name: "appscript_run",
      args: { deployment_id: "deployment-1", function: "sum", params_json: "[1,2]" },
    },
    { name: "appscript_create", args: { title: "Script" } },
    { name: "appscript_bound_create", args: { title: "Bound", parent_id: "parent-1" } },
    {
      name: "appscript_push",
      args: {
        script_id: "script-1",
        files_json: JSON.stringify([{ name: "appsscript", type: "JSON", source: "{}" }]),
      },
    },
    { name: "appscript_version_create", args: { script_id: "script-1", description: "release" } },
    { name: "appscript_deployment_create", args: { script_id: "script-1", version_number: 7 } },
    {
      name: "appscript_deployment_delete",
      args: { script_id: "script-1", deployment_id: "deployment-1" },
    },
    {
      name: "appscript_deployment_update",
      args: { script_id: "script-1", deployment_id: "deployment-1", version_number: 2 },
    },
    {
      name: "appscript_deployment_update",
      args: {
        script_id: "script-1",
        deployment_id: "deployment-1",
        version_number: 2,
        description: "",
      },
    },
  ])("Apps Script chat $name requires exact one-use approval", async ({ name, args }) => {
    const f = await chatFixture(name);
    const input = { ...args, connectionId: f.connectionId };
    expect(f.tools).toHaveProperty(name);
    await expect(f.run(name, input)).rejects.toThrow("fresh approval");
    expect(f.requests).toHaveLength(0);
    await f.approvals.request("call-1", name, input, f.session);
    expect(
      await f.approvals.respond("call-1", true, { ...f.session, userId: "foreign-user" }),
    ).toBe(false);
    expect(await f.approvals.respond("call-1", true, f.session)).toBe(true);
    await expect(f.run(name, { ...input, connectionId: "foreign-connection" })).rejects.toThrow(
      "fresh approval",
    );
    const result = await f.run(name, input);
    expect(result).toHaveProperty("structuredContent");
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]!.nativeTool).toMatchObject({ name, allowWrite: true, arguments: args });
    await expect(f.run(name, input)).rejects.toThrow("fresh approval");
    expect(f.requests).toHaveLength(1);
  });

  it("Docs range search is available in chat without write authority or approval", async () => {
    const f = await chatFixture(undefined, "docs_find_range");
    const result = await f.run("docs_find_range", {
      document_id: "selected-doc",
      text: "needle",
      connectionId: f.connectionId,
    });
    expect(result).toHaveProperty("structuredContent");
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]!.nativeTool!.allowWrite).toBe(false);
    expect(f.values.size).toBe(0);
  });

  it.each([
    { name: "docs_format", args: { document_id: "selected-doc", bold: false } },
    { name: "docs_page_layout", args: { document_id: "selected-doc", margin_left: "0" } },
    { name: "docs_section_columns", args: { document_id: "selected-doc", count: 2, index: 1 } },
    { name: "docs_insert", args: { document_id: "selected-doc", text: "Hi", index: 1 } },
    { name: "docs_delete", args: { document_id: "selected-doc", start: 1, end: 3 } },
    { name: "docs_clear", args: { document_id: "selected-doc" } },
    {
      name: "docs_find_replace",
      args: { document_id: "selected-doc", find: "a", replacement: "aa" },
    },
    {
      name: "docs_find_replace",
      args: { document_id: "selected-doc", find: "a", replacement: "" },
    },

    {
      name: "docs_named_range_create",
      args: { document_id: "selected-doc", name: "Named", start: 1, end: 3 },
    },
    {
      name: "docs_named_range_delete",
      args: { document_id: "selected-doc", name_or_id: "range-1" },
    },
    {
      name: "docs_named_range_replace",
      args: { document_id: "selected-doc", name_or_id: "range-1", text: "replacement" },
    },
    {
      name: "docs_named_range_replace",
      args: { document_id: "selected-doc", name_or_id: "range-1", text: "" },
    },
  ])(
    "Docs named edit $name retains exact one-use approval and fresh grants",
    async ({ name, args }) => {
      const f = await chatFixture(undefined, name);
      const input = { ...args, connectionId: f.connectionId };
      await expect(f.run(name, input)).rejects.toThrow("fresh approval");
      expect(f.requests).toHaveLength(0);
      await f.approvals.request("call-1", name, input, f.session);
      expect(
        await f.approvals.respond("call-1", true, { ...f.session, userId: "foreign-user" }),
      ).toBe(false);
      expect(await f.approvals.respond("call-1", true, f.session)).toBe(true);
      await expect(f.run(name, { ...input, document_id: "foreign-doc" })).rejects.toThrow(
        "fresh approval",
      );
      expect(await f.run(name, input)).toHaveProperty("structuredContent");
      expect(f.requests).toHaveLength(1);
      expect(f.requests[0]!.nativeTool).toMatchObject({ name, allowWrite: true, arguments: args });
      await expect(f.run(name, input)).rejects.toThrow("fresh approval");
      await f.approvals.request("call-2", name, input, f.session);
      await f.approvals.respond("call-2", true, f.session);
      await f.repo.upsertResourceGrant(
        f.tenantId,
        f.connectionId,
        "docs",
        "selected-doc",
        "file",
        "Selected doc",
        false,
        "{}",
      );
      expect(await f.run(name, input, "call-2")).toHaveProperty("isError", true);
      expect(f.requests).toHaveLength(1);
      await f.repo.upsertResourceGrant(
        f.tenantId,
        f.connectionId,
        "docs",
        "selected-doc",
        "file",
        "Selected doc",
        true,
        "{}",
      );
      await expect(f.run(name, input, "call-2")).rejects.toThrow("fresh approval");
      expect(f.requests).toHaveLength(1);
    },
  );

  it("GA4 retention read in chat needs no write approval", async () => {
    const f = await chatFixture(undefined, undefined, "analytics_retention_get");
    expect(
      await f.run("analytics_retention_get", {
        property: "properties/123",
        connectionId: f.connectionId,
      }),
    ).toHaveProperty("structuredContent");
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]!.nativeTool!.allowWrite).toBe(false);
    expect(f.values.size).toBe(0);
  });
  it("GA4 metadata read in chat needs no write approval and a fresh grant", async () => {
    const f = await chatFixture(undefined, undefined, "analytics_metadata_get");
    expect(
      await f.run("analytics_metadata_get", {
        property: "properties/123",
        connectionId: f.connectionId,
      }),
    ).toHaveProperty("structuredContent");
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]!.nativeTool!.allowWrite).toBe(false);
    await f.repo.upsertResourceGrant(
      f.tenantId,
      f.connectionId,
      "analytics",
      "properties/123",
      "property",
      "Property",
      false,
      "{}",
    );
    await expect(
      f.run("analytics_metadata_get", {
        property: "properties/123",
        connectionId: f.connectionId,
      }),
    ).resolves.toMatchObject({
      isError: true,
      message: "Google action unavailable or denied. Check Google settings before retrying.",
    });
    expect(f.requests).toHaveLength(1);
    expect(f.values.size).toBe(0);
  });
  it("GA4 retention changes require exact one-use approval and fresh property grants", async () => {
    const name = "analytics_retention_update";
    const f = await chatFixture(undefined, undefined, name);
    const input = {
      property: "properties/123",
      reset_user_data_on_new_activity: false,
      connectionId: f.connectionId,
    };
    await expect(f.run(name, input)).rejects.toThrow("fresh approval");
    await f.approvals.request("call-1", name, input, f.session);
    expect(
      await f.approvals.respond("call-1", true, { ...f.session, userId: "foreign-user" }),
    ).toBe(false);
    expect(await f.approvals.respond("call-1", true, f.session)).toBe(true);
    await expect(f.run(name, { ...input, property: "properties/456" })).rejects.toThrow(
      "fresh approval",
    );
    await expect(f.run(name, { ...input, reset_user_data_on_new_activity: true })).rejects.toThrow(
      "fresh approval",
    );
    expect(await f.run(name, input)).toHaveProperty("structuredContent");
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]!.nativeTool).toMatchObject({
      name,
      allowWrite: true,
      allowDestructive: true,
      arguments: { property: "properties/123", reset_user_data_on_new_activity: false },
    });
    await expect(f.run(name, input)).rejects.toThrow("fresh approval");
    await f.approvals.request("call-2", name, input, f.session);
    await f.approvals.respond("call-2", true, f.session);
    await f.repo.upsertResourceGrant(
      f.tenantId,
      f.connectionId,
      "analytics",
      "properties/123",
      "property",
      "Property",
      false,
      "{}",
    );
    expect(await f.run(name, input, "call-2")).toHaveProperty("isError", true);
    expect(f.requests).toHaveLength(1);
  });

  it("Task-list metadata in chat is read-only and needs no approval", async () => {
    const f = await chatFixture(undefined, undefined, undefined, "tasks_lists_get");
    expect(
      await f.run("tasks_lists_get", {
        tasklist_id: "list-source-1234567890",
        connectionId: f.connectionId,
      }),
    ).toHaveProperty("structuredContent");
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]!.nativeTool!.allowWrite).toBe(false);
    expect(f.values.size).toBe(0);
  });
  it.each([
    {
      name: "slides_new_slide",
      args: { presentation_id: "selected-presentation", layout: "TITLE_AND_BODY" },
    },
    {
      name: "slides_duplicate_slide",
      args: { presentation_id: "selected-presentation", slide_id: "slide-1" },
    },
    {
      name: "slides_move_slide",
      args: { presentation_id: "selected-presentation", slide_id: "slide-1", to_index: 1 },
    },
    {
      name: "slides_delete_slide",
      args: { presentation_id: "selected-presentation", slide_id: "slide-1" },
    },
  ])(
    "Slides lifecycle chat $name requires one-use exact-argument approval",
    async ({ name, args }) => {
      const f = await chatFixture(undefined, undefined, undefined, undefined, name);
      const input = { ...args, connectionId: f.connectionId };
      await expect(f.run(name, input)).rejects.toThrow("fresh approval");
      await f.approvals.request("call-1", name, input, f.session);
      expect(
        await f.approvals.respond("call-1", true, { ...f.session, userId: "foreign-user" }),
      ).toBe(false);
      expect(await f.approvals.respond("call-1", true, f.session)).toBe(true);
      await expect(
        f.run(name, { ...input, presentation_id: "presentation-foreign-1" }),
      ).rejects.toThrow("fresh approval");
      if (name === "slides_move_slide")
        await expect(f.run(name, { ...input, to_index: 2 })).rejects.toThrow("fresh approval");
      if (name === "slides_new_slide")
        await expect(f.run(name, { ...input, layout: "TITLE_ONLY" })).rejects.toThrow(
          "fresh approval",
        );
      expect(await f.run(name, input)).toHaveProperty("structuredContent");
      expect(f.requests).toHaveLength(1);
      expect(f.requests[0]!.nativeTool).toMatchObject({
        name,
        allowWrite: true,
        allowDestructive: name === "slides_delete_slide",
        arguments: args,
      });
      await expect(f.run(name, input)).rejects.toThrow("fresh approval");
      await f.approvals.request("call-2", name, input, f.session);
      await f.approvals.respond("call-2", true, f.session);
      await f.repo.saveToolGrants(f.tenantId, f.connectionId, [
        {
          service: "slides",
          toolName: name,
          enabled: false,
          allowDestructive: false,
          allowBillable: false,
        },
      ]);
      expect(await f.run(name, input, "call-2")).toHaveProperty("isError", true);
      expect(f.requests).toHaveLength(1);
    },
  );
  it.each([
    {
      name: "tasks_lists_rename",
      args: { tasklist_id: "list-source-1234567890", title: "Renamed" },
    },
    { name: "tasks_lists_delete", args: { tasklist_id: "list-source-1234567890" } },
    {
      name: "tasks_move",
      args: {
        tasklist_id: "list-source-1234567890",
        task_id: "task-1",
        parent: "parent-1",
        previous: "previous-1",
        destination_tasklist_id: "list-dest-1234567890",
      },
    },
  ])(
    "Tasks lifecycle chat $name requires one-use exact-argument approval",
    async ({ name, args }) => {
      const f = await chatFixture(undefined, undefined, undefined, name);
      const input = { ...args, connectionId: f.connectionId };
      await expect(f.run(name, input)).rejects.toThrow("fresh approval");
      await f.approvals.request("call-1", name, input, f.session);
      expect(
        await f.approvals.respond("call-1", true, { ...f.session, userId: "foreign-user" }),
      ).toBe(false);
      expect(await f.approvals.respond("call-1", true, f.session)).toBe(true);
      await expect(
        f.run(name, { ...input, tasklist_id: "foreign-list-1234567890" }),
      ).rejects.toThrow("fresh approval");
      if (name === "tasks_move")
        await expect(
          f.run(name, { ...input, destination_tasklist_id: "foreign-list-1234567890" }),
        ).rejects.toThrow("fresh approval");
      expect(await f.run(name, input)).toHaveProperty("structuredContent");
      expect(f.requests).toHaveLength(1);
      expect(f.requests[0]!.nativeTool).toMatchObject({
        name,
        allowWrite: true,
        allowDestructive: name === "tasks_lists_delete",
        arguments: args,
      });
      await expect(f.run(name, input)).rejects.toThrow("fresh approval");
      await f.approvals.request("call-2", name, input, f.session);
      await f.approvals.respond("call-2", true, f.session);
      await f.repo.saveToolGrants(f.tenantId, f.connectionId, [
        {
          service: "tasks",
          toolName: name,
          enabled: false,
          allowDestructive: false,
          allowBillable: false,
        },
      ]);
      expect(await f.run(name, input, "call-2")).toHaveProperty("isError", true);
      expect(f.requests).toHaveLength(1);
    },
  );

  it("requires exact one-use approval, rejects changed arguments and concurrent replay", async () => {
    const f = await chatFixture();
    const input = { title: "Approved test list", connectionId: f.connectionId };
    await expect(f.run("tasks_lists_create", input)).rejects.toThrow("fresh approval");
    expect(await f.approvals.respond("forged", true, f.session)).toBe(false);
    await f.approvals.request("call-1", "tasks_lists_create", input, f.session);
    expect(await f.approvals.respond("call-1", true, { ...f.session, userId: "other-user" })).toBe(
      false,
    );
    expect(await f.approvals.respond("call-1", true, f.session)).toBe(true);
    expect(await f.approvals.respond("call-1", true, f.session)).toBe(true);
    expect(await f.approvals.respond("call-1", false, f.session)).toBe(false);
    await expect(
      f.run("tasks_lists_create", { ...input, title: "Changed by model" }),
    ).rejects.toThrow("fresh approval");
    const outcomes = await Promise.allSettled([
      f.run("tasks_lists_create", input),
      f.run("tasks_lists_create", input),
    ]);
    expect(outcomes.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]!.nativeTool).toMatchObject({
      name: "tasks_lists_create",
      allowWrite: true,
      arguments: { title: input.title },
    });
    expect(await f.approvals.respond("call-1", true, f.session)).toBe(false);
  });

  it("rechecks tool/resource permissions after approval and rejects foreign accounts", async () => {
    const f = await chatFixture();
    const input = { title: "Never create", connectionId: f.connectionId };
    await f.approvals.request("call-1", "tasks_lists_create", input, f.session);
    await f.approvals.respond("call-1", true, f.session);
    await f.repo.saveToolGrants(f.tenantId, f.connectionId, [
      {
        service: "tasks",
        toolName: "tasks_lists_create",
        enabled: false,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);
    expect(await f.run("tasks_lists_create", input)).toHaveProperty("isError", true);
    expect(
      await f.run("analytics_properties_get", {
        property: "properties/123",
        connectionId: "foreign-account",
      }),
    ).toHaveProperty("isError", true);
    await f.repo.upsertResourceGrant(
      f.tenantId,
      f.connectionId,
      "analytics",
      "properties/123",
      "property",
      "Property",
      false,
      "{}",
    );
    expect(
      await f.run("analytics_properties_get", {
        property: "properties/123",
        connectionId: f.connectionId,
      }),
    ).toHaveProperty("isError", true);
    expect(f.requests).toHaveLength(0);
  });

  it("rejects denied, expired and revoked-session approvals without a Google call", async () => {
    const f = await chatFixture();
    const input = { title: "Never create", connectionId: f.connectionId };
    await f.approvals.request("denied", "tasks_lists_create", input, f.session);
    await f.approvals.respond("denied", false, f.session);
    await expect(f.run("tasks_lists_create", input, "denied")).rejects.toThrow("fresh approval");
    await f.approvals.request("expired", "tasks_lists_create", input, f.session);
    const record = f.values.get("google-approval:expired") as { expiresAt: number };
    record.expiresAt = Date.now() - 1;
    f.values.set("google-approval:expired", record);
    expect(await f.approvals.respond("expired", true, f.session)).toBe(false);
    expect(await f.approvals.request("expired", "tasks_lists_create", input, f.session)).toBe(
      "denied",
    );
    await expect(f.run("tasks_lists_create", input, "expired")).rejects.toThrow("fresh approval");
    await f.approvals.request("revoked", "tasks_lists_create", input, f.session);
    await f.approvals.respond("revoked", true, f.session);
    f.revoke();
    await expect(f.run("tasks_lists_create", input, "revoked")).rejects.toThrow("Session revoked");
    expect(f.requests).toHaveLength(0);
  });

  async function launchChatFixture(
    service: string,
    tool: string,
    scope: string,
    resource?: { service: string; resourceId: string; resourceType: string },
  ) {
    const { googleTools, GoogleApprovals } = await import("./chat/tools.js");
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          return { status: "ok", result: { name: "properties/999", added: true, verified: true } };
        },
      },
    });
    const { repo, tenantId, connectionId } = await createToolFixture(env, `launch-owner-${tool}`);
    const tenant = (await repo.getTenant(tenantId))!;
    const session = {
      userId: `launch-owner-${tool}`,
      sessionId: "session-launch",
      tenant,
    };
    const values = new Map<string, unknown>();
    let tail: Promise<unknown> = Promise.resolve();
    const storage = {
      get: async (key: string) => structuredClone(values.get(key)),
      put: async (key: string, value: unknown) => {
        values.set(key, structuredClone(value));
      },
      list: async ({ prefix }: { prefix: string }) =>
        new Map([...values].filter(([key]) => key.startsWith(prefix))),
      delete: async (keys: string[]) => {
        for (const key of keys) values.delete(key);
      },
      transaction: (fn: (tx: unknown) => Promise<unknown>) => {
        const result = tail.then(() => fn(storage));
        tail = result.catch(() => {});
        return result;
      },
    } as unknown as DurableObjectStorage;
    const approvals = new GoogleApprovals(storage);
    await repo.saveToolGrants(tenantId, connectionId, [
      { service, toolName: tool, enabled: true, allowDestructive: false, allowBillable: false },
    ]);
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));
    const encrypted = await cipher.encrypt(tenantId, connectionId, {
      access_token: ACCESS_TOKEN,
      refresh_token: REFRESH_TOKEN,
      token_type: "Bearer",
      expiry: new Date(Date.now() + 3_600_000).toISOString(),
      granted_scopes: [`https://www.googleapis.com/auth/${scope}`],
    });
    await repo.upsertCredential({
      tenantId,
      connectionId,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      keyVersion: Number(encrypted.keyVersion),
    });
    if (resource) {
      await repo.upsertResourceGrant(
        tenantId,
        connectionId,
        resource.service,
        resource.resourceId,
        resource.resourceType,
        "Selected resource",
        true,
        "{}",
      );
    }
    const tools = await googleTools(env, repo, session, approvals, async () => {});
    const run = async (name: string, input: Record<string, unknown>, id = "call-1") =>
      tools[name]!.execute!(input, {
        toolCallId: id,
        messages: [],
        abortSignal: new AbortController().signal,
        context: undefined,
      });
    return { env, repo, tenantId, connectionId, session, approvals, values, tools, run, requests };
  }

  it("GA4 property creation requires account grants and exact one-use approval", async () => {
    const name = "analytics_properties_create";
    const f = await launchChatFixture("analytics", name, "analytics.edit", {
      service: "analytics",
      resourceId: "accounts/999",
      resourceType: "account",
    });
    expect(f.tools).toHaveProperty(name);
    const input = {
      account: "accounts/999",
      display_name: "Paid Media Decoded",
      time_zone: "Europe/London",
      currency: "GBP",
      connectionId: f.connectionId,
    };
    await expect(f.run(name, input)).rejects.toThrow("fresh approval");
    expect(f.requests).toHaveLength(0);
    await f.approvals.request("call-1", name, input, f.session);
    expect(await f.approvals.respond("call-1", true, f.session)).toBe(true);
    await expect(f.run(name, { ...input, display_name: "Paid Media Decoded UK" })).rejects.toThrow(
      "fresh approval",
    );
    await expect(f.run(name, { ...input, account: "accounts/111" })).rejects.toThrow(
      "fresh approval",
    );
    expect(await f.run(name, input)).toHaveProperty("structuredContent");
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]).toMatchObject({
      service: "analytics",
      resourceType: "account",
      resourceId: "accounts/999",
    });
    expect(f.requests[0]!.nativeTool).toMatchObject({
      name,
      allowWrite: true,
      arguments: {
        account: "accounts/999",
        display_name: "Paid Media Decoded",
        time_zone: "Europe/London",
        currency: "GBP",
      },
    });
    await expect(f.run(name, input)).rejects.toThrow("fresh approval");
    expect(f.requests).toHaveLength(1);
  });

  it("Search Console site add is account-level and requires exact one-use approval", async () => {
    const name = "searchconsole_sites_add";
    const f = await launchChatFixture("searchconsole", name, "webmasters");
    const input = { site_url: "sc-domain:example.com", connectionId: f.connectionId };
    await expect(f.run(name, input)).rejects.toThrow("fresh approval");
    await f.approvals.request("call-1", name, input, f.session);
    await f.approvals.respond("call-1", true, f.session);
    await expect(f.run(name, { ...input, site_url: "sc-domain:other.com" })).rejects.toThrow(
      "fresh approval",
    );
    expect(await f.run(name, input)).toHaveProperty("structuredContent");
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]).toMatchObject({ service: "searchconsole", resourceType: "" });
    expect(f.requests[0]!.nativeTool).toMatchObject({
      name,
      allowWrite: true,
      arguments: { site_url: "sc-domain:example.com" },
    });
    const tokenName = "searchconsole_verification_token";
    const token = await launchChatFixture(
      "searchconsole",
      tokenName,
      "siteverification.verify_only",
    );
    expect(token.tools).toHaveProperty(tokenName);
    const tokenInput = { domain: "example.com", connectionId: token.connectionId };
    await expect(token.run(tokenName, tokenInput)).rejects.toThrow("fresh approval");
    await token.approvals.request("call-1", tokenName, tokenInput, token.session);
    await token.approvals.respond("call-1", true, token.session);
    expect(await token.run(tokenName, tokenInput)).toHaveProperty("structuredContent");
    expect(token.requests[0]!.nativeTool).toMatchObject({ name: tokenName, allowWrite: true });
  });

  it("issues MCP URL elicitation for Search Console site add and executes only after a browser approval", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const fixture = await createToolFixture(env, "user_site_add");
    await fixture.repo.saveToolGrants(fixture.tenantId, fixture.connectionId, [
      {
        service: "searchconsole",
        toolName: "searchconsole_sites_add",
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);
    const token = await tokenFor("user_site_add");
    const list = await rpcJson(await rpc(env, "tools/list", undefined, { token }));
    expect(list.result.tools.map((tool: { name: string }) => tool.name)).toContain(
      "searchconsole_sites_add",
    );
    const call = (id: string, siteUrl = "sc-domain:example.com") =>
      rpc(
        env,
        "tools/call",
        {
          name: "searchconsole_sites_add",
          arguments: { site_url: siteUrl, connectionId: fixture.connectionId },
        },
        { token, id },
      );

    const pending = await rpcJson(await call("req-1"));
    expect(pending.error.code).toBe(-32042);
    const elicitation = pending.error.data.elicitations[0];
    expect(elicitation.mode).toBe("url");
    expect(new URL(elicitation.url).origin).toBe(ORIGIN);
    expect(mock.requests).toHaveLength(0);

    // Retrying before approval returns the same prompt, never execution.
    const stillPending = await rpcJson(await call("req-2"));
    expect(stillPending.error.code).toBe(-32042);
    expect(stillPending.error.data.elicitations[0].url).toBe(elicitation.url);
    expect(mock.requests).toHaveLength(0);

    // The MCP bearer token can request but never confirm its own approval.
    const selfConfirm = await worker.fetch(
      new Request(elicitation.url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${await tokenFor("user_site_add")}`,
          Origin: ORIGIN,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "decision=approve",
      }),
      env,
    );
    expect(selfConfirm.status).toBe(403);
    const afterSelfConfirm = await rpcJson(await call("req-3"));
    expect(afterSelfConfirm.error.code).toBe(-32042);
    expect(mock.requests).toHaveLength(0);

    // The signed-in owner approves on the first-party page with a same-origin
    // form POST; only then can the identical retry consume and execute once.
    const cookieToken = await signTestToken(
      { sub: "user_site_add", azp: ORIGIN, iss: CLERK_ISSUER },
      keys.privateJwk,
    );
    const page = await worker.fetch(
      buildCookieRequest(`${ORIGIN}/approvals/${elicitation.elicitationId}`, cookieToken),
      env,
    );
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Add a Search Console site");
    const decision = await worker.fetch(
      new Request(`${ORIGIN}/approvals/${elicitation.elicitationId}`, {
        method: "POST",
        headers: {
          Cookie: `__session=${cookieToken}; __client_uat=1; __clerk_db_jwt=test_dev_browser`,
          Origin: ORIGIN,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "decision=approve",
      }),
      env,
    );
    expect(decision.status).toBe(303);

    const executed = await rpcJson(await call("req-4"));
    expect(executed.result).toBeTruthy();
    expect(mock.requests).toHaveLength(1);
    expect(mock.requests[0]).toMatchObject({ service: "searchconsole", resourceType: "" });
    expect(mock.requests[0]!.nativeTool).toMatchObject({
      name: "searchconsole_sites_add",
      allowWrite: true,
      arguments: { site_url: "sc-domain:example.com" },
    });

    // One-use replay: the approved action cannot run a second time.
    const replay = await rpcJson(await call("req-5"));
    expect(replay.error.data.reason).toBe("approval_consumed");
    expect(mock.requests).toHaveLength(1);

    // A grant removed after approval is rechecked before consume/execute.
    const second = await rpcJson(await call("req-6", "sc-domain:second.example"));
    expect(second.error.code).toBe(-32042);
    const secondId = second.error.data.elicitations[0].elicitationId;
    const secondDecision = await worker.fetch(
      new Request(`${ORIGIN}/approvals/${secondId}`, {
        method: "POST",
        headers: {
          Cookie: `__session=${cookieToken}; __client_uat=1; __clerk_db_jwt=test_dev_browser`,
          Origin: ORIGIN,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "decision=approve",
      }),
      env,
    );
    expect(secondDecision.status).toBe(303);
    await fixture.repo.saveToolGrants(fixture.tenantId, fixture.connectionId, [
      {
        service: "searchconsole",
        toolName: "searchconsole_sites_add",
        enabled: false,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);
    const removedGrant = await rpcJson(await call("req-7", "sc-domain:second.example"));
    expect(removedGrant.error.data.detail).toBe("grant_denied");
    expect(mock.requests).toHaveLength(1);
  });

  it.each([
    "searchconsole_verification_token",
    "searchconsole_verification_verify",
    "analytics_properties_create",
  ])("keeps %s behind Chat approval even with external MCP grants", async (name) => {
    const analytics = name === "analytics_properties_create";
    const service = analytics ? "analytics" : "searchconsole";
    const scope = analytics
      ? "analytics.edit"
      : name === "searchconsole_sites_add"
        ? "webmasters"
        : "siteverification.verify_only";
    const f = await launchChatFixture(
      service,
      name,
      scope,
      analytics ? { service, resourceId: "accounts/999", resourceType: "account" } : undefined,
    );
    const token = await tokenFor(f.session.userId);
    const list = await rpcJson(await rpc(f.env, "tools/list", {}, { token }));
    expect(list.result.tools).not.toContainEqual(expect.objectContaining({ name }));
    const input = {
      ...(analytics
        ? {
            account: "accounts/999",
            display_name: "Paid Media Decoded",
            time_zone: "Europe/London",
            currency: "GBP",
          }
        : name === "searchconsole_sites_add"
          ? { site_url: "sc-domain:example.com" }
          : { domain: "example.com" }),
      connectionId: f.connectionId,
    };
    const call = { name, arguments: input };
    const assertDenied = async (params: Record<string, unknown>) => {
      const result = await rpcJson(await rpc(f.env, "tools/call", params, { token }));
      expect(result.error.data.detail).toBe("approval_required_in_chat");
    };
    await assertDenied(call);
    await f.approvals.request("call-1", name, input, f.session);
    await f.approvals.respond("call-1", true, f.session);
    await assertDenied({ ...call, approvalId: "call-1" });
    expect(f.requests).toHaveLength(0);
    expect(await f.run(name, input)).toHaveProperty("structuredContent");
    await assertDenied({ ...call, approvalId: "call-1" });
    expect(f.requests).toHaveLength(1);
  });

  it("existing GA4 data-stream create stays in the chat launch surface with approval", async () => {
    const name = "analytics_datastreams_create";
    const f = await launchChatFixture("analytics", name, "analytics.edit", {
      service: "analytics",
      resourceId: "properties/999",
      resourceType: "property",
    });
    expect(f.tools).toHaveProperty(name);
    const input = {
      property: "properties/999",
      body_json: JSON.stringify({
        displayName: "Paid Media Decoded web",
        type: "WEB_DATA_STREAM",
        webStreamData: { defaultUri: "https://paidmediadecoded.com" },
      }),
      connectionId: f.connectionId,
    };
    await expect(f.run(name, input)).rejects.toThrow("fresh approval");
    await f.approvals.request("call-1", name, input, f.session);
    await f.approvals.respond("call-1", true, f.session);
    expect(await f.run(name, input)).toHaveProperty("structuredContent");
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]).toMatchObject({
      service: "analytics",
      resourceType: "property",
      resourceId: "properties/999",
    });
    expect(f.requests[0]!.nativeTool).toMatchObject({ name, allowWrite: true });
  });
});

it("blank spreadsheet creation never seeds file authority and remains tenant/account bound", async () => {
  const requests: ToolExecutionRequest[] = [];
  const env = await createEnv({
    __testToolRunner: {
      async execute(request) {
        requests.push(request);
        return { status: "ok", result: { spreadsheetId: "new-ungranted-sheet" } };
      },
    },
  });
  const owner = await createToolFixture(env, "blank-sheet-owner", true);
  const foreign = await createToolFixture(env, "blank-sheet-foreign", true);
  const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));
  const encrypted = await cipher.encrypt(owner.tenantId, owner.connectionId, {
    access_token: ACCESS_TOKEN,
    refresh_token: REFRESH_TOKEN,
    token_type: "Bearer",
    expiry: new Date(Date.now() + 3600000).toISOString(),
    granted_scopes: ["https://www.googleapis.com/auth/drive.file"],
  });
  await owner.repo.upsertCredential({
    tenantId: owner.tenantId,
    connectionId: owner.connectionId,
    ciphertext: encrypted.ciphertext,
    nonce: encrypted.nonce,
    keyVersion: Number(encrypted.keyVersion),
  });
  const token = await tokenFor("blank-sheet-owner");
  const params = {
    name: "sheets_create_blank",
    arguments: { title: "Blank fixture" },
    connectionId: owner.connectionId,
  };
  const denied = await rpcJson(await rpc(env, "tools/call", params, { token }));
  expect(denied.error.data.detail).toBe("grant_denied");
  expect(requests).toHaveLength(0);
  await owner.repo.saveToolGrants(
    owner.tenantId,
    owner.connectionId,
    ["sheets_create_blank", "sheets_metadata"].map((toolName) => ({
      service: "sheets",
      toolName,
      enabled: true,
      allowDestructive: false,
      allowBillable: false,
    })),
  );
  const grantsBefore = await owner.repo.listResourceGrants(owner.tenantId, owner.connectionId);
  const created = await rpcJson(await rpc(env, "tools/call", params, { token }));
  expect(created.result.structuredContent).toEqual({ spreadsheetId: "new-ungranted-sheet" });
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    connectionId: owner.connectionId,
    service: "sheets",
    resourceType: "",
    resourceId: "",
  });
  expect(await owner.repo.listResourceGrants(owner.tenantId, owner.connectionId)).toEqual(
    grantsBefore,
  );
  const read = await rpcJson(
    await rpc(
      env,
      "tools/call",
      {
        name: "sheets_metadata",
        arguments: { spreadsheet_id: "new-ungranted-sheet" },
        connectionId: owner.connectionId,
      },
      { token },
    ),
  );
  expect(read.error.data.detail).toBe("grant_denied");
  const guessed = await rpcJson(
    await rpc(env, "tools/call", { ...params, connectionId: foreign.connectionId }, { token }),
  );
  expect(guessed.error.data.detail).toBe("grant_denied");
  expect(requests).toHaveLength(1);
});

for (const entry of [
  { service: "docs", create: "docs_create_blank", read: "docs_get", selector: "document_id" },
  {
    service: "slides",
    create: "slides_create_blank",
    read: "slides_list_slides",
    selector: "presentation_id",
  },
  { service: "forms", create: "forms_create_blank", read: "forms_get", selector: "form_id" },
]) {
  it(`${entry.service} blank creation cannot seed file grants or cross a tenant`, async () => {
    const requests: ToolExecutionRequest[] = [];
    const createdId = `new-ungranted-${entry.service}`;
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          return { status: "ok", result: { id: createdId } };
        },
      },
    });
    const user = `${entry.service}-blank-owner`;
    const owner = await createToolFixture(env, user, true);
    const foreign = await createToolFixture(env, `${entry.service}-blank-foreign`, true);
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));
    const encrypted = await cipher.encrypt(owner.tenantId, owner.connectionId, {
      access_token: ACCESS_TOKEN,
      refresh_token: REFRESH_TOKEN,
      token_type: "Bearer",
      expiry: new Date(Date.now() + 3600000).toISOString(),
      granted_scopes: ["https://www.googleapis.com/auth/drive.file"],
    });
    await owner.repo.upsertCredential({
      tenantId: owner.tenantId,
      connectionId: owner.connectionId,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      keyVersion: Number(encrypted.keyVersion),
    });
    const token = await tokenFor(user);
    const params = {
      name: entry.create,
      arguments: { title: "Blank fixture" },
      connectionId: owner.connectionId,
    };
    const denied = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(denied.error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(0);
    await owner.repo.saveToolGrants(
      owner.tenantId,
      owner.connectionId,
      [entry.create, entry.read].map((toolName) => ({
        service: entry.service,
        toolName,
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      })),
    );
    const before = await owner.repo.listResourceGrants(owner.tenantId, owner.connectionId);
    const result = await rpcJson(await rpc(env, "tools/call", params, { token }));
    expect(result.result.structuredContent).toEqual({ id: createdId });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      connectionId: owner.connectionId,
      service: entry.service,
      resourceType: "",
      resourceId: "",
    });
    expect(await owner.repo.listResourceGrants(owner.tenantId, owner.connectionId)).toEqual(before);
    const read = await rpcJson(
      await rpc(
        env,
        "tools/call",
        {
          name: entry.read,
          arguments: { [entry.selector]: createdId },
          connectionId: owner.connectionId,
        },
        { token },
      ),
    );
    expect(read.error.data.detail).toBe("grant_denied");
    const guessed = await rpcJson(
      await rpc(env, "tools/call", { ...params, connectionId: foreign.connectionId }, { token }),
    );
    expect(guessed.error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(1);
  });
}

it("routes GA4 account inventory and gated property listing without granting returned properties", async () => {
  const requests: ToolExecutionRequest[] = [];
  const env = await createEnv({
    __testToolRunner: {
      async execute(request) {
        requests.push(request);
        if (request.nativeTool!.name === "analytics_accounts") {
          return {
            status: "ok",
            result: {
              accountSummaries: [
                { account: "accounts/111", propertySummaries: [{ property: "properties/777" }] },
              ],
            },
          };
        }
        return {
          status: "ok",
          result: { properties: [{ name: "properties/777", parent: "accounts/111" }] },
        };
      },
    },
  });
  const fixture = await createToolFixture(env, "analytics-inv-owner", true);
  const foreign = await createToolFixture(env, "analytics-inv-foreign", true);
  const token = await tokenFor("analytics-inv-owner");
  const accountsParams = {
    name: "analytics_accounts",
    arguments: {},
    connectionId: fixture.connectionId,
  };
  const propertiesParams = {
    name: "analytics_properties_list",
    arguments: { account: "accounts/111" },
    connectionId: fixture.connectionId,
  };

  const accountsDenied = await rpcJson(await rpc(env, "tools/call", accountsParams, { token }));
  expect(accountsDenied.error.data.detail).toBe("grant_denied");
  expect(requests).toHaveLength(0);

  await fixture.repo.saveToolGrants(fixture.tenantId, fixture.connectionId, [
    {
      service: "analytics",
      toolName: "analytics_accounts",
      enabled: true,
      allowDestructive: false,
      allowBillable: false,
    },
    {
      service: "analytics",
      toolName: "analytics_properties_list",
      enabled: true,
      allowDestructive: false,
      allowBillable: false,
    },
    {
      service: "analytics",
      toolName: "analytics_properties_get",
      enabled: true,
      allowDestructive: false,
      allowBillable: false,
    },
  ]);

  const accounts = await rpcJson(await rpc(env, "tools/call", accountsParams, { token }));
  expect(accounts.result.structuredContent).toEqual({
    accountSummaries: [
      { account: "accounts/111", propertySummaries: [{ property: "properties/777" }] },
    ],
  });
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    connectionId: fixture.connectionId,
    service: "analytics",
    resourceType: "",
    resourceId: "",
  });
  expect(requests[0]!.nativeTool!.name).toBe("analytics_accounts");
  expect(requests[0]!.nativeTool!.arguments).toEqual({});

  const propertiesDenied = await rpcJson(await rpc(env, "tools/call", propertiesParams, { token }));
  expect(propertiesDenied.error.data.detail).toBe("grant_denied");
  expect(requests).toHaveLength(1);

  await fixture.repo.upsertResourceGrant(
    fixture.tenantId,
    fixture.connectionId,
    "analytics",
    "accounts/111",
    "account",
    "Test account",
    true,
    "{}",
  );

  const properties = await rpcJson(await rpc(env, "tools/call", propertiesParams, { token }));
  expect(properties.result.structuredContent).toEqual({
    properties: [{ name: "properties/777", parent: "accounts/111" }],
  });
  expect(requests).toHaveLength(2);
  expect(requests[1]).toMatchObject({
    connectionId: fixture.connectionId,
    service: "analytics",
    resourceType: "account",
    resourceId: "accounts/111",
  });
  expect(requests[1]!.nativeTool!.name).toBe("analytics_properties_list");
  expect(requests[1]!.nativeTool!.arguments).toEqual({ account: "accounts/111" });

  const foreignAccount = await rpcJson(
    await rpc(
      env,
      "tools/call",
      { ...propertiesParams, arguments: { account: "accounts/222" } },
      { token },
    ),
  );
  expect(foreignAccount.error.data.detail).toBe("grant_denied");
  expect(requests).toHaveLength(2);

  const foreignConnection = await rpcJson(
    await rpc(
      env,
      "tools/call",
      { ...propertiesParams, connectionId: foreign.connectionId },
      { token },
    ),
  );
  expect(foreignConnection.error.data.detail).toBe("connection_not_found");
  expect(requests).toHaveLength(2);

  await fixture.repo.upsertResourceGrant(
    fixture.tenantId,
    fixture.connectionId,
    "analytics",
    "accounts/111",
    "account",
    "Test account",
    false,
    "{}",
  );
  const disabledResource = await rpcJson(await rpc(env, "tools/call", propertiesParams, { token }));
  expect(disabledResource.error.data.detail).toBe("grant_denied");
  expect(requests).toHaveLength(2);

  await fixture.repo.upsertResourceGrant(
    fixture.tenantId,
    fixture.connectionId,
    "analytics",
    "accounts/111",
    "account",
    "Test account",
    true,
    "{}",
  );
  const returnedProperty = await rpcJson(
    await rpc(
      env,
      "tools/call",
      {
        name: "analytics_properties_get",
        arguments: { property: "properties/777" },
        connectionId: fixture.connectionId,
      },
      { token },
    ),
  );
  expect(returnedProperty.error.data.detail).toBe("grant_denied");
  expect(requests).toHaveLength(2);
});

const docsReadToolNames = [
  "docs_header_list",
  "docs_footer_list",
  "docs_suggestions_list",
  "docs_info",
  "docs_list_tabs",
  "docs_structure",
  "docs_headings_list",
  "docs_paragraphs_list",
  "docs_tables_list",
  "docs_images_list",
  "docs_named_range_list",
  "docs_find_range",
];

it.each(docsReadToolNames)(
  "docs tool %s enforces per-file grants and tenant scoping",
  async (toolName) => {
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          return { status: "ok", result: { documentId: "selected-doc" } };
        },
      },
    });
    const repo = new HostedRepository(env.DB as unknown as Database);
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));

    // Owner tenant/connection (no file grant yet).
    const tenant = await repo.bootstrapTenant("user_docs_files");
    const connection = await repo.createConnection(
      tenant.id,
      "google-user_docs_files",
      "user_docs_files@google.example.test",
      "Test account",
      "[]",
    );
    const encryptFor = async (tId: string, cId: string): Promise<void> => {
      const credential: StoredGoogleCredential = {
        access_token: ACCESS_TOKEN,
        refresh_token: REFRESH_TOKEN,
        token_type: "Bearer",
        expiry: new Date(Date.now() + 3_600_000).toISOString(),
        granted_scopes: ["openid", "https://www.googleapis.com/auth/documents.readonly"],
      };
      const encrypted = await cipher.encrypt(tId, cId, credential);
      await repo.upsertCredential({
        tenantId: tId,
        connectionId: cId,
        ciphertext: encrypted.ciphertext,
        nonce: encrypted.nonce,
        keyVersion: Number(encrypted.keyVersion),
      });
    };
    await encryptFor(tenant.id, connection.id);

    // Foreign tenant with its own connection and a granted file ("other-doc").
    const otherTenant = await repo.bootstrapTenant("user_docs_other");
    const otherConnection = await repo.createConnection(
      otherTenant.id,
      "google-user_docs_other",
      "user_docs_other@google.example.test",
      "Other account",
      "[]",
    );
    await encryptFor(otherTenant.id, otherConnection.id);
    await repo.upsertResourceGrant(
      otherTenant.id,
      otherConnection.id,
      "docs",
      "other-doc",
      "file",
      "Other doc",
      true,
      "{}",
    );
    await repo.saveToolGrants(otherTenant.id, otherConnection.id, [
      {
        service: "docs",
        toolName: "docs_info",
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
      {
        service: "docs",
        toolName: "docs_list_tabs",
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);

    const token = await tokenFor("user_docs_files");
    const call = (overrides: Record<string, unknown> = {}) =>
      rpc(
        env,
        "tools/call",
        {
          name: toolName,
          arguments: {
            ...(toolName === "docs_find_range" ? { text: "needle" } : {}),
            document_id: "selected-doc",
            ...overrides,
          },
        },
        { token },
      );
    const readResult = async (response: Response | Promise<Response>) => rpcJson(await response);

    // 1) Tool grant saved, but selected file has no grant yet: deny, zero dispatches.
    await repo.saveToolGrants(tenant.id, connection.id, [
      { service: "docs", toolName, enabled: true, allowDestructive: false, allowBillable: false },
    ]);
    expect(requests).toHaveLength(0);
    const beforeGrant = await readResult(await call());
    expect(beforeGrant.error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(0);

    // 2) Enable the docs file resource for selected-doc: call succeeds.
    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      "docs",
      "selected-doc",
      "file",
      "Selected doc",
      true,
      "{}",
    );
    const ok = await readResult(await call());
    expect(ok.result.structuredContent).toEqual({ documentId: "selected-doc" });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.resourceType).toBe("file");
    expect(requests[0]!.resourceId).toBe("selected-doc");
    expect(requests[0]!.nativeTool!.name).toBe(toolName);
    expect(requests[0]!.nativeTool!.arguments).toEqual({
      ...(toolName === "docs_find_range" ? { text: "needle" } : {}),
      document_id: "selected-doc",
    });
    expect(requests[0]!.nativeTool!.allowWrite).toBe(false);
    expect(requests[0]!.tenantId).toBe(tenant.id);
    expect(requests[0]!.connectionId).toBe(connection.id);

    // 3) Foreign document id: deny by file grant.
    const foreignBefore = requests.length;
    const foreign = await readResult(
      rpc(
        env,
        "tools/call",
        {
          name: toolName,
          arguments: {
            ...(toolName === "docs_find_range" ? { text: "needle" } : {}),
            document_id: "other-doc",
          },
        },
        { token },
      ),
    );
    expect(foreign.error.data.detail).toBe("grant_denied");
    expect(requests.length).toBe(foreignBefore);

    // 4) Request pinned to the other tenant's connection: policy denial, unchanged requests.
    const crossBefore = requests.length;
    const cross = await readResult(
      rpc(
        env,
        "tools/call",
        {
          name: toolName,
          arguments: {
            ...(toolName === "docs_find_range" ? { text: "needle" } : {}),
            document_id: "selected-doc",
          },
          connectionId: otherConnection.id,
        },
        { token },
      ),
    );
    expect(cross.error.data.reason).toBe("policy_denied");
    expect(JSON.stringify(cross)).toMatch(/grant_denied|connection_not_found/);
    expect(requests.length).toBe(crossBefore);

    // 5) Disable own file grant: deny again before the runner is reached.
    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      "docs",
      "selected-doc",
      "file",
      "Selected doc",
      false,
      "{}",
    );
    const disabledBefore = requests.length;
    const disabled = await readResult(await call());
    expect(disabled.error.data.detail).toBe("grant_denied");
    expect(requests.length).toBe(disabledBefore);
  },
);

const slidesReadToolCases = [
  {
    toolName: "slides_info",
    service: "slides",
    resourceArgument: "presentation_id",
    args: { presentation_id: "selected-deck" },
    result: { presentationId: "selected-deck" },
  },
  {
    toolName: "slides_read_slide",
    service: "slides",
    resourceArgument: "presentation_id",
    args: {
      presentation_id: "selected-deck",
      slide_id: "p:0",
      detail: true,
    },
    result: { presentationId: "selected-deck" },
  },
  {
    toolName: "slides_locate",
    service: "slides",
    resourceArgument: "presentation_id",
    args: {
      presentation_id: "selected-deck",
      text: "launch",
      all: true,
    },
    result: { presentationId: "selected-deck" },
  },
] as const;

it.each(slidesReadToolCases)(
  "Slides hosted reads: $toolName enforces file grants and tenant isolation",
  async ({ toolName, service, resourceArgument, args, result }) => {
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          return { status: "ok", result };
        },
      },
    });
    const repo = new HostedRepository(env.DB as unknown as Database);
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));

    const tenant = await repo.bootstrapTenant("user_slides_files");
    const connection = await repo.createConnection(
      tenant.id,
      "google-user_slides_files",
      "user_slides_files@google.example.test",
      "Slides account",
      "[]",
    );
    const googleScope =
      toolName === "slides_info"
        ? "https://www.googleapis.com/auth/drive.file"
        : "https://www.googleapis.com/auth/presentations.readonly";
    const credential: StoredGoogleCredential = {
      access_token: ACCESS_TOKEN,
      refresh_token: REFRESH_TOKEN,
      token_type: "Bearer",
      expiry: new Date(Date.now() + 3_600_000).toISOString(),
      granted_scopes: ["openid", googleScope],
    };
    const encrypted = await cipher.encrypt(tenant.id, connection.id, credential);
    await repo.upsertCredential({
      tenantId: tenant.id,
      connectionId: connection.id,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      keyVersion: Number(encrypted.keyVersion),
    });

    const otherTenant = await repo.bootstrapTenant("user_slides_other");
    const otherConnection = await repo.createConnection(
      otherTenant.id,
      "google-user_slides_other",
      "user_slides_other@google.example.test",
      "Other slides account",
      "[]",
    );
    const otherEncrypted = await cipher.encrypt(otherTenant.id, otherConnection.id, credential);
    await repo.upsertCredential({
      tenantId: otherTenant.id,
      connectionId: otherConnection.id,
      ciphertext: otherEncrypted.ciphertext,
      nonce: otherEncrypted.nonce,
      keyVersion: Number(otherEncrypted.keyVersion),
    });
    await repo.upsertResourceGrant(
      otherTenant.id,
      otherConnection.id,
      service,
      "other-deck",
      "file",
      "Other deck",
      true,
      "{}",
    );
    await repo.saveToolGrants(otherTenant.id, otherConnection.id, [
      {
        service,
        toolName,
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);

    const token = await tokenFor("user_slides_files");
    const call = (overrides: Record<string, unknown> = {}) =>
      rpc(
        env,
        "tools/call",
        {
          name: toolName,
          arguments: { ...args, ...overrides },
        },
        { token },
      );
    const readResult = async (response: Response | Promise<Response>) => rpcJson(await response);

    await repo.saveToolGrants(tenant.id, connection.id, [
      { service, toolName, enabled: true, allowDestructive: false, allowBillable: false },
    ]);
    const beforeGrant = await readResult(await call());
    expect(beforeGrant.error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(0);

    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      service,
      "selected-deck",
      "file",
      "Selected deck",
      true,
      "{}",
    );
    const ok = await readResult(await call());
    expect(ok.result.structuredContent).toEqual(result);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.resourceType).toBe("file");
    expect(requests[0]!.resourceId).toBe("selected-deck");
    expect(requests[0]!.nativeTool!.name).toBe(toolName);
    expect(requests[0]!.nativeTool!.arguments).toEqual(args);
    expect(requests[0]!.nativeTool!.allowWrite).toBe(false);
    expect(requests[0]!.nativeTool!.scopes).toContain(googleScope);
    if (toolName === "slides_info") {
      expect(requests[0]!.nativeTool!.scopes).not.toContain(
        "https://www.googleapis.com/auth/presentations.readonly",
      );
    }
    expect(requests[0]!.tenantId).toBe(tenant.id);
    expect(requests[0]!.connectionId).toBe(connection.id);
    expect(requests[0]!.service).toBe(service);

    const foreignBefore = requests.length;
    const foreign = await readResult(
      rpc(
        env,
        "tools/call",
        { name: toolName, arguments: { ...args, [resourceArgument]: "other-deck" } },
        { token },
      ),
    );
    expect(foreign.error.data.detail).toBe("grant_denied");
    expect(requests.length).toBe(foreignBefore);

    const crossBefore = requests.length;
    const cross = await readResult(
      rpc(
        env,
        "tools/call",
        {
          name: toolName,
          arguments: args,
          connectionId: otherConnection.id,
        },
        { token },
      ),
    );
    expect(cross.error.data.reason).toBe("policy_denied");
    expect(JSON.stringify(cross)).toMatch(/grant_denied|connection_not_found/);
    expect(requests.length).toBe(crossBefore);

    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      service,
      "selected-deck",
      "file",
      "Selected deck",
      false,
      "{}",
    );
    const disabledBefore = requests.length;
    const disabled = await readResult(await call());
    expect(disabled.error.data.detail).toBe("grant_denied");
    expect(requests.length).toBe(disabledBefore);

    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      service,
      "selected-deck",
      "file",
      "Selected deck",
      true,
      "{}",
    );
    await repo.saveToolGrants(tenant.id, connection.id, [
      { service, toolName, enabled: false, allowDestructive: false, allowBillable: false },
    ]);
    const disabledToolBefore = requests.length;
    const disabledTool = await readResult(await call());
    expect(disabledTool.error.data.detail).toBe("grant_denied");
    expect(requests.length).toBe(disabledToolBefore);
  },
);

const workspaceWriteToolCases = [
  {
    toolName: "docs_format",
    service: "docs",
    resourceArgument: "document_id",
    args: { document_id: "selected-deck", bold: false },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "docs_page_layout",
    service: "docs",
    resourceArgument: "document_id",
    args: { document_id: "selected-deck", margin_left: "0" },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "docs_section_columns",
    service: "docs",
    resourceArgument: "document_id",
    args: { document_id: "selected-deck", count: 2, index: 1 },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "docs_insert",
    service: "docs",
    resourceArgument: "document_id",
    args: { document_id: "selected-deck", text: "Hello", index: 1 },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "docs_delete",
    service: "docs",
    resourceArgument: "document_id",
    args: { document_id: "selected-deck", start: 1, end: 3 },
    result: { updated: true },
    allowDestructive: true,
  },
  {
    toolName: "docs_clear",
    service: "docs",
    resourceArgument: "document_id",
    args: { document_id: "selected-deck" },
    result: { updated: true },
    allowDestructive: true,
  },
  {
    toolName: "docs_find_replace",
    service: "docs",
    resourceArgument: "document_id",
    args: { document_id: "selected-deck", find: "Old", replacement: "New", first: true },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "docs_find_replace",
    service: "docs",
    resourceArgument: "document_id",
    args: { document_id: "selected-deck", find: "Old", replacement: "" },
    result: { updated: true },
    allowDestructive: true,
  },

  {
    toolName: "docs_named_range_replace",
    service: "docs",
    resourceArgument: "document_id",
    args: { document_id: "selected-deck", name_or_id: "range-1", text: "" },
    result: { updated: true },
    allowDestructive: true,
  },

  {
    toolName: "docs_named_range_create",
    service: "docs",
    resourceArgument: "document_id",
    args: { document_id: "selected-deck", name: "NewRange", start: 1, end: 3 },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "docs_named_range_delete",
    service: "docs",
    resourceArgument: "document_id",
    args: { document_id: "selected-deck", name_or_id: "range-1" },
    result: { updated: true },
    allowDestructive: true,
  },
  {
    toolName: "docs_named_range_replace",
    service: "docs",
    resourceArgument: "document_id",
    args: { document_id: "selected-deck", name_or_id: "range-1", text: "Replacement" },
    result: { updated: true },
    allowDestructive: false,
  },

  {
    toolName: "appscript_bound_create",
    service: "appscript",
    resourceArgument: "parent_id",
    args: { parent_id: "selected-deck", title: "Bound" },
    result: { created: true },
    allowDestructive: false,
  },
  {
    toolName: "slides_replace_text",
    service: "slides",
    resourceArgument: "presentation_id",
    args: { presentation_id: "selected-deck", find: "Launch", replacement: "Ready", all: true },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "slides_replace_text",
    service: "slides",
    resourceArgument: "presentation_id",
    args: {
      presentation_id: "selected-deck",
      find: "Launch",
      replacement: "Ready",
      page_ids: ["p:0"],
    },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "slides_replace_text",
    service: "slides",
    resourceArgument: "presentation_id",
    args: {
      presentation_id: "selected-deck",
      find: "Launch",
      replacement: "Ready",
      object_id: "shape:one",
    },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "slides_replace_text",
    service: "slides",
    resourceArgument: "presentation_id",
    args: { presentation_id: "selected-deck", find: "Launch", replacement: "", all: true },
    result: { updated: true },
    allowDestructive: true,
  },
  {
    toolName: "slides_skip_slide",
    service: "slides",
    resourceArgument: "presentation_id",
    args: { presentation_id: "selected-deck", slide_id: "p:0" },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "slides_unskip_slide",
    service: "slides",
    resourceArgument: "presentation_id",
    args: { presentation_id: "selected-deck", slide_id: "p:0" },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "forms_add_question",
    service: "forms",
    resourceArgument: "form_id",
    args: { form_id: "selected-deck", title: "Question", type: "text", required: true },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "forms_move_question",
    service: "forms",
    resourceArgument: "form_id",
    args: { form_id: "selected-deck", old_index: 0, new_index: 1 },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "forms_delete_question",
    service: "forms",
    resourceArgument: "form_id",
    args: { form_id: "selected-deck", index: 0 },
    result: { updated: true },
    allowDestructive: true,
  },
  {
    toolName: "docs_add_tab",
    service: "docs",
    resourceArgument: "document_id",
    args: { document_id: "selected-deck", title: "New tab", index: 0 },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "docs_rename_tab",
    service: "docs",
    resourceArgument: "document_id",
    args: { document_id: "selected-deck", tab: "tab-1", title: "Renamed" },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "sheets_merge",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-deck", range: "Sheet1!A1:B2", type: "MERGE_ALL" },
    result: { updated: true },
    allowDestructive: true,
  },
  {
    toolName: "sheets_unmerge",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-deck", range: "Sheet1!A1:B2" },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "sheets_resize_columns",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-deck", columns: "Sheet1!A:C", width: 120 },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "sheets_resize_rows",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-deck", rows: "Sheet1!1:2", auto: true },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "sheets_named_ranges_add",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-deck", name: "NewRange", range: "Sheet1!A1:B2" },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "sheets_named_ranges_update",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-deck", name_or_id: "range-1", name: "Renamed" },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "sheets_named_ranges_delete",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-deck", name_or_id: "range-1" },
    result: { updated: true },
    allowDestructive: true,
  },
  {
    toolName: "sheets_update_note",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-deck", range: "Sheet1!A1:B2", note: "Inline note" },
    result: { updated: true },
    allowDestructive: false,
  },
  {
    toolName: "sheets_update_note",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-deck", range: "Sheet1!A1:B2", note: "" },
    result: { updated: true },
    allowDestructive: true,
  },
  {
    toolName: "docs_delete_tab",
    service: "docs",
    resourceArgument: "document_id",
    args: { document_id: "selected-deck", tab: "tab-1" },
    result: { updated: true },
    allowDestructive: true,
  },
  {
    toolName: "slides_new_slide",
    service: "slides",
    resourceArgument: "presentation_id",
    args: { presentation_id: "selected-deck", layout: "TITLE_AND_BODY", index: 0 },
    result: { new_slide: true },
    allowDestructive: false,
  },
  {
    toolName: "slides_duplicate_slide",
    service: "slides",
    resourceArgument: "presentation_id",
    args: { presentation_id: "selected-deck", slide_id: "p:0", to_index: 0 },
    result: { duplicated: true },
    allowDestructive: false,
  },
  {
    toolName: "slides_move_slide",
    service: "slides",
    resourceArgument: "presentation_id",
    args: { presentation_id: "selected-deck", slide_id: "p:0", to_index: 0 },
    result: { moved: true },
    allowDestructive: false,
  },
  {
    toolName: "slides_delete_slide",
    service: "slides",
    resourceArgument: "presentation_id",
    args: { presentation_id: "selected-deck", slide_id: "p:0" },
    result: { deleted: true },
    allowDestructive: true,
  },
] as const;

it.each(workspaceWriteToolCases)(
  "Workspace hosted writes: $toolName enforces file grants, scopes, and tenant isolation",
  async ({ toolName, service, resourceArgument, args, result, allowDestructive }) => {
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          return { status: "ok", result };
        },
      },
    });
    const repo = new HostedRepository(env.DB as unknown as Database);
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));

    const tenant = await repo.bootstrapTenant("user_slides_files");
    const connection = await repo.createConnection(
      tenant.id,
      "google-user_slides_files",
      "user_slides_files@google.example.test",
      "Slides account",
      "[]",
    );
    const googleScope =
      service === "appscript"
        ? "https://www.googleapis.com/auth/script.projects"
        : "https://www.googleapis.com/auth/drive.file";
    const credential: StoredGoogleCredential = {
      access_token: ACCESS_TOKEN,
      refresh_token: REFRESH_TOKEN,
      token_type: "Bearer",
      expiry: new Date(Date.now() + 3_600_000).toISOString(),
      granted_scopes: ["openid", googleScope],
    };
    const encrypted = await cipher.encrypt(tenant.id, connection.id, credential);
    await repo.upsertCredential({
      tenantId: tenant.id,
      connectionId: connection.id,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      keyVersion: Number(encrypted.keyVersion),
    });

    const otherTenant = await repo.bootstrapTenant("user_slides_other");
    const otherConnection = await repo.createConnection(
      otherTenant.id,
      "google-user_slides_other",
      "user_slides_other@google.example.test",
      "Other slides account",
      "[]",
    );
    const otherEncrypted = await cipher.encrypt(otherTenant.id, otherConnection.id, credential);
    await repo.upsertCredential({
      tenantId: otherTenant.id,
      connectionId: otherConnection.id,
      ciphertext: otherEncrypted.ciphertext,
      nonce: otherEncrypted.nonce,
      keyVersion: Number(otherEncrypted.keyVersion),
    });
    await repo.upsertResourceGrant(
      otherTenant.id,
      otherConnection.id,
      service,
      "other-deck",
      "file",
      "Other deck",
      true,
      "{}",
    );
    await repo.saveToolGrants(otherTenant.id, otherConnection.id, [
      {
        service,
        toolName,
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);

    const token = await tokenFor("user_slides_files");
    const call = (overrides: Record<string, unknown> = {}) =>
      rpc(
        env,
        "tools/call",
        {
          name: toolName,
          arguments: { ...args, ...overrides },
        },
        { token },
      );
    const readResult = async (response: Response | Promise<Response>) => rpcJson(await response);

    await repo.saveToolGrants(tenant.id, connection.id, [
      { service, toolName, enabled: true, allowDestructive, allowBillable: false },
    ]);
    const beforeGrant = await readResult(await call());
    expect(beforeGrant.error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(0);

    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      service,
      "selected-deck",
      "file",
      "Selected deck",
      true,
      "{}",
    );
    const ok = await readResult(await call());
    expect(ok.result.structuredContent).toEqual(result);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.resourceType).toBe("file");
    expect(requests[0]!.resourceId).toBe("selected-deck");
    expect(requests[0]!.nativeTool!.name).toBe(toolName);
    expect(requests[0]!.nativeTool!.arguments).toEqual(args);
    expect(requests[0]!.nativeTool!.allowWrite).toBe(true);
    expect(requests[0]!.nativeTool!.allowDestructive).toBe(allowDestructive);
    expect(requests[0]!.nativeTool!.scopes).toContain(googleScope);
    expect(requests[0]!.tenantId).toBe(tenant.id);
    expect(requests[0]!.connectionId).toBe(connection.id);
    expect(requests[0]!.service).toBe(service);

    const foreignBefore = requests.length;
    const foreign = await readResult(
      rpc(
        env,
        "tools/call",
        { name: toolName, arguments: { ...args, [resourceArgument]: "other-deck" } },
        { token },
      ),
    );
    expect(foreign.error.data.detail).toBe("grant_denied");
    expect(requests.length).toBe(foreignBefore);

    const crossBefore = requests.length;
    const cross = await readResult(
      rpc(
        env,
        "tools/call",
        {
          name: toolName,
          arguments: args,
          connectionId: otherConnection.id,
        },
        { token },
      ),
    );
    expect(cross.error.data.reason).toBe("policy_denied");
    expect(JSON.stringify(cross)).toMatch(/grant_denied|connection_not_found/);
    expect(requests.length).toBe(crossBefore);

    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      service,
      "selected-deck",
      "file",
      "Selected deck",
      false,
      "{}",
    );
    const disabledBefore = requests.length;
    const disabled = await readResult(await call());
    expect(disabled.error.data.detail).toBe("grant_denied");
    expect(requests.length).toBe(disabledBefore);

    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      service,
      "selected-deck",
      "file",
      "Selected deck",
      true,
      "{}",
    );
    await repo.saveToolGrants(tenant.id, connection.id, [
      { service, toolName, enabled: false, allowDestructive, allowBillable: false },
    ]);
    const disabledToolBefore = requests.length;
    const disabledTool = await readResult(await call());
    expect(disabledTool.error.data.detail).toBe("grant_denied");
    expect(requests.length).toBe(disabledToolBefore);
  },
);

it.each([
  {
    toolName: "drive_permissions",
    service: "drive",
    resourceArgument: "file_id",
    args: { file_id: "selected-resource" },
  },
  {
    toolName: "drive_audit_sharing",
    service: "drive",
    resourceArgument: "file_id",
    args: { file_id: "selected-resource" },
  },
  {
    toolName: "drive_audit_user",
    service: "drive",
    resourceArgument: "file_id",
    args: { file_id: "selected-resource", user: "guest@outside.test" },
  },
  {
    toolName: "drive_revisions_list",
    service: "drive",
    resourceArgument: "file_id",
    args: { file_id: "selected-resource" },
  },
  {
    toolName: "drive_revisions_get",
    service: "drive",
    resourceArgument: "file_id",
    args: { file_id: "selected-resource", revision_id: "revision-1" },
  },
  {
    toolName: "drive_comments_list",
    service: "drive",
    resourceArgument: "file_id",
    args: { file_id: "selected-resource" },
  },
  {
    toolName: "drive_comments_get",
    service: "drive",
    resourceArgument: "file_id",
    args: { file_id: "selected-resource", comment_id: "comment-1" },
  },
  {
    toolName: "forms_watch_list",
    service: "forms",
    resourceArgument: "form_id",
    args: { form_id: "selected-resource" },
  },
])(
  "comment/watch read $toolName enforces file grants and tenant isolation",
  async ({ toolName, service, resourceArgument, args }) => {
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          return { status: "ok", result: { resource: "selected-resource" } };
        },
      },
    });
    const repo = new HostedRepository(env.DB as unknown as Database);
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));

    // Owner tenant/connection (no file grant yet).
    const tenant = await repo.bootstrapTenant("user_selected_reads");
    const connection = await repo.createConnection(
      tenant.id,
      "google-user_docs_files",
      "user_docs_files@google.example.test",
      "Test account",
      "[]",
    );
    const encryptFor = async (tId: string, cId: string): Promise<void> => {
      const credential: StoredGoogleCredential = {
        access_token: ACCESS_TOKEN,
        refresh_token: REFRESH_TOKEN,
        token_type: "Bearer",
        expiry: new Date(Date.now() + 3_600_000).toISOString(),
        granted_scopes: ["openid", "https://www.googleapis.com/auth/drive.file"],
      };
      const encrypted = await cipher.encrypt(tId, cId, credential);
      await repo.upsertCredential({
        tenantId: tId,
        connectionId: cId,
        ciphertext: encrypted.ciphertext,
        nonce: encrypted.nonce,
        keyVersion: Number(encrypted.keyVersion),
      });
    };
    await encryptFor(tenant.id, connection.id);

    // Foreign tenant with its own connection and a granted file ("foreign-resource").
    const otherTenant = await repo.bootstrapTenant("user_selected_reads_other");
    const otherConnection = await repo.createConnection(
      otherTenant.id,
      "google-user_docs_other",
      "user_docs_other@google.example.test",
      "Other account",
      "[]",
    );
    await encryptFor(otherTenant.id, otherConnection.id);
    await repo.upsertResourceGrant(
      otherTenant.id,
      otherConnection.id,
      service,
      "foreign-resource",
      "file",
      "Other doc",
      true,
      "{}",
    );
    await repo.saveToolGrants(otherTenant.id, otherConnection.id, [
      { service, toolName, enabled: true, allowDestructive: false, allowBillable: false },
    ]);

    const token = await tokenFor("user_selected_reads");
    const call = (overrides: Record<string, unknown> = {}) =>
      rpc(
        env,
        "tools/call",
        {
          name: toolName,
          arguments: { ...args, ...overrides },
        },
        { token },
      );
    const readResult = async (response: Response | Promise<Response>) => rpcJson(await response);

    // 1) Tool grant saved, but selected file has no grant yet: deny, zero dispatches.
    await repo.saveToolGrants(tenant.id, connection.id, [
      { service, toolName, enabled: true, allowDestructive: false, allowBillable: false },
    ]);
    expect(requests).toHaveLength(0);
    const beforeGrant = await readResult(await call());
    expect(beforeGrant.error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(0);

    // 2) Enable the docs file resource for selected-doc: call succeeds.
    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      service,
      "selected-resource",
      "file",
      "Selected doc",
      true,
      "{}",
    );
    const ok = await readResult(await call());
    expect(ok.result.structuredContent).toEqual({ resource: "selected-resource" });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.resourceType).toBe("file");
    expect(requests[0]!.resourceId).toBe("selected-resource");
    expect(requests[0]!.nativeTool!.name).toBe(toolName);
    expect(requests[0]!.nativeTool!.arguments).toEqual(args);
    expect(requests[0]!.tenantId).toBe(tenant.id);
    expect(requests[0]!.connectionId).toBe(connection.id);

    // 3) Foreign document id: deny by file grant.
    const foreignBefore = requests.length;
    const foreign = await readResult(
      rpc(
        env,
        "tools/call",
        { name: toolName, arguments: { ...args, [resourceArgument]: "foreign-resource" } },
        { token },
      ),
    );
    expect(foreign.error.data.detail).toBe("grant_denied");
    expect(requests.length).toBe(foreignBefore);

    // 4) Request pinned to the other tenant's connection: policy denial, unchanged requests.
    const crossBefore = requests.length;
    const cross = await readResult(
      rpc(
        env,
        "tools/call",
        {
          name: toolName,
          arguments: args,
          connectionId: otherConnection.id,
        },
        { token },
      ),
    );
    expect(cross.error.data.reason).toBe("policy_denied");
    expect(JSON.stringify(cross)).toMatch(/grant_denied|connection_not_found/);
    expect(requests.length).toBe(crossBefore);

    // 5) Disable own file grant: deny again before the runner is reached.
    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      service,
      "selected-resource",
      "file",
      "Selected doc",
      false,
      "{}",
    );
    const disabledBefore = requests.length;
    const disabled = await readResult(await call());
    expect(disabled.error.data.detail).toBe("grant_denied");
    expect(requests.length).toBe(disabledBefore);
  },
);

it.each([
  {
    toolName: "sheets_chart_get",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-resource", chart_id: 73 },
  },
  {
    toolName: "sheets_named_ranges_get",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-resource", name_or_id: "range-1" },
  },
  {
    toolName: "sheets_table_get",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-resource", table_id: "table-1" },
  },
  {
    toolName: "sheets_notes",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-resource", range: "Sheet1!B3:B4" },
  },
  {
    toolName: "sheets_links_get",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-resource", range: "Sheet1!B3:B4" },
  },
  {
    toolName: "sheets_read_format",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-resource", range: "Sheet1!B3:B4" },
  },
  {
    toolName: "sheets_validation_get",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-resource", range: "Sheet1!B3:B4" },
  },
  {
    toolName: "sheets_chart_list",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-resource" },
  },
  {
    toolName: "sheets_named_ranges_list",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-resource" },
  },
  {
    toolName: "sheets_table_list",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-resource" },
  },
  {
    toolName: "sheets_banding_list",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-resource" },
  },
  {
    toolName: "sheets_conditional_format_list",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-resource" },
  },
])(
  "spreadsheet inventory $toolName enforces file grants and tenant isolation",
  async ({ toolName, service, resourceArgument, args }) => {
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          return { status: "ok", result: { resource: "selected-resource" } };
        },
      },
    });
    const repo = new HostedRepository(env.DB as unknown as Database);
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));

    // Owner tenant/connection (no file grant yet).
    const tenant = await repo.bootstrapTenant("user_sheet_inventory");
    const connection = await repo.createConnection(
      tenant.id,
      "google-user_docs_files",
      "user_docs_files@google.example.test",
      "Test account",
      "[]",
    );
    const encryptFor = async (tId: string, cId: string): Promise<void> => {
      const credential: StoredGoogleCredential = {
        access_token: ACCESS_TOKEN,
        refresh_token: REFRESH_TOKEN,
        token_type: "Bearer",
        expiry: new Date(Date.now() + 3_600_000).toISOString(),
        granted_scopes: ["openid", "https://www.googleapis.com/auth/drive.file"],
      };
      const encrypted = await cipher.encrypt(tId, cId, credential);
      await repo.upsertCredential({
        tenantId: tId,
        connectionId: cId,
        ciphertext: encrypted.ciphertext,
        nonce: encrypted.nonce,
        keyVersion: Number(encrypted.keyVersion),
      });
    };
    await encryptFor(tenant.id, connection.id);

    // Foreign tenant with its own connection and a granted file ("foreign-resource").
    const otherTenant = await repo.bootstrapTenant("user_sheet_inventory_other");
    const otherConnection = await repo.createConnection(
      otherTenant.id,
      "google-user_docs_other",
      "user_docs_other@google.example.test",
      "Other account",
      "[]",
    );
    await encryptFor(otherTenant.id, otherConnection.id);
    await repo.upsertResourceGrant(
      otherTenant.id,
      otherConnection.id,
      service,
      "foreign-resource",
      "file",
      "Other doc",
      true,
      "{}",
    );
    await repo.saveToolGrants(otherTenant.id, otherConnection.id, [
      { service, toolName, enabled: true, allowDestructive: false, allowBillable: false },
    ]);

    const token = await tokenFor("user_sheet_inventory");
    const call = (overrides: Record<string, unknown> = {}) =>
      rpc(
        env,
        "tools/call",
        {
          name: toolName,
          arguments: { ...args, ...overrides },
        },
        { token },
      );
    const readResult = async (response: Response | Promise<Response>) => rpcJson(await response);

    // 1) Tool grant saved, but selected file has no grant yet: deny, zero dispatches.
    await repo.saveToolGrants(tenant.id, connection.id, [
      { service, toolName, enabled: true, allowDestructive: false, allowBillable: false },
    ]);
    expect(requests).toHaveLength(0);
    const beforeGrant = await readResult(await call());
    expect(beforeGrant.error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(0);

    // 2) Enable the selected spreadsheet resource for selected-doc: call succeeds.
    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      service,
      "selected-resource",
      "file",
      "Selected doc",
      true,
      "{}",
    );
    const ok = await readResult(await call());
    expect(ok.result.structuredContent).toEqual({ resource: "selected-resource" });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.resourceType).toBe("file");
    expect(requests[0]!.resourceId).toBe("selected-resource");
    expect(requests[0]!.nativeTool!.name).toBe(toolName);
    expect(requests[0]!.nativeTool!.arguments).toEqual(args);
    expect(requests[0]!.tenantId).toBe(tenant.id);
    expect(requests[0]!.connectionId).toBe(connection.id);

    // 3) Foreign document id: deny by file grant.
    const foreignBefore = requests.length;
    const foreign = await readResult(
      rpc(
        env,
        "tools/call",
        { name: toolName, arguments: { ...args, [resourceArgument]: "foreign-resource" } },
        { token },
      ),
    );
    expect(foreign.error.data.detail).toBe("grant_denied");
    expect(requests.length).toBe(foreignBefore);

    // 4) Request pinned to the other tenant's connection: policy denial, unchanged requests.
    const crossBefore = requests.length;
    const cross = await readResult(
      rpc(
        env,
        "tools/call",
        {
          name: toolName,
          arguments: args,
          connectionId: otherConnection.id,
        },
        { token },
      ),
    );
    expect(cross.error.data.reason).toBe("policy_denied");
    expect(JSON.stringify(cross)).toMatch(/grant_denied|connection_not_found/);
    expect(requests.length).toBe(crossBefore);

    // 5) Disable own file grant: deny again before the runner is reached.
    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      service,
      "selected-resource",
      "file",
      "Selected doc",
      false,
      "{}",
    );
    const disabledBefore = requests.length;
    const disabled = await readResult(await call());
    expect(disabled.error.data.detail).toBe("grant_denied");
    expect(requests.length).toBe(disabledBefore);
  },
);

it.each([
  {
    toolName: "sheets_freeze",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-resource", sheet: "Sheet1", rows: 0 },
  },
  {
    toolName: "sheets_reorder_tab",
    service: "sheets",
    resourceArgument: "spreadsheet_id",
    args: { spreadsheet_id: "selected-resource", tab: "Sheet1", to: 0 },
  },
])(
  "spreadsheet layout $toolName enforces file grants and tenant isolation",
  async ({ toolName, service, resourceArgument, args }) => {
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          return { status: "ok", result: { resource: "selected-resource" } };
        },
      },
    });
    const repo = new HostedRepository(env.DB as unknown as Database);
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));

    // Owner tenant/connection (no file grant yet).
    const tenant = await repo.bootstrapTenant("user_sheet_layout");
    const connection = await repo.createConnection(
      tenant.id,
      "google-user_docs_files",
      "user_docs_files@google.example.test",
      "Test account",
      "[]",
    );
    const encryptFor = async (tId: string, cId: string): Promise<void> => {
      const credential: StoredGoogleCredential = {
        access_token: ACCESS_TOKEN,
        refresh_token: REFRESH_TOKEN,
        token_type: "Bearer",
        expiry: new Date(Date.now() + 3_600_000).toISOString(),
        granted_scopes: ["openid", "https://www.googleapis.com/auth/drive.file"],
      };
      const encrypted = await cipher.encrypt(tId, cId, credential);
      await repo.upsertCredential({
        tenantId: tId,
        connectionId: cId,
        ciphertext: encrypted.ciphertext,
        nonce: encrypted.nonce,
        keyVersion: Number(encrypted.keyVersion),
      });
    };
    await encryptFor(tenant.id, connection.id);

    // Foreign tenant with its own connection and a granted file ("foreign-resource").
    const otherTenant = await repo.bootstrapTenant("user_sheet_layout_other");
    const otherConnection = await repo.createConnection(
      otherTenant.id,
      "google-user_docs_other",
      "user_docs_other@google.example.test",
      "Other account",
      "[]",
    );
    await encryptFor(otherTenant.id, otherConnection.id);
    await repo.upsertResourceGrant(
      otherTenant.id,
      otherConnection.id,
      service,
      "foreign-resource",
      "file",
      "Other doc",
      true,
      "{}",
    );
    await repo.saveToolGrants(otherTenant.id, otherConnection.id, [
      { service, toolName, enabled: true, allowDestructive: false, allowBillable: false },
    ]);

    const token = await tokenFor("user_sheet_layout");
    const call = (overrides: Record<string, unknown> = {}) =>
      rpc(
        env,
        "tools/call",
        {
          name: toolName,
          arguments: { ...args, ...overrides },
        },
        { token },
      );
    const readResult = async (response: Response | Promise<Response>) => rpcJson(await response);

    // 1) Tool grant saved, but selected file has no grant yet: deny, zero dispatches.
    await repo.saveToolGrants(tenant.id, connection.id, [
      { service, toolName, enabled: true, allowDestructive: false, allowBillable: false },
    ]);
    expect(requests).toHaveLength(0);
    const beforeGrant = await readResult(await call());
    expect(beforeGrant.error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(0);

    // 2) Enable the selected spreadsheet resource for selected-doc: call succeeds.
    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      service,
      "selected-resource",
      "file",
      "Selected doc",
      true,
      "{}",
    );
    const ok = await readResult(await call());
    expect(ok.result.structuredContent).toEqual({ resource: "selected-resource" });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.resourceType).toBe("file");
    expect(requests[0]!.resourceId).toBe("selected-resource");
    expect(requests[0]!.nativeTool!.name).toBe(toolName);
    expect(requests[0]!.nativeTool!.allowWrite).toBe(true);
    expect(requests[0]!.nativeTool!.allowDestructive).toBe(false);
    expect(requests[0]!.nativeTool!.arguments).toEqual(args);
    expect(requests[0]!.tenantId).toBe(tenant.id);
    expect(requests[0]!.connectionId).toBe(connection.id);

    // 3) Foreign document id: deny by file grant.
    const foreignBefore = requests.length;
    const foreign = await readResult(
      rpc(
        env,
        "tools/call",
        { name: toolName, arguments: { ...args, [resourceArgument]: "foreign-resource" } },
        { token },
      ),
    );
    expect(foreign.error.data.detail).toBe("grant_denied");
    expect(requests.length).toBe(foreignBefore);

    // 4) Request pinned to the other tenant's connection: policy denial, unchanged requests.
    const crossBefore = requests.length;
    const cross = await readResult(
      rpc(
        env,
        "tools/call",
        {
          name: toolName,
          arguments: args,
          connectionId: otherConnection.id,
        },
        { token },
      ),
    );
    expect(cross.error.data.reason).toBe("policy_denied");
    expect(JSON.stringify(cross)).toMatch(/grant_denied|connection_not_found/);
    expect(requests.length).toBe(crossBefore);

    // 5) Disable own file grant: deny again before the runner is reached.
    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      service,
      "selected-resource",
      "file",
      "Selected doc",
      false,
      "{}",
    );
    const disabledBefore = requests.length;
    const disabled = await readResult(await call());
    expect(disabled.error.data.detail).toBe("grant_denied");
    expect(requests.length).toBe(disabledBefore);
  },
);

it.each([
  {
    name: "appscript_push",
    scope: "script.projects",
    destructive: true,
    args: {
      script_id: "script123",
      files_json: JSON.stringify([{ name: "appsscript", type: "JSON", source: "{}" }]),
    },
  },
  {
    name: "appscript_version_create",
    scope: "script.projects",
    destructive: false,
    args: { script_id: "script123", description: "release" },
  },
  {
    name: "appscript_deployment_create",
    scope: "script.deployments",
    destructive: true,
    args: { script_id: "script123", version_number: 7 },
  },
  {
    name: "appscript_deployment_delete",
    scope: "script.deployments",
    destructive: true,
    args: { script_id: "script123", deployment_id: "deployment123" },
  },
  {
    name: "appscript_deployment_update",
    scope: "script.deployments",
    destructive: true,
    args: { script_id: "script123", deployment_id: "deployment123", version_number: 2 },
  },
])(
  "Apps Script management $name requires exact account authority",
  async ({ name, scope, destructive, args }) => {
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          return { status: "ok", result: { created: true } };
        },
      },
    });
    const repo = new HostedRepository(env.DB as unknown as Database);
    const tenant = await repo.bootstrapTenant("user_appscript_management");
    const connection = await repo.createConnection(
      tenant.id,
      "google-script-user",
      "script@example.test",
      "Script account",
      "[]",
    );
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));
    const credential: StoredGoogleCredential = {
      access_token: ACCESS_TOKEN,
      refresh_token: REFRESH_TOKEN,
      token_type: "Bearer",
      expiry: new Date(Date.now() + 3600000).toISOString(),
      granted_scopes: ["openid", "https://www.googleapis.com/auth/" + scope],
    };
    const encrypted = await cipher.encrypt(tenant.id, connection.id, credential);
    await repo.upsertCredential({
      tenantId: tenant.id,
      connectionId: connection.id,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      keyVersion: Number(encrypted.keyVersion),
    });
    const token = await tokenFor("user_appscript_management");
    const call = async () =>
      rpcJson(await rpc(env, "tools/call", { name, arguments: args }, { token }));
    expect((await call()).error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(0);
    await repo.saveToolGrants(tenant.id, connection.id, [
      {
        service: "appscript",
        toolName: name,
        enabled: true,
        allowDestructive: destructive,
        allowBillable: false,
      },
    ]);
    expect((await call()).result.structuredContent).toEqual({ created: true });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.tenantId).toBe(tenant.id);
    expect(requests[0]!.connectionId).toBe(connection.id);
    expect(requests[0]!.nativeTool!.arguments).toEqual(args);
    expect(requests[0]!.nativeTool!.allowDestructive).toBe(destructive);
    await repo.saveToolGrants(tenant.id, connection.id, [
      {
        service: "appscript",
        toolName: name,
        enabled: false,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);
    expect((await call()).error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(1);
  },
);

it.each([
  { destructive: false, bigquery: false, expected: "grant_denied" },
  { destructive: true, bigquery: true, expected: "script_execution_scope_blocked" },
  { destructive: true, bigquery: false, expected: "allowed" },
])(
  "Apps Script execution enforces token and destructive authority $expected",
  async ({ destructive, bigquery, expected }) => {
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          return { status: "ok", result: { operation: { done: true, response: { result: 3 } } } };
        },
      },
    });
    const repo = new HostedRepository(env.DB as unknown as Database);
    const tenant = await repo.bootstrapTenant("user_script_execution");
    const connection = await repo.createConnection(
      tenant.id,
      "google-script-executor",
      "script@example.test",
      "Scripts",
      "[]",
    );
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));
    const granted_scopes = [
      "openid",
      "https://www.googleapis.com/auth/userinfo.email",
      "https://www.googleapis.com/auth/documents",
      ...(bigquery ? ["https://www.googleapis.com/auth/bigquery"] : []),
    ];
    const encrypted = await cipher.encrypt(tenant.id, connection.id, {
      access_token: ACCESS_TOKEN,
      refresh_token: REFRESH_TOKEN,
      token_type: "Bearer",
      expiry: new Date(Date.now() + 3600000).toISOString(),
      granted_scopes,
    });
    await repo.upsertCredential({
      tenantId: tenant.id,
      connectionId: connection.id,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      keyVersion: Number(encrypted.keyVersion),
    });
    await repo.saveToolGrants(tenant.id, connection.id, [
      {
        service: "appscript",
        toolName: "appscript_run",
        enabled: true,
        allowDestructive: destructive,
        allowBillable: bigquery,
      },
    ]);
    const args = {
      deployment_id: "deployment-1",
      function: "sum",
      params_json: "[1,2]",
      connectionId: connection.id,
    };
    const token = await tokenFor("user_script_execution");
    const call = async () =>
      rpcJson(await rpc(env, "tools/call", { name: "appscript_run", arguments: args }, { token }));
    const body = await call();
    if (expected === "allowed") {
      expect(body.result.structuredContent.operation.response.result).toBe(3);
      expect(requests).toHaveLength(1);
      expect(requests[0]!.nativeTool).toMatchObject({
        name: "appscript_run",
        allowWrite: true,
        allowDestructive: true,
        arguments: { deployment_id: "deployment-1", function: "sum", params_json: "[1,2]" },
      });
      expect(requests[0]!.nativeTool!.scopes).toEqual(granted_scopes);
      await repo.bootstrapTenant("foreign_script_executor");
      const foreign = await rpcJson(
        await rpc(
          env,
          "tools/call",
          { name: "appscript_run", arguments: args },
          { token: await tokenFor("foreign_script_executor") },
        ),
      );
      expect(foreign.error.data.detail).toBe("grant_denied");
      await repo.saveToolGrants(tenant.id, connection.id, [
        {
          service: "appscript",
          toolName: "appscript_run",
          enabled: false,
          allowDestructive: false,
          allowBillable: false,
        },
      ]);
      expect((await call()).error.data.detail).toBe("grant_denied");
      expect(requests).toHaveLength(1);
    } else {
      expect(body.error.data.detail ?? body.error.data.reason).toBe(expected);
      expect(requests).toHaveLength(0);
    }
    const serialized = JSON.stringify({ body, audit: await repo.listAudit(tenant.id, 10) });
    expect(serialized).not.toContain(ACCESS_TOKEN);
    expect(serialized).not.toContain(REFRESH_TOKEN);
  },
);

it.each([
  {
    name: "analytics_retention_get",
    scope: "analytics.readonly",
    write: false,
    args: { property: "properties/123" },
  },
  {
    name: "analytics_metadata_get",
    scope: "analytics.readonly",
    write: false,
    args: { property: "properties/123" },
  },
  {
    name: "analytics_retention_get",
    scope: "analytics.edit",
    write: false,
    args: { property: "properties/123" },
  },
  {
    name: "analytics_retention_update",
    scope: "analytics.edit",
    write: true,
    args: { property: "properties/123", reset_user_data_on_new_activity: false },
  },
])(
  "GA4 retention $name with $scope enforces tenant and property authority",
  async ({ name, scope, write, args }) => {
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          if (name === "analytics_metadata_get") {
            return {
              status: "ok",
              result: {
                name: "properties/123/metadata",
                dimensions: [],
                metrics: [],
              },
            };
          }
          return {
            status: "ok",
            result: {
              data_retention: {
                name: "properties/123/dataRetentionSettings",
                resetUserDataOnNewActivity: false,
              },
            },
          };
        },
      },
    });
    const repo = new HostedRepository(env.DB as unknown as Database);
    const tenant = await repo.bootstrapTenant("user_retention_owner");
    const connection = await repo.createConnection(
      tenant.id,
      "google-retention-owner",
      "owner@example.test",
      "Retention",
      "[]",
    );
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));
    const encrypted = await cipher.encrypt(tenant.id, connection.id, {
      access_token: ACCESS_TOKEN,
      refresh_token: REFRESH_TOKEN,
      token_type: "Bearer",
      expiry: new Date(Date.now() + 3600000).toISOString(),
      granted_scopes: ["openid", "https://www.googleapis.com/auth/" + scope],
    });
    await repo.upsertCredential({
      tenantId: tenant.id,
      connectionId: connection.id,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      keyVersion: Number(encrypted.keyVersion),
    });
    await repo.saveToolGrants(tenant.id, connection.id, [
      {
        service: "analytics",
        toolName: name,
        enabled: true,
        allowDestructive: write,
        allowBillable: false,
      },
    ]);
    const token = await tokenFor("user_retention_owner");
    const call = async (override: Record<string, unknown> = {}) =>
      rpcJson(
        await rpc(
          env,
          "tools/call",
          { name, arguments: { ...args, connectionId: connection.id, ...override } },
          { token },
        ),
      );
    expect((await call()).error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(0);
    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      "analytics",
      "properties/123",
      "property",
      "Property",
      true,
      "{}",
    );
    if (!write) {
      if (name === "analytics_metadata_get") {
        expect((await call()).result.structuredContent.name).toBe("properties/123/metadata");
      } else {
        expect((await call()).result.structuredContent.data_retention.name).toBe(
          "properties/123/dataRetentionSettings",
        );
      }
    } else {
      const pending = await call();
      expect(pending.error.data.reason).toBe("approval_required");
      const approvalId = pending.error.data.elicitations[0].elicitationId as string;
      expect(
        await new ActionApprovals(repo).decide({
          id: approvalId,
          tenantId: tenant.id,
          userId: "user_retention_owner",
          decision: "approve",
          now: Date.now(),
        }),
      ).toBe("approved");
      expect((await call()).result.structuredContent.data_retention.name).toBe(
        "properties/123/dataRetentionSettings",
      );
    }
    expect(requests).toHaveLength(1);
    expect(requests[0]!.nativeTool).toMatchObject({
      name,
      arguments: args,
      allowWrite: write,
      allowDestructive: write,
      scopes: ["openid", "https://www.googleapis.com/auth/" + scope],
    });
    expect(requests[0]!.resourceId).toBe("properties/123");
    expect((await call({ property: "properties/456" })).error.data.detail).toBe("grant_denied");
    await repo.bootstrapTenant("user_retention_foreign");
    const foreign = await rpcJson(
      await rpc(
        env,
        "tools/call",
        { name, arguments: { ...args, connectionId: connection.id } },
        { token: await tokenFor("user_retention_foreign") },
      ),
    );
    expect(foreign.error.data.detail).toBe("connection_not_found");
    await repo.saveToolGrants(tenant.id, connection.id, [
      {
        service: "analytics",
        toolName: name,
        enabled: false,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);
    expect((await call()).error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(1);
    const audit = JSON.stringify(await repo.listAudit(tenant.id, 10));
    expect(audit).not.toContain(ACCESS_TOKEN);
    expect(audit).not.toContain(REFRESH_TOKEN);
  },
);

it.each([
  {
    name: "tasks_lists_get",
    scope: "tasks.readonly",
    write: false,
    destructive: false,
    args: { tasklist_id: "list-source-1234567890" },
  },
  {
    name: "tasks_lists_get",
    scope: "tasks",
    write: false,
    destructive: false,
    args: { tasklist_id: "@default" },
  },
  {
    name: "tasks_lists_rename",
    scope: "tasks",
    write: true,
    destructive: false,
    args: { tasklist_id: "list-source-1234567890", title: "Renamed" },
  },
  {
    name: "tasks_lists_delete",
    scope: "tasks",
    write: true,
    destructive: true,
    args: { tasklist_id: "list-source-1234567890" },
  },
  {
    name: "tasks_move",
    scope: "tasks",
    write: true,
    destructive: false,
    args: {
      tasklist_id: "list-source-1234567890",
      task_id: "task-1",
      destination_tasklist_id: "list-dest-1234567890",
      parent: "parent-1",
      previous: "previous-1",
    },
  },
])(
  "Tasks account lifecycle $name with $scope retains tenant and tool authority",
  async ({ name, scope, write, destructive, args }) => {
    const requests: ToolExecutionRequest[] = [];
    const env = await createEnv({
      __testToolRunner: {
        async execute(request) {
          requests.push(request);
          return { status: "ok", result: { id: "result" } };
        },
      },
    });
    const repo = new HostedRepository(env.DB as unknown as Database);
    const tenant = await repo.bootstrapTenant("user_tasks_lifecycle");
    const connection = await repo.createConnection(
      tenant.id,
      "google-tasks-lifecycle",
      "tasks@example.test",
      "Tasks",
      "[]",
    );
    const cipher = new CredentialCipher(parseCredentialKeys(CREDENTIAL_KEY));
    const encrypted = await cipher.encrypt(tenant.id, connection.id, {
      access_token: ACCESS_TOKEN,
      refresh_token: REFRESH_TOKEN,
      token_type: "Bearer",
      expiry: new Date(Date.now() + 3600000).toISOString(),
      granted_scopes: ["openid", "https://www.googleapis.com/auth/" + scope],
    });
    await repo.upsertCredential({
      tenantId: tenant.id,
      connectionId: connection.id,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      keyVersion: Number(encrypted.keyVersion),
    });
    const token = await tokenFor("user_tasks_lifecycle");
    const call = async () =>
      rpcJson(
        await rpc(
          env,
          "tools/call",
          { name, arguments: { ...args, connectionId: connection.id } },
          { token },
        ),
      );
    expect((await call()).error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(0);
    await repo.saveToolGrants(tenant.id, connection.id, [
      {
        service: "tasks",
        toolName: name,
        enabled: true,
        allowDestructive: destructive,
        allowBillable: false,
      },
    ]);
    expect((await call()).result.structuredContent).toEqual({ id: "result" });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.nativeTool).toMatchObject({
      name,
      arguments: args,
      allowWrite: write,
      allowDestructive: destructive,
    });
    expect(requests[0]!.resourceType).toBe("");
    expect(requests[0]!.resourceId).toBe("");
    await repo.bootstrapTenant("user_tasks_foreign");
    const foreign = await rpcJson(
      await rpc(
        env,
        "tools/call",
        { name, arguments: { ...args, connectionId: connection.id } },
        { token: await tokenFor("user_tasks_foreign") },
      ),
    );
    expect(foreign.error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(1);
    await repo.saveToolGrants(tenant.id, connection.id, [
      {
        service: "tasks",
        toolName: name,
        enabled: false,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);
    expect((await call()).error.data.detail).toBe("grant_denied");
    expect(requests).toHaveLength(1);
    const serialized = JSON.stringify({ audit: await repo.listAudit(tenant.id, 10) });
    expect(serialized).not.toContain(ACCESS_TOKEN);
    expect(serialized).not.toContain(REFRESH_TOKEN);
  },
);

describe("analytics user-level reads stay disabled for agents", () => {
  it("hides and denies audience, access-report and change-history tools in every mode", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const names = [
      "analytics_audience-exports_query",
      "analytics_audience-lists_query",
      "analytics_change-history",
      "analytics_access-report_account",
      "analytics_access-report_property",
      "analytics_subproperty-filters_create",
      "analytics_subproperty-filters_update",
      "analytics_rollup-source-links_create",
      "analytics_dv360-links_create",
      "analytics_dv360-links_update",
      "analytics_dv360-link-proposals_create",
      "analytics_dv360-link-proposals_approve",
      "analytics_dv360-link-proposals_cancel",
      "analytics_searchads-links_create",
      "analytics_searchads-links_update",
      "analytics_adsense-links_create",
      "analytics_firebase-links_create",
      "analytics_bigquery-links_create",
      "analytics_bigquery-links_update",
    ];
    for (const [user, mode] of [
      ["user_sensitive_all", "all"],
      ["user_sensitive_readonly", "read-only"],
      ["user_sensitive_custom", "custom"],
    ] as const) {
      const fixture = await connectWithAccessMode(
        env,
        user,
        mode,
        [
          "openid",
          "https://www.googleapis.com/auth/analytics.readonly",
          "https://www.googleapis.com/auth/analytics.edit",
        ],
        true,
      );
      const repo = new HostedRepository(env.DB as unknown as Database);
      await repo.upsertResourceGrant(
        fixture.tenantId,
        fixture.connectionId,
        "analytics",
        "properties/123",
        "property",
        "Test property",
        true,
        "{}",
      );
      await repo.saveToolGrants(
        fixture.tenantId,
        fixture.connectionId,
        names.map((toolName) => ({
          service: "analytics",
          toolName,
          enabled: true,
          allowDestructive: true,
          allowBillable: false,
        })),
      );
      const token = await tokenFor(user);
      const listed = await rpcJson(await rpc(env, "tools/list", undefined, { token }));
      const listedNames = listed.result.tools.map((tool: { name: string }) => tool.name);
      for (const name of names) {
        expect(listedNames).not.toContain(name);
      }

      const denied = await rpcJson(
        await rpc(
          env,
          "tools/call",
          {
            name: "analytics_audience-exports_query",
            arguments: {
              property: "properties/123",
              audience_export: "properties/123/audienceExports/abc",
            },
          },
          { token },
        ),
      );
      expect(denied.error).toBeDefined();

      const partner = await rpcJson(
        await rpc(
          env,
          "tools/call",
          {
            name: "analytics_dv360-links_create",
            arguments: {
              property: "properties/123",
              advertiser_id: "987",
              campaign_data_sharing: "false",
              cost_data_sharing: "false",
              ads_personalization: "false",
            },
          },
          { token },
        ),
      );
      expect(partner.error).toBeDefined();
    }
    expect(mock.requests).toHaveLength(0);
  });
});

describe("analytics settings writes require custom-mode exact approval", () => {
  it("covers pending, approve, consume and changed arguments for all three writes", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const fixture = await connectWithAccessMode(env, "user_settings_writes", "custom", [
      "openid",
      "https://www.googleapis.com/auth/analytics.readonly",
      "https://www.googleapis.com/auth/analytics.edit",
    ]);
    const repo = new HostedRepository(env.DB as unknown as Database);
    await repo.upsertResourceGrant(
      fixture.tenantId,
      fixture.connectionId,
      "analytics",
      "properties/123",
      "property",
      "Test property",
      true,
      "{}",
    );
    const tools = [
      "analytics_attribution_update",
      "analytics_google-signals_update",
      "analytics_reporting-identity_update",
    ];
    await repo.saveToolGrants(
      fixture.tenantId,
      fixture.connectionId,
      tools.map((toolName) => ({
        service: "analytics",
        toolName,
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      })),
    );
    const token = await tokenFor("user_settings_writes");
    const calls = [
      {
        name: "analytics_attribution_update",
        arguments: { property: "properties/123", model: "GOOGLE_PAID_CHANNELS_LAST_CLICK" },
      },
      {
        name: "analytics_google-signals_update",
        arguments: { property: "properties/123", state: "GOOGLE_SIGNALS_DISABLED" },
      },
      {
        name: "analytics_reporting-identity_update",
        arguments: { property: "properties/123", identity: "OBSERVED" },
      },
    ];

    const approvals = new ActionApprovals(repo);
    for (const params of calls) {
      const pending = await rpcJson(await rpc(env, "tools/call", params, { token }));
      expect(pending.error.data.reason).toBe("approval_required");
      expect(mock.requests).toHaveLength(calls.indexOf(params));
      const approvalId = pending.error.data.elicitations[0].elicitationId as string;
      expect(
        await approvals.decide({
          id: approvalId,
          tenantId: fixture.tenantId,
          userId: "user_settings_writes",
          decision: "approve",
          now: Date.now(),
        }),
      ).toBe("approved");

      const approved = await rpcJson(await rpc(env, "tools/call", params, { token }));
      expect(approved.result).toBeDefined();
      expect(mock.requests.at(-1)?.nativeTool).toMatchObject({
        name: params.name,
        arguments: params.arguments,
      });
    }

    const replay = await rpcJson(await rpc(env, "tools/call", calls[0]!, { token }));
    expect(replay.error.data.reason).toBe("approval_consumed");
    expect(mock.requests).toHaveLength(calls.length);

    const changed = await rpcJson(
      await rpc(
        env,
        "tools/call",
        {
          name: "analytics_attribution_update",
          arguments: { property: "properties/123", model: "PAID_AND_ORGANIC_CHANNELS_DATA_DRIVEN" },
        },
        { token },
      ),
    );
    expect(changed.error.data.reason).toBe("approval_required");
    expect(mock.requests).toHaveLength(calls.length);
  });
});

describe("analytics reviewed mutations are approval-scoped", () => {
  it("gates every analytics write in the catalogue", () => {
    const unscoped = EXECUTABLE_TOOLS.filter(
      (tool) => tool.service === "analytics" && tool.write,
    ).filter((tool) => !approvalScopedTool(tool.name));
    expect(unscoped.map((tool) => tool.name)).toEqual([]);
  });

  it("dispatches account, stream and property writes only after owner approval", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const fixture = await connectWithAccessMode(env, "user_mutation_modes", "custom", [
      "openid",
      "https://www.googleapis.com/auth/analytics.readonly",
      "https://www.googleapis.com/auth/analytics.edit",
    ]);
    const repo = new HostedRepository(env.DB as unknown as Database);
    await repo.upsertResourceGrant(
      fixture.tenantId,
      fixture.connectionId,
      "analytics",
      "properties/123",
      "property",
      "Test property",
      true,
      "{}",
    );
    await repo.upsertResourceGrant(
      fixture.tenantId,
      fixture.connectionId,
      "analytics",
      "accounts/987",
      "account",
      "Test account",
      true,
      "{}",
    );
    const tools = [
      "analytics_account-resources_update",
      "analytics_event-edit-rules_create",
      "analytics_calculated-metrics_create",
    ];
    await repo.saveToolGrants(
      fixture.tenantId,
      fixture.connectionId,
      tools.map((toolName) => ({
        service: "analytics",
        toolName,
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      })),
    );
    const token = await tokenFor("user_mutation_modes");
    const calls = [
      {
        name: "analytics_account-resources_update",
        arguments: { account: "accounts/987", display_name: "Renamed" },
      },
      {
        name: "analytics_event-edit-rules_create",
        arguments: {
          property: "properties/123",
          resource_id: "456",
          display_name: "Clean",
          event_conditions_json: "[{}]",
          parameter_mutations_json: "[{}]",
        },
      },
      {
        name: "analytics_calculated-metrics_create",
        arguments: {
          property: "properties/123",
          calculated_metric_id: "revenue_per_user",
          display_name: "Revenue per user",
          formula: "totalRevenue/activeUsers",
          metric_unit: "CURRENCY",
        },
      },
    ];

    const approvals = new ActionApprovals(repo);
    for (const params of calls) {
      const pending = await rpcJson(await rpc(env, "tools/call", params, { token }));
      expect(pending.error.data.reason).toBe("approval_required");
      expect(mock.requests).toHaveLength(calls.indexOf(params));
      const approvalId = pending.error.data.elicitations[0].elicitationId as string;
      expect(
        await approvals.decide({
          id: approvalId,
          tenantId: fixture.tenantId,
          userId: "someone_else",
          decision: "approve",
          now: Date.now(),
        }),
      ).not.toBe("approved");
      expect(
        await approvals.decide({
          id: approvalId,
          tenantId: fixture.tenantId,
          userId: "user_mutation_modes",
          decision: "approve",
          now: Date.now(),
        }),
      ).toBe("approved");
      const approved = await rpcJson(await rpc(env, "tools/call", params, { token }));
      expect(approved.result).toBeDefined();
      expect(mock.requests.at(-1)?.nativeTool).toMatchObject({
        name: params.name,
        arguments: params.arguments,
      });
    }

    const replay = await rpcJson(await rpc(env, "tools/call", calls[0]!, { token }));
    expect(replay.error.data.reason).toBe("approval_consumed");
    expect(mock.requests).toHaveLength(calls.length);
  });
});

describe("billable saved report authorization", () => {
  const BIGQUERY_SCOPE = "https://www.googleapis.com/auth/bigquery";
  const CALL = {
    name: "bigquery_saved_report",
    arguments: {
      report: "google_ads_campaign_daily",
      project: "customer-proj",
      start_date: "2026-12-01",
      end_date: "2026-12-07",
    },
  };

  async function setup(
    env: Env,
    user: string,
    mode: "all" | "read-only" | "custom",
    options: { allowBillable?: boolean; grantProject?: string | null; grantEnabled?: boolean } = {},
  ) {
    const { connectionId, tenantId } = await connectWithAccessMode(env, user, mode, [
      "openid",
      BIGQUERY_SCOPE,
    ]);
    const repo = new HostedRepository(env.DB as unknown as Database);
    if (options.grantProject !== null) {
      await repo.upsertResourceGrant(
        tenantId,
        connectionId,
        "bigquery",
        options.grantProject ?? "customer-proj",
        "project",
        "Test BigQuery project",
        options.grantEnabled ?? true,
        "{}",
      );
    }
    if (mode === "custom") {
      await repo.saveToolGrants(tenantId, connectionId, [
        {
          service: "bigquery",
          toolName: "bigquery_saved_report",
          enabled: true,
          allowDestructive: false,
          allowBillable: options.allowBillable ?? false,
          billableProject: options.allowBillable ? (options.grantProject ?? "customer-proj") : "",
        },
      ]);
    }
    return { repo, tenantId, connectionId };
  }

  for (const mode of ["all", "read-only"] as const) {
    it(`never advertises or synthesizes the billable report in ${mode} mode`, async () => {
      const mock = mockToolRunner();
      const env = await createEnv({ __testToolRunner: mock.runner });
      const fixture = await setup(env, `bq_${mode.replace("-", "_")}`, mode);
      const token = await tokenFor(`bq_${mode.replace("-", "_")}`);

      const listed = await rpcJson(await rpc(env, "tools/list", undefined, { token }));
      const names = listed.result.tools.map((tool: { name: string }) => tool.name);
      expect(names).not.toContain("bigquery_saved_report");

      const denied = await rpcJson(
        await rpc(env, "tools/call", { ...CALL, connectionId: fixture.connectionId }, { token }),
      );
      expect(denied.error.data.detail).toBe("grant_denied");
      expect(mock.requests).toHaveLength(0);
    });
  }

  it("requires the explicit billable opt-in even with a shared project", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const fixture = await setup(env, "bq_no_optin", "custom", { allowBillable: false });
    const token = await tokenFor("bq_no_optin");

    const listed = await rpcJson(await rpc(env, "tools/list", undefined, { token }));
    expect(listed.result.tools.map((tool: { name: string }) => tool.name)).not.toContain(
      "bigquery_saved_report",
    );

    const denied = await rpcJson(
      await rpc(env, "tools/call", { ...CALL, connectionId: fixture.connectionId }, { token }),
    );
    expect(denied.error.data.detail).toBe("grant_denied");
    expect(mock.requests).toHaveLength(0);
  });

  it("requires a real project grant even with the billable opt-in", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const fixture = await setup(env, "bq_no_grant", "custom", {
      allowBillable: true,
      grantProject: null,
    });
    const token = await tokenFor("bq_no_grant");

    const denied = await rpcJson(
      await rpc(env, "tools/call", { ...CALL, connectionId: fixture.connectionId }, { token }),
    );
    expect(denied.error.data.detail).toBe("grant_denied");
    expect(mock.requests).toHaveLength(0);
  });

  it("dispatches with the exact granted project when the owner opts in", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const fixture = await setup(env, "bq_owner", "custom", { allowBillable: true });
    const token = await tokenFor("bq_owner");

    const listed = await rpcJson(await rpc(env, "tools/list", undefined, { token }));
    expect(listed.result.tools.map((tool: { name: string }) => tool.name)).toContain(
      "bigquery_saved_report",
    );

    const called = await rpcJson(
      await rpc(env, "tools/call", { ...CALL, connectionId: fixture.connectionId }, { token }),
    );
    expect(called.error).toBeUndefined();
    expect(mock.requests).toHaveLength(1);
    expect(mock.requests[0]).toMatchObject({ service: "bigquery", resourceId: "customer-proj" });
    expect(mock.requests[0]!.nativeTool).toMatchObject({
      name: "bigquery_saved_report",
      allowBillable: true,
    });
  });

  it("denies a foreign project and dispatches nothing", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const fixture = await setup(env, "bq_foreign", "custom", { allowBillable: true });
    const token = await tokenFor("bq_foreign");

    const denied = await rpcJson(
      await rpc(
        env,
        "tools/call",
        {
          ...CALL,
          connectionId: fixture.connectionId,
          arguments: { ...CALL.arguments, project: "foreign-proj" },
        },
        { token },
      ),
    );
    expect(denied.error.data.detail).toBe("grant_denied");
    expect(mock.requests).toHaveLength(0);
  });

  it("stops dispatching after the owner revokes the billable opt-in", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const fixture = await setup(env, "bq_revoke", "custom", { allowBillable: true });
    const token = await tokenFor("bq_revoke");

    const allowed = await rpcJson(
      await rpc(env, "tools/call", { ...CALL, connectionId: fixture.connectionId }, { token }),
    );
    expect(allowed.error).toBeUndefined();
    expect(mock.requests).toHaveLength(1);

    await fixture.repo.saveToolGrants(fixture.tenantId, fixture.connectionId, [
      {
        service: "bigquery",
        toolName: "bigquery_saved_report",
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);

    const revoked = await rpcJson(
      await rpc(env, "tools/call", { ...CALL, connectionId: fixture.connectionId }, { token }),
    );
    expect(revoked.error.data.detail).toBe("grant_denied");
    expect(mock.requests).toHaveLength(1);
  });

  it("does not bill an All-mode project just because the tool is toggled in Custom", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const fixture = await setup(env, "bq_all_to_custom", "all");
    const token = await tokenFor("bq_all_to_custom");

    // All mode auto-enables the project; switch to Custom without confirming it.
    await fixture.repo.updateConnectionAccessMode(fixture.tenantId, fixture.connectionId, "custom");
    await fixture.repo.saveToolGrants(fixture.tenantId, fixture.connectionId, [
      {
        service: "bigquery",
        toolName: "bigquery_saved_report",
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);

    const denied = await rpcJson(
      await rpc(env, "tools/call", { ...CALL, connectionId: fixture.connectionId }, { token }),
    );
    expect(denied.error.data.detail).toBe("grant_denied");
    expect(mock.requests).toHaveLength(0);

    // The explicit opt-in is the confirmation step that makes it billable.
    await fixture.repo.saveToolGrants(fixture.tenantId, fixture.connectionId, [
      {
        service: "bigquery",
        toolName: "bigquery_saved_report",
        enabled: true,
        allowDestructive: false,
        allowBillable: true,
        billableProject: "customer-proj",
      },
    ]);
    const allowed = await rpcJson(
      await rpc(env, "tools/call", { ...CALL, connectionId: fixture.connectionId }, { token }),
    );
    expect(allowed.error).toBeUndefined();
    expect(mock.requests).toHaveLength(1);
    expect(mock.requests[0]!.nativeTool).toMatchObject({ allowBillable: true });
  });

  it("saving the opt-in while in All mode is inert until Custom", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const fixture = await setup(env, "bq_direct_save", "all");
    const token = await tokenFor("bq_direct_save");

    await fixture.repo.saveToolGrants(fixture.tenantId, fixture.connectionId, [
      {
        service: "bigquery",
        toolName: "bigquery_saved_report",
        enabled: true,
        allowDestructive: false,
        allowBillable: true,
        billableProject: "",
      },
    ]);

    const listed = await rpcJson(await rpc(env, "tools/list", undefined, { token }));
    expect(listed.result.tools.map((tool: { name: string }) => tool.name)).not.toContain(
      "bigquery_saved_report",
    );
    const denied = await rpcJson(
      await rpc(env, "tools/call", { ...CALL, connectionId: fixture.connectionId }, { token }),
    );
    expect(denied.error.data.detail).toBe("grant_denied");
    expect(mock.requests).toHaveLength(0);

    await fixture.repo.updateConnectionAccessMode(fixture.tenantId, fixture.connectionId, "custom");
    const customList = await rpcJson(await rpc(env, "tools/list", undefined, { token }));
    expect(customList.result.tools.map((tool: { name: string }) => tool.name)).not.toContain(
      "bigquery_saved_report",
    );
    const stillDenied = await rpcJson(
      await rpc(env, "tools/call", { ...CALL, connectionId: fixture.connectionId }, { token }),
    );
    expect(stillDenied.error.data.detail).toBe("grant_denied");
    expect(mock.requests).toHaveLength(0);
  });

  it("stops dispatching after the confirmed project is replaced", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const fixture = await setup(env, "bq_swap", "custom", { allowBillable: true });
    const token = await tokenFor("bq_swap");

    await fixture.repo.upsertResourceGrant(
      fixture.tenantId,
      fixture.connectionId,
      "bigquery",
      "other-proj",
      "project",
      "Other project",
      true,
      "{}",
    );
    await fixture.repo.upsertResourceGrant(
      fixture.tenantId,
      fixture.connectionId,
      "bigquery",
      "customer-proj",
      "project",
      "Customer project",
      false,
      "{}",
    );

    const denied = await rpcJson(
      await rpc(env, "tools/call", { ...CALL, connectionId: fixture.connectionId }, { token }),
    );
    expect(denied.error.data.detail).toBe("grant_denied");
    expect(mock.requests).toHaveLength(0);
  });

  it("stops dispatching when the shared project is disabled", async () => {
    const mock = mockToolRunner();
    const env = await createEnv({ __testToolRunner: mock.runner });
    const fixture = await setup(env, "bq_disabled_grant", "custom", { allowBillable: true });
    const token = await tokenFor("bq_disabled_grant");

    await fixture.repo.upsertResourceGrant(
      fixture.tenantId,
      fixture.connectionId,
      "bigquery",
      "customer-proj",
      "project",
      "Test BigQuery project",
      false,
      "{}",
    );

    const denied = await rpcJson(
      await rpc(env, "tools/call", { ...CALL, connectionId: fixture.connectionId }, { token }),
    );
    expect(denied.error.data.detail).toBe("grant_denied");
    expect(mock.requests).toHaveLength(0);
  });
});
