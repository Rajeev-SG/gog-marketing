import { describe, expect, it } from "vitest";
import { applyMigrationSql, createTestDatabase, type SQLiteD1Adapter } from "./sqlite-adapter.js";
import { loadMigrationSql } from "./dev-migrations.js";
import { HostedRepository } from "./repository.js";

function database(): SQLiteD1Adapter {
  const db = createTestDatabase();
  applyMigrationSql(db, loadMigrationSql("0001_initial_schema.sql"));
  applyMigrationSql(db, loadMigrationSql("0002_oauth_states_discovery.sql"));
  applyMigrationSql(db, loadMigrationSql("0005_tool_grants.sql"));
  applyMigrationSql(db, loadMigrationSql("0009_access_mode.sql"));
  applyMigrationSql(db, loadMigrationSql("0010_tool_billable_project.sql"));
  return db;
}

describe("access mode migration", () => {
  it("keeps existing connections on custom and applies an explicit all opt-in", async () => {
    const db = database();
    const repo = new HostedRepository(db);
    const tenant = await repo.bootstrapTenant("user_migration");
    const connection = await repo.createConnection(
      tenant.id,
      "google-sub",
      "owner@example.test",
      "Owner",
      "[]",
    );
    expect(connection.accessMode).toBe("custom");
    expect(connection.allowDestructive).toBe(false);

    await repo.upsertResourceGrant(
      tenant.id,
      connection.id,
      "analytics",
      "properties/1",
      "property",
      "Property",
      false,
      "{}",
    );
    await repo.saveToolGrants(tenant.id, connection.id, [
      {
        service: "analytics",
        toolName: "analytics_report",
        enabled: false,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);

    // All -> Custom must leave the owner's earlier opt-outs byte-identical.
    await repo.updateConnectionAccessMode(tenant.id, connection.id, "all");
    await repo.updateConnectionAccessMode(tenant.id, connection.id, "custom");
    expect((await repo.getConnection(tenant.id, connection.id))!.accessMode).toBe("custom");
    expect((await repo.listResourceGrants(tenant.id, connection.id))[0]!.enabled).toBe(false);
    expect((await repo.listToolGrants(tenant.id, connection.id))[0]!.enabled).toBe(false);
    db.close();
  });

  it("defaults pre-existing rows to custom without touching their grants", async () => {
    const db = database();
    const repo = new HostedRepository(db);
    const tenant = await repo.bootstrapTenant("user_legacy");
    const now = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO hosted_google_connections
           (id, tenant_id, google_subject, email, display_name, granted_scopes_json,
            status, last_error, last_validated_at, created_at, updated_at)
         VALUES ('legacy', ?1, 'sub-legacy', 'legacy@example.test', '', '[]',
                 'active', '', NULL, ?2, ?2)`,
      )
      .bind(tenant.id, now)
      .run();
    const connection = (await repo.getConnection(tenant.id, "legacy"))!;
    expect(connection.accessMode).toBe("custom");
    expect(connection.allowDestructive).toBe(false);
    await repo.updateConnectionDestructivePermission(tenant.id, "legacy", true);
    expect((await repo.getConnection(tenant.id, "legacy"))!.allowDestructive).toBe(true);
    expect(await repo.listResourceGrants(tenant.id, "legacy")).toEqual([]);
    db.close();
  });
});
