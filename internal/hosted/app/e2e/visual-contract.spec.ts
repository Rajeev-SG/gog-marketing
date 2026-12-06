import { expect, test } from "@playwright/test";
import { join } from "node:path";
import { axeViolations, horizontalOverflow, openChat, openHome } from "./audit-fixtures.js";

// Visual contract acceptance (6 Dec 2026). Synthetic fixtures only.
// CAPTURE_DIR defaults to the design-audit evidence folder.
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
      await expect(page.getByRole("heading", { name: "Your AI apps can use Google" })).toBeVisible();
      const cards = page.locator(".account-card");
      await expect(cards).toHaveCount(2);
      await expect(cards.nth(0)).toContainText("Custom · 1 tool usable");
      // Singulyr shares only Tag Manager, so its analytics tool cannot run.
      await expect(cards.nth(1)).toContainText("Custom · 0 tools usable");
      // A3: the offer appears on both Custom accounts.
      await expect(page.getByRole("button", { name: "Use everything for this account" })).toHaveCount(
        2,
      );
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
      await expect(page.getByRole("link", { name: /Connect another Google account/ })).toBeVisible();
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      expect(await axeViolations(page)).toEqual([]);
      await page.screenshot({ path: shot("home-two-custom", viewport.width), fullPage: true });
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
      const modes = card.getByRole("group", { name: /Access for/ });
      for (const name of ["Everything", "Read-only", "Custom"]) {
        await expect(modes.getByRole("button", { name })).toBeVisible();
      }
      await expect(modes.getByRole("button", { name: "Custom" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      const destructive = card.getByRole("checkbox", {
        name: "Allow delete, replace and publish tools",
      });
      await expect(destructive).toBeVisible();
      await expect(destructive).not.toBeChecked();
      for (const name of ["Choose assets", "Choose tools", "Add Drive files", "Read-only MCP link"]) {
        await expect(card.getByRole("link", { name })).toBeVisible();
      }
      await expect(card.getByText(/Not available: Gmail, full Drive/)).toBeVisible();
      await expect(card.getByRole("button", { name: "Disconnect" })).toHaveClass(/danger/);
      await expect(card.getByRole("button", { name: /More actions/ })).toHaveCount(0);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: shot("home-advanced", viewport.width), fullPage: true });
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
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      expect(await axeViolations(page)).toEqual([]);
      await page.screenshot({ path: shot("home-fresh", viewport.width), fullPage: true });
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
      await expect(page.getByText(/Ready: 1 tool for your AI apps/)).toBeVisible();
      await expect(page.locator("#mcp-url")).toHaveText("https://test.example.com/mcp");
      await page.locator(".ready-panel").getByRole("button", { name: "Copy link" }).click();
      await expect(
        page.locator(".ready-panel").getByRole("button", { name: "Copied" }),
      ).toBeVisible();
      await expect(page.getByRole("button", { name: "Claude" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Other" })).toBeVisible();
      await expect(page.getByText("Settings › Connectors, then choose Add custom connector.")).toBeVisible();
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      expect(await axeViolations(page)).toEqual([]);
      await page.screenshot({ path: shot("ready", viewport.width), fullPage: true });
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
      await expect(page.getByText(/Google Tag Manager.*shared on Google’s screen/)).toBeVisible();
      await page.getByRole("button", { name: "Share it" }).click();
      await expect.poll(() => connectBodies.length).toBe(1);
      expect(connectBodies[0]).toMatchObject({ connectionId: "partial", mode: "all" });
      await page.screenshot({ path: shot("ready-partial", viewport.width), fullPage: true });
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
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      await expect(page.getByRole("link", { name: /Connect Google account/ })).toHaveCount(1);
      await expect(page.getByRole("button", { name: /More actions/ })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Connect another Google account" })).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
      await page.screenshot({ path: shot("accounts", viewport.width), fullPage: true });
    });

    test("F1/F3: chat exposes Check Google access and opens the exact Settings fix", async ({
      page,
    }) => {
      const { errors } = await openChat(page);
      await expect(page.getByRole("button", { name: "Check Google access" }).first()).toBeVisible();
      await page.screenshot({ path: shot("chat-notice", viewport.width), fullPage: true });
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
      // The answer link opens the exact account's Advanced control.
      await expect(
        page.getByRole("checkbox", { name: "Allow delete, replace and publish tools" }),
      ).toBeVisible();
      await expect(
        page.locator('.account-card.is-focus[data-settings-account="personal"]'),
      ).toHaveCount(1);
      await expect(page.locator("#settings-focus-banner")).toContainText("Opened from chat");
      await page.screenshot({ path: shot("chat-diagnosis-target", viewport.width), fullPage: true });
    });
  });
}
