import { expect, test } from "@playwright/test";
import { horizontalOverflow, openHome } from "./audit-fixtures.js";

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
    const ready = page.locator(".ready-panel");
    await ready.waitFor({ timeout: 15_000 });
    await expect(ready).toContainText("Ready: 1 tool for your AI apps");
    await expect(page.locator("#mcp-url")).toHaveText("https://test.example.com/mcp");
    await ready.getByRole("button", { name: "Copy link" }).click();
    await expect(ready.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      "https://test.example.com/mcp",
    );
    await expect(page.getByText(/Add custom connector/)).toBeVisible();
    expect(await horizontalOverflow(page)).toBe(0);
  });

  test("partial consent is one concise line with a working re-share", async ({ page }) => {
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
    const ready = page.locator(".ready-panel");
    await ready.waitFor({ timeout: 15_000 });
    await expect(ready).toContainText(/weren’t shared|wasn’t shared/);
    await expect(ready).toContainText("Everything Google shared is already available");
    await ready.getByRole("button", { name: /Share the missing/ }).click();
    await expect.poll(() => connectBodies.length).toBe(1);
    expect(connectBodies[0]).toMatchObject({ connectionId: "conn-all", mode: "all" });
  });

  test("custom Share keeps custom and re-requests only the missing services", async ({ page }) => {
    const connectBodies: unknown[] = [];
    await openHome(
      page,
      {
        connections: [
          connection({
            id: "conn-custom",
            accessMode: "custom",
            services: ["Google Tag Manager"],
            grantedScopes: [],
          }),
        ],
      },
      {
        toolsEnabled: true,
        path: "/?google=connected&connection=conn-custom",
        connectBodies,
      },
    );
    const ready = page.locator(".ready-panel");
    await ready.waitFor({ timeout: 15_000 });
    await ready.getByRole("button", { name: /Share the missing/ }).click();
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
    expect(body.writeServices).toEqual([]);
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
    await expect(page.getByText(/Let your AI apps use everything/)).toBeVisible();
    await page.getByRole("button", { name: "Use everything for this account" }).click();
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
    const card = page.locator('.account-card[data-settings-account="conn-all-advanced"]');
    await expect(card).toContainText("Everything shared · 1 tool usable");
    await card.getByRole("button", { name: /Advanced/ }).click();
    await expect(card.getByRole("link", { name: "Choose assets" })).toBeVisible();
    await expect(card.getByRole("link", { name: "Choose tools" })).toBeVisible();
    await expect(card.getByText(/Not available: Gmail, full Drive/)).toBeVisible();
    await expect(
      card.getByRole("checkbox", { name: "Allow delete, replace and publish tools" }),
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
    const ready = page.locator(".ready-panel");
    await ready.waitFor({ timeout: 15_000 });
    await expect(ready).toContainText("Ready: 1 tool for your AI apps");
    expect(await horizontalOverflow(page)).toBe(0);
    await page.goto("/settings/accounts");
    await page.locator("#main-content h1").waitFor();
    await page.getByRole("button", { name: /Advanced/ }).click();
    await expect(page.getByRole("link", { name: "MCP link" })).toBeVisible();
    expect(await horizontalOverflow(page)).toBe(0);
  });
});
