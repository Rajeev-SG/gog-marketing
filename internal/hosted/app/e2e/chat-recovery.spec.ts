import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

// Browser fixture for the recovery surface only: real built UI, mocked socket,
// no provider, no Google, no writes. Proves the saved-reads actions are visible,
// primary and wired to the tool-free RPC.
test("@deterministic saved reads offer a primary tool-free summary and explicit retry", async ({
  page,
}) => {
  const dist = fileURLToPath(new URL("../dist/client/", import.meta.url));
  const conversation = "9".repeat(64);
  const now = new Date().toISOString();
  const thread = {
    id: "original",
    title: "Recovery fixture",
    conversation,
    createdAt: now,
    updatedAt: now,
  };
  const readParts = ["read-1", "read-2", "read-3", "read-4"].map((toolCallId) => ({
    type: "dynamic-tool",
    toolName: "google_access",
    toolCallId,
    state: "output-available",
    input: {},
    output: { accounts: [], note: "Only enabled tools/resources may be used." },
  }));
  const history = [
    { id: "recovery-user", role: "user", parts: [{ type: "text", text: "Read four reports" }] },
    { id: "recovery-assistant", role: "assistant", parts: readParts },
  ];
  const frames: { type?: string; method?: string; id?: string }[] = [];
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));

  await page.addInitScript(() => {
    Object.assign(window, {
      Clerk: {
        loaded: true,
        session: { id: "fixture-recovery-session" },
        addListener(fn: (payload: { session: { id: string } }) => void) {
          fn({ session: { id: "fixture-recovery-session" } });
          return () => {};
        },
        async signOut() {},
      },
    });
  });
  let agentSocket: import("@playwright/test").WebSocketRoute | undefined;
  await page.routeWebSocket("**/agents/**", (socket) => {
    agentSocket = socket;
    socket.onMessage((data) => {
      const frame = JSON.parse(String(data)) as { type?: string; method?: string; id?: string };
      frames.push(frame);
      if (frame.type === "cf_agent_stream_resume_request") {
        socket.send(JSON.stringify({ type: "cf_agent_stream_resume_none" }));
        return;
      }
      if (frame.type !== "rpc" || !frame.id) return;
      if (frame.method === "modelSettings") {
        socket.send(
          JSON.stringify({
            type: "rpc",
            id: frame.id,
            success: true,
            result: {
              selectedKey: "deepseek-1017",
              model: "deepseek/deepseek-v4.1-flash-1017",
              models: [{ key: "deepseek-1017", label: "DeepSeek", enabled: true }],
              limits: {
                globalRequestsPerDay: 400,
                tenantRequestsPerDay: 200,
                tenantTokensPerDay: 2_000_000,
                globalTokensPerDay: 10_000_000,
              },
            },
          }),
        );
        return;
      }
      if (frame.method === "summarizeFetched") {
        socket.send(
          JSON.stringify({
            type: "rpc",
            id: frame.id,
            success: true,
            result: { status: "ok" },
          }),
        );
        socket.send(
          JSON.stringify({
            type: "cf_agent_chat_messages",
            messages: [
              ...history,
              {
                id: "recovery-summary",
                role: "assistant",
                parts: [
                  {
                    type: "text",
                    text: "Four reports were fetched; the summary is here.",
                  },
                ],
              },
            ],
          }),
        );
      }
    });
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
          conversation,
          draftKey: conversation,
          model: "deepseek/deepseek-v4.1-flash-1017",
          expiresAt: Date.now() + 3600000,
        },
      });
    if (url.pathname.endsWith("/get-messages")) return route.fulfill({ json: history });
    return route.abort();
  });

  await page.goto("/chat");
  const summarize = page.getByRole("button", { name: "Summarize what was fetched" });
  await expect(summarize).toBeVisible();
  await expect(summarize).toHaveClass(/button-primary/);
  // An interrupted saved turn also names the rerun consequence of Retry.
  await expect(page.getByText("No reply was saved.")).toBeVisible();
  await agentSocket!.send(
    JSON.stringify({
      type: "cf_agent_use_chat_response",
      id: "fixture-failed-turn",
      done: true,
      outcome: "error",
    }),
  );
  await expect(page.getByRole("button", { name: "Retry (reruns Google tools)" })).toBeVisible();
  await expect(summarize).toHaveClass(/button-primary/);
  await summarize.click();
  await expect.poll(() => frames.some((frame) => frame.method === "summarizeFetched")).toBe(true);
  await expect(page.getByText("Four reports were fetched; the summary is here.")).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("@deterministic a send refused mid-summary is shown as not saved and restored", async ({
  page,
}) => {
  const dist = fileURLToPath(new URL("../dist/client/", import.meta.url));
  const conversation = "8".repeat(64);
  const now = new Date().toISOString();
  const thread = {
    id: "original",
    title: "Gate fixture",
    conversation,
    createdAt: now,
    updatedAt: now,
  };
  const readParts = ["read-1", "read-2", "read-3", "read-4"].map((toolCallId) => ({
    type: "dynamic-tool",
    toolName: "google_access",
    toolCallId,
    state: "output-available",
    input: {},
    output: { accounts: [] },
  }));
  const history = [
    { id: "gate-user", role: "user", parts: [{ type: "text", text: "Read four reports" }] },
    { id: "gate-assistant", role: "assistant", parts: readParts },
  ];
  const { SUMMARY_SEND_BLOCKED } = await import("../src/chat/recovery");
  const clientFrames: { type?: string; method?: string; id?: string }[] = [];
  let heldSummaryId = "";
  let heldSummaryRequest: ((frame: { type: string; id: string; body: string }) => void) | undefined;
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));

  await page.addInitScript(() => {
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
  await page.routeWebSocket("**/agents/**", (socket) => {
    socket.onMessage((data) => {
      const frame = JSON.parse(String(data)) as {
        type?: string;
        method?: string;
        id?: string;
        init?: { body?: string };
      };
      clientFrames.push(frame);
      if (frame.type === "cf_agent_stream_resume_request") {
        socket.send(JSON.stringify({ type: "cf_agent_stream_resume_none" }));
        return;
      }
      if (frame.type === "cf_agent_use_chat_request" && frame.id) {
        // The socket gate refuses before anything is persisted.
        socket.send(
          JSON.stringify({
            type: "cf_agent_use_chat_response",
            id: frame.id,
            error: true,
            body: SUMMARY_SEND_BLOCKED,
            done: false,
          }),
        );
        socket.send(
          JSON.stringify({
            type: "cf_agent_use_chat_response",
            id: frame.id,
            body: "",
            done: true,
            outcome: "error",
          }),
        );
        return;
      }
      if (frame.type === "rpc" && frame.id && frame.method === "modelSettings") {
        socket.send(
          JSON.stringify({
            type: "rpc",
            id: frame.id,
            success: true,
            result: {
              selectedKey: "deepseek-1017",
              model: "deepseek/deepseek-v4.1-flash-1017",
              models: [{ key: "deepseek-1017", label: "DeepSeek", enabled: true }],
              limits: {
                globalRequestsPerDay: 400,
                tenantRequestsPerDay: 200,
                tenantTokensPerDay: 2_000_000,
                globalTokensPerDay: 10_000_000,
              },
            },
          }),
        );
        return;
      }
      if (frame.type === "rpc" && frame.id && frame.method === "summarizeFetched") {
        // Hold the summary open so the UI gate can be inspected.
        heldSummaryId = frame.id;
        heldSummaryRequest = (reply) => {
          socket.send(
            JSON.stringify({ type: "rpc", id: heldSummaryId, success: true, result: reply }),
          );
          socket.send(
            JSON.stringify({
              type: "cf_agent_chat_messages",
              messages: [
                ...history,
                {
                  id: "gate-summary",
                  role: "assistant",
                  parts: [{ type: "text", text: "Summary from the saved reads." }],
                },
              ],
            }),
          );
        };
      }
    });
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
          conversation,
          draftKey: conversation,
          model: "deepseek/deepseek-v4.1-flash-1017",
          expiresAt: Date.now() + 3600000,
        },
      });
    if (url.pathname.endsWith("/get-messages")) return route.fulfill({ json: history });
    return route.abort();
  });

  await page.goto("/chat");
  const input = page.getByRole("textbox", { name: "Message" });
  const send = page.getByRole("button", { name: "Send message" });
  const summarize = page.getByRole("button", { name: "Summarize what was fetched" });
  await expect(summarize).toBeVisible();
  await summarize.click();
  await expect.poll(() => heldSummaryId).not.toBe("");
  // While the summary owns the turn the composer cannot start another one.
  await expect(input).toBeDisabled();
  await expect(send).toBeDisabled();
  heldSummaryRequest!({ status: "ok" });
  await expect(page.getByText("Summary from the saved reads.")).toBeVisible();
  await expect(input).toBeEnabled();
  await input.fill("unsent fixture text");
  await expect(send).toBeEnabled();
  await send.click();
  const notice = page.getByText(SUMMARY_SEND_BLOCKED);
  await expect(notice).toBeVisible();
  await expect(page.getByText("No reply.")).toHaveCount(0);
  // The optimistic bubble is rolled back locally and the text restored.
  await expect(page.locator(".message.user", { hasText: "unsent fixture text" })).toHaveCount(0);
  await expect(input).toHaveValue("unsent fixture text");
  expect(clientFrames.some((frame) => frame.type === "cf_agent_chat_messages")).toBe(false);
  expect(pageErrors).toEqual([]);
});
