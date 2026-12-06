import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

// Both suggestion entry points (the notice action and the empty state) share
// canSend, so the summary gate suppresses them while a summary owns the turn.
const dist = fileURLToPath(new URL("../dist/client/", import.meta.url));
const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
];

type Frame = { type?: string; method?: string; id?: string };

function serveShell(page: import("@playwright/test").Page, thread: object, history: unknown[]) {
  page.route("**/*", async (route) => {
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
          conversation: (thread as { conversation: string }).conversation,
          draftKey: (thread as { conversation: string }).conversation,
          model: "deepseek/deepseek-v4.1-flash-1017",
          expiresAt: Date.now() + 3_600_000,
        },
      });
    if (url.pathname.endsWith("/get-messages")) return route.fulfill({ json: history });
    return route.abort();
  });
}

function mockClerk(page: import("@playwright/test").Page) {
  return page.addInitScript(() => {
    Object.assign(window, {
      Clerk: {
        loaded: true,
        session: { id: "fixture-gate-session" },
        addListener(fn: (payload: { session: { id: string } }) => void) {
          fn({ session: { id: "fixture-gate-session" } });
          return () => {};
        },
        async signOut() {},
      },
    });
  });
}

for (const viewport of VIEWPORTS) {
  test.describe(`@deterministic suggestion send gate ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("mid-summary: the notice action cannot start another turn", async ({ page }) => {
      const now = new Date().toISOString();
      const thread = {
        id: "original",
        title: "Gate fixture",
        conversation: "7".repeat(64),
        createdAt: now,
        updatedAt: now,
      };
      const reads = ["1", "2", "3", "4"].map((toolCallId) => ({
        type: "dynamic-tool",
        toolName: "google_access",
        toolCallId,
        state: "output-available",
        input: {},
        output: { accounts: [] },
      }));
      const history = [
        { id: "u", role: "user", parts: [{ type: "text", text: "Read four reports" }] },
        { id: "a", role: "assistant", parts: reads },
      ];
      const frames: Frame[] = [];
      await mockClerk(page);
      await page.routeWebSocket("**/agents/**", (socket) => {
        socket.onMessage((data) => {
          const frame = JSON.parse(String(data)) as Frame;
          frames.push(frame);
          if (frame.type === "cf_agent_stream_resume_request") {
            socket.send(JSON.stringify({ type: "cf_agent_stream_resume_none" }));
            return;
          }
          if (frame.type !== "rpc" || !frame.id) return;
          if (frame.method === "modelSettings")
            socket.send(
              JSON.stringify({
                type: "rpc",
                id: frame.id,
                success: true,
                result: {
                  selectedKey: "deepseek-1017",
                  model: "deepseek/deepseek-v4.1-flash-1017",
                  models: [{ key: "deepseek-1017", label: "DeepSeek", enabled: true }],
                  limits: {},
                },
              }),
            );
          // summarizeFetched stays open: the summary owns the turn.
        });
      });
      serveShell(page, thread, history);
      await page.goto("/chat");
      await page.getByRole("button", { name: "Summarize what was fetched" }).click();
      await expect.poll(() => frames.some((f) => f.method === "summarizeFetched")).toBe(true);
      const before = frames.filter((f) => f.type === "cf_agent_use_chat_request").length;
      await page.getByRole("button", { name: "Check Google access" }).click();
      await page.waitForTimeout(500);
      expect(frames.filter((f) => f.type === "cf_agent_use_chat_request").length).toBe(before);
      await page.screenshot({
        path: join(
          "/Users/rajeev/.t3/scratch/2026-12-05-can-you-set-up-analytics-4a6aa261/.playwright-mcp/design-audit",
          `after-chat-gate-notice-${viewport.width}.png`,
        ),
        fullPage: true,
      });
    });

    test("empty state uses the same gate when sending is unavailable", async ({ page }) => {
      const now = new Date().toISOString();
      const thread = {
        id: "original",
        title: "Empty fixture",
        conversation: "6".repeat(64),
        createdAt: now,
        updatedAt: now,
      };
      const frames: Frame[] = [];
      await mockClerk(page);
      await page.routeWebSocket("**/agents/**", (socket) => {
        socket.onMessage((data) => {
          const frame = JSON.parse(String(data)) as Frame;
          frames.push(frame);
          // No modelSettings reply: modelReady stays false, so canSend is false.
          if (frame.type === "cf_agent_stream_resume_request")
            socket.send(JSON.stringify({ type: "cf_agent_stream_resume_none" }));
        });
      });
      serveShell(page, thread, []);
      await page.goto("/chat");
      const suggestion = page
        .getByRole("button", { name: "Check Google access" })
        .filter({ hasText: "Check Google access" })
        .last();
      await expect(suggestion).toBeVisible();
      await suggestion.click();
      await page.waitForTimeout(500);
      expect(frames.some((f) => f.type === "cf_agent_use_chat_request")).toBe(false);
      await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue(
        /Check my Google access/,
      );
      await page.screenshot({
        path: join(
          "/Users/rajeev/.t3/scratch/2026-12-05-can-you-set-up-analytics-4a6aa261/.playwright-mcp/design-audit",
          `after-chat-gate-empty-${viewport.width}.png`,
        ),
        fullPage: true,
      });
    });
  });
}
