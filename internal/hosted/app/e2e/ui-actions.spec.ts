import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { fixtureConnections, horizontalOverflow, openHome } from "./audit-fixtures.js";

// Explicit browser fixture: shared UI actions, WebMCP registration/cleanup and
// navigation only. Not proof of Google data, approval or model behavior.
const dist = fileURLToPath(new URL("../dist/client/", import.meta.url));

type FakeTool = { name: string; annotations?: Record<string, boolean>; execute: Function };

async function serveChat(
  page: Page,
  withModelContext: boolean,
  options: { savedMessages?: unknown[] } = {},
): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const thread = {
    id: "original",
    title: "Original conversation",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await page.addInitScript((enabled) => {
    const listeners: Array<(payload: { session: { id: string } | null }) => void> = [];
    Object.assign(window, {
      Clerk: {
        loaded: true,
        session: { id: "fixture-ui-action-session" },
        addListener(fn: (payload: { session: { id: string } | null }) => void) {
          listeners.push(fn);
          fn({ session: { id: "fixture-ui-action-session" } });
          return () => {};
        },
        async signOut() {},
      },
      __emitClerk: (session: { id: string } | null) => {
        for (const listener of listeners) listener({ session });
      },
    });
    if (!enabled) return;
    const tools = new Map<string, unknown>();
    Object.assign(window, {
      __webmcp: {
        tools,
        registerTool(tool: { name: string }) {
          tools.set(tool.name, tool);
        },
        unregisterTool(name: string) {
          tools.delete(name);
        },
      },
    });
    Object.assign(document, {
      modelContext: (window as unknown as { __webmcp: unknown }).__webmcp,
    });
  }, withModelContext);
  await page.routeWebSocket("**/agents/**", (socket) => {
    socket.onMessage(() => undefined);
  });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/chat")
      return route.fulfill({
        contentType: "text/html",
        body: readFileSync(join(dist, "chat.html")),
      });
    if (url.pathname.startsWith("/assets/"))
      return route.fulfill({
        contentType: url.pathname.endsWith(".css") ? "text/css" : "application/javascript",
        body: readFileSync(join(dist, url.pathname.slice(1))),
      });
    if (url.pathname === "/api/chat/threads")
      return route.fulfill({ json: { threads: [thread], pendingDeletions: [] } });
    if (url.pathname === "/api/chat/session")
      return route.fulfill({
        json: {
          thread,
          conversation: "5".repeat(64),
          draftKey: "5".repeat(64),
          model: "openai/gpt-4.1-mini",
          expiresAt: Date.now() + 3600000,
        },
      });
    if (url.pathname.endsWith("/get-messages"))
      return route.fulfill({ json: options.savedMessages ?? [] });
    if (url.pathname === "/api/chat/access/diagnose")
      return route.fulfill({
        json: {
          version: 1,
          status: "action_needed",
          reason: "account_needs_reconnect",
          service: "analytics",
          account: { id: "conn-1", email: "owner-account@example.com" },
          resource: null,
          tool: "",
          summary: "This Google account needs to be reconnected.",
          detail: "Reconnecting keeps the account and its saved selections.",
          action: {
            kind: "settings",
            section: "connect",
            account: "conn-1",
            service: "analytics",
            resource: "",
            tool: "",
            reason: "account_needs_reconnect",
            label: "Reconnect owner-account@example.com",
          },
          choices: [],
          nextRead: null,
        },
      });
    if (url.pathname === "/")
      return route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><html><body><main>Settings fixture</main></body></html>",
      });
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto("/chat");
  await expect(page.getByRole("textbox")).toBeVisible();
  return errors;
}

const AMBIGUOUS_ASSET_DIAGNOSIS = {
  version: 1,
  status: "action_needed",
  reason: "ambiguous_asset",
  service: "analytics",
  account: { id: "conn-1", email: "owner-account@example.com" },
  resource: null,
  tool: "",
  summary: "More than one property or site matches.",
  detail: "Choose the one this question is about. Nothing is opened or changed until you choose.",
  action: {
    kind: "settings",
    section: "assets",
    account: "conn-1",
    service: "analytics",
    resource: "",
    tool: "",
    reason: "ambiguous_asset",
    label: "Choose a property or site",
  },
  choices: [
    { id: "properties/514235667", email: "", label: "Singulyr EU" },
    { id: "properties/514235668", email: "", label: "Singulyr US" },
  ],
  nextRead: null,
};

test("@deterministic access diagnosis choices use house buttons at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await serveChat(page, false, {
    savedMessages: [
      {
        id: "diagnosis-message",
        role: "assistant",
        parts: [
          {
            type: "tool-google_access_diagnose",
            toolName: "google_access_diagnose",
            toolCallId: "diagnosis-1",
            state: "output-available",
            input: { service: "analytics", resource: "Singulyr" },
            output: AMBIGUOUS_ASSET_DIAGNOSIS,
          },
        ],
      },
    ],
  });
  const card = page.getByRole("region", { name: "Google access diagnosis" });
  await expect(card).toBeVisible();
  const choices = card.getByRole("group", { name: "Choose one property or site" });
  await expect(choices.getByRole("link")).toHaveCount(2);
  for (const name of ["Singulyr EU", "Singulyr US"]) {
    await expect(choices.getByRole("link", { name })).toHaveClass(/ui-button/);
  }
  await expect(card.getByRole("link", { name: "Choose a property or site" })).toHaveClass(
    /ui-button/,
  );
  await expect(card.getByRole("button", { name: "Check again" })).toHaveClass(/ui-button/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const href = await choices.getByRole("link", { name: "Singulyr EU" }).getAttribute("href");
  const url = new URL(href!, "http://127.0.0.1:8788");
  expect(url.searchParams.get("section")).toBe("assets");
  expect(url.searchParams.get("account")).toBe("conn-1");
  expect(url.searchParams.get("resource")).toBe("properties/514235667");
  expect(url.searchParams.get("service")).toBe("analytics");
  expect(url.searchParams.get("from")).toBe("chat");
  expect(url.searchParams.get("thread")).toBe("original");
});

test("@deterministic WebMCP registers shared actions and unregisters on sign-out", async ({
  page,
}) => {
  const errors = await serveChat(page, true);
  await page.waitForFunction(
    () =>
      (window as unknown as { __webmcp?: { tools: Map<string, FakeTool> } }).__webmcp?.tools
        .size === 2,
  );
  const registered = await page.evaluate(() => {
    const mc = (window as unknown as { __webmcp: { tools: Map<string, FakeTool> } }).__webmcp;
    return [...mc.tools.values()].map((tool) => ({
      name: tool.name,
      annotations: tool.annotations,
    }));
  });
  expect(registered.map((tool) => tool.name).sort()).toEqual([
    "diagnose_google_access",
    "open_google_access_settings",
  ]);
  expect(
    registered.find((tool) => tool.name === "diagnose_google_access")?.annotations,
  ).toMatchObject({ readOnlyHint: true });

  await page.evaluate(() =>
    (window as unknown as { __emitClerk: (session: null) => void }).__emitClerk(null),
  );
  await page.waitForFunction(
    () =>
      (window as unknown as { __webmcp?: { tools: Map<string, FakeTool> } }).__webmcp?.tools
        .size === 0,
  );
  expect(errors).toEqual([]);
});

test("@deterministic unsupported browser keeps the signed-in chat usable", async ({ page }) => {
  const errors = await serveChat(page, false);
  await expect(page.getByRole("textbox")).toBeVisible();
  expect(
    await page.evaluate(
      () => typeof (window as unknown as { __webmcp?: unknown }).__webmcp === "undefined",
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});

for (const width of [1280, 390]) {
  test(`@deterministic tool opens the exact account and section at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
    await serveChat(page, true);
    await page.waitForFunction(
      () =>
        (window as unknown as { __webmcp?: { tools: Map<string, FakeTool> } }).__webmcp?.tools
          .size === 2,
    );
    await page.evaluate(async () => {
      const mc = (window as unknown as { __webmcp: { tools: Map<string, FakeTool> } }).__webmcp;
      await mc.tools.get("open_google_access_settings")!.execute({
        service: "analytics",
        account: "owner-account@example.com",
      });
    });
    await page.waitForURL(/section=connect/);
    const url = new URL(page.url());
    expect(url.searchParams.get("section")).toBe("connect");
    expect(url.searchParams.get("account")).toBe("conn-1");
    expect(url.searchParams.get("reason")).toBe("account_needs_reconnect");
    expect(url.searchParams.get("from")).toBe("chat");
    expect(url.searchParams.get("thread")).toBe("original");
    expect(url.hash).toBe("#connect-panel");

    // Browser Back restores the same conversation, not a new one.
    await page.goBack();
    await page.waitForURL(/\/chat\?thread=original/);
    await expect(page.getByRole("textbox")).toBeVisible();
  });
}

test("@deterministic a rejected external reference never navigates", async ({ page }) => {
  await serveChat(page, true);
  await page.waitForFunction(
    () =>
      (window as unknown as { __webmcp?: { tools: Map<string, FakeTool> } }).__webmcp?.tools
        .size === 2,
  );
  const outcome = await page.evaluate(async () => {
    const mc = (window as unknown as { __webmcp: { tools: Map<string, FakeTool> } }).__webmcp;
    try {
      await mc.tools.get("open_google_access_settings")!.execute({
        account: "owner@example.com\nX-Injected: 1",
      });
      return "resolved";
    } catch (error) {
      return (error as Error).message;
    }
  });
  expect(outcome).toBe("That Google access reference is not valid.");
  expect(new URL(page.url()).pathname).toBe("/chat");
});

// The chat link is only half the journey: the signed-in React workspace must
// land on the exact account/asset/tool, keep the banner and offer chat back.
const THREAD = "00000000-0000-4000-8000-000000000002";

for (const viewport of [
  { name: "desktop", width: 1280, height: 900 },
  { name: "mobile", width: 390, height: 844 },
]) {
  test(`@deterministic Settings focus opens the exact React target at ${viewport.name}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const focus =
      viewport.name === "desktop"
        ? {
            section: "assets",
            account: "conn-populated",
            service: "analytics",
            resource: "1",
            tool: "",
            reason: "asset_disabled",
            fromChat: true,
            thread: THREAD,
          }
        : {
            section: "tools",
            account: "conn-populated",
            service: "analytics",
            resource: "",
            tool: "analytics_run_report",
            reason: "tool_disabled",
            fromChat: true,
            thread: THREAD,
          };
    const errors = await openHome(page, fixtureConnections(), {
      path: "/",
      config: { focus, returnHref: "/chat?thread=" + THREAD },
    });

    const expectedPath = focus.section === "assets" ? "/settings/data" : "/settings/tools";
    await page.waitForURL(new RegExp(expectedPath.replace("/", "\\/")));
    const url = new URL(page.url());
    expect(url.searchParams.get("account")).toBe("conn-populated");
    expect(url.searchParams.get("from")).toBe("chat");
    expect(url.searchParams.get("thread")).toBe(THREAD);
    expect(url.searchParams.get("resource")).toBe(focus.section === "assets" ? "1" : null);

    const banner = page.locator("#settings-focus-banner");
    await expect(banner).toBeVisible();
    await expect(banner.getByRole("link", { name: "Back to chat" })).toHaveAttribute(
      "href",
      "/chat?thread=" + THREAD,
    );

    const target = page.locator(
      focus.section === "assets" ? ".row.is-focus" : ".tool-choice.is-focus",
    );
    await expect(target).toHaveCount(1);
    await expect(target).toBeVisible();
    expect(
      await target.getAttribute(
        focus.section === "assets" ? "data-settings-resource" : "data-settings-tool",
      ),
    ).toBe(focus.section === "assets" ? "analytics\u00001" : "analytics_run_report");
    expect(url.hash).toBe(focus.section === "assets" ? "#assets" : "");
    expect(errors).toEqual([]);

    // An actual reload keeps the exact resource and the highlight.
    await page.reload();
    await page.locator("#settings-focus-banner").waitFor();
    const reloaded = new URL(page.url());
    expect(reloaded.searchParams.get("resource")).toBe(focus.section === "assets" ? "1" : null);
    await expect(
      page.locator(focus.section === "assets" ? ".row.is-focus" : ".tool-choice.is-focus"),
    ).toHaveCount(1);
  });
}

for (const width of [1280, 390]) {
  test(`@deterministic Settings focus targets the account's own connect form at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
    const focus = {
      section: "connect",
      account: "conn-populated",
      service: "analytics",
      resource: "",
      tool: "",
      reason: "account_needs_reconnect",
      fromChat: true,
      thread: THREAD,
    };
    await openHome(page, fixtureConnections(), {
      path: "/",
      config: { focus, returnHref: "/chat?thread=" + THREAD },
    });
    await page.waitForURL(/\/settings\/accounts/);
    const url = new URL(page.url());
    expect(url.searchParams.get("update")).toBe("conn-populated");
    expect(url.hash).toBe("#connect");
    await expect(page.locator("#settings-focus-banner")).toContainText(
      /Reconnect this account before its data can be used/,
    );
    await expect(
      page.getByRole("heading", { name: /Change shared services for owner@example.com/ }),
    ).toBeVisible();
    const card = page.locator('.account-card.is-focus[data-settings-account="conn-populated"]');
    await expect(card).toHaveCount(1);
  });
}

// Direct-mode tool denials are fixed in Settings › Google accounts › Advanced.
// A chat/WebMCP action must reveal that section before the focus highlight.
for (const width of [1280, 390]) {
  test(`@deterministic chat focus reveals the Advanced control at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
    const focus = {
      section: "accounts",
      account: "conn-advanced",
      service: "analytics",
      resource: "",
      tool: "",
      reason: "tool_disabled",
      fromChat: true,
      thread: THREAD,
    };
    await openHome(
      page,
      {
        connections: [
          {
            id: "conn-advanced",
            email: "owner@example.com",
            status: "active",
            accessMode: "all",
            allowDestructive: false,
            discovery: { status: "ok" },
            services: ["Google Analytics 4"],
            resources: [],
          },
        ],
      },
      { path: "/", config: { focus, returnHref: "/chat?thread=" + THREAD } },
    );
    await page.waitForURL(/\/settings\/accounts/);
    // No click: the deep link itself expands the account's Advanced section.
    await expect(
      page.getByRole("checkbox", { name: "Allow delete, replace and publish tools" }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Choose assets" })).toBeVisible();
    await expect(
      page.locator('.account-card.is-focus[data-settings-account="conn-advanced"]'),
    ).toHaveCount(1);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  });
}
