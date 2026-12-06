import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyMigrationSql, createTestDatabase } from "../../../state/src/sqlite-adapter.js";
import { loadMigrationSql } from "../../../state/src/dev-migrations.js";
import { HostedRepository } from "../../../state/src/repository.js";
import type { AuthSession } from "../auth.js";
import { policyTools, type McpEnv } from "../mcp.js";
import { scopesForServices } from "../scopes.js";
import { diagnoseAccess, evaluateAccess, type AccessSnapshot } from "./access-diagnosis.js";
import { settingsActionHref } from "./ui-actions.js";
import { googleTools, GoogleApprovals } from "./tools.js";

const EMPTY_QUERY = { service: "", account: "", resource: "", tool: "" };

function snapshot(account: Partial<AccessSnapshot["accounts"][number]> = {}): AccessSnapshot {
  const { tools, ...rest } = account;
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
        tools: tools ?? [],
        ...rest,
        accessMode: account.accessMode ?? "custom",
        allowDestructive: account.allowDestructive ?? false,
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
          {
            service: "analytics",
            name: "analytics_report",
            enabled: false,
            available: false,
            write: false,
            destructive: false,
          },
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
            write: false,
            destructive: false,
          },
        ],
      }),
      { ...EMPTY_QUERY, service: "analytics", resource: "properties/1" },
    );
    expect(result.reason).toBe("ready");
    expect(result.action).toBeNull();
    expect(result.resource).toEqual({ id: "properties/1", type: "property", name: "Main" });
    expect(result.nextRead).toMatchObject({
      tool: "analytics_properties_get",
      connectionId: "conn-1",
      arguments: { property: "properties/1" },
    });
  });

  it("resolves canonical and bare GA4 ids without disclosing another property", () => {
    const tools = [
      {
        service: "analytics",
        name: "analytics_properties_get",
        enabled: true,
        available: true,
        write: false,
        destructive: false,
      },
    ];
    const resources = [
      {
        service: "analytics",
        id: "properties/153293282",
        type: "property",
        name: "Demo",
        enabled: true,
      },
      {
        service: "analytics",
        id: "properties/498363924",
        type: "property",
        name: "Owned",
        enabled: true,
      },
    ];
    for (const [reference, expected] of [
      ["properties/153293282", "properties/153293282"],
      ["153293282", "properties/153293282"],
      ["properties/498363924", "properties/498363924"],
    ] as const) {
      const result = evaluateAccess(snapshot({ resources, tools }), {
        ...EMPTY_QUERY,
        service: "analytics",
        resource: reference,
      });
      expect(result.reason).toBe("ready");
      expect(result.resource).toEqual({
        id: expected,
        type: "property",
        name: expected === "properties/153293282" ? "Demo" : "Owned",
      });
      expect(result.nextRead?.arguments).toEqual({ property: expected });
    }
    const unknown = evaluateAccess(snapshot({ resources, tools }), {
      ...EMPTY_QUERY,
      service: "analytics",
      resource: "properties/999999999",
    });
    expect(unknown.reason).toBe("unknown_reference");
    expect(unknown.resource).toBeNull();
    expect(JSON.stringify(unknown)).not.toContain("Owned");
  });

  it("does not report ready for a known enabled asset without a usable tool", () => {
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
    expect(result.reason).toBe("tool_disabled");
    expect(result.action).toMatchObject({ section: "tools", service: "analytics" });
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

const SINGULYR = {
  service: "analytics",
  id: "properties/514235667",
  type: "property",
  name: "Singulyr",
  enabled: false,
} as const;

describe("named property diagnosis (#155 repair)", () => {
  it("finds a discovered-but-disabled property by the name a user said", () => {
    const result = evaluateAccess(snapshot({ resources: [SINGULYR] }), {
      ...EMPTY_QUERY,
      service: "analytics",
      account: "a@example.com",
      resource: "Singulyr property",
    });
    expect(result.reason).toBe("asset_disabled");
    expect(result.resource).toEqual({
      id: "properties/514235667",
      type: "property",
      name: "Singulyr",
    });
    expect(result.action).toMatchObject({
      section: "assets",
      account: "conn-1",
      service: "analytics",
      resource: "properties/514235667",
      reason: "asset_disabled",
    });
  });

  it("finds the same property from a bare GA4 property number", () => {
    const byNumber = evaluateAccess(snapshot({ resources: [SINGULYR] }), {
      ...EMPTY_QUERY,
      service: "analytics",
      resource: "514235667",
    });
    expect(byNumber.reason).toBe("asset_disabled");
    expect(byNumber.action?.resource).toBe("properties/514235667");
  });

  it("matches only the exact Search Console site URL/host or display name", () => {
    const site = {
      service: "searchconsole",
      id: "sc-domain:singulyr.com",
      type: "site",
      name: "singulyr.com",
      enabled: false,
    };
    for (const reference of ["https://singulyr.com/", "singulyr.com", "SINGULYR.COM"]) {
      const result = evaluateAccess(snapshot({ services: ["searchconsole"], resources: [site] }), {
        ...EMPTY_QUERY,
        service: "searchconsole",
        resource: reference,
      });
      expect(result.reason).toBe("asset_disabled");
      expect(result.action?.resource).toBe("sc-domain:singulyr.com");
    }
    for (const reference of [
      "Singulyr staging",
      "https://blog.singulyr.com/",
      "https://www.singulyr.com/",
    ]) {
      const result = evaluateAccess(snapshot({ services: ["searchconsole"], resources: [site] }), {
        ...EMPTY_QUERY,
        service: "searchconsole",
        resource: reference,
      });
      expect(result.reason).toBe("unknown_reference");
      expect(result.action).toBeNull();
    }
  });

  it("keeps a path-prefixed Search Console property distinct from its host root", () => {
    const root = {
      service: "searchconsole",
      id: "https://singulyr.com/",
      type: "site",
      name: "singulyr.com root",
      enabled: false,
    };
    const blog = {
      service: "searchconsole",
      id: "https://singulyr.com/blog/",
      type: "site",
      name: "singulyr.com blog",
      enabled: false,
    };
    const snapshotWithSites = snapshot({ services: ["searchconsole"], resources: [root, blog] });
    const byPath = evaluateAccess(snapshotWithSites, {
      ...EMPTY_QUERY,
      service: "searchconsole",
      resource: "https://singulyr.com/blog/",
    });
    expect(byPath.reason).toBe("asset_disabled");
    expect(byPath.action?.resource).toBe("https://singulyr.com/blog/");

    const byHost = evaluateAccess(snapshotWithSites, {
      ...EMPTY_QUERY,
      service: "searchconsole",
      resource: "singulyr.com",
    });
    expect(byHost.reason).toBe("asset_disabled");
    expect(byHost.action?.resource).toBe("https://singulyr.com/");
  });

  it("does not map a near Analytics name to the Singulyr property", () => {
    const result = evaluateAccess(snapshot({ resources: [SINGULYR] }), {
      ...EMPTY_QUERY,
      service: "analytics",
      resource: "Singulyr staging",
    });
    expect(result.reason).toBe("unknown_reference");
    expect(result.action).toBeNull();
  });

  it("prefers an exact id over any name or number alias", () => {
    const resources = [
      { ...SINGULYR, id: "properties/1" },
      {
        service: "analytics",
        id: "properties/2",
        type: "property",
        name: "properties/1",
        enabled: false,
      },
    ];
    const result = evaluateAccess(snapshot({ resources }), {
      ...EMPTY_QUERY,
      service: "analytics",
      resource: "properties/1",
    });
    expect(result.action?.resource).toBe("properties/1");
  });

  it("offers one choice when several properties share the exact name, never guessing", () => {
    const result = evaluateAccess(
      snapshot({
        resources: [
          { ...SINGULYR, id: "properties/1", name: "Singulyr" },
          { ...SINGULYR, id: "properties/2", name: "Singulyr" },
        ],
      }),
      { ...EMPTY_QUERY, service: "analytics", resource: "Singulyr" },
    );
    expect(result.reason).toBe("ambiguous_asset");
    expect(result.resource).toBeNull();
    expect(result.choices.map((choice) => choice.id)).toEqual(["properties/1", "properties/2"]);
    expect(result.action).toMatchObject({
      section: "assets",
      account: "conn-1",
      service: "analytics",
      resource: "",
    });
  });

  it("never returns ready on a service-only query when no service tool can run", () => {
    const result = evaluateAccess(
      snapshot({
        resources: [{ ...SINGULYR, enabled: true }],
        tools: [
          {
            service: "analytics",
            name: "analytics_report",
            enabled: false,
            available: false,
            write: false,
            destructive: false,
          },
        ],
      }),
      { ...EMPTY_QUERY, service: "analytics", account: "a@example.com" },
    );
    expect(result.reason).toBe("tool_disabled");
    expect(result.action).toMatchObject({ section: "tools", service: "analytics" });
  });

  it("names the only disabled property on a service-only query", () => {
    const result = evaluateAccess(snapshot({ resources: [SINGULYR] }), {
      ...EMPTY_QUERY,
      service: "analytics",
    });
    expect(result.reason).toBe("asset_disabled");
    expect(result.action?.resource).toBe("properties/514235667");
  });

  it("is ready when at least one requested service tool is usable", () => {
    const result = evaluateAccess(
      snapshot({
        tools: [
          {
            service: "analytics",
            name: "analytics_accounts",
            enabled: true,
            available: true,
            write: false,
            destructive: false,
          },
        ],
      }),
      { ...EMPTY_QUERY, service: "analytics" },
    );
    expect(result.reason).toBe("ready");
  });

  it("returns tool_disabled for an exact name or bare id with no tool", () => {
    for (const resource of ["Singulyr property", "514235667", "properties/514235667"]) {
      const result = evaluateAccess(snapshot({ resources: [{ ...SINGULYR, enabled: true }] }), {
        ...EMPTY_QUERY,
        service: "analytics",
        resource,
      });
      expect(result.reason).toBe("tool_disabled");
      expect(result.action).toMatchObject({ section: "tools", service: "analytics" });
    }
  });

  it("returns tool_disabled for an exact enabled asset with a disabled tool", () => {
    const result = evaluateAccess(
      snapshot({
        resources: [{ ...SINGULYR, enabled: true }],
        tools: [
          {
            service: "analytics",
            name: "analytics_report",
            enabled: false,
            available: false,
            write: false,
            destructive: false,
          },
        ],
      }),
      { ...EMPTY_QUERY, service: "analytics", resource: "Singulyr property" },
    );
    expect(result.reason).toBe("tool_disabled");
    expect(result.action?.section).toBe("tools");
  });

  it("resolves a named asset to its account before asking which account", () => {
    const other = {
      ...snapshot().accounts[0]!,
      id: "conn-2",
      email: "b@example.com",
      displayName: "B",
      resources: [{ ...SINGULYR }],
    };
    const person = {
      ...snapshot().accounts[0]!,
      resources: [
        {
          service: "analytics",
          id: "properties/1",
          type: "property",
          name: "Personal",
          enabled: true,
        },
      ],
    };
    const resolved = evaluateAccess(
      { accounts: [person, other] },
      {
        ...EMPTY_QUERY,
        service: "analytics",
        resource: "Singulyr property",
      },
    );
    expect(resolved.reason).toBe("asset_disabled");
    expect(resolved.account).toEqual({ id: "conn-2", email: "b@example.com" });
    expect(resolved.action).toMatchObject({ account: "conn-2", resource: SINGULYR.id });
  });

  it("offers account choices when several accounts share the exact asset", () => {
    const other = {
      ...snapshot().accounts[0]!,
      id: "conn-2",
      email: "b@example.com",
      displayName: "B",
      resources: [{ ...SINGULYR }],
    };
    const result = evaluateAccess(
      { accounts: [{ ...snapshot().accounts[0]!, resources: [{ ...SINGULYR }] }, other] },
      { ...EMPTY_QUERY, service: "analytics", resource: "Singulyr" },
    );
    expect(result.reason).toBe("ambiguous_account");
    expect(result.choices.map((choice) => choice.id)).toEqual(["conn-1", "conn-2"]);
    expect(result.action?.section).toBe("accounts");
  });

  it("keeps an explicit account bound instead of spilling to another account", () => {
    const other = {
      ...snapshot().accounts[0]!,
      id: "conn-2",
      email: "b@example.com",
      displayName: "B",
      resources: [{ ...SINGULYR }],
    };
    const result = evaluateAccess(
      { accounts: [snapshot().accounts[0]!, other] },
      {
        ...EMPTY_QUERY,
        account: "conn-1",
        service: "analytics",
        resource: "Singulyr property",
      },
    );
    expect(result.reason).toBe("unknown_reference");
    expect(result.account).toEqual({ id: "conn-1", email: "a@example.com" });
    expect(JSON.stringify(result)).not.toContain("properties/514235667");
    expect(JSON.stringify(result)).not.toContain("Singulyr");
  });

  it("builds the stable exact Settings link for the matched asset", () => {
    const result = evaluateAccess(snapshot({ resources: [SINGULYR] }), {
      ...EMPTY_QUERY,
      service: "analytics",
      resource: "Singulyr property",
    });
    const href = settingsActionHref(result.action!);
    expect(href).toContain("section=assets");
    expect(href).toContain("resource=properties%2F514235667");
    expect(href.endsWith("#asset-workspace")).toBe(true);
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
    applyMigrationSql(db, loadMigrationSql("0009_access_mode.sql"));
    applyMigrationSql(db, loadMigrationSql("0010_tool_billable_project.sql"));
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
      write?: string[];
    } = {},
  ) {
    const tenant = await repo.bootstrapTenant(clerkUserId);
    const connection = await repo.createConnection(
      tenant.id,
      "sub-" + email,
      email,
      email,
      JSON.stringify(scopesForServices(services, options.write ?? [])),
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

  it("resolves a named asset across compatible accounts before asking which one", async () => {
    const { tenant, connection } = await seedAccount("user_a", "personal@example.com", [
      "analytics",
    ]);
    const singulyr = await repo.createConnection(
      tenant.id,
      "sub-singulyr",
      "singulyr@example.com",
      "Singulyr",
      JSON.stringify(scopesForServices(["analytics"])),
    );
    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      "analytics",
      "properties/1",
      "property",
      "Personal",
      true,
      "{}",
    );
    await repo.upsertResourceGrant(
      tenant.id,
      singulyr.id,
      "analytics",
      "properties/514235667",
      "property",
      "Singulyr",
      false,
      "{}",
    );

    // Both accounts share Analytics; only the Singulyr one has this asset.
    const resolved = await diagnoseAccess(repo, tenant.id, {
      service: "analytics",
      account: "",
      resource: "Singulyr property",
      tool: "",
    });
    expect(resolved.reason).toBe("asset_disabled");
    expect(resolved.account).toEqual({ id: singulyr.id, email: "singulyr@example.com" });
    expect(resolved.action).toMatchObject({
      section: "assets",
      account: singulyr.id,
      resource: "properties/514235667",
    });

    // An explicit account still bounds the lookup.
    const bounded = await diagnoseAccess(repo, tenant.id, {
      service: "analytics",
      account: connection.id,
      resource: "Singulyr property",
      tool: "",
    });
    expect(bounded.reason).toBe("unknown_reference");

    // The same exact name in both accounts is a choice, never a guess.
    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      "analytics",
      "properties/2",
      "property",
      "Singulyr",
      false,
      "{}",
    );
    const ambiguous = await diagnoseAccess(repo, tenant.id, {
      service: "analytics",
      account: "",
      resource: "Singulyr",
      tool: "",
    });
    expect(ambiguous.reason).toBe("ambiguous_account");
    expect(ambiguous.choices.map((choice) => choice.id).sort()).toEqual(
      [connection.id, singulyr.id].sort(),
    );
  });

  async function chatToolsFor(tenant: Awaited<ReturnType<typeof repo.bootstrapTenant>>) {
    const session = {
      userId: "user_a",
      sessionId: "session-a",
      tenant,
    } as AuthSession;
    const tools = await googleTools(
      {} as McpEnv,
      repo,
      session,
      {} as GoogleApprovals,
      async () => {},
    );
    const call = (name: string, input: unknown) =>
      (tools[name]!.execute as (i: unknown, o: unknown) => Promise<unknown>)(input, {
        toolCallId: name,
        messages: [],
      });
    return { call };
  }

  it("mirrors direct-mode tools/list and diagnoses with no tool grant rows", async () => {
    const { tenant, connection } = await seedAccount("user_a", "direct@example.com", ["analytics"]);
    await repo.updateConnectionAccessMode(tenant.id, connection.id, "all");
    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      "analytics",
      "properties/514235667",
      "property",
      "Singulyr",
      false,
      "{}",
    );
    // A custom account with no tool grants stays denied in the same tenant.
    const custom = await repo.createConnection(
      tenant.id,
      "sub-personal",
      "personal@example.com",
      "Personal",
      JSON.stringify(scopesForServices(["analytics"])),
    );
    await repo.upsertResourceGrant(
      tenant.id,
      custom.id,
      "analytics",
      "properties/1",
      "property",
      "Personal",
      true,
      "{}",
    );

    const { call } = await chatToolsFor(tenant);
    const listed = (await call("google_access", {})) as {
      accounts: Array<{ connectionId: string; tools: string[]; resources: Array<{ id: string }> }>;
    };
    const direct = listed.accounts.find((account) => account.connectionId === connection.id)!;
    expect(direct.tools).toContain("analytics_report");
    // Enabled-only listing: the disabled discovery row is not advertised.
    expect(direct.resources.map((resource) => resource.id)).not.toContain("properties/514235667");
    expect(listed.accounts.some((account) => account.connectionId === custom.id)).toBe(false);

    // The chat list is the public list for the chat allowlist.
    const publicNames = new Set((await policyTools(repo, tenant)).map((tool) => tool.name));
    for (const name of direct.tools) expect(publicNames.has(name)).toBe(true);

    // Direct non-file access does not need a grant row and is Google-enforced.
    for (const resource of ["Singulyr property", "514235667"]) {
      const diagnosis = (await call("google_access_diagnose", {
        service: "analytics",
        resource,
      })) as {
        reason: string;
        action: unknown;
        nextRead: { arguments: { property: string } } | null;
      };
      expect(diagnosis.reason).toBe("ready");
      expect(diagnosis.action).toBeNull();
      expect(diagnosis.nextRead?.arguments.property).toBe("properties/514235667");
    }

    // Custom keeps the explicit layer: its discovered asset is found but no
    // tool can run without grants.
    const customDiagnosis = (await call("google_access_diagnose", {
      service: "analytics",
      resource: "Personal property",
    })) as { reason: string; action: { section: string } | null };
    expect(customDiagnosis.reason).toBe("tool_disabled");
    expect(customDiagnosis.action?.section).toBe("tools");
  });

  it("keeps the selected-file boundary identical in direct list and diagnosis", async () => {
    const { tenant, connection } = await seedAccount("user_b", "drive@example.com", ["drive"]);
    await repo.updateConnectionAccessMode(tenant.id, connection.id, "all");
    const { call } = await chatToolsFor(tenant);

    const before = (await call("google_access", {})) as {
      accounts: Array<{ connectionId: string; tools: string[] }>;
    };
    expect(before.accounts.find((account) => account.connectionId === connection.id)).toBe(
      undefined,
    );
    const denied = (await call("google_access_diagnose", { tool: "drive_get" })) as {
      reason: string;
      action: { section: string; tool: string } | null;
    };
    expect(denied.reason).toBe("asset_disabled");
    expect(denied.action?.section).toBe("assets");
    expect((await policyTools(repo, tenant)).map((tool) => tool.name)).not.toContain("drive_get");

    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      "drive",
      "file-1",
      "file",
      "Budget",
      true,
      "{}",
    );
    const after = (await call("google_access", {})) as {
      accounts: Array<{ connectionId: string; tools: string[] }>;
    };
    expect(
      after.accounts.find((account) => account.connectionId === connection.id)?.tools,
    ).toContain("drive_get");
    expect((await policyTools(repo, tenant)).map((tool) => tool.name)).toContain("drive_get");
    const ready = (await call("google_access_diagnose", {
      tool: "drive_get",
      resource: "file-1",
    })) as { reason: string };
    expect(ready.reason).toBe("ready");
  });

  it("routes read-only and destructive direct denials to the Advanced control", async () => {
    const { tenant, connection } = await seedAccount(
      "user_c",
      "advanced@example.com",
      ["analytics"],
      { write: ["analytics"] },
    );
    await repo.updateConnectionAccessMode(tenant.id, connection.id, "all");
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
    const { call } = await chatToolsFor(tenant);

    const destructive = (await call("google_access_diagnose", {
      tool: "analytics_properties_update",
      resource: "properties/1",
    })) as { reason: string; action: { section: string; label: string } | null };
    expect(destructive.reason).toBe("tool_disabled");
    expect(destructive.action).toMatchObject({ section: "accounts" });
    expect(destructive.action?.label).toMatch(/destructive/i);
    expect((await policyTools(repo, tenant)).map((tool) => tool.name)).not.toContain(
      "analytics_properties_update",
    );

    await repo.updateConnectionDestructivePermission(tenant.id, connection.id, true);
    const allowed = (await call("google_access_diagnose", {
      tool: "analytics_properties_update",
      resource: "properties/1",
    })) as { reason: string };
    expect(allowed.reason).toBe("ready");
    expect((await policyTools(repo, tenant)).map((tool) => tool.name)).toContain(
      "analytics_properties_update",
    );

    await repo.updateConnectionAccessMode(tenant.id, connection.id, "read-only");
    const readonly = (await call("google_access_diagnose", {
      tool: "analytics_properties_update",
      resource: "properties/1",
    })) as { reason: string; action: { section: string; label: string } | null };
    expect(readonly.reason).toBe("tool_disabled");
    expect(readonly.action).toMatchObject({ section: "accounts" });
    expect(readonly.action?.label).toMatch(/allow changes/i);
    expect((await policyTools(repo, tenant)).map((tool) => tool.name)).not.toContain(
      "analytics_properties_update",
    );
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
      { service: "analytics", account: "", resource: "Other property", tool: "" },
    ]) {
      const result = await diagnoseAccess(repo, mine.tenant.id, query);
      expect(result.reason).toBe("unknown_reference");
      expect(JSON.stringify(result)).not.toContain("b@example.com");
      expect(JSON.stringify(result)).not.toContain("properties/other");
      expect(JSON.stringify(result)).not.toContain("Other");
    }
  });

  it("diagnoses a discovered-but-disabled Singulyr property by name and bare id", async () => {
    const { tenant } = await seedAccount("user_a", "a@example.com", ["analytics"]);
    const connection = (await repo.listConnections(tenant.id))[0]!;
    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      "analytics",
      "properties/514235667",
      "property",
      "Singulyr",
      false,
      "{}",
    );
    await repo.saveToolGrants(tenant.id, connection.id, [
      {
        service: "analytics",
        toolName: "analytics_accounts",
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);

    for (const resource of ["Singulyr property", "514235667"]) {
      const result = await diagnoseAccess(repo, tenant.id, {
        service: "analytics",
        account: "",
        resource,
        tool: "",
      });
      expect(result.reason).toBe("asset_disabled");
      expect(result.action).toMatchObject({
        section: "assets",
        account: connection.id,
        service: "analytics",
        resource: "properties/514235667",
      });
      expect(result.choices).toEqual([]);
    }
  });

  it("follows the real google_access then google_access_diagnose sequence", async () => {
    const { tenant } = await seedAccount("user_a", "a@example.com", ["analytics"]);
    const connection = (await repo.listConnections(tenant.id))[0]!;
    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      "analytics",
      "properties/514235667",
      "property",
      "Singulyr",
      false,
      "{}",
    );
    await repo.saveToolGrants(tenant.id, connection.id, [
      {
        service: "analytics",
        toolName: "analytics_accounts",
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);
    const session = {
      userId: "user_a",
      sessionId: "session-a",
      tenant,
    } as AuthSession;
    const tools = await googleTools(
      {} as McpEnv,
      repo,
      session,
      {} as GoogleApprovals,
      async () => {},
    );
    const call = (name: string, input: unknown) =>
      (tools[name]!.execute as (i: unknown, o: unknown) => Promise<unknown>)(input, {
        toolCallId: name,
        messages: [],
      });

    // google_access only lists enabled ids, so the disabled Singulyr property is absent.
    const listed = (await call("google_access", {})) as {
      accounts: Array<{ connectionId: string; tools: string[]; resources: Array<{ id: string }> }>;
    };
    expect(listed.accounts.map((account) => account.connectionId)).toEqual([connection.id]);
    expect(listed.accounts[0]!.tools).toContain("analytics_accounts");
    expect(listed.accounts[0]!.resources.map((resource) => resource.id)).not.toContain(
      "properties/514235667",
    );

    // The name from the user prompt is enough: no id is required.
    const diagnosis = (await call("google_access_diagnose", {
      service: "analytics",
      resource: "Singulyr property",
    })) as { reason: string; action: { section: string; resource: string } | null };
    expect(diagnosis.reason).toBe("asset_disabled");
    expect(diagnosis.action).toMatchObject({
      section: "assets",
      resource: "properties/514235667",
    });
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

describe("billable saved report diagnosis", () => {
  let db: ReturnType<typeof createTestDatabase>;
  let repo: HostedRepository;

  beforeEach(() => {
    db = createTestDatabase();
    applyMigrationSql(db, loadMigrationSql("0001_initial_schema.sql"));
    applyMigrationSql(db, loadMigrationSql("0002_oauth_states_discovery.sql"));
    applyMigrationSql(db, loadMigrationSql("0005_tool_grants.sql"));
    applyMigrationSql(db, loadMigrationSql("0009_access_mode.sql"));
    applyMigrationSql(db, loadMigrationSql("0010_tool_billable_project.sql"));
    repo = new HostedRepository(db);
  });

  afterEach(() => db.close());

  async function seed(
    user: string,
    mode: "all" | "read-only" | "custom",
    options: { optIn?: boolean; projects?: string[] } = {},
  ) {
    const tenant = await repo.bootstrapTenant(user);
    const connection = await repo.createConnection(
      tenant.id,
      "sub-" + user,
      user + "@example.com",
      user,
      JSON.stringify(scopesForServices(["bigquery"])),
    );
    await repo.updateConnectionAccessMode(tenant.id, connection.id, mode);
    for (const project of options.projects ?? []) {
      await repo.upsertResourceGrant(
        tenant.id,
        connection.id,
        "bigquery",
        project,
        "project",
        project,
        true,
        "{}",
      );
    }
    if (mode === "custom") {
      await repo.saveToolGrants(tenant.id, connection.id, [
        {
          service: "bigquery",
          toolName: "bigquery_saved_report",
          enabled: true,
          allowDestructive: false,
          allowBillable: options.optIn ?? false,
          billableProject: options.optIn ? (options.projects?.[0] ?? "") : "",
        },
      ]);
    }
    return { tenant, connection };
  }

  const query = {
    service: "bigquery",
    account: "",
    resource: "",
    tool: "bigquery_saved_report",
  };

  for (const mode of ["all", "read-only"] as const) {
    it(`explains that paid reports need Custom access in ${mode} mode`, async () => {
      const { tenant } = await seed(`bq_${mode.replace("-", "_")}`, mode);
      const result = await diagnoseAccess(repo, tenant.id, query);
      expect(result.reason).toBe("tool_unavailable");
      expect(result.summary).toContain("Custom");
      expect(result.action).toMatchObject({
        section: "accounts",
        reason: "tool_unavailable",
        account: expect.any(String),
      });
    });
  }

  it("points at the paid-report opt-in in Custom", async () => {
    const { tenant } = await seed("bq_optin", "custom", { projects: ["customer-proj"] });
    const result = await diagnoseAccess(repo, tenant.id, query);
    expect(result.reason).toBe("tool_disabled");
    expect(result.action).toMatchObject({
      section: "tools",
      reason: "tool_disabled",
      tool: "bigquery_saved_report",
    });
  });

  it("points at sharing exactly one project when none is enabled", async () => {
    const { tenant } = await seed("bq_project", "custom", { optIn: true });
    const result = await diagnoseAccess(repo, tenant.id, query);
    expect(result.reason).toBe("asset_disabled");
    expect(result.summary).toContain("exactly one");
    expect(result.action).toMatchObject({ section: "assets", reason: "asset_disabled" });
  });

  it("treats two enabled projects as ambiguous rather than billable", async () => {
    const { tenant } = await seed("bq_two", "custom", {
      optIn: true,
      projects: ["customer-proj", "other-proj"],
    });
    const result = await diagnoseAccess(repo, tenant.id, query);
    expect(result.reason).toBe("asset_disabled");
    expect(result.action?.section).toBe("assets");
  });

  it("asks for fresh consent when the confirmed project is replaced", async () => {
    const { tenant, connection } = await seed("bq_swap", "custom", {
      optIn: true,
      projects: ["customer-proj"],
    });
    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      "bigquery",
      "other-proj",
      "project",
      "other-proj",
      true,
      "{}",
    );
    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      "bigquery",
      "customer-proj",
      "project",
      "customer-proj",
      false,
      "{}",
    );

    const result = await diagnoseAccess(repo, tenant.id, query);
    expect(result.reason).toBe("tool_disabled");
    expect(result.action).toMatchObject({
      section: "tools",
      tool: "bigquery_saved_report",
    });
  });

  it("is ready only when consent, opt-in and one project align", async () => {
    const { tenant } = await seed("bq_ready", "custom", {
      optIn: true,
      projects: ["customer-proj"],
    });
    const result = await diagnoseAccess(repo, tenant.id, query);
    expect(result.reason).toBe("ready");
    expect(result.status).toBe("ready");
    expect(result.action).toBeNull();
  });
});
