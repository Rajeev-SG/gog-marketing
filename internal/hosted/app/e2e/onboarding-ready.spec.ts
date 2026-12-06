import { expect, test } from "@playwright/test";
import { fixtureConnections, horizontalOverflow, openHome } from "./audit-fixtures.js";

const ALL_SERVICES = [
  "Calendar",
  "Drive (selected files)",
  "Docs",
  "Slides",
  "Tasks",
  "Sheets",
  "Forms",
  "Apps Script",
  "Google Analytics 4",
  "Search Console",
  "BigQuery",
  "Google Tag Manager",
  "Drive label schemas",
];

function connection(overrides: Record<string, unknown> = {}) {
  return {
    id: "conn-all",
    email: "owner@example.com",
    status: "active",
    accessMode: "all",
    discovery: { status: "ok" },
    services: ALL_SERVICES,
    resources: [],
    ...overrides,
  };
}

test.describe("@deterministic ready-by-default onboarding (Option A)", () => {
  test("consent alone yields a ready screen with the MCP link and copy", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: "http://127.0.0.1:8799",
    });
    await openHome(
      page,
      { connections: [connection()] },
      {
        toolsEnabled: true,
        path: "/?google=connected&connection=conn-all",
      },
    );
    await expect(page.getByRole("heading", { name: /1 tool ready/ })).toBeVisible();
    await expect(page.locator("#mcp-url")).toHaveText("https://test.example.com/mcp");
    await page.getByRole("button", { name: "Copy MCP link" }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      "https://test.example.com/mcp",
    );
    await expect(page.getByText("Settings › Connectors › Add custom connector")).toBeVisible();
    expect(await horizontalOverflow(page)).toBe(0);
  });

  test("partial consent names the missing service and offers one re-share", async ({ page }) => {
    const connectBodies: unknown[] = [];
    await openHome(
      page,
      { connections: [connection({ services: ["Google Analytics 4"] })] },
      {
        toolsEnabled: true,
        path: "/?google=connected&connection=conn-all",
        connectBodies,
      },
    );
    await expect(page.getByText(/Google Tag Manager.*shared on Google’s screen/)).toBeVisible();
    await page.getByRole("button", { name: "Share it" }).click();
    await expect.poll(() => connectBodies.length).toBe(1);
    expect(connectBodies[0]).toMatchObject({ connectionId: "conn-all", mode: "all" });
  });

  test("custom Share it keeps custom and re-requests only the missing services", async ({
    page,
  }) => {
    const connectBodies: unknown[] = [];
    await openHome(
      page,
      {
        connections: [
          connection({
            id: "conn-custom",
            accessMode: "custom",
            services: ["Google Analytics 4"],
            grantedScopes: [
              "openid",
              "https://www.googleapis.com/auth/analytics.readonly",
              "https://www.googleapis.com/auth/analytics.edit",
            ],
          }),
        ],
      },
      {
        toolsEnabled: true,
        path: "/?google=connected&connection=conn-custom",
        connectBodies,
      },
    );
    await page.getByRole("button", { name: "Share it" }).click();
    await expect.poll(() => connectBodies.length).toBe(1);
    const body = connectBodies[0] as {
      mode: string;
      services: string[];
      writeServices: string[];
      connectionId: string;
    };
    expect(body.mode).toBe("custom");
    expect(body.connectionId).toBe("conn-custom");
    expect(body.services).toContain("analytics");
    expect(body.services).toContain("tagmanager");
    expect(body.services).not.toContain("chat");
    expect(body.writeServices).toEqual(["analytics"]);
  });

  test("an existing custom account keeps its choices until the owner opts in", async ({ page }) => {
    const posts: string[] = [];
    await openHome(
      page,
      {
        connections: [
          connection({
            id: "conn-custom",
            accessMode: "custom",
            services: ["Google Analytics 4"],
            resources: [
              {
                service: "analytics",
                serviceLabel: "Google Analytics 4",
                resourceId: "properties/1",
                displayName: "Property",
                resourceType: "property",
                enabled: false,
              },
            ],
          }),
        ],
      },
      { posts, path: "/" },
    );
    await expect(page.getByText("Make everything this account shares available")).toBeVisible();
    await page.getByRole("button", { name: "Use everything" }).click();
    await expect.poll(() => posts.filter((path) => path.endsWith("/access")).length).toBe(1);
    expect(posts).toContain("/api/google/connections/conn-custom/access");
  });

  test("Advanced exposes read-only and exact choices without cluttering the first run", async ({
    page,
  }) => {
    await openHome(
      page,
      {
        connections: [
          connection({
            id: "conn-all-advanced",
            accessMode: "all",
            services: ["Google Analytics 4"],
          }),
        ],
      },
      { toolsEnabled: true, path: "/settings/accounts" },
    );
    await expect(page.getByText(/Everything shared · 1 service shared/)).toBeVisible();
    await page.getByRole("button", { name: /Advanced/ }).click();
    await expect(page.getByRole("link", { name: "Choose assets" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Choose tools" })).toBeVisible();
    await expect(page.getByText(/Not available: Gmail, full Drive/)).toBeVisible();
    await expect(
      page.getByRole("checkbox", { name: "Allow delete, replace and publish tools" }),
    ).toBeVisible();
    expect(await horizontalOverflow(page)).toBe(0);
  });

  test("360px phone: ready screen and Advanced fit without horizontal scroll", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await openHome(
      page,
      { connections: [connection()] },
      {
        toolsEnabled: true,
        path: "/?google=connected&connection=conn-all",
      },
    );
    await expect(page.getByRole("heading", { name: /1 tool ready/ })).toBeVisible();
    expect(await horizontalOverflow(page)).toBe(0);
    await page.goto("/settings/accounts");
    await page.locator("#main-content h1").waitFor();
    await page.getByRole("button", { name: /Advanced/ }).click();
    await expect(page.getByRole("link", { name: "MCP link" })).toBeVisible();
    expect(await horizontalOverflow(page)).toBe(0);
  });
});

// Migrated custom accounts reconnect from Advanced: the normal Reconnect button
// sends only the handle so the server keeps the consented scopes and choices.
for (const width of [1280, 390]) {
  test(`@deterministic custom reconnect preserves scopes at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
    const connectBodies: unknown[] = [];
    await openHome(page, fixtureConnections(), {
      path: "/settings/accounts?update=conn-populated#connect",
      connectBodies,
    });
    await expect(
      page.getByRole("heading", { name: /Change shared services for owner@example.com/ }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Reconnect Google" }).click();
    await expect.poll(() => connectBodies.length).toBe(1);
    const body = connectBodies[0] as Record<string, unknown>;
    expect(body).toEqual({ mode: "custom", connectionId: "conn-populated" });
    expect(body).not.toHaveProperty("services");
    expect(body).not.toHaveProperty("writeServices");
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  });
}
