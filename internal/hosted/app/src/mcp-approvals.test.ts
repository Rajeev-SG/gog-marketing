/**
 * Public MCP per-action approval contracts.
 *
 * These use real SQLite (D1 semantics) so the one-use UPDATE ... RETURNING
 * guards, partial unique index and tenant/user binding are exercised, not
 * stubbed.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadMigrationSql } from "../../state/src/dev-migrations.js";
import { HostedRepository } from "../../state/src/repository.js";
import {
  applyMigrationSql,
  createTestDatabase,
  type SQLiteD1Adapter,
} from "../../state/src/sqlite-adapter.js";
import type { AuthSession } from "./auth.js";
import {
  ACTION_APPROVAL_TTL_MS,
  ActionApprovals,
  actionApprovalId,
  canonicalActionArguments,
  handleActionApprovalPage,
  requireActionApproval,
} from "./mcp-approvals.js";

const ORIGIN = "https://mcp.example.test";
const ENV = { GOG_HOSTED_CANONICAL_ORIGIN: ORIGIN, CLERK_AUTHORIZED_PARTIES: ORIGIN };
const TOOL = "searchconsole_sites_add";

describe("public MCP per-action approval", () => {
  let db: SQLiteD1Adapter;
  let repo: HostedRepository;
  let tenant: AuthSession["tenant"];
  let session: AuthSession;
  let connectionId: string;
  let now: number;

  beforeEach(async () => {
    db = createTestDatabase();
    applyMigrationSql(db, loadMigrationSql("0001_initial_schema.sql"));
    applyMigrationSql(db, loadMigrationSql("0008_mcp_action_approvals.sql"));
    repo = new HostedRepository(db);
    tenant = await repo.bootstrapTenant("user_owner");
    session = { userId: "user_owner", sessionId: "sess_owner", tenant };
    connectionId = (
      await repo.createConnection(tenant.id, "sub-site", "owner@example.test", "Owner", "[]")
    ).id;
    now = Date.now();
  });

  afterEach(() => db.close());

  const gate = (args: Record<string, unknown>, at = now) =>
    requireActionApproval({
      repo,
      env: ENV,
      tenantId: tenant.id,
      userId: session.userId,
      connectionId,
      toolName: TOOL,
      args,
      now: at,
    });

  it("creates one live approval per exact canonical action and consumes it once", async () => {
    const first = await gate({ site_url: "sc-domain:example.com" });
    expect(first.kind).toBe("required");
    if (first.kind !== "required") return;
    expect(first.url).toBe(`${ORIGIN}/approvals/${first.elicitationId}`);
    expect(actionApprovalId(new URL(first.url).pathname)).toBe(first.elicitationId);

    // Key insertion order is not authority; the same call reuses one prompt.
    const reordered = await gate({ site_url: "sc-domain:example.com" });
    expect(reordered).toEqual(first);

    // A different value is a different action with its own approval.
    const changed = await gate({ site_url: "sc-domain:other.com" });
    expect(changed.kind).toBe("required");
    if (changed.kind !== "required") return;
    expect(changed.elicitationId).not.toBe(first.elicitationId);

    const store = new ActionApprovals(repo);
    expect(
      await store.decide({
        id: first.elicitationId,
        tenantId: tenant.id,
        userId: "user_someone_else",
        decision: "approve",
        now,
      }),
    ).toBe("not_found");
    expect(
      await store.decide({
        id: first.elicitationId,
        tenantId: tenant.id,
        userId: session.userId,
        decision: "approve",
        now,
      }),
    ).toBe("approved");

    const record = await store.get(first.elicitationId);
    expect(record?.state).toBe("approved");
    const argsHash = record!.argsHash;
    expect(argsHash).toMatch(/^[0-9a-f]{64}$/);

    // Mismatched connection or arguments can never consume the approval.
    expect(
      await store.consume({
        id: first.elicitationId,
        tenantId: tenant.id,
        userId: session.userId,
        connectionId: "some-other-connection",
        toolName: TOOL,
        argsHash,
        now,
      }),
    ).toBe(false);
    expect(
      await store.consume({
        id: first.elicitationId,
        tenantId: tenant.id,
        userId: session.userId,
        connectionId,
        toolName: TOOL,
        argsHash: "0".repeat(64),
        now,
      }),
    ).toBe(false);

    expect(await gate({ site_url: "sc-domain:example.com" })).toEqual({ kind: "approved" });
    // Replay after the one-use consume never executes again.
    expect(await gate({ site_url: "sc-domain:example.com" })).toEqual({ kind: "consumed" });
  });

  it("serialises parallel consumes so only one caller can win", async () => {
    const pending = await gate({ site_url: "sc-domain:example.com" });
    if (pending.kind !== "required") throw new Error("expected approval");
    const store = new ActionApprovals(repo);
    await store.decide({
      id: pending.elicitationId,
      tenantId: tenant.id,
      userId: session.userId,
      decision: "approve",
      now,
    });
    const argsHash = (await store.get(pending.elicitationId))!.argsHash;
    const consume = () =>
      store.consume({
        id: pending.elicitationId,
        tenantId: tenant.id,
        userId: session.userId,
        connectionId,
        toolName: TOOL,
        argsHash,
        now,
      });
    expect(await Promise.all([consume(), consume()])).toEqual([true, false]);
  });

  it("refuses denied and expired approvals and never revives them", async () => {
    const denied = await gate({ site_url: "sc-domain:denied.example" });
    if (denied.kind !== "required") throw new Error("expected approval");
    const store = new ActionApprovals(repo);
    expect(
      await store.decide({
        id: denied.elicitationId,
        tenantId: tenant.id,
        userId: session.userId,
        decision: "deny",
        now,
      }),
    ).toBe("denied");
    expect(await gate({ site_url: "sc-domain:denied.example" })).toEqual({ kind: "denied" });
    // A reversal after the terminal decision is refused.
    expect(
      await store.decide({
        id: denied.elicitationId,
        tenantId: tenant.id,
        userId: session.userId,
        decision: "approve",
        now,
      }),
    ).toBe("already_decided");

    const expiring = await gate({ site_url: "sc-domain:expired.example" });
    if (expiring.kind !== "required") throw new Error("expected approval");
    const after = now + ACTION_APPROVAL_TTL_MS + 1;
    expect(
      await store.decide({
        id: expiring.elicitationId,
        tenantId: tenant.id,
        userId: session.userId,
        decision: "approve",
        now: after,
      }),
    ).toBe("expired");
    const refreshed = await gate({ site_url: "sc-domain:expired.example" }, after);
    expect(refreshed.kind).toBe("required");
    if (refreshed.kind !== "required") return;
    expect(refreshed.elicitationId).not.toBe(expiring.elicitationId);
  });

  it("ignores an approval that belongs to another tenant/user", async () => {
    const pending = await gate({ site_url: "sc-domain:example.com" });
    if (pending.kind !== "required") throw new Error("expected approval");
    const otherTenant = await repo.bootstrapTenant("user_other");
    const otherConnection = await repo.createConnection(
      otherTenant.id,
      "sub-other",
      "other@example.test",
      "Other",
      "[]",
    );
    expect(
      await requireActionApproval({
        repo,
        env: ENV,
        tenantId: otherTenant.id,
        userId: "user_other",
        connectionId: otherConnection.id,
        toolName: TOOL,
        args: { site_url: "sc-domain:example.com" },
        now,
      }),
    ).toMatchObject({ kind: "required" });
    const store = new ActionApprovals(repo);
    expect(
      await store.decide({
        id: pending.elicitationId,
        tenantId: otherTenant.id,
        userId: "user_other",
        decision: "approve",
        now,
      }),
    ).toBe("not_found");
  });

  it("renders an escaped, cookie-only decision page with an explicit answer state", async () => {
    const malicious = 'sc-domain:example.com"><script>alert(1)</script>';
    const pending = await gate({ site_url: malicious });
    if (pending.kind !== "required") throw new Error("expected approval");
    const url = new URL(pending.url);
    expect(url.origin).toBe(ORIGIN);

    const page = await handleActionApprovalPage(
      new Request(`${ORIGIN}/approvals/${pending.elicitationId}`),
      ENV,
      repo,
      session,
      pending.elicitationId,
      url,
    );
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("Add a Search Console site");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain('name="decision" value="approve"');
    expect(html).toContain("Nothing has been sent to Google yet");

    // A bearer-authenticated client can never confirm its own approval.
    const bearer = await handleActionApprovalPage(
      new Request(`${ORIGIN}/approvals/${pending.elicitationId}`, {
        method: "POST",
        headers: {
          Authorization: "Bearer client-token",
          Origin: ORIGIN,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "decision=approve",
      }),
      ENV,
      repo,
      session,
      pending.elicitationId,
      url,
    );
    expect(bearer.status).toBe(403);

    // Cookie session still needs a same-origin CSRF-checked form POST.
    const crossSite = await handleActionApprovalPage(
      new Request(`${ORIGIN}/approvals/${pending.elicitationId}`, {
        method: "POST",
        headers: {
          Origin: "https://evil.example",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "decision=approve",
      }),
      ENV,
      repo,
      session,
      pending.elicitationId,
      url,
    );
    expect(crossSite.status).toBe(403);

    const wrongUser = await handleActionApprovalPage(
      new Request(`${ORIGIN}/approvals/${pending.elicitationId}`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Content-Type": "application/x-www-form-urlencoded" },
        body: "decision=approve",
      }),
      ENV,
      repo,
      { ...session, userId: "user_someone_else" },
      pending.elicitationId,
      url,
    );
    expect(wrongUser.status).toBe(404);

    const approve = await handleActionApprovalPage(
      new Request(`${ORIGIN}/approvals/${pending.elicitationId}`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Content-Type": "application/x-www-form-urlencoded" },
        body: "decision=approve",
      }),
      ENV,
      repo,
      session,
      pending.elicitationId,
      url,
    );
    expect(approve.status).toBe(303);
    expect(approve.headers.get("location")).toBe(`/approvals/${pending.elicitationId}`);
    const decisions = (await repo.listAudit(tenant.id, 10)).filter(
      (event) => event.action === "mcp.approval.decide",
    );
    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toMatchObject({ result: "allow" });

    const answered = await handleActionApprovalPage(
      new Request(`${ORIGIN}/approvals/${pending.elicitationId}`),
      ENV,
      repo,
      session,
      pending.elicitationId,
      url,
    );
    const answeredHtml = await answered.text();
    expect(answeredHtml).toContain("Approved. Return to the client");
    expect(answeredHtml).not.toContain('name="decision"');
  });

  it("canonicalises nested argument objects without treating key order as change", () => {
    expect(canonicalActionArguments({ b: 1, a: { d: 2, c: 3 } })).toBe(
      canonicalActionArguments({ a: { c: 3, d: 2 }, b: 1 }),
    );
  });
});
