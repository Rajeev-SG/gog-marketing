import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyMigrationSql, createTestDatabase } from "../../../state/src/sqlite-adapter.js";
import { loadMigrationSql } from "../../../state/src/dev-migrations.js";
import { HostedRepository } from "../../../state/src/repository.js";
import { scopesForServices } from "../scopes.js";
import { diagnoseAccess, evaluateAccess, type AccessSnapshot } from "./access-diagnosis.js";

const EMPTY_QUERY = { service: "", account: "", resource: "", tool: "" };

function snapshot(account: Partial<AccessSnapshot["accounts"][number]> = {}): AccessSnapshot {
  return {
    accounts: [
      {
        id: "conn-1",
        email: "a@example.com",
        displayName: "A",
        status: "active",
        lastError: "",
        discovery: "ok",
        discoveryDetail: "",
        services: ["analytics"],
        resources: [],
        tools: [],
        ...account,
      },
    ],
  };
}

describe("access diagnosis reason mapping (#155)", () => {
  it("explains no connected account and points at connect", () => {
    const result = evaluateAccess({ accounts: [] }, { ...EMPTY_QUERY, service: "analytics" });
    expect(result.reason).toBe("not_connected");
    expect(result.status).toBe("action_needed");
    expect(result.action).toMatchObject({ section: "connect", service: "analytics", account: "" });
  });

  it("maps an expired connection to its exact reconnect action", () => {
    const result = evaluateAccess(snapshot({ status: "needs_reconnect" }), {
      ...EMPTY_QUERY,
      service: "analytics",
    });
    expect(result.reason).toBe("account_needs_reconnect");
    expect(result.account).toEqual({ id: "conn-1", email: "a@example.com" });
    expect(result.action).toMatchObject({ section: "connect", account: "conn-1" });
  });

  it("treats a successful empty discovery as empty, never as consent failure", () => {
    const result = evaluateAccess(snapshot({ services: ["searchconsole"], discovery: "empty" }), {
      ...EMPTY_QUERY,
      service: "searchconsole",
    });
    expect(result.reason).toBe("no_assets");
    expect(result.action?.section).toBe("accounts");
    expect(result.detail).toContain("Do not reconnect");
  });

  it("distinguishes unavailable discovery from an empty result", () => {
    const result = evaluateAccess(
      snapshot({ services: ["searchconsole"], discovery: "unavailable" }),
      { ...EMPTY_QUERY, service: "searchconsole" },
    );
    expect(result.reason).toBe("discovery_unavailable");
    expect(result.action?.section).toBe("accounts");
  });

  it("flags a service that was never consented", () => {
    const result = evaluateAccess(snapshot(), { ...EMPTY_QUERY, service: "searchconsole" });
    expect(result.reason).toBe("missing_service_scope");
    expect(result.action).toMatchObject({ section: "connect", service: "searchconsole" });
  });

  it("flags a disabled tool with the exact tool name", () => {
    const result = evaluateAccess(
      snapshot({
        resources: [
          {
            service: "analytics",
            id: "properties/1",
            type: "property",
            name: "Main",
            enabled: true,
          },
        ],
        tools: [
          { service: "analytics", name: "analytics_report", enabled: false, available: false },
        ],
      }),
      { ...EMPTY_QUERY, tool: "analytics_report" },
    );
    expect(result.reason).toBe("tool_disabled");
    expect(result.action).toMatchObject({
      section: "tools",
      account: "conn-1",
      tool: "analytics_report",
    });
  });

  it("flags a discovered but disabled asset", () => {
    const result = evaluateAccess(
      snapshot({
        resources: [
          {
            service: "analytics",
            id: "properties/1",
            type: "property",
            name: "Main",
            enabled: false,
          },
        ],
      }),
      { ...EMPTY_QUERY, service: "analytics", resource: "properties/1" },
    );
    expect(result.reason).toBe("asset_disabled");
    expect(result.resource).toEqual({ id: "properties/1", type: "property", name: "Main" });
    expect(result.action).toMatchObject({ section: "assets", resource: "properties/1" });
  });

  it("asks one question when several accounts match", () => {
    const result = evaluateAccess(
      {
        accounts: [
          ...snapshot().accounts,
          { ...snapshot().accounts[0]!, id: "conn-2", email: "b@example.com", displayName: "B" },
        ],
      },
      { ...EMPTY_QUERY, service: "analytics" },
    );
    expect(result.reason).toBe("ambiguous_account");
    expect(result.account).toBeNull();
    expect(result.choices.map((choice) => choice.email)).toEqual([
      "a@example.com",
      "b@example.com",
    ]);
    expect(result.action?.section).toBe("accounts");
  });

  it("rejects a stale or foreign reference without revealing another tenant", () => {
    const result = evaluateAccess(snapshot(), { ...EMPTY_QUERY, account: "conn-other" });
    expect(result.reason).toBe("unknown_reference");
    expect(result.account).toBeNull();
    expect(result.action).toBeNull();
    expect(JSON.stringify(result)).not.toContain("example.com");
  });

  it("returns one bounded read only when access is ready", () => {
    const result = evaluateAccess(
      snapshot({
        resources: [
          {
            service: "analytics",
            id: "properties/1",
            type: "property",
            name: "Main",
            enabled: true,
          },
        ],
        tools: [
          {
            service: "analytics",
            name: "analytics_properties_get",
            enabled: true,
            available: true,
          },
        ],
      }),
      { ...EMPTY_QUERY, service: "analytics", resource: "properties/1" },
    );
    expect(result.reason).toBe("ready");
    expect(result.action).toBeNull();
    expect(result.nextRead).toMatchObject({
      tool: "analytics_properties_get",
      connectionId: "conn-1",
      arguments: { property: "properties/1" },
    });
  });

  it("follows the live grant rule rather than discovery state for a known asset", () => {
    const result = evaluateAccess(
      snapshot({
        discovery: "empty",
        resources: [
          {
            service: "analytics",
            id: "properties/1",
            type: "property",
            name: "Main",
            enabled: true,
          },
        ],
      }),
      { ...EMPTY_QUERY, service: "analytics", resource: "properties/1" },
    );
    expect(result.reason).toBe("ready");
  });

  it("never echoes a stored provider error", () => {
    const result = evaluateAccess(snapshot({ lastError: "ya29.secret-provider-token" }), {
      ...EMPTY_QUERY,
      service: "analytics",
    });
    expect(result.reason).toBe("provider_failure");
    expect(JSON.stringify(result)).not.toContain("ya29");
  });

  it("rejects an unknown service key", () => {
    const result = evaluateAccess(snapshot(), { ...EMPTY_QUERY, service: "notaservice" });
    expect(result.reason).toBe("unknown_reference");
  });
});

describe("access diagnosis against tenant-scoped state (#155)", () => {
  let db: ReturnType<typeof createTestDatabase>;
  let repo: HostedRepository;

  beforeEach(() => {
    db = createTestDatabase();
    applyMigrationSql(db, loadMigrationSql("0001_initial_schema.sql"));
    applyMigrationSql(db, loadMigrationSql("0002_oauth_states_discovery.sql"));
    applyMigrationSql(db, loadMigrationSql("0005_tool_grants.sql"));
    repo = new HostedRepository(db);
  });

  afterEach(() => db.close());

  async function seedAccount(
    clerkUserId: string,
    email: string,
    services: string[],
    options: {
      discovery?: "ok" | "empty" | "unavailable" | "error";
      status?: "active" | "needs_reconnect";
    } = {},
  ) {
    const tenant = await repo.bootstrapTenant(clerkUserId);
    const connection = await repo.createConnection(
      tenant.id,
      "sub-" + email,
      email,
      email,
      JSON.stringify(scopesForServices(services)),
    );
    if (options.status && options.status !== "active")
      await repo.updateConnectionStatus(tenant.id, connection.id, options.status, "");
    if (options.discovery)
      await repo.updateConnectionDiscovery(
        tenant.id,
        connection.id,
        options.discovery,
        "",
        new Date().toISOString(),
      );
    return { tenant, connection };
  }

  it("resolves enabled grants and the exact account/section", async () => {
    const { tenant, connection } = await seedAccount("user_a", "a@example.com", ["analytics"]);
    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      "analytics",
      "properties/1",
      "property",
      "Main",
      true,
      "{}",
    );
    await repo.saveToolGrants(tenant.id, connection.id, [
      {
        service: "analytics",
        toolName: "analytics_properties_get",
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
      {
        service: "analytics",
        toolName: "analytics_report",
        enabled: false,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);

    const ready = await diagnoseAccess(repo, tenant.id, {
      service: "analytics",
      account: "a@example.com",
      resource: "properties/1",
      tool: "",
    });
    expect(ready.reason).toBe("ready");
    expect(ready.account).toEqual({ id: connection.id, email: "a@example.com" });
    expect(ready.nextRead?.tool).toBe("analytics_properties_get");

    const disabled = await diagnoseAccess(repo, tenant.id, {
      service: "",
      account: "",
      resource: "",
      tool: "analytics_report",
    });
    expect(disabled.reason).toBe("tool_disabled");
    expect(disabled.action).toMatchObject({
      section: "tools",
      account: connection.id,
      tool: "analytics_report",
    });
  });

  it("keeps another tenant's account and resource invisible", async () => {
    const mine = await seedAccount("user_a", "a@example.com", ["analytics"]);
    const other = await seedAccount("user_b", "b@example.com", ["analytics"]);
    await repo.upsertResourceGrant(
      other.tenant.id,
      other.connection.id,
      "analytics",
      "properties/other",
      "property",
      "Other",
      true,
      "{}",
    );

    for (const query of [
      { service: "", account: other.connection.id, resource: "", tool: "" },
      { service: "", account: "b@example.com", resource: "", tool: "" },
      { service: "", account: "", resource: "properties/other", tool: "" },
    ]) {
      const result = await diagnoseAccess(repo, mine.tenant.id, query);
      expect(result.reason).toBe("unknown_reference");
      expect(JSON.stringify(result)).not.toContain("b@example.com");
      expect(JSON.stringify(result)).not.toContain("properties/other");
    }
  });

  it("reports empty Search Console discovery without sending the user to consent", async () => {
    const { tenant } = await seedAccount("user_a", "a@example.com", ["searchconsole"], {
      discovery: "empty",
    });
    const result = await diagnoseAccess(repo, tenant.id, {
      service: "searchconsole",
      account: "",
      resource: "",
      tool: "",
    });
    expect(result.reason).toBe("no_assets");
    expect(result.action?.section).not.toBe("connect");
  });
});
