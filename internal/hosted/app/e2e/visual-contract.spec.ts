import { expect, test } from "@playwright/test";
import { join } from "node:path";
import { axeViolations, horizontalOverflow, openChat, openHome } from "./audit-fixtures.js";

// Visual contract acceptance (6 Dec 2026). Synthetic fixtures only.
const DIR =
  process.env.CAPTURE_DIR ??
  "/Users/rajeev/.t3/scratch/2026-12-05-can-you-set-up-analytics-4a6aa261/.playwright-mcp/design-audit";
const shot = (name: string, width: number) => join(DIR, `after-${name}-${width}.png`);

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
];

function resource(service: string, label: string, id: string, enabled: boolean) {
  return {
    service,
    serviceLabel: label,
    resourceId: id,
    displayName: `${label} asset ${id}`,
    resourceType: "property",
    parent: "Fixture parent",
    enabled,
  };
}

function twoCustom() {
  return {
    connections: [
      {
        id: "personal",
        email: "rajeev.gill@gmail.com",
        status: "active",
        accessMode: "custom",
        discovery: { status: "ok" },
        services: ["Google Analytics 4", "Google Tag Manager"],
        resources: [
          resource("analytics", "Google Analytics 4", "1", true),
          resource("tagmanager", "Google Tag Manager", "2", false),
        ],
      },
      {
        id: "singulyr",
        email: "rajeev@singulyr.com",
        status: "active",
        accessMode: "custom",
        discovery: { status: "ok" },
        // Analytics is not shared: the enabled analytics tool is stranded.
        services: ["Google Tag Manager"],
        resources: [resource("tagmanager", "Google Tag Manager", "3", true)],
      },
    ],
  };
}

for (const viewport of VIEWPORTS) {
  test.describe(`@deterministic visual contract ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("A: quiet home lists one card per Custom account and a copy action", async ({ page }) => {
      await openHome(page, twoCustom() as never, { toolsEnabled: true });
      await expect(
        page.getByRole("heading", { name: "Your AI apps can use Google" }),
      ).toBeVisible();
      const cards = page.locator(".account-card");
      await expect(cards).toHaveCount(2);
      await expect(cards.nth(0)).toContainText("Custom · 1 tool usable");
      await expect(cards.nth(1)).toContainText("Custom · 0 tools usable");
      // A3: the offer appears on both Custom accounts.
      await expect(
        page.getByRole("button", { name: "Use everything for this account" }),
      ).toHaveCount(2);
      // A4: the stranded tool is named inline, not in a separate attention card.
      await expect(cards.nth(1)).toContainText("1 tool needs Google access");
      await expect(page.getByRole("button", { name: "Share these services" })).toHaveCount(1);
      // A5: no KPI tiles or service table.
      await expect(page.locator(".metric-strip")).toHaveCount(0);
      await expect(page.locator(".service-table")).toHaveCount(0);
      // A6: Advanced starts collapsed.
      await expect(page.getByRole("button", { name: /Advanced/ }).first()).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      await expect(page.getByRole("button", { name: "Copy MCP link" })).toBeVisible();
      await expect(
        page.getByRole("link", { name: /Connect another Google account/ }),
      ).toBeVisible();
      await page.screenshot({ path: shot("home-two-custom", viewport.width), fullPage: true });
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      expect(await axeViolations(page)).toEqual([]);
    });

    test("A1/D2: Copy MCP link puts the address on the clipboard", async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"], {
        origin: "http://127.0.0.1:8799",
      });
      await openHome(page, twoCustom() as never, { toolsEnabled: true });
      await page.getByRole("button", { name: "Copy MCP link" }).click();
      await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
        "https://test.example.com/mcp",
      );
    });

    test("B: Advanced has the three modes, safe destructive default and all links", async ({
      page,
    }) => {
      await openHome(page, twoCustom() as never, { toolsEnabled: true });
      const card = page.locator(".account-card").first();
      await card.getByRole("button", { name: /Advanced/ }).click();
      for (const name of ["Everything", "Read-only", "Custom"]) {
        await expect(card.getByText(name, { exact: true }).first()).toBeVisible();
      }
      const destructive = card.getByRole("checkbox", {
        name: "Allow delete, replace and publish tools",
      });
      await expect(destructive).toBeVisible();
      await expect(destructive).not.toBeChecked();
      for (const name of ["Choose assets", "Choose tools", "Add Drive files", "MCP link"]) {
        await expect(card.getByRole("link", { name, exact: true })).toBeVisible();
      }
      await expect(card).toContainText("Read-only: choose Read-only above");
      await expect(card.getByText(/Not available: Gmail, full Drive/)).toBeVisible();
      await expect(card.getByRole("button", { name: "Disconnect" })).toHaveClass(/danger/);
      await expect(card.getByRole("button", { name: /More actions/ })).toHaveCount(0);
      await page.screenshot({ path: shot("home-advanced", viewport.width), fullPage: true });
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    });

    test("B2: read-only hides destructive tools", async ({ page }) => {
      await openHome(
        page,
        {
          connections: [
            {
              id: "ro",
              email: "read@example.com",
              status: "active",
              accessMode: "read-only",
              discovery: { status: "ok" },
              services: ["Google Analytics 4"],
              resources: [],
            },
          ],
        } as never,
        { toolsEnabled: true },
      );
      const card = page.locator(".account-card");
      await expect(card).toContainText("Read-only · 1 tool usable");
      await card.getByRole("button", { name: /Advanced/ }).click();
      await expect(
        card.getByRole("checkbox", { name: "Allow delete, replace and publish tools" }),
      ).toHaveCount(0);
      await page.screenshot({ path: shot("home-read-only", viewport.width), fullPage: true });
    });

    test("D1: a fresh account gets one connect button and text links", async ({ page }) => {
      await openHome(page, { connections: [] } as never, { path: "/" });
      await expect(
        page.getByRole("heading", { name: "Connect Google to your AI apps" }),
      ).toBeVisible();
      await expect(page.getByRole("button", { name: "Connect Google account" })).toHaveCount(1);
      await expect(page.getByRole("link", { name: "Customise what’s shared" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Connect read-only instead" })).toBeVisible();
      await expect(page.getByText(/hasn’t verified this app yet/)).toBeVisible();
      await expect(page.locator(".metric-strip")).toHaveCount(0);
      await page.screenshot({ path: shot("home-fresh", viewport.width), fullPage: true });
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      expect(await axeViolations(page)).toEqual([]);
    });

    test("D2: the OAuth return shows the ready screen, link and app steps", async ({
      page,
      context,
    }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"], {
        origin: "http://127.0.0.1:8799",
      });
      await openHome(
        page,
        {
          connections: [
            {
              id: "ready",
              email: "owner@example.com",
              status: "active",
              accessMode: "all",
              discovery: { status: "ok" },
              services: ["Google Analytics 4"],
              resources: [],
            },
          ],
        } as never,
        { toolsEnabled: true, path: "/?google=connected&connection=ready" },
      );
      await page.locator(".ready-panel").waitFor({ timeout: 15_000 });
      await expect(page.locator(".ready-panel")).toContainText("Ready: 1 tool for your AI apps");
      await expect(page.locator("#mcp-url")).toHaveText("https://test.example.com/mcp");
      await page.screenshot({ path: shot("ready", viewport.width), fullPage: true });
      await expect(page.locator(".ready-panel").getByText("Claude", { exact: true })).toBeVisible();
      await expect(page.locator(".ready-panel").getByText("Other", { exact: true })).toBeVisible();
      await expect(page.getByText(/Add custom connector/)).toBeVisible();
      await page.locator(".ready-panel").getByRole("button", { name: "Copy link" }).click();
      await expect(
        page.locator(".ready-panel").getByRole("button", { name: "Copied" }),
      ).toBeVisible();
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      expect(await axeViolations(page)).toEqual([]);
    });

    test("D2b: partial consent names the missing service and offers one re-share", async ({
      page,
    }) => {
      const connectBodies: unknown[] = [];
      await openHome(
        page,
        {
          connections: [
            {
              id: "partial",
              email: "owner@example.com",
              status: "active",
              accessMode: "all",
              discovery: { status: "ok" },
              services: ["Google Analytics 4"],
              resources: [],
            },
          ],
        } as never,
        { toolsEnabled: true, path: "/?google=connected&connection=partial", connectBodies },
      );
      await page.locator(".ready-panel").waitFor({ timeout: 15_000 });
      await expect(page.getByText(/weren’t shared|wasn’t shared/)).toBeVisible();
      await expect(page.getByText(/Everything Google shared is already available/)).toBeVisible();
      await page.screenshot({ path: shot("ready-partial", viewport.width), fullPage: true });
      await page
        .getByRole("button", { name: /Share the missing/ })
        .first()
        .click();
      await expect.poll(() => connectBodies.length).toBe(1);
      expect(connectBodies[0]).toMatchObject({ connectionId: "partial", mode: "all" });
    });

    test("E1: a reconnect banner names the account and keeps settings", async ({ page }) => {
      await openHome(
        page,
        {
          connections: [
            {
              id: "reconnect",
              email: "owner@example.com",
              status: "needs_reconnect",
              accessMode: "custom",
              discovery: { status: "ok" },
              services: ["Google Analytics 4"],
              resources: [],
            },
          ],
        } as never,
        { toolsEnabled: true },
      );
      const banner = page.locator(".reconnect-banner");
      await expect(banner).toContainText("owner@example.com");
      await expect(banner).toContainText("needs you to sign in to Google again");
      await expect(banner).toContainText("Your settings are kept");
      await expect(banner.getByRole("link", { name: "Reconnect" })).toHaveAttribute(
        "href",
        "/settings/accounts?update=reconnect#connect",
      );
      await page.screenshot({ path: shot("reconnect", viewport.width), fullPage: true });
    });

    test("C: Settings has three sections and Accounts has one primary action", async ({ page }) => {
      await openHome(page, twoCustom() as never, {
        toolsEnabled: true,
        path: "/settings/accounts",
      });
      const nav = page.getByRole("navigation", { name: "Settings sections" });
      await expect(nav.getByRole("link", { name: /Accounts/ })).toBeVisible();
      await expect(nav.getByRole("link", { name: /Connect AI apps/ })).toBeVisible();
      await expect(nav.getByRole("link", { name: /Activity/ })).toBeVisible();
      await expect(nav.getByRole("link")).toHaveCount(3);
      await expect(page.getByRole("link", { name: /Connect Google account/ })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /More actions/ })).toHaveCount(0);
      await expect(page.getByText("Connect another Google account")).toHaveCount(1);
      await page.screenshot({ path: shot("accounts", viewport.width), fullPage: true });
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      expect(await axeViolations(page)).toEqual([]);
    });

    test("F1/F3: chat exposes Check Google access and opens the exact Settings fix", async ({
      page,
    }) => {
      const { errors } = await openChat(page);
      await expect(page.getByRole("button", { name: "Check Google access" }).first()).toBeVisible();
      await page.screenshot({ path: shot("chat-notice", viewport.width), fullPage: true });
      // F2: the action really sends the diagnosis prompt and gets a reply.
      await page.getByRole("button", { name: "Check Google access" }).first().click();
      await expect(page.getByText(/Check my Google access/).first()).toBeVisible();
      await expect(page.getByText("Here is a short reply.").first()).toBeVisible();
      expect(errors).toEqual([]);

      const THREAD = "00000000-0000-4000-8000-000000000002";
      const focus = {
        section: "accounts",
        account: "personal",
        service: "analytics",
        resource: "",
        tool: "",
        reason: "tool_disabled",
        fromChat: true,
        thread: THREAD,
      };
      await openHome(page, twoCustom() as never, {
        toolsEnabled: true,
        path: "/",
        config: { focus, returnHref: "/chat?thread=" + THREAD },
      });
      await page.waitForURL(/\/settings\/accounts/);
      await expect(
        page.getByRole("checkbox", { name: "Allow delete, replace and publish tools" }),
      ).toBeVisible();
      await expect(
        page.locator('.account-card.is-focus[data-settings-account="personal"]'),
      ).toHaveCount(1);
      await expect(page.locator("#settings-focus-banner")).toContainText("Opened from chat");
      await page.screenshot({
        path: shot("chat-diagnosis-target", viewport.width),
        fullPage: true,
      });
    });

    test("F5: a diagnosis answer links to that service's AI-tools fix", async ({ page }) => {
      const diagnosis = {
        version: 1,
        status: "action_needed",
        reason: "tool_disabled",
        service: "analytics",
        account: { id: "conn-1", email: "owner@example.com" },
        resource: null,
        tool: "",
        summary: "No Google Analytics 4 AI tool is turned on for owner@example.com.",
        detail: "Turn on the analytics tools you need in Settings.",
        action: {
          kind: "settings",
          section: "tools",
          account: "conn-1",
          service: "analytics",
          resource: "",
          tool: "",
          reason: "tool_disabled",
          label: "Choose tools",
        },
        choices: [],
        nextRead: null,
      };
      await openChat(page, {
        savedMessages: [
          {
            id: "diagnosis",
            role: "assistant",
            parts: [
              {
                type: "tool-google_access_diagnose",
                toolName: "google_access_diagnose",
                toolCallId: "diagnosis-1",
                state: "output-available",
                input: { service: "analytics" },
                output: diagnosis,
              },
            ],
          },
        ],
      });
      const card = page.getByRole("region", { name: "Google access diagnosis" });
      const link = card.getByRole("link", { name: "Choose tools" });
      const href = await link.getAttribute("href");
      const target = new URL(href!, "http://127.0.0.1:8799");
      expect(target.searchParams.get("section")).toBe("tools");
      expect(target.searchParams.get("account")).toBe("conn-1");
      expect(target.searchParams.get("service")).toBe("analytics");
      expect(target.searchParams.get("reason")).toBe("tool_disabled");
      await link.click();
      await page.waitForTimeout(1000);
      expect(page.url()).toContain("section=tools");
      expect(new URL(page.url()).searchParams.get("service")).toBe("analytics");
    });

    test("B3: a Custom share asks only for the service a stranded tool needs", async ({ page }) => {
      const connectBodies: unknown[] = [];
      await openHome(page, twoCustom() as never, { toolsEnabled: true, connectBodies });
      const card = page.locator(".account-card").nth(1);
      await card.getByRole("button", { name: "Share these services" }).click();
      await expect.poll(() => connectBodies.length).toBe(1);
      expect(connectBodies[0]).toEqual({
        connectionId: "singulyr",
        mode: "custom",
        services: ["tagmanager", "analytics"],
        writeServices: [],
      });
    });

    test("E1: Home has one reconnect CTA and no usable count for the inactive card", async ({
      page,
    }) => {
      await openHome(
        page,
        {
          connections: [
            {
              id: "reconnect",
              email: "owner@example.com",
              status: "needs_reconnect",
              accessMode: "custom",
              discovery: { status: "ok" },
              services: ["Google Analytics 4"],
              resources: [],
            },
          ],
        } as never,
        { toolsEnabled: true },
      );
      await expect(page.locator(".reconnect-banner")).toHaveCount(1);
      await expect(
        page.locator(".reconnect-banner").getByRole("link", { name: "Reconnect" }),
      ).toHaveCount(1);
      await expect(
        page.locator(".account-card").getByRole("button", { name: "Reconnect Google" }),
      ).toHaveCount(0);
      await expect(page.locator(".account-card")).toContainText("Custom · Sign in to Google again");
      await expect(page.locator(".account-card")).not.toContainText("tools usable");
    });

    test("D2c: an inactive completion is not the Ready screen", async ({ page }) => {
      await openHome(
        page,
        {
          connections: [
            {
              id: "stale",
              email: "owner@example.com",
              status: "needs_reconnect",
              accessMode: "all",
              discovery: { status: "ok" },
              services: ["Google Analytics 4"],
              resources: [],
            },
          ],
        } as never,
        { toolsEnabled: true, path: "/?google=connected&connection=stale" },
      );
      const ready = page.locator(".ready-panel");
      await ready.waitFor({ timeout: 15_000 });
      await expect(ready).toContainText("Google connected");
      await expect(ready).not.toContainText("Ready: 1 tool");
    });

    test("A8: Customise opens and focuses the custom service choice", async ({ page }) => {
      await openHome(page, { connections: [] } as never, {
        path: "/settings/accounts?connect=1&customise=1#connect",
      });
      await expect(page.getByRole("checkbox", { name: "BigQuery", exact: true })).toBeVisible();
      await expect(page.locator(".service-consent").getByRole("checkbox").first()).toBeFocused();
    });

    test("F4: a Custom tool denial lands on that service's group in AI tools", async ({ page }) => {
      const THREAD = "00000000-0000-4000-8000-000000000002";
      const focus = {
        section: "tools",
        account: "personal",
        service: "analytics",
        resource: "",
        tool: "",
        reason: "tool_disabled",
        fromChat: true,
        thread: THREAD,
      };
      await openHome(page, twoCustom() as never, {
        toolsEnabled: true,
        path: "/",
        config: { focus, returnHref: "/chat?thread=" + THREAD },
      });
      await page.waitForURL(/\/settings\/tools/);
      await expect(page.locator('.is-focus[data-settings-service="analytics"]')).toHaveCount(1);
      await expect(page.getByRole("checkbox", { name: /^Run Report/ })).toBeVisible();
      await page.screenshot({ path: shot("chat-tool-focus", viewport.width), fullPage: true });
    });
  });
}

// Billable saved-report settings activation (6 Dec 2026). Synthetic fixtures only.
function billableConnection(accessMode: "all" | "custom") {
  return {
    connections: [
      {
        id: "billable-conn",
        email: "billable@example.com",
        status: "active",
        accessMode,
        discovery: { status: "ok" },
        services: ["BigQuery"],
        resources: [],
      },
    ],
  };
}

function billableTool(over: Record<string, unknown> = {}) {
  return {
    name: "bigquery_saved_report",
    service: "bigquery",
    description: "Run a fixed BigQuery saved report.",
    write: false,
    billable: true,
    billableStatus: "ready",
    billableProject: "Customer project",
    billableProjectId: "customer-proj",
    enabled: true,
    allowDestructive: false,
    allowBillable: false,
    ...over,
  };
}

test.describe("@deterministic billable saved-report settings", () => {
  test("Custom with one project names it and offers the opt-in", async ({ page }) => {
    await openHome(page, billableConnection("custom") as never, {
      path: "/settings/tools",
      tools: [billableTool({ billableStatus: "needs_opt_in" })],
      config: {
        focus: {
          section: "tools",
          account: "billable-conn",
          service: "bigquery",
          resource: "",
          tool: "bigquery_saved_report",
        },
      },
    });
    await expect(
      page.getByText("Allow paid report queries billed to Customer project"),
    ).toBeVisible();
    await expect(
      page.getByRole("checkbox", {
        name: "Also allow paid BigQuery queries with BigQuery",
      }),
    ).toBeEnabled();
  });

  test("Custom without a project asks for exactly one", async ({ page }) => {
    await openHome(page, billableConnection("custom") as never, {
      path: "/settings/tools",
      config: {
        focus: {
          section: "tools",
          account: "billable-conn",
          service: "bigquery",
          resource: "",
          tool: "bigquery_saved_report",
        },
      },
      tools: [
        billableTool({
          billableStatus: "needs_project",
          billableProject: "",
          billableProjectId: "",
        }),
      ],
    });
    await expect(
      page.getByText("Share exactly one BigQuery project in Assets, then allow paid reports"),
    ).toBeVisible();
    await expect(
      page.getByRole("checkbox", {
        name: "Also allow paid BigQuery queries with BigQuery",
      }),
    ).toBeDisabled();
  });

  test("All mode points at Custom and cannot opt in there", async ({ page }) => {
    await openHome(page, billableConnection("all") as never, {
      path: "/settings/tools",
      config: {
        focus: {
          section: "tools",
          account: "billable-conn",
          service: "bigquery",
          resource: "",
          tool: "bigquery_saved_report",
        },
      },
      tools: [
        billableTool({
          billableStatus: "needs_custom",
          enabled: false,
          billableProject: "",
          billableProjectId: "",
        }),
      ],
    });
    await expect(page.getByText("Paid BigQuery reports need Custom access.")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Switch to Custom to allow paid reports" }),
    ).toBeVisible();
    await expect(
      page.getByRole("checkbox", {
        name: "Also allow paid BigQuery queries with BigQuery",
      }),
    ).toHaveCount(0);
  });
});

test("@deterministic All→Custom activates billing without reload, Custom→All clears it", async ({
  page,
}) => {
  const posts: Array<{ path: string; body: unknown }> = [];
  const reportTool = {
    name: "bigquery_datasets_list",
    service: "bigquery",
    description: "List datasets.",
    write: false,
    billable: false,
    billableStatus: null,
    billableProject: "",
    billableProjectId: "",
    enabled: false,
    allowDestructive: false,
    allowBillable: false,
  };
  await openHome(page, billableConnection("all") as never, {
    path: "/settings/tools",
    accessModeAware: true,
    postBodies: posts,
    toolsForMode: (mode) => [
      mode === "custom"
        ? billableTool({ billableStatus: "needs_opt_in" })
        : billableTool({
            billableStatus: "needs_custom",
            enabled: false,
            billableProject: "",
            billableProjectId: "",
          }),
      reportTool,
    ],
    config: {
      focus: {
        section: "tools",
        account: "billable-conn",
        service: "bigquery",
        resource: "",
        tool: "",
      },
    },
  });
  await page.evaluate(() => {
    (window as unknown as { __noReload: string }).__noReload = "yes";
  });

  await page.getByRole("button", { name: "Switch to Custom to allow paid reports" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("Switch this account to Custom?");
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Switch to Custom", exact: true })
    .click();

  // The mode change refreshed tools in place; no document navigation happened.
  expect(await page.evaluate(() => (window as unknown as { __noReload?: string }).__noReload)).toBe(
    "yes",
  );
  await expect(
    page.getByText("Allow paid report queries billed to Customer project"),
  ).toBeVisible();
  const optIn = page.getByRole("checkbox", {
    name: "Also allow paid BigQuery queries with BigQuery",
  });
  await expect(optIn).toBeEnabled();
  await page.getByText("Allow paid report queries billed to Customer project").click();
  await expect(page.getByRole("alertdialog")).toContainText("Allow paid BigQuery queries?");
  await page.getByRole("alertdialog").getByRole("button", { name: "Allow paid queries" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect
    .poll(() => {
      const body = posts.find((entry) => entry.path === "/api/google/tools")?.body as
        | { grants: Array<{ toolName: string; allowBillable?: boolean; billableProject?: string }> }
        | undefined;
      return body?.grants.find((grant) => grant.toolName === "bigquery_saved_report");
    })
    .toMatchObject({ allowBillable: true, billableProject: "customer-proj" });

  // Custom -> All: the paid opt-in must not linger into an ordinary save.
  await page.getByRole("link", { name: "Accounts" }).click();
  const card = page.locator(".account-card").first();
  await card.getByRole("button", { name: /Advanced/ }).click();
  await card.getByText("Everything", { exact: true }).first().click();
  await card.getByRole("link", { name: "Choose tools", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: /Also allow paid BigQuery/ })).toHaveCount(0);
  await page.getByText("Datasets List", { exact: true }).first().click();
  await page.getByRole("button", { name: "Save changes" }).click();
  const toolPosts = posts.filter((entry) => entry.path === "/api/google/tools");
  const last = toolPosts.at(-1)?.body as { grants: Array<{ allowBillable?: boolean }> };
  expect(last.grants.some((grant) => grant.allowBillable === true)).toBe(false);
  await expect(page.getByText("Could not save tool permissions.")).toHaveCount(0);
});

test("@deterministic a delayed A mode reply never replaces B's toolkit", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const posts: Array<{ path: string; body: unknown }> = [];
  const conns = {
    connections: [
      {
        id: "a-conn",
        email: "a@example.com",
        status: "active",
        accessMode: "all",
        discovery: { status: "ok" },
        services: ["BigQuery"],
        resources: [],
      },
      {
        id: "b-conn",
        email: "b@example.com",
        status: "active",
        accessMode: "custom",
        discovery: { status: "ok" },
        services: ["BigQuery"],
        resources: [],
      },
    ],
  };
  const readTool = (name: string) => ({
    name,
    service: "bigquery",
    description: "Read.",
    write: false,
    billable: false,
    billableStatus: null,
    billableProject: "",
    billableProjectId: "",
    enabled: false,
    allowDestructive: false,
    allowBillable: false,
  });
  await openHome(page, conns as never, {
    path: "/settings/tools?account=a-conn",
    postBodies: posts,
    holdAccessFor: { connectionId: "a-conn", gate },
    toolsByConnection: {
      "a-conn": [
        billableTool({
          billableStatus: "needs_custom",
          enabled: false,
          billableProject: "",
          billableProjectId: "",
        }),
        readTool("bigquery_datasets_list"),
      ],
      "b-conn": [readTool("bigquery_tables_list")],
    },
    config: {
      focus: {
        section: "tools",
        account: "a-conn",
        service: "bigquery",
        resource: "",
        tool: "",
      },
    },
  });

  await page.getByRole("button", { name: "Switch to Custom to allow paid reports" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Switch to Custom", exact: true })
    .click();
  await page.getByRole("button", { name: /Google account/ }).click();
  await page.getByRole("option", { name: /b@example.com/ }).click();
  await expect(page.getByText("bigquery_tables_list")).toBeVisible();

  // A's delayed mode response lands only after B's toolkit is on screen.
  release();
  await expect.poll(() => posts.some((entry) => entry.path.endsWith("/access"))).toBe(true);
  await page.waitForTimeout(400);

  await expect(page.getByText("bigquery_tables_list")).toBeVisible();
  await expect(page.getByText("bigquery_saved_report")).toHaveCount(0);
  await expect(page.getByText("bigquery_datasets_list")).toHaveCount(0);

  await page.getByText("Tables List", { exact: true }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  const saved = () =>
    posts.find((entry) => entry.path === "/api/google/tools")?.body as
      | { grants: Array<{ toolName: string }> }
      | undefined;
  await expect
    .poll(() => saved()?.grants.map((grant) => grant.toolName))
    .toEqual(["bigquery_tables_list"]);
});
