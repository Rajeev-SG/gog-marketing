/** Integration checks: real Clerk-format JWT verification and native D1, fake BAPI only. */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { HostedRepository } from "../../../state/src/repository.js";
import { loadMigrationSql, splitMigrationStatements } from "../../../state/src/dev-migrations.js";
import type { Database } from "../../../state/src/types.js";
import worker, { type Env } from "../index.js";
import {
  buildCookieRequest,
  generateTestKey,
  signTestToken,
  type TestKeyPair,
} from "../test-helpers.js";

const origin = "https://test.example.com";
const issuer = "https://oriented-wombat-2813.clerk.accounts.dev";
const nativeRoute = vi.hoisted(() => vi.fn());
vi.mock("agents", () => ({ routeAgentRequest: nativeRoute }));

const owner = "user_chat_owner";
const cohortA = "user_CohortA";
const cohortB = "user_CohortB";
let mf: Miniflare;
let env: Env;
let keys: TestKeyPair;
let repo: HostedRepository;
let expiresAt: number;
const assets = vi.fn((_request: Request) =>
  Promise.resolve(
    new Response('<html><head></head><body><div id="root"></div></body></html>', {
      headers: { "content-type": "text/html" },
    }),
  ),
);

beforeAll(async () => {
  keys = await generateTestKey();
  mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: "chat-integration",
          modules: true,
          compatibilityDate: "2024-12-01",
          script: "export default { fetch() { return new Response('unused'); } };",
          d1Databases: { DB: "chat-integration" },
        },
      ],
    }),
  );
  const db = await mf.getD1Database("DB");
  for (const file of [
    "0001_initial_schema.sql",
    "0002_oauth_states_discovery.sql",
    "0005_tool_grants.sql",
    "0010_tool_billable_project.sql",
    "0007_chat_threads.sql",
  ])
    for (const statement of splitMigrationStatements(loadMigrationSql(file)))
      await db.prepare(statement).run();
  env = {
    DB: db as unknown as D1Database,
    CLERK_SECRET_KEY: "sk_test_chat_fixture_only",
    CLERK_PUBLISHABLE_KEY: "pk_test_b3JpZW50ZWQtd29tYmF0LTI4MTMuY2xlcmsuYWNjb3VudHMuZGV2JA",
    CLERK_ISSUER: issuer,
    CLERK_AUTHORIZED_PARTIES: origin,
    CLERK_JWT_KEY: keys.publicPem,
    CHAT_OWNER_USER_ID: owner,
    ASSETS: { fetch: assets } as unknown as Fetcher,
  };
  repo = new HostedRepository(db as unknown as Database);
});
afterEach(() => {
  nativeRoute.mockReset();
  vi.unstubAllGlobals();
  assets.mockClear();
});
afterAll(async () => {
  await mf?.dispose();
});

async function signed(
  path: string,
  user = owner,
  extraHeaders: Record<string, string> = {},
  sessionId = "sess_test_123",
) {
  const token = await signTestToken(
    { sub: user, azp: origin, iss: issuer, sid: sessionId },
    keys.privateJwk,
  );
  const cookie = buildCookieRequest(origin + path, token);
  const headers = new Headers(cookie.headers);
  for (const [name, value] of Object.entries(extraHeaders)) headers.set(name, value);
  return new Request(cookie, { headers });
}

function clerkSessionFixture(sessions: Record<string, { user: string; status?: string }>) {
  const network = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input : input.url,
    );
    if (url.origin !== "https://api.clerk.com" || !url.pathname.startsWith("/v1/sessions/"))
      throw new Error("Unexpected fixture network request");
    const fixture = sessions[url.pathname.split("/").at(-1)!];
    if (!fixture) throw new Error("Unexpected fixture session");
    return Response.json({
      object: "session",
      id: url.pathname.split("/").at(-1)!,
      client_id: "client_test",
      user_id: fixture.user,
      status: fixture.status ?? "active",
      expire_at: Date.now() + 3600000,
      abandon_at: Date.now() + 3600000,
      created_at: Date.now() - 60000,
      updated_at: Date.now(),
      last_active_at: Date.now(),
      actor: null,
    });
  });
  vi.stubGlobal("fetch", network);
  return network;
}
function clerkSession(status = "active", userId = owner, expiry = Date.now() + 3600000) {
  expiresAt = expiry;
  const network = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input : input.url,
    );
    if (url.origin !== "https://api.clerk.com" || !url.pathname.startsWith("/v1/sessions/")) {
      throw new Error("Unexpected fixture network request");
    }
    return Response.json({
      object: "session",
      id: "sess_test_123",
      client_id: "client_test",
      user_id: userId,
      status,
      expire_at: expiry,
      abandon_at: expiry,
      created_at: Date.now() - 60000,
      updated_at: Date.now(),
      last_active_at: Date.now(),
      actor: null,
    });
  });
  vi.stubGlobal("fetch", network);
  return network;
}

describe("integrated chat identity boundary", () => {
  it("admits exactly two cohort tenants while preserving the owner digest and isolating threads", async () => {
    const tenantA = await repo.bootstrapTenant(cohortA);
    const tenantB = await repo.bootstrapTenant(cohortB);
    const cohortEnv = {
      ...env,
      CHAT_COHORT_USER_IDS: ` ${cohortA} , ${cohortB} `,
    };
    clerkSessionFixture({
      sess_test_123: { user: owner },
      sess_cohort_a: { user: cohortA },
      sess_cohort_b: { user: cohortB },
    });
    const { ChatThreads } = await import("./threads.js");
    const { chatConversationDigest } = await import("./access.js");
    const registryA = new ChatThreads(repo, tenantA.id);
    const registryB = new ChatThreads(repo, tenantB.id);
    const threadA = (await registryA.create("Cohort A"))!;
    const threadB = (await registryB.create("Cohort B"))!;
    const ownerTenant = await repo.bootstrapTenant(owner);
    const ownerMeta = await worker.fetch(await signed("/api/chat/session?thread=original"), env);
    const ownerData = (await ownerMeta.json()) as { conversation: string };
    expect(ownerData.conversation).toBe(await chatConversationDigest(ownerTenant!.id));

    const metaA = await worker.fetch(
      await signed("/api/chat/session?thread=" + threadA.id, cohortA, {}, "sess_cohort_a"),
      cohortEnv,
    );
    const metaB = await worker.fetch(
      await signed("/api/chat/session?thread=" + threadB.id, cohortB, {}, "sess_cohort_b"),
      cohortEnv,
    );
    expect(metaA.status).toBe(200);
    expect(metaB.status).toBe(200);
    const dataA = (await metaA.json()) as { conversation: string; draftKey: string };
    const dataB = (await metaB.json()) as { conversation: string; draftKey: string };
    expect(dataA.conversation).not.toBe(dataB.conversation);
    expect(dataA.draftKey).toBe(dataA.conversation);
    expect(
      (
        await worker.fetch(
          await signed("/api/chat/session?thread=" + threadB.id, cohortA, {}, "sess_cohort_a"),
          cohortEnv,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await worker.fetch(
          await signed(
            "/agents/chat/" + dataB.conversation + "/get-messages",
            cohortA,
            {},
            "sess_cohort_a",
          ),
          cohortEnv,
        )
      ).status,
    ).toBe(404);
  });

  it("fails closed on malformed cohort configuration and remains owner-only when absent", async () => {
    const foreign = await repo.bootstrapTenant("user_not_invited");
    const malformed = { ...env, CHAT_COHORT_USER_IDS: cohortA + ",not-a-user-id" };
    clerkSession();
    expect(await worker.fetch(await signed("/api/chat/session"), env)).toHaveProperty(
      "status",
      200,
    );
    const invited = await worker.fetch(await signed("/api/chat/session", "user_not_invited"), {
      ...env,
      CHAT_COHORT_USER_IDS: cohortA,
    });
    expect(invited.status).toBe(403);
    expect(foreign.id).toBeTruthy();
    const malformedOwner = await worker.fetch(await signed("/api/chat/session"), malformed);
    expect(malformedOwner.status).toBe(503);
    expect(await malformedOwner.json()).toEqual({ error: "Chat is not available." });
  });

  it("rejects a cohort member whose live Clerk session belongs to a different user or is revoked", async () => {
    const cohortEnv = { ...env, CHAT_COHORT_USER_IDS: `${cohortA},${cohortB}` };
    clerkSessionFixture({
      sess_test_123: { user: owner },
      sess_cohort_a: { user: "user_session_foreign", status: "active" },
      sess_cohort_b: { user: cohortB, status: "revoked" },
    });
    expect(
      (
        await worker.fetch(
          await signed("/api/chat/session", cohortA, {}, "sess_cohort_a"),
          cohortEnv,
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await worker.fetch(
          await signed("/api/chat/session", cohortB, {}, "sess_cohort_b"),
          cohortEnv,
        )
      ).status,
    ).toBe(401);
  });

  it("rejects a suspended tenant even with a valid owner session", async () => {
    const tenant = await repo.bootstrapTenant(owner);
    const network = clerkSession();
    await env.DB.prepare("UPDATE hosted_tenants SET status = 'suspended' WHERE id = ?")
      .bind(tenant.id)
      .run();
    try {
      const response = await worker.fetch(await signed("/api/chat/session"), env);
      expect(response.status).toBe(503);
      expect(network).not.toHaveBeenCalled();
    } finally {
      await env.DB.prepare("UPDATE hosted_tenants SET status = 'active' WHERE id = ?")
        .bind(tenant.id)
        .run();
    }
  });

  it("fails closed without owner configuration but leaves the existing tenant API working", async () => {
    const request = await signed("/api/chat/session");
    expect((await worker.fetch(request, { ...env, CHAT_OWNER_USER_ID: "" })).status).toBe(503);
    const existing = await worker.fetch(await signed("/api/tenant"), {
      ...env,
      CHAT_OWNER_USER_ID: "",
    });
    expect(existing.status).toBe(200);
    expect(await existing.json()).toMatchObject({ userId: owner, status: "active" });
  });

  it.each(["/api/chat/session", "/agents/chat/owner/get-messages", "/agents/chat/owner"])(
    "rejects anonymous %s without model/history access",
    async (path) => {
      const network = clerkSession();
      const response = await worker.fetch(new Request(origin + path), env);
      expect(response.status).toBe(401);
      expect(network).not.toHaveBeenCalled();
      expect(assets).not.toHaveBeenCalled();
    },
  );

  it("rejects a valid different Clerk user before checking the owner's session", async () => {
    const network = clerkSession();
    expect(
      (await worker.fetch(await signed("/api/chat/session", "user_another"), env)).status,
    ).toBe(403);
    expect(network).not.toHaveBeenCalled();
  });

  it("returns only safe owner session metadata with an opaque conversation and millisecond expiry", async () => {
    clerkSession();
    const response = await worker.fetch(await signed("/api/chat/session"), env);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const data = (await response.json()) as Record<string, unknown>;
    expect(data).toMatchObject({ model: "deepseek/deepseek-v4.1-flash-1017", expiresAt });
    expect(data.conversation).toMatch(/^[a-f0-9]{64}$/);
    const tenant = await repo.getTenantByClerkId(owner);
    const serialized = JSON.stringify(data);
    expect(serialized).not.toContain(tenant!.id);
    expect(serialized).not.toContain("sk_test");
    expect(serialized).not.toContain("sess_test");
    expect(serialized).not.toContain(owner);
  });

  it.each(["revoked", "expired", "ended"])(
    "rejects a still-signed JWT when the Clerk session is %s",
    async (status) => {
      clerkSession(status);
      expect((await worker.fetch(await signed("/api/chat/session"), env)).status).toBe(401);
    },
  );

  it("rejects an expired active-session timestamp rather than multiplying its milliseconds", async () => {
    clerkSession("active", owner, Date.now() - 1000);
    expect((await worker.fetch(await signed("/api/chat/session"), env)).status).toBe(401);
  });

  it("rejects a live session belonging to a different user", async () => {
    clerkSession("active", "user_foreign");
    expect((await worker.fetch(await signed("/api/chat/session"), env)).status).toBe(401);
  });

  it("does not expose raw provider errors if Clerk refuses the session check", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          { errors: [{ message: "private-fixture-do-not-echo", code: "invalid" }] },
          { status: 401 },
        ),
      ),
    );
    const response = await worker.fetch(await signed("/api/chat/session"), env);
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("private-fixture-do-not-echo");
  });

  it("denies forged conversation history before touching the native agent namespace", async () => {
    clerkSession();
    const response = await worker.fetch(
      await signed("/agents/chat/" + "a".repeat(64) + "/get-messages"),
      env,
    );
    expect(response.status).toBe(404);
    expect(assets).not.toHaveBeenCalled();
  });

  it("denies cross-origin sockets and unknown agent classes", async () => {
    clerkSession();
    const metadata = (await (
      await worker.fetch(await signed("/api/chat/session"), env)
    ).json()) as { conversation: string };
    const response = await worker.fetch(
      await signed("/agents/chat/" + metadata.conversation, owner, {
        Origin: "https://evil.example",
        Upgrade: "websocket",
      }),
      env,
    );
    expect(response.status).toBe(403);
    const unknown = await worker.fetch(await signed("/agents/other/owner"), env);
    expect(unknown.status).toBe(404);
  });

  it("serves the owner chat HTML with Clerk and never serves raw chat.html publicly", async () => {
    clerkSession();
    const response = await worker.fetch(await signed("/chat"), env);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-security-policy")).toContain("wss://test.example.com");
    expect(await response.text()).toContain("clerk.browser.js");
    expect(assets).toHaveBeenCalledTimes(1);
    expect(new URL(assets.mock.calls[0]![0].url).pathname).toBe("/chat.html");
    expect((await worker.fetch(new Request(origin + "/chat.html"), env)).status).toBe(404);
  });
  it("delivers the WebMCP origin-trial header only on matching first-party chat HTML", async () => {
    clerkSession();
    const token = "origin-trial-placeholder-not-a-real-token";
    const trialEnv = {
      ...env,
      GOG_HOSTED_CANONICAL_ORIGIN: origin,
      GOG_WEBMCP_ORIGIN_TRIAL_TOKEN: token,
    };
    const page = await worker.fetch(await signed("/chat"), trialEnv);
    expect(page.status).toBe(200);
    expect(page.headers.get("Origin-Trial")).toBe(token);

    // Other routes and mismatched origins never receive the token.
    const meta = await worker.fetch(await signed("/api/chat/session"), trialEnv);
    expect(meta.headers.get("Origin-Trial")).toBeNull();
    const mismatch = await worker.fetch(await signed("/chat"), {
      ...trialEnv,
      GOG_HOSTED_CANONICAL_ORIGIN: "https://other.example",
    });
    expect(mismatch.status).toBe(200);
    expect(mismatch.headers.get("Origin-Trial")).toBeNull();
    const unset = await worker.fetch(await signed("/chat"), env);
    expect(unset.headers.get("Origin-Trial")).toBeNull();
  });

  it("authenticates thread CRUD, blocks CSRF/forged ownership and keeps failed purge fail-closed", async () => {
    clerkSession();
    const mutate = async (path: string, method: string, body: unknown, originHeader = origin) => {
      const base = await signed(path, owner, {
        Origin: originHeader,
        "Content-Type": "application/json",
      });
      return worker.fetch(
        new Request(base, {
          method,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
        env,
      );
    };
    expect((await worker.fetch(new Request(origin + "/api/chat/threads"), env)).status).toBe(401);
    expect((await worker.fetch(await signed("/api/chat/threads", "other-user"), env)).status).toBe(
      403,
    );
    expect(
      (await mutate("/api/chat/threads", "POST", { title: "bad" }, "https://evil.example")).status,
    ).toBe(403);
    expect(
      (await mutate("/api/chat/threads", "POST", { title: "bad", tenantId: "forged" })).status,
    ).toBe(400);
    const response = await mutate("/api/chat/threads", "POST", { title: "Thread API test" });
    expect(response.status).toBe(201);
    const { thread } = (await response.json()) as { thread: { id: string } };
    const meta = await worker.fetch(await signed("/api/chat/session?thread=" + thread.id), env);
    expect(meta.status).toBe(200);
    const value = (await meta.json()) as {
      conversation: string;
      draftKey: string;
      thread: { title: string };
    };
    expect(value.thread.title).toBe("Thread API test");
    expect(value.draftKey).toBe(value.conversation);
    const rename = await mutate("/api/chat/threads/" + thread.id, "PATCH", {
      title: "Renamed API test",
    });
    expect(rename.status).toBe(200);
    const { ChatThreads } = await import("./threads.js");
    const other = await repo.bootstrapTenant("other-thread-owner");
    const foreign = (await new ChatThreads(repo, other.id).create())!;
    expect(
      (await worker.fetch(await signed("/api/chat/session?thread=" + foreign.id), env)).status,
    ).toBe(404);
    expect(
      (
        await worker.fetch(
          await signed("/agents/chat/" + foreign.conversation + "/get-messages"),
          env,
        )
      ).status,
    ).toBe(404);
    // This fixture deliberately has no DO namespace: cleanup must report pending,
    // yet the index must already deny history/upgrades/inference and permit retry.
    expect((await mutate("/api/chat/threads/" + thread.id, "DELETE", undefined)).status).toBe(503);
    const listing = (await (await worker.fetch(await signed("/api/chat/threads"), env)).json()) as {
      pendingDeletions: { id: string; draftKey: string }[];
    };
    expect(listing.pendingDeletions).toContainEqual({
      id: thread.id,
      draftKey: value.conversation,
    });
    expect(
      (await worker.fetch(await signed("/api/chat/session?thread=" + thread.id), env)).status,
    ).toBe(404);
    expect((await mutate("/api/chat/threads/" + thread.id, "DELETE", undefined)).status).toBe(503);
  });
  it("preserves a valid thread deep link through sign-in without reflecting unsafe input", async () => {
    const id = "00000000-0000-4000-8000-000000000001";
    const response = await worker.fetch(new Request(origin + "/chat?thread=" + id), env);
    expect(await response.text()).toContain('"fallbackRedirectUrl":"/chat?thread=' + id + '"');
    const invalid = await worker.fetch(
      new Request(origin + "/chat?thread=" + encodeURIComponent("');alert(1)//")),
      env,
    );
    expect(await invalid.text()).not.toContain("alert(1)");
  });
  it("serves the descriptive public homepage without authentication or credential bootstrap", async () => {
    const response = await worker.fetch(new Request(origin + "/about"), env);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    const text = await response.text();
    expect(text).toContain("What we access and who processes it");
    expect(text).not.toContain("clerk.browser.js");
    expect(text).not.toContain(env.CLERK_SECRET_KEY);
    expect(
      (await worker.fetch(new Request(origin + "/about", { method: "POST" }), env)).status,
    ).toBe(405);
  });
  it("acknowledges only the SDK's completed destroy signal; unknown purge failures stay pending", async () => {
    clerkSession();
    const tenant = await repo.bootstrapTenant(owner);
    const { ChatThreads } = await import("./threads.js");
    const registry = new ChatThreads(repo, tenant.id);
    const thread = (await registry.create("Purge acknowledgement"))!;
    const del = async () =>
      worker.fetch(
        new Request(
          await signed("/api/chat/threads/" + thread.id, owner, {
            Origin: origin,
            "Content-Type": "application/json",
          }),
          { method: "DELETE" },
        ),
        { ...env, Chat: {} as DurableObjectNamespace },
      );
    nativeRoute.mockRejectedValueOnce(new Error("Unexpected cleanup failure"));
    expect((await del()).status).toBe(503);
    expect((await registry.get(thread.id, true))?.purged).toBe(0);
    expect(await registry.get(thread.id)).toBeNull();
    nativeRoute.mockRejectedValueOnce(new Error("destroyed"));
    expect((await del()).status).toBe(204);
    expect((await registry.get(thread.id, true))?.purged).toBe(1);
    expect(await registry.pendingDeletions()).not.toContainEqual({
      id: thread.id,
      draftKey: thread.conversation,
    });
    nativeRoute.mockClear();
    expect((await del()).status).toBe(204);
    expect(nativeRoute).not.toHaveBeenCalled();
  });

  it("diagnoses access only for the verified owner tenant", async () => {
    clerkSession();
    const mine = await repo.bootstrapTenant(owner);
    const other = await repo.bootstrapTenant("user_other_tenant");
    const { scopesForServices } = await import("../scopes.js");
    const connection = await repo.createConnection(
      mine.id,
      "google-sub-mine",
      "owner-account@example.com",
      "Owner account",
      JSON.stringify(scopesForServices(["analytics"])),
    );
    await repo.upsertResourceGrant(
      mine.id,
      connection.id,
      "analytics",
      "properties/1",
      "property",
      "Main property",
      true,
      "{}",
    );
    await repo.saveToolGrants(mine.id, connection.id, [
      {
        service: "analytics",
        toolName: "analytics_properties_get",
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);
    await repo.updateConnectionDiscovery(
      mine.id,
      connection.id,
      "ok",
      "",
      new Date().toISOString(),
    );
    const foreign = await repo.createConnection(
      other.id,
      "google-sub-other",
      "other-tenant@example.com",
      "Other tenant",
      JSON.stringify(scopesForServices(["analytics"])),
    );

    const anonymous = await worker.fetch(
      new Request(origin + "/api/chat/access/diagnose?service=analytics"),
      env,
    );
    expect(anonymous.status).toBe(401);

    const notOwner = await worker.fetch(
      await signed("/api/chat/access/diagnose?service=analytics", "user_not_invited"),
      env,
    );
    expect(notOwner.status).toBe(403);

    const own = await worker.fetch(
      await signed("/api/chat/access/diagnose?service=analytics"),
      env,
    );
    expect(own.status).toBe(200);
    const ownBody = (await own.json()) as {
      reason: string;
      account: { id: string; email: string } | null;
      action: { section: string } | null;
    };
    expect(ownBody.reason).toBe("ready");
    expect(ownBody.account).toEqual({
      id: connection.id,
      email: "owner-account@example.com",
    });
    expect(own.headers.get("Cache-Control")).toBe("no-store");

    const stale = await worker.fetch(
      await signed("/api/chat/access/diagnose?account=" + encodeURIComponent(foreign.id)),
      env,
    );
    expect(stale.status).toBe(200);
    const staleBody = (await stale.json()) as { reason: string; account: unknown };
    expect(staleBody.reason).toBe("unknown_reference");
    expect(staleBody.account).toBeNull();
    expect(JSON.stringify(staleBody)).not.toContain("other-tenant@example.com");

    const invalid = await worker.fetch(
      await signed("/api/chat/access/diagnose?account=" + encodeURIComponent("a\nb")),
      env,
    );
    expect(invalid.status).toBe(400);
  });
});
