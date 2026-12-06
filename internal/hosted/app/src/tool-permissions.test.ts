import { beforeEach, afterEach, describe, it, expect } from "vitest";
import {
  createTestDatabase,
  applyMigrationSql,
  type SQLiteD1Adapter,
} from "../../state/src/sqlite-adapter.js";
import { loadMigrationSql } from "../../state/src/dev-migrations.js";
import { HostedRepository } from "../../state/src/repository.js";
import { EXECUTABLE_TOOLS, saveToolPermissions, toolPermissionView } from "./tool-permissions.js";
import type { ConnectSession } from "./connect.js";
import { policyTools } from "./mcp.js";

describe("explicit executable tool permissions", () => {
  let db: SQLiteD1Adapter;
  let repo: HostedRepository;
  let session: ConnectSession;
  let connectionId: string;
  beforeEach(async () => {
    db = createTestDatabase();
    applyMigrationSql(db, loadMigrationSql("0001_initial_schema.sql"));
    applyMigrationSql(db, loadMigrationSql("0005_tool_grants.sql"));
    applyMigrationSql(db, loadMigrationSql("0002_oauth_states_discovery.sql"));
    applyMigrationSql(db, loadMigrationSql("0009_access_mode.sql"));
    applyMigrationSql(db, loadMigrationSql("0010_tool_billable_project.sql"));
    repo = new HostedRepository(db);
    const tenant = await repo.bootstrapTenant("owner");
    session = { tenantId: tenant.id, userId: "owner", sessionId: "session" };
    const connection = await repo.createConnection(
      tenant.id,
      "google-sub",
      "owner@example.com",
      "",
      "[]",
    );
    connectionId = connection.id;
    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      "docs",
      "selected-file",
      "file",
      "Doc",
      true,
      "{}",
    );
  });
  afterEach(() => db.close());

  const slidesLifecycleTools = [
    "slides_new_slide",
    "slides_duplicate_slide",
    "slides_move_slide",
    "slides_delete_slide",
  ] as const;

  it("persists the entire expanded fixed catalogue without granting unknown or duplicate tools", async () => {
    const updates = EXECUTABLE_TOOLS.map((tool) => ({
      toolName: tool.name,
      enabled: false,
      allowDestructive: false,
    }));
    await saveToolPermissions(repo, session, connectionId, updates);
    expect(await repo.listToolGrants(session.tenantId, connectionId)).toHaveLength(
      EXECUTABLE_TOOLS.length,
    );
    expect(
      (await toolPermissionView(repo, session, connectionId)).tools.every((tool) => !tool.enabled),
    ).toBe(true);
    await expect(
      saveToolPermissions(repo, session, connectionId, [...updates, updates[0]!]),
    ).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("does not turn enabled assets/consent into write authority; saves exact choices", async () => {
    const view = await toolPermissionView(repo, session, connectionId);
    expect(view.tools).toHaveLength(442);
    expect(
      view.tools.filter((tool) => !(slidesLifecycleTools as readonly string[]).includes(tool.name)),
    ).toHaveLength(438);
    expect(view.tools.every((tool) => !tool.enabled)).toBe(true);
    const tenant = (await repo.getTenant(session.tenantId))!;
    expect(await policyTools(repo, tenant)).toEqual([]);
    await saveToolPermissions(repo, session, connectionId, [
      { toolName: "docs_write", enabled: true, allowDestructive: false },
    ]);
    expect((await policyTools(repo, tenant)).map((tool) => tool.name)).toEqual(["docs_write"]);
    expect(
      (await toolPermissionView(repo, session, connectionId)).tools.find(
        (tool) => tool.name === "docs_write",
      ),
    ).toMatchObject({ enabled: true, allowDestructive: false });
    await saveToolPermissions(repo, session, connectionId, [
      { toolName: "docs_write", enabled: false, allowDestructive: false },
    ]);
    expect(await policyTools(repo, tenant)).toEqual([]);
  });

  it("exposes read-only Drive label schemas with account grants, not synthetic files", async () => {
    const tenant = (await repo.getTenant(session.tenantId))!;
    await saveToolPermissions(repo, session, connectionId, [
      { toolName: "drivelabels_get", enabled: true, allowDestructive: false },
    ]);
    expect((await policyTools(repo, tenant)).map((tool) => tool.name)).toEqual(["drivelabels_get"]);
    await expect(
      saveToolPermissions(repo, session, connectionId, [
        { toolName: "drivelabels_get", enabled: true, allowDestructive: true },
      ]),
    ).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("exposes account Tasks only with an explicit matching tool grant, without fake resources", async () => {
    const tenant = (await repo.getTenant(session.tenantId))!;
    await saveToolPermissions(repo, session, connectionId, [
      { toolName: "tasks_lists_create", enabled: true, allowDestructive: false },
    ]);
    expect((await policyTools(repo, tenant)).map((tool) => tool.name)).toEqual([
      "tasks_lists_create",
    ]);
    expect(
      (await repo.listResourceGrants(tenant.id, connectionId)).some(
        (grant) => grant.service === "tasks",
      ),
    ).toBe(false);
    await saveToolPermissions(repo, session, connectionId, [
      { toolName: "tasks_lists_create", enabled: false, allowDestructive: false },
    ]);
    expect(await policyTools(repo, tenant)).toEqual([]);
  });

  it("requires a selected Slides resource and an explicit account tool grant", async () => {
    const tenant = (await repo.getTenant(session.tenantId))!;
    await saveToolPermissions(repo, session, connectionId, [
      { toolName: "slides_update_notes", enabled: true, allowDestructive: true },
    ]);
    expect(await policyTools(repo, tenant)).toEqual([]);
    await repo.upsertResourceGrant(
      tenant.id,
      connectionId,
      "slides",
      "selected-deck",
      "file",
      "Deck",
      true,
      "{}",
    );
    expect((await policyTools(repo, tenant)).map((tool) => tool.name)).toEqual([
      "slides_update_notes",
    ]);
    const view = await toolPermissionView(repo, session, connectionId);
    expect(view.tools.find((tool) => tool.name === "slides_update_notes")).toMatchObject({
      write: true,
      enabled: true,
      allowDestructive: true,
    });
    expect(view.tools.find((tool) => tool.name === "slides_list_slides")).toMatchObject({
      write: false,
      enabled: false,
      allowDestructive: false,
    });
  });

  it("requires selected-deck and exact tool grants for native Slides lifecycle tools", async () => {
    const tenant = (await repo.getTenant(session.tenantId))!;
    await saveToolPermissions(repo, session, connectionId, [
      { toolName: "slides_new_slide", enabled: true, allowDestructive: false },
      { toolName: "slides_duplicate_slide", enabled: true, allowDestructive: false },
      { toolName: "slides_move_slide", enabled: true, allowDestructive: false },
      { toolName: "slides_delete_slide", enabled: true, allowDestructive: true },
    ]);
    expect(await policyTools(repo, tenant)).toEqual([]);

    await repo.upsertResourceGrant(
      tenant.id,
      connectionId,
      "slides",
      "selected-deck",
      "file",
      "Deck",
      true,
      "{}",
    );

    expect((await policyTools(repo, tenant)).map((tool) => tool.name).sort()).toEqual([
      "slides_delete_slide",
      "slides_duplicate_slide",
      "slides_move_slide",
      "slides_new_slide",
    ]);
    const view = await toolPermissionView(repo, session, connectionId);
    for (const toolName of slidesLifecycleTools) {
      expect(view.tools.find((tool) => tool.name === toolName)).toMatchObject({
        enabled: true,
        write: true,
        allowDestructive: toolName === "slides_delete_slide",
      });
    }
  });

  it("rejects unsupported/wildcard/billing/foreign authority and validates whole batches", async () => {
    for (const grants of [
      [{ toolName: "gmail_search", enabled: true, allowDestructive: false }],
      [{ toolName: "*", enabled: true, allowDestructive: false }],
      [{ toolName: "docs_get", enabled: true, allowDestructive: true }],
      [{ toolName: "docs_write", enabled: true, allowDestructive: false, allowBillable: true }],
      [
        { toolName: "docs_write", enabled: true, allowDestructive: false },
        { toolName: "unknown_tool", enabled: true, allowDestructive: false },
      ],
    ]) {
      await expect(saveToolPermissions(repo, session, connectionId, grants)).rejects.toMatchObject({
        code: "invalid_request",
      });
      expect(await repo.listToolGrants(session.tenantId, connectionId)).toEqual([]);
    }
    const foreign = await repo.bootstrapTenant("foreign");
    await expect(
      saveToolPermissions(repo, { ...session, tenantId: foreign.id }, connectionId, []),
    ).rejects.toMatchObject({ code: "connection_not_found" });
  });
});

describe("billable saved report opt-in", () => {
  let db: SQLiteD1Adapter;
  let repo: HostedRepository;
  let session: ConnectSession;
  let connectionId: string;

  beforeEach(async () => {
    db = createTestDatabase();
    applyMigrationSql(db, loadMigrationSql("0001_initial_schema.sql"));
    applyMigrationSql(db, loadMigrationSql("0005_tool_grants.sql"));
    applyMigrationSql(db, loadMigrationSql("0002_oauth_states_discovery.sql"));
    applyMigrationSql(db, loadMigrationSql("0009_access_mode.sql"));
    applyMigrationSql(db, loadMigrationSql("0010_tool_billable_project.sql"));
    repo = new HostedRepository(db);
    const tenant = await repo.bootstrapTenant("bq-owner");
    session = { tenantId: tenant.id, userId: "bq-owner", sessionId: "session" };
    const connection = await repo.createConnection(
      tenant.id,
      "google-bq",
      "bq-owner@example.com",
      "",
      "[]",
    );
    connectionId = connection.id;
    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      "bigquery",
      "customer-proj",
      "project",
      "Customer project",
      true,
      "{}",
    );
  });
  afterEach(() => db.close());

  const grant = (allowBillable: boolean, enabled = true) => [
    {
      toolName: "bigquery_saved_report",
      enabled,
      allowDestructive: false,
      allowBillable,
      billableProject: allowBillable ? "customer-proj" : "",
    },
  ];

  it("persists the explicit billable opt-in and lists the tool only with it", async () => {
    await saveToolPermissions(repo, session, connectionId, grant(true));
    const view = await toolPermissionView(repo, session, connectionId);
    expect(view.tools.find((tool) => tool.name === "bigquery_saved_report")).toMatchObject({
      enabled: true,
      billable: true,
      allowBillable: true,
    });
    expect(
      (await policyTools(repo, (await repo.getTenant(session.tenantId))!)).map((tool) => tool.name),
    ).toContain("bigquery_saved_report");

    await saveToolPermissions(repo, session, connectionId, grant(false));
    const revoked = await toolPermissionView(repo, session, connectionId);
    expect(revoked.tools.find((tool) => tool.name === "bigquery_saved_report")).toMatchObject({
      enabled: true,
      allowBillable: false,
    });
    expect(
      (await policyTools(repo, (await repo.getTenant(session.tenantId))!)).map((tool) => tool.name),
    ).not.toContain("bigquery_saved_report");
  });

  it("rejects enabling outside Custom but always allows revocation", async () => {
    const tenant = await repo.getTenant(session.tenantId);
    await repo.updateConnectionAccessMode(tenant!.id, connectionId, "all");
    await expect(
      saveToolPermissions(repo, session, connectionId, grant(true)),
    ).rejects.toMatchObject({ code: "invalid_request" });

    await expect(
      saveToolPermissions(repo, session, connectionId, grant(false)),
    ).resolves.toBeTruthy();
  });

  it("does not transfer consent when the confirmed project is replaced", async () => {
    await saveToolPermissions(repo, session, connectionId, grant(true));
    let view = await toolPermissionView(repo, session, connectionId);
    expect(view.tools.find((tool) => tool.name === "bigquery_saved_report")).toMatchObject({
      billableStatus: "ready",
      allowBillable: true,
    });

    await repo.upsertResourceGrant(
      session.tenantId,
      connectionId,
      "bigquery",
      "other-proj",
      "project",
      "Other project",
      true,
      "{}",
    );
    await repo.upsertResourceGrant(
      session.tenantId,
      connectionId,
      "bigquery",
      "customer-proj",
      "project",
      "Customer project",
      false,
      "{}",
    );

    view = await toolPermissionView(repo, session, connectionId);
    expect(view.tools.find((tool) => tool.name === "bigquery_saved_report")).toMatchObject({
      billableStatus: "needs_opt_in",
      allowBillable: false,
      billableProject: "Other project",
    });
  });

  it("rejects a stale or ambiguous project at save time", async () => {
    await expect(
      saveToolPermissions(repo, session, connectionId, [
        {
          toolName: "bigquery_saved_report",
          enabled: true,
          allowDestructive: false,
          allowBillable: true,
          billableProject: "other-proj",
        },
      ]),
    ).rejects.toMatchObject({ code: "invalid_request" });

    await repo.upsertResourceGrant(
      session.tenantId,
      connectionId,
      "bigquery",
      "other-proj",
      "project",
      "Other project",
      true,
      "{}",
    );
    await expect(
      saveToolPermissions(repo, session, connectionId, grant(true)),
    ).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("only accepts a project grant on the same connection", async () => {
    const tenant = (await repo.getTenant(session.tenantId))!;
    const sibling = await repo.createConnection(
      tenant.id,
      "google-bq-sibling",
      "sibling@example.com",
      "",
      "[]",
    );
    await repo.upsertResourceGrant(
      tenant.id,
      sibling.id,
      "bigquery",
      "sibling-proj",
      "project",
      "Sibling project",
      true,
      "{}",
    );
    await expect(
      saveToolPermissions(repo, session, connectionId, [
        {
          toolName: "bigquery_saved_report",
          enabled: true,
          allowDestructive: false,
          allowBillable: true,
          billableProject: "sibling-proj",
        },
      ]),
    ).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("rejects billable consent for a non-billable tool or a disabled tool", async () => {
    await expect(
      saveToolPermissions(repo, session, connectionId, [
        { toolName: "docs_write", enabled: true, allowDestructive: false, allowBillable: true },
      ]),
    ).rejects.toMatchObject({ code: "invalid_request" });

    await expect(
      saveToolPermissions(repo, session, connectionId, grant(true, false)),
    ).rejects.toMatchObject({ code: "invalid_request" });
  });
});
