/** Actual Workerd/native Agents protocol; remote Clerk and OpenRouter are explicit fixtures. */
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { loadMigrationSql, splitMigrationStatements } from "../../../state/src/dev-migrations.js";
import { HostedRepository } from "../../../state/src/repository.js";
import { generateTestKey, signTestToken, type TestKeyPair } from "../test-helpers.js";
import { SUMMARY_RERUN_BLOCKED, SUMMARY_SEND_BLOCKED } from "./recovery.js";

let mf: Miniflare;
let bundleScript = "";
let bundleDir: string;
let cookie: string;
let keys: TestKeyPair;
const revoked = new Set<string>();
const expiries = new Map<string, number>();
let providerCalls = 0;
let nextToolCall: { id: string; connectionId: string } | null = null;
let rateLimited = false;
let rateLimitAfterFirstDelta = false;
let providerFailures = 0;
let providerFailureStatus = 429;
let networkFailures = 0;
let failAfterDeltas = 0;
let lastProviderBodyBytes = 0;
let lastProviderBody = "";
const providerModels: string[] = [];
const providerHadTools: boolean[] = [];
type ProviderStep =
  | { kind: "tools"; calls: { id: string }[] }
  | { kind: "error" }
  | { kind: "body-error" }
  | { kind: "length" };
let providerScript: ProviderStep[] = [];
let onProviderScriptStep: (() => void) | undefined;
let holdNextText: { entered: () => void; release: Promise<void> } | undefined;
let sessionChecks = 0;
let heldSessionCheck:
  | { sessionId: string; entered: () => void; release: Promise<void> }
  | undefined;
const outboundRoutes: string[] = [];
const owner = "user_native_chat_owner";
const cohortA = "user_NativeCohortA";
const cohortB = "user_NativeCohortB";
const sessionUsers = new Map<string, string>();
const origin = "https://test.example.com";

beforeAll(async () => {
  keys = await generateTestKey();
  const token = await signTestToken(
    { sub: owner, azp: origin, iss: "https://oriented-wombat-2813.clerk.accounts.dev" },
    keys.privateJwk,
  );
  cookie = "__session=" + token + "; __client_uat=1; __clerk_db_jwt=test_dev_browser";
  // Use the production bundler's Node compatibility shims, not a separate test-only bundler.
  bundleDir = mkdtempSync(join(tmpdir(), "gog-native-chat-"));
  mkdirSync(join(bundleDir, "assets"));
  execFileSync(
    process.execPath,
    [
      fileURLToPath(new URL("../../node_modules/wrangler/bin/wrangler.js", import.meta.url).href),
      "deploy",
      "--dry-run",
      "--config",
      fileURLToPath(new URL("../../wrangler.toml", import.meta.url).href),
      "--outdir",
      bundleDir,
      "--assets",
      join(bundleDir, "assets"),
    ],
    { timeout: 15000, stdio: "pipe", env: { ...process.env, NODE_ENV: "production" } },
  );
  const script = readFileSync(join(bundleDir, "worker.js"), "utf8");
  bundleScript = script;
  mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: "native-integrated-chat",
          modules: true,
          script,
          compatibilityDate: "2026-09-18",
          compatibilityFlags: ["nodejs_compat"],
          d1Databases: { DB: "native-integrated-chat" },
          durableObjects: { Chat: { className: "Chat", useSQLite: true } },
          bindings: {
            CLERK_SECRET_KEY: "sk_test_native_fixture_only",
            CLERK_PUBLISHABLE_KEY: "pk_test_b3JpZW50ZWQtd29tYmF0LTI4MTMuY2xlcmsuYWNjb3VudHMuZGV2JA",
            CLERK_ISSUER: "https://oriented-wombat-2813.clerk.accounts.dev",
            CLERK_AUTHORIZED_PARTIES: origin,
            CLERK_JWT_KEY: keys.publicPem,
            CHAT_OWNER_USER_ID: owner,
            CHAT_COHORT_USER_IDS: cohortA + "," + cohortB,
            OPENROUTER_API_KEY: "fixture-only-not-a-real-provider-key",
            CHAT_PAID_MODELS_ENABLED: "true",
            CHAT_TENANT_MONTHLY_BUDGET_MICRO_USD: "1000000",
            CHAT_GLOBAL_MONTHLY_BUDGET_MICRO_USD: "1000000",
          },
          outboundService: async (request: Request) => {
            const url = new URL(request.url);
            outboundRoutes.push(url.origin + url.pathname);
            if (url.origin === "https://openrouter.ai" && url.pathname === "/api/v1/key")
              return Response.json({
                data: {
                  limit: 1,
                  limit_remaining: 1,
                  limit_reset: "monthly",
                  include_byok_in_limit: true,
                },
              });
            if (
              url.origin === "https://openrouter.ai" &&
              url.pathname === "/api/v1/chat/completions"
            ) {
              providerCalls++;
              const raw = await request.clone().text();
              lastProviderBody = raw;
              lastProviderBodyBytes = new TextEncoder().encode(raw).byteLength;
              const payload = JSON.parse(raw) as {
                provider: unknown;
                model: string;
                models?: unknown;
                tools?: unknown;
              };
              providerModels.push(payload.model);
              providerHadTools.push(Array.isArray(payload.tools) && payload.tools.length > 0);
              if (networkFailures > 0) {
                networkFailures--;
                throw new Error("synthetic network failure");
              }
              const paid = payload.model.startsWith("deepseek/");
              expect(payload.provider).toMatchObject({
                data_collection: "deny",
                zdr: true,
                allow_fallbacks: paid,
                require_parameters: true,
                max_price: paid
                  ? { prompt: 0.15, completion: 0.6, request: 0, image: 0, audio: 0 }
                  : { prompt: 0, completion: 0, request: 0, image: 0, audio: 0 },
              });
              expect(payload.models).toBeUndefined();
              expect([
                "deepseek/deepseek-v4.1-flash-1017",
                "openrouter/free",
                "xingchen-agi/xing4.0-29b-a4b:free",
              ]).toContain(payload.model);
              if (providerScript.length) {
                const step = providerScript.shift()!;
                onProviderScriptStep?.();
                if (step.kind === "error")
                  return new Response(
                    'data: {"error":{"message":"synthetic provider stream failure"}}\n\n',
                    { headers: { "Content-Type": "text/event-stream" } },
                  );
                if (step.kind === "length") {
                  const chunk = {
                    id: "fixture-length",
                    object: "chat.completion.chunk",
                    created: 1,
                    model: payload.model,
                  };
                  const frames = [
                    {
                      ...chunk,
                      choices: [
                        {
                          index: 0,
                          delta: { role: "assistant", content: "Cut off" },
                          finish_reason: null,
                        },
                      ],
                    },
                    { ...chunk, choices: [{ index: 0, delta: {}, finish_reason: "length" }] },
                  ];
                  return new Response(
                    frames.map((frame) => "data: " + JSON.stringify(frame) + "\n\n").join("") +
                      "data: [DONE]\n\n",
                    { headers: { "Content-Type": "text/event-stream" } },
                  );
                }
                if (step.kind === "body-error")
                  // A truncated SSE frame: the body ends mid-JSON, so the
                  // provider stream fails while reading the response body.
                  return new Response('data: {"choices":[{"index":0,"delta":{"content":\n\n', {
                    headers: { "Content-Type": "text/event-stream" },
                  });
                const chunk = {
                  id: "fixture-script",
                  object: "chat.completion.chunk",
                  created: 1,
                  model: payload.model,
                };
                const frames = [
                  {
                    ...chunk,
                    choices: [
                      {
                        index: 0,
                        delta: {
                          role: "assistant",
                          tool_calls: step.calls.map((call, index) => ({
                            index,
                            id: call.id,
                            type: "function",
                            function: { name: "google_access", arguments: "{}" },
                          })),
                        },
                        finish_reason: null,
                      },
                    ],
                  },
                  { ...chunk, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
                ];
                return new Response(
                  frames.map((frame) => "data: " + JSON.stringify(frame) + "\n\n").join("") +
                    "data: [DONE]\n\n",
                  { headers: { "Content-Type": "text/event-stream" } },
                );
              }
              if (providerFailures > 0) {
                providerFailures--;
                return new Response(
                  JSON.stringify({ error: { message: "synthetic provider failure" } }),
                  {
                    status: providerFailureStatus,
                    headers: { "Content-Type": "application/json" },
                  },
                );
              }
              const chunk = {
                id: "fixture-reply",
                object: "chat.completion.chunk",
                created: 1,
                model: payload.model,
              };
              if (nextToolCall) {
                const call = nextToolCall;
                nextToolCall = null;
                const frames = [
                  {
                    ...chunk,
                    choices: [
                      {
                        index: 0,
                        delta: {
                          role: "assistant",
                          tool_calls: [
                            {
                              index: 0,
                              id: call.id,
                              type: "function",
                              function: {
                                name: "tasks_lists_create",
                                arguments: JSON.stringify({
                                  title: "Native approval fixture",
                                  connectionId: call.connectionId,
                                }),
                              },
                            },
                          ],
                        },
                        finish_reason: null,
                      },
                    ],
                  },
                  { ...chunk, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
                ];
                return new Response(
                  frames.map((f) => "data: " + JSON.stringify(f) + "\n\n").join("") +
                    "data: [DONE]\n\n",
                  { headers: { "Content-Type": "text/event-stream" } },
                );
              }
              if (holdNextText) {
                const hold = holdNextText;
                holdNextText = undefined;
                hold.entered();
                await hold.release;
              }
              const chunks: Record<string, unknown>[] = Array.from(
                "Native fixture reply.",
                (letter, index) => ({
                  ...chunk,
                  choices: [
                    {
                      index: 0,
                      delta: { ...(index === 0 ? { role: "assistant" } : {}), content: letter },
                      finish_reason: null,
                    },
                  ],
                }),
              );
              chunks.push({
                ...chunk,
                choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
                usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
              });
              const body = new ReadableStream<Uint8Array>({
                async start(controller) {
                  let sent = 0;
                  for (const value of chunks) {
                    controller.enqueue(
                      new TextEncoder().encode("data: " + JSON.stringify(value) + "\n\n"),
                    );
                    sent++;
                    if (rateLimitAfterFirstDelta && sent === 1) {
                      rateLimited = true;
                      setTimeout(() => {
                        rateLimited = false;
                      }, 900);
                    }
                    if (failAfterDeltas && sent === failAfterDeltas) {
                      controller.enqueue(
                        new TextEncoder().encode(
                          'data: {"error":{"message":"synthetic mid-stream failure"}}\n\n',
                        ),
                      );
                      controller.close();
                      return;
                    }
                    await new Promise((resolve) => setTimeout(resolve, 20));
                  }
                  controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));
                  controller.close();
                },
              });
              return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
            }
            if (url.origin !== "https://api.clerk.com" || !url.pathname.startsWith("/v1/sessions/"))
              throw new Error("Unexpected native fixture network request");
            const sessionId = url.pathname.split("/").at(-1)!;
            if (sessionId === heldSessionCheck?.sessionId) {
              const check = heldSessionCheck;
              heldSessionCheck = undefined;
              check.entered();
              await check.release;
            }
            sessionChecks++;
            if (rateLimited)
              return Response.json(
                { errors: [{ code: "rate_limit_exceeded", message: "Fixture BAPI limit" }] },
                { status: 429 },
              );
            return Response.json({
              object: "session",
              id: sessionId,
              client_id: "client_native",
              user_id: sessionUsers.get(sessionId) ?? owner,
              status: revoked.has(sessionId) ? "revoked" : "active",
              expire_at: expiries.get(sessionId) ?? Date.now() + 3600000,
              abandon_at: Date.now() + 3600000,
              last_active_at: Date.now(),
              created_at: Date.now(),
              updated_at: Date.now(),
              actor: null,
            });
          },
        },
      ],
    }),
  );
  const db = await mf.getD1Database("DB");
  for (const file of [
    "0001_initial_schema.sql",
    "0002_oauth_states_discovery.sql",
    "0003_rate_limit_counters.sql",
    "0004_mcp_signal_counters.sql",
    "0005_tool_grants.sql",
    "0010_tool_billable_project.sql",
    "0007_chat_threads.sql",
  ])
    for (const sql of splitMigrationStatements(loadMigrationSql(file))) await db.prepare(sql).run();
}, 20000);
afterAll(async () => {
  await mf?.dispose();
  if (bundleDir) rmSync(bundleDir, { recursive: true, force: true });
});
beforeEach(async () => {
  if (!mf) return;
  // Tests share one minute of wall-clock time; per-minute lane counters are
  // intentionally reset so each scenario exercises its own budget path.
  const db = await mf.getD1Database("DB");
  await db
    .prepare("DELETE FROM hosted_rate_limit_counters WHERE period LIKE '%model-requests-minute:%'")
    .run();
  await db.prepare("DELETE FROM hosted_quota_counters WHERE period LIKE 'chat-minute:%'").run();
});

type Socket = NonNullable<Awaited<ReturnType<Miniflare["dispatchFetch"]>>["webSocket"]>;
type Frame = {
  id?: string;
  type?: string;
  done?: boolean;
  continuation?: boolean;
  outcome?: string;
  error?: boolean;
  success?: boolean;
  result?: unknown;
  body?: unknown;
  messages?: { id: string; metadata?: { gogStopped?: boolean } }[];
};

function frame(socket: Socket, predicate: (value: Frame) => boolean): Promise<Frame> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.removeEventListener("message", listener);
      reject(new Error("Expected native frame did not arrive"));
    }, 5000);
    const listener = (event: { data: unknown }) => {
      const value = JSON.parse(String(event.data)) as Frame;
      if (predicate(value)) {
        clearTimeout(timer);
        socket.removeEventListener("message", listener);
        resolve(value);
      }
    };
    socket.addEventListener("message", listener);
  });
}
function closed(socket: Socket): Promise<number> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Unauthorized socket remained open")), 5000);
    socket.addEventListener("close", (event) => {
      clearTimeout(timer);
      resolve(event.code);
    });
  });
}
async function cookieFor(sessionId: string, user = owner) {
  const jwt = await signTestToken(
    {
      sub: user,
      sid: sessionId,
      azp: origin,
      iss: "https://oriented-wombat-2813.clerk.accounts.dev",
    },
    keys.privateJwk,
  );
  return "__session=" + jwt + "; __client_uat=1; __clerk_db_jwt=test_dev_browser";
}
async function open(path: string, sessionCookie: string) {
  const response = await mf.dispatchFetch(path + "?_pk=" + crypto.randomUUID(), {
    headers: { Cookie: sessionCookie, Origin: origin, Upgrade: "websocket" },
  });
  expect(response.status).toBe(101);
  const socket = response.webSocket!;
  socket.accept();
  const ready = frame(socket, (value) => value.type === "cf_agent_stream_resume_none");
  socket.send(
    JSON.stringify({ type: "cf_agent_stream_resume_request", probeId: crypto.randomUUID() }),
  );
  await ready;
  return socket;
}
async function history(path: string, sessionCookie: string) {
  const response = await mf.dispatchFetch(path + "/get-messages", {
    headers: { Cookie: sessionCookie },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  return (await response.json()) as {
    id: string;
    role: string;
    parts: { type: string; text?: string }[];
    metadata?: { gogStopped?: boolean };
  }[];
}
async function turn(socket: Socket, id: string, messages: unknown[]) {
  const result = await turnFrame(socket, id, messages);
  expect(result, JSON.stringify(result)).not.toHaveProperty("error", true);
  return result;
}
function turnFrame(socket: Socket, id: string, messages: unknown[], trigger = "submit-message") {
  const done = frame(
    socket,
    (value) =>
      value.type === "cf_agent_use_chat_response" &&
      value.id === id &&
      !!(value.done || value.error),
  );
  socket.send(
    JSON.stringify({
      type: "cf_agent_use_chat_request",
      id,
      init: { method: "POST", body: JSON.stringify({ messages, trigger }) },
    }),
  );
  return done;
}

it("keeps native streams/history intact while excluding silent revoked and expired recipients", async () => {
  const meta = await mf.dispatchFetch(origin + "/api/chat/session", {
    headers: { Cookie: cookie },
  });
  const payload = (await meta.json()) as { conversation: string };
  expect(meta.status, JSON.stringify(payload) + JSON.stringify(outboundRoutes)).toBe(200);
  const path = origin + "/agents/chat/" + payload.conversation;
  expect(await history(path, cookie)).toEqual([]);
  const socketA = await open(path, cookie);
  const cookieB = await cookieFor("sess_native_B");
  const socketB = await open(path, cookieB);
  expect(socketA.readyState).toBe(1);
  const seenA: string[] = [];
  socketA.addEventListener("message", (event) => seenA.push(String(event.data)));
  // A remains completely silent after revocation; B must not leak any new content to it.
  const checksBefore = sessionChecks;
  revoked.add("sess_test_123");
  const closedA = closed(socketA);
  await turn(socketB, "turn-one", [
    { id: "u1", role: "user", parts: [{ type: "text", text: "B-only native fixture message" }] },
  ]);
  expect(await closedA).toBe(4401);
  expect(seenA.join("")).not.toContain("B-only native fixture message");
  expect(sessionChecks).toBeGreaterThan(checksBefore);
  expect(providerCalls).toBe(1);
  // Paced token chunks must not cause a BAPI lookup per token/frame.
  expect(sessionChecks - checksBefore).toBeLessThan(15);
  const first = await history(path, cookieB);
  expect(first).toHaveLength(2);
  expect(first[1].parts.some((part) => part.text === "Native fixture reply.")).toBe(true);

  const cookieC = await cookieFor("sess_native_C");
  expiries.set("sess_native_C", Date.now() + 200);
  const socketC = await open(path, cookieC);
  const seenC: string[] = [];
  socketC.addEventListener("message", (event) => seenC.push(String(event.data)));
  await new Promise((resolve) => setTimeout(resolve, 250));
  const closedC = closed(socketC);
  await turn(socketB, "turn-two", [
    ...first,
    { id: "u2", role: "user", parts: [{ type: "text", text: "After silent session expiry" }] },
  ]);
  expect(await closedC).toBe(4401);
  expect(seenC.join("")).not.toContain("After silent session expiry");
  const beforeStop = await history(path, cookieB);
  expect(beforeStop).toHaveLength(4);
  const fullSnapshot = frame(
    socketB,
    (value) =>
      value.type === "cf_agent_chat_messages" &&
      !!value.messages?.some((message) => message.id === "u2" && message.metadata?.gogStopped),
  );
  const rpc = frame(socketB, (value) => value.id === "stop-proof");
  socketB.send(
    JSON.stringify({ type: "rpc", id: "stop-proof", method: "markStopped", args: [["u2"]] }),
  );
  expect(await rpc).toMatchObject({ success: true });
  expect((await fullSnapshot).messages!.map((message) => message.id)).toEqual(
    beforeStop.map((message) => message.id),
  );
  expect(
    (await history(path, cookieB)).find((message) => message.id === "u2")?.metadata?.gogStopped,
  ).toBe(true);
  const denied = await mf.dispatchFetch(path + "/get-messages", { headers: { Cookie: cookie } });
  expect(denied.status).toBe(401);

  // A replayed transcript may exceed the 100 KB model budget (it is trimmed for
  // the model), but the wire frame itself is still bounded at 1 MB.
  const unicode = Array.from({ length: 60 }, (_, n) => ({
    id: "unicode-" + n,
    role: "user",
    parts: [{ type: "text", text: "汉".repeat(8000) }],
  }));
  const packet = JSON.stringify({
    type: "cf_agent_use_chat_request",
    id: "oversized",
    init: {
      method: "POST",
      body: JSON.stringify({ messages: unicode, trigger: "submit-message" }),
    },
  });
  expect(new TextEncoder().encode(packet).byteLength).toBeGreaterThan(1_000_000);
  const callsBefore = providerCalls;
  const closedB = closed(socketB);
  socketB.send(packet);
  expect(await closedB).toBe(4400);
  expect(providerCalls).toBe(callsBefore);
  const cookieD = await cookieFor("sess_native_D");
  const socketD = await open(path, cookieD);
  rateLimited = true;
  // Inbound mutations fail closed with a retryable close while authorization
  // is unavailable; only outbound already-validated frames may be buffered.
  const retryableClose = closed(socketD);
  socketD.send(
    JSON.stringify({ type: "rpc", id: "rate-limit-proof", method: "markStopped", args: [[]] }),
  );
  expect(await retryableClose).toBe(1013);
  rateLimited = false;
  expect(
    (await mf.dispatchFetch(origin + "/api/chat/session", { headers: { Cookie: cookieD } })).status,
  ).toBe(200);

  expect((await history(path, cookieB)).map((message) => message.id)).toEqual(
    beforeStop.map((message) => message.id),
  );
}, 15000);

it("persists native write approval over reconnect and never dispatches an unapproved or forged action", async () => {
  const db = await mf.getD1Database("DB");
  const repo = new HostedRepository(db as unknown as D1Database);
  const tenant = await repo.bootstrapTenant(owner);
  const connection = await repo.createConnection(
    tenant.id,
    "fixture-google",
    "fixture@example.test",
    "Fixture",
    "[]",
  );
  await repo.saveToolGrants(tenant.id, connection.id, [
    {
      service: "tasks",
      toolName: "tasks_lists_create",
      enabled: true,
      allowDestructive: false,
      allowBillable: false,
    },
  ]);
  const sessionCookie = await cookieFor("session-tool-approvals");
  const meta = await mf.dispatchFetch(origin + "/api/chat/session", {
    headers: { Cookie: sessionCookie },
  });
  const path =
    origin + "/agents/chat/" + ((await meta.json()) as { conversation: string }).conversation;
  let socket = await open(path, sessionCookie);
  nextToolCall = { id: "native-write-approval", connectionId: connection.id };
  await turn(socket, "native-approval-turn", [
    {
      id: "native-user",
      role: "user",
      parts: [{ type: "text", text: "Create the fixture list, after asking approval." }],
    },
  ]);
  const messages = await history(path, sessionCookie);
  expect(JSON.stringify(messages)).toContain("approval-requested");
  expect(JSON.stringify(messages)).toContain("native-write-approval");
  expect((await modelRpc(socket, "selectModel", ["xing-free"])).success).toBe(true);
  expect(await history(path, sessionCookie)).toEqual(messages);

  const before = await db
    .prepare("SELECT COUNT(*) AS count FROM hosted_audit_events WHERE action = 'mcp.tools.call'")
    .first<{ count: number }>();
  socket.close();
  socket = await open(path, sessionCookie);
  expect((await modelRpc(socket, "modelSettings")).result).toMatchObject({
    selectedKey: "xing-free",
  });
  expect(JSON.stringify(await history(path, sessionCookie))).toContain("approval-requested");
  // Finish the denial continuation before seeding the next provider response.
  const deniedContinuation = frame(
    socket,
    (value) =>
      value.type === "cf_agent_use_chat_response" &&
      value.continuation === true &&
      value.done === true &&
      value.error !== true &&
      value.outcome === undefined,
  );
  let denialCompleted = false;
  void deniedContinuation.then(
    () => {
      denialCompleted = true;
    },
    () => {},
  );
  for (const terminal of [
    { outcome: "error" },
    { outcome: "recovering" },
    { outcome: "aborted" },
    { error: true },
  ]) {
    socket.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({
          type: "cf_agent_use_chat_response",
          continuation: true,
          done: true,
          ...terminal,
        }),
      }),
    );
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(denialCompleted).toBe(false);
  expect(nextToolCall).toBeNull();
  // Native approval denial must settle the original tool, not execute it.
  socket.send(
    JSON.stringify({
      type: "cf_agent_tool_approval",
      toolCallId: "native-write-approval",
      approved: false,
      autoContinue: true,
    }),
  );
  await expect
    .poll(async () => JSON.stringify(await history(path, sessionCookie)))
    .toContain("output-denied");
  await deniedContinuation;
  const after = await db
    .prepare("SELECT COUNT(*) AS count FROM hosted_audit_events WHERE action = 'mcp.tools.call'")
    .first<{ count: number }>();
  expect(after).toEqual(before);
  // Approval dispatches exactly once into the shared MCP path. This fixture has
  // no Google credentials/runner, so the result must honestly report unavailable.
  nextToolCall = { id: "native-write-approved", connectionId: connection.id };
  await turn(socket, "native-approved-turn", [
    {
      id: "native-approved-user",
      role: "user",
      parts: [{ type: "text", text: "Ask before creating another fixture list." }],
    },
  ]);
  expect(JSON.stringify(await history(path, sessionCookie))).toContain("approval-requested");
  // Hold fresh authorization explicitly instead of racing an artificial sleep
  // against the dispatch deadline on a heavily loaded shared CI runner.
  let markAuthorizationEntered!: () => void;
  let releaseAuthorization!: () => void;
  const authorizationEntered = new Promise<void>((resolve) => {
    markAuthorizationEntered = resolve;
  });
  const authorizationRelease = new Promise<void>((resolve) => {
    releaseAuthorization = resolve;
  });
  heldSessionCheck = {
    sessionId: "session-tool-approvals",
    entered: markAuthorizationEntered,
    release: authorizationRelease,
  };
  try {
    socket.send(
      JSON.stringify({
        type: "cf_agent_tool_approval",
        toolCallId: "native-write-approved",
        approved: true,
        autoContinue: true,
      }),
    );
    await authorizationEntered;
    expect(
      await db
        .prepare(
          "SELECT COUNT(*) AS count FROM hosted_audit_events WHERE action = 'mcp.tools.call'",
        )
        .first<{ count: number }>(),
    ).toEqual(before);
    releaseAuthorization();
    await expect
      .poll(
        async () =>
          (await db
            .prepare(
              "SELECT COUNT(*) AS count FROM hosted_audit_events WHERE action = 'mcp.tools.call'",
            )
            .first<{ count: number }>())!.count,
        { timeout: 5000 },
      )
      .toBe(before!.count + 1);
    expect(heldSessionCheck).toBeUndefined();
  } finally {
    releaseAuthorization();
    heldSessionCheck = undefined;
  }
  await expect
    .poll(async () => JSON.stringify(await history(path, sessionCookie)))
    .toContain("isError");
  // A made-up browser approval has no durable server-originated call to authorize.
  const close = closed(socket);
  socket.send(
    JSON.stringify({
      type: "cf_agent_tool_approval",
      toolCallId: "forged-call",
      approved: true,
      autoContinue: true,
    }),
  );
  expect(await close).toBe(4400);
});

it("isolates native transcripts/approvals across threads and purges a deleted thread", async () => {
  const sessionCookie = await cookieFor("session-native-threads");
  const headers = { Cookie: sessionCookie, Origin: origin, "Content-Type": "application/json" };
  const paths: string[] = [];
  const ids: string[] = [];
  for (const title of ["Native thread A", "Native thread B"]) {
    const created = await mf.dispatchFetch(origin + "/api/chat/threads", {
      method: "POST",
      headers,
      body: JSON.stringify({ title }),
    });
    expect(created.status).toBe(201);
    const { thread } = (await created.json()) as { thread: { id: string } };
    ids.push(thread.id);
    const meta = await mf.dispatchFetch(origin + "/api/chat/session?thread=" + thread.id, {
      headers,
    });
    const data = (await meta.json()) as { conversation: string; draftKey: string };
    expect(data.draftKey).toBe(data.conversation);
    paths.push(origin + "/agents/chat/" + data.conversation);
    expect(await history(paths.at(-1)!, sessionCookie)).toEqual([]);
  }
  expect(paths[0]).not.toBe(paths[1]);
  const a = await open(paths[0], sessionCookie),
    b = await open(paths[1], sessionCookie);
  await turn(a, "thread-a-message", [
    { id: "thread-a-user", role: "user", parts: [{ type: "text", text: "Only in thread A" }] },
  ]);
  expect(JSON.stringify(await history(paths[0], sessionCookie))).toContain("Only in thread A");
  expect(await history(paths[1], sessionCookie)).toEqual([]);
  const db = await mf.getD1Database("DB");
  const repo = new HostedRepository(db as unknown as D1Database);
  const tenant = await repo.bootstrapTenant(owner);
  const connection = (await repo.listConnections(tenant.id))[0]!;
  nextToolCall = { id: "thread-a-only-approval", connectionId: connection.id };
  await turn(a, "thread-a-proposal", [
    {
      id: "thread-a-write",
      role: "user",
      parts: [{ type: "text", text: "Propose the fixture action in thread A" }],
    },
  ]);
  expect(JSON.stringify(await history(paths[0], sessionCookie))).toContain("approval-requested");
  const bClosed = closed(b);
  b.send(
    JSON.stringify({
      type: "cf_agent_tool_approval",
      toolCallId: "thread-a-only-approval",
      approved: true,
      autoContinue: true,
    }),
  );
  expect(await bClosed).toBe(4400);
  expect(JSON.stringify(await history(paths[0], sessionCookie))).toContain("approval-requested");
  const deleted = await mf.dispatchFetch(origin + "/api/chat/threads/" + ids[0], {
    method: "DELETE",
    headers,
  });
  expect(deleted.status).toBe(204);
  expect((await mf.dispatchFetch(paths[0] + "/get-messages", { headers })).status).toBe(404);
  expect(
    (await mf.dispatchFetch(origin + "/api/chat/session?thread=" + ids[0], { headers })).status,
  ).toBe(404);
  expect(
    (await mf.dispatchFetch(paths[1] + "/__thread-delete", { method: "DELETE", headers })).status,
  ).toBe(404);
  expect((await mf.dispatchFetch(paths[1] + "/__legacy-budget", { headers })).status).toBe(404);
  expect(await history(paths[1], sessionCookie)).toEqual([]);
  const legacy = await mf.dispatchFetch(origin + "/api/chat/session?thread=original", { headers });
  const data = (await legacy.json()) as { conversation: string };
  expect(
    JSON.stringify(await history(origin + "/agents/chat/" + data.conversation, sessionCookie)),
  ).toContain("B-only native fixture message");
});

it("admits two independent native cohort tenants and rejects foreign or revoked live sessions", async () => {
  const tenantA = await new HostedRepository(
    (await mf.getD1Database("DB")) as unknown as D1Database,
  ).bootstrapTenant(cohortA);
  const tenantB = await new HostedRepository(
    (await mf.getD1Database("DB")) as unknown as D1Database,
  ).bootstrapTenant(cohortB);
  expect(tenantA.id).not.toBe(tenantB.id);
  sessionUsers.set("sess_native_cohort_a", cohortA);
  sessionUsers.set("sess_native_cohort_b", cohortB);

  const cookieA = await cookieFor("sess_native_cohort_a", cohortA);
  const cookieB = await cookieFor("sess_native_cohort_b", cohortB);
  const metaA = await mf.dispatchFetch(origin + "/api/chat/session?thread=original", {
    headers: { Cookie: cookieA },
  });
  const metaB = await mf.dispatchFetch(origin + "/api/chat/session?thread=original", {
    headers: { Cookie: cookieB },
  });
  expect(metaA.status).toBe(200);
  expect(metaB.status).toBe(200);
  const pathA =
    origin + "/agents/chat/" + ((await metaA.json()) as { conversation: string }).conversation;
  const pathB =
    origin + "/agents/chat/" + ((await metaB.json()) as { conversation: string }).conversation;
  expect(pathA).not.toBe(pathB);
  expect(await history(pathA, cookieA)).toEqual([]);
  expect(await history(pathB, cookieB)).toEqual([]);

  const socketA = await open(pathA, cookieA);
  const socketB = await open(pathB, cookieB);
  await turn(socketA, "cohort-a-turn", [
    { id: "cohort-a-user", role: "user", parts: [{ type: "text", text: "Only cohort A" }] },
  ]);
  await turn(socketB, "cohort-b-turn", [
    { id: "cohort-b-user", role: "user", parts: [{ type: "text", text: "Only cohort B" }] },
  ]);
  expect(JSON.stringify(await history(pathA, cookieA))).toContain("Only cohort A");
  expect(
    (await mf.dispatchFetch(pathA + "/get-messages", { headers: { Cookie: cookieB } })).status,
  ).toBe(404);
  expect(JSON.stringify(await history(pathB, cookieB))).toContain("Only cohort B");
  expect(
    (await mf.dispatchFetch(pathB + "/get-messages", { headers: { Cookie: cookieA } })).status,
  ).toBe(404);
  expect(
    (await mf.dispatchFetch(pathB + "/get-messages", { headers: { Cookie: cookieA } })).status,
  ).toBe(404);
  expect(
    (
      await mf.dispatchFetch(origin + "/api/chat/session?thread=" + tenantB.id, {
        headers: { Cookie: cookieA },
      })
    ).status,
  ).toBe(404);

  const checksBeforeForeign = sessionChecks;
  const foreignCookie = await cookieFor("sess_native_foreign", "user_not_invited");
  expect(
    (
      await mf.dispatchFetch(origin + "/api/chat/session", {
        headers: { Cookie: foreignCookie },
      })
    ).status,
  ).toBe(403);
  expect(sessionChecks).toBe(checksBeforeForeign);

  revoked.add("sess_native_cohort_a");
  const closedA = closed(socketA);
  socketA.send(
    JSON.stringify({
      type: "cf_agent_use_chat_request",
      id: "revoked-a-turn",
      init: {
        method: "POST",
        body: JSON.stringify({
          messages: [{ id: "revoked-a-user", role: "user", parts: [{ type: "text", text: "No" }] }],
          trigger: "submit-message",
        }),
      },
    }),
  );
  expect(await closedA).toBe(4401);
  revoked.delete("sess_native_cohort_a");
  expect(
    (await mf.dispatchFetch(pathA + "/get-messages", { headers: { Cookie: cookieA } })).status,
  ).toBe(200);
  await open(pathA, cookieA).then((socket) => socket.close());

  sessionUsers.delete("sess_native_cohort_a");
  sessionUsers.delete("sess_native_cohort_b");
});

async function modelRpc(socket: Socket, method: string, args: unknown[] = []) {
  const id = "model-rpc-" + crypto.randomUUID();
  const response = frame(socket, (value) => value.id === id);
  socket.send(JSON.stringify({ type: "rpc", id, method, args }));
  return response;
}

it("persists allowed model selection per thread, rejects paid/forged choices, and keeps native history over reconnect", async () => {
  const sessionCookie = await cookieFor("sess-native-models");
  const headers = { Cookie: sessionCookie, Origin: origin, "Content-Type": "application/json" };
  const paths: string[] = [];
  for (const title of ["Model thread A", "Model thread B"]) {
    const created = await mf.dispatchFetch(origin + "/api/chat/threads", {
      method: "POST",
      headers,
      body: JSON.stringify({ title }),
    });
    expect(created.status).toBe(201);
    const { thread } = (await created.json()) as { thread: { id: string } };
    const meta = await mf.dispatchFetch(origin + "/api/chat/session?thread=" + thread.id, {
      headers,
    });
    paths.push(
      origin + "/agents/chat/" + ((await meta.json()) as { conversation: string }).conversation,
    );
  }
  const a = await open(paths[0], sessionCookie),
    b = await open(paths[1], sessionCookie);
  const initial = await modelRpc(a, "modelSettings");
  expect(initial.success).toBe(true);
  expect(initial.result).toMatchObject({
    selectedKey: "deepseek-1017",
    model: "deepseek/deepseek-v4.1-flash-1017",
  });
  const before = providerCalls;
  for (const choice of [
    "gpt41-mini",
    "openai/gpt-4.1-mini",
    "forged-model",
    "minimax-free",
    "nemotron-free",
  ]) {
    expect((await modelRpc(a, "selectModel", [choice])).success).toBe(false);
  }
  expect(providerCalls).toBe(before);
  const selected = await modelRpc(a, "selectModel", ["xing-free"]);
  expect(selected.success).toBe(true);
  expect(selected.result).toMatchObject({
    selectedKey: "xing-free",
    model: "xingchen-agi/xing4.0-29b-a4b:free",
  });
  expect((await modelRpc(b, "modelSettings")).result).toMatchObject({
    selectedKey: "deepseek-1017",
  });
  await turn(a, "model-selected-turn", [
    {
      id: "model-user",
      role: "user",
      parts: [{ type: "text", text: "Keep this history while switching models" }],
    },
  ]);
  const saved = await history(paths[0], sessionCookie);
  expect(saved).toHaveLength(2);
  a.close();
  const reconnected = await open(paths[0], sessionCookie);
  const persisted = await modelRpc(reconnected, "modelSettings");
  expect(persisted.result).toMatchObject({
    selectedKey: "xing-free",
    lastModelId: "xingchen-agi/xing4.0-29b-a4b:free",
  });
  expect((await modelRpc(reconnected, "selectModel", ["free-router"])).success).toBe(true);
  expect(await history(paths[0], sessionCookie)).toEqual(saved);
  revoked.add("sess-native-models");
  const ended = closed(reconnected);
  reconnected.send(
    JSON.stringify({
      type: "rpc",
      id: "revoked-model-change",
      method: "selectModel",
      args: ["free-router"],
    }),
  );
  expect(await ended).toBe(4401);
  b.close();
});

it("enforces application-wide provider request limits before dispatch without losing the sent message", async () => {
  const sessionCookie = await cookieFor("sess-native-model-limit");
  const headers = { Cookie: sessionCookie, Origin: origin, "Content-Type": "application/json" };
  const created = await mf.dispatchFetch(origin + "/api/chat/threads", {
    method: "POST",
    headers,
    body: JSON.stringify({ title: "Limited model conversation" }),
  });
  expect(created.status).toBe(201);
  const { thread } = (await created.json()) as { thread: { id: string } };
  const meta = await mf.dispatchFetch(origin + "/api/chat/session?thread=" + thread.id, {
    headers,
  });
  const path =
    origin + "/agents/chat/" + ((await meta.json()) as { conversation: string }).conversation;
  const socket = await open(path, sessionCookie);
  const db = await mf.getD1Database("DB");
  await db
    .prepare(
      `INSERT INTO hosted_rate_limit_counters(scope_kind,scope_key,period,value,updated_at) VALUES('tenant','gog-chat:global',?1,400,?2) ON CONFLICT(scope_kind,scope_key,period) DO UPDATE SET value=400`,
    )
    .bind("paid-model-requests-day:" + Math.floor(Date.now() / 86400000), new Date().toISOString())
    .run();
  const before = providerCalls;
  const response = frame(
    socket,
    (value) =>
      value.type === "cf_agent_use_chat_response" &&
      value.id === "model-limit-turn" &&
      !!value.error,
  );
  socket.send(
    JSON.stringify({
      type: "cf_agent_use_chat_request",
      id: "model-limit-turn",
      init: {
        method: "POST",
        body: JSON.stringify({
          messages: [
            {
              id: "limited-user",
              role: "user",
              parts: [{ type: "text", text: "A saved but limited request" }],
            },
          ],
          trigger: "submit-message",
        }),
      },
    }),
  );
  expect(await response).toHaveProperty("error", true);
  expect(providerCalls).toBe(before);
  expect(JSON.stringify(await history(path, sessionCookie))).toContain(
    "A saved but limited request",
  );
  // Leave later tests free of this deliberately exhausted shared counter.
  await db
    .prepare(
      "DELETE FROM hosted_rate_limit_counters WHERE scope_key='gog-chat:global' AND period LIKE 'paid-model-requests-day:%'",
    )
    .run();
  socket.close();
});

it("rejects inherited remote MCP management and lifecycle RPCs without outbound access", async () => {
  const sessionCookie = await cookieFor("sess-native-security-rpc");
  const created = await mf.dispatchFetch(origin + "/api/chat/threads", {
    method: "POST",
    headers: { Cookie: sessionCookie, Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Security RPC boundary" }),
  });
  expect(created.status).toBe(201);
  const { thread } = (await created.json()) as { thread: { id: string } };
  const meta = await mf.dispatchFetch(origin + "/api/chat/session?thread=" + thread.id, {
    headers: { Cookie: sessionCookie },
  });
  expect(meta.status).toBe(200);
  const { conversation } = (await meta.json()) as { conversation: string };
  const path = origin + "/agents/chat/" + conversation;
  const socket = await open(path, sessionCookie);
  const before = providerCalls;
  const outboundStart = outboundRoutes.length;
  for (const method of ["addMcpServer", "removeMcpServer", "setState", "destroy", "onRequest"]) {
    const result = await modelRpc(socket, method, [
      "untrusted",
      "https://attacker.example.test/mcp",
    ]);
    expect(result.success, method).toBe(false);
  }
  for (const suffix of ["/mcp", "/oauth/callback", "/__legacy-budget", "/__thread-delete"]) {
    const response = await mf.dispatchFetch(path + suffix, {
      headers: { Cookie: sessionCookie, Origin: origin },
    });
    expect(response.status, suffix).toBe(404);
  }
  expect(providerCalls).toBe(before);
  expect(
    outboundRoutes
      .slice(outboundStart)
      .some((route) => route.startsWith("https://attacker.example.test")),
  ).toBe(false);
  expect((await modelRpc(socket, "modelSettings")).success).toBe(true);
  expect(await history(path, sessionCookie)).toEqual([]);
  socket.close(1000);
});

async function freshOwnerPath(sessionId: string, title: string) {
  const sessionCookie = await cookieFor(sessionId);
  const headers = { Cookie: sessionCookie, Origin: origin, "Content-Type": "application/json" };
  const created = await mf.dispatchFetch(origin + "/api/chat/threads", {
    method: "POST",
    headers,
    body: JSON.stringify({ title }),
  });
  expect(created.status).toBe(201);
  const { thread } = (await created.json()) as { thread: { id: string } };
  const meta = await mf.dispatchFetch(origin + "/api/chat/session?thread=" + thread.id, {
    headers,
  });
  const path =
    origin + "/agents/chat/" + ((await meta.json()) as { conversation: string }).conversation;
  return { sessionCookie, path };
}

for (const [label, status] of [
  ["429", 429],
  ["503", 503],
] as const) {
  it(`retries a retryable provider ${label} once before output without switching models`, async () => {
    const { sessionCookie, path } = await freshOwnerPath(
      "sess-native-retry-" + status,
      "Retry " + status,
    );
    const socket = await open(path, sessionCookie);
    const callsBefore = providerCalls;
    const modelsBefore = providerModels.length;
    providerFailureStatus = status;
    providerFailures = 1;
    try {
      await turn(socket, "retry-turn-" + status, [
        {
          id: "retry-user-" + status,
          role: "user",
          parts: [{ type: "text", text: "Retry fixture " + status }],
        },
      ]);
    } finally {
      providerFailures = 0;
    }
    expect(providerCalls - callsBefore).toBe(2);
    const models = providerModels.slice(modelsBefore);
    expect(models).toHaveLength(2);
    expect(new Set(models)).toEqual(new Set(["deepseek/deepseek-v4.1-flash-1017"]));
    expect(JSON.stringify(await history(path, sessionCookie))).toContain("Native fixture reply.");
    socket.close();
  }, 15000);
}

it("does not retry or duplicate after deltas and keeps the thread usable", async () => {
  const { sessionCookie, path } = await freshOwnerPath(
    "sess-native-post-delta",
    "Post-delta failure",
  );
  const socket = await open(path, sessionCookie);
  const callsBefore = providerCalls;
  failAfterDeltas = 5;
  const failed = await turnFrame(socket, "post-delta-turn", [
    { id: "post-delta-user", role: "user", parts: [{ type: "text", text: "Fail mid-stream" }] },
  ]);
  failAfterDeltas = 0;
  expect(failed).toHaveProperty("error", true);
  expect(providerCalls - callsBefore).toBe(1);
  const partial = await history(path, sessionCookie);
  expect(partial).toHaveLength(2);
  expect(JSON.stringify(partial)).toContain("Nati");
  // The same thread accepts the next turn; no write is replayed.
  await turn(socket, "post-delta-next", [
    ...partial,
    {
      id: "post-delta-next-user",
      role: "user",
      parts: [{ type: "text", text: "Continue please" }],
    },
  ]);
  expect(JSON.stringify(await history(path, sessionCookie))).toContain("Continue please");
  socket.close();
}, 15000);

type SavedPart = { type: string; text?: string; toolCallId?: string; state?: string };
const READ_CALLS = ["read-1", "read-2", "read-3", "read-4"].map((id) => ({ id }));
const READ_TURN = [
  {
    id: "recovery-read-user",
    role: "user",
    parts: [
      { type: "text", text: "Read the four enabled reports, then summarise what they contain." },
    ],
  },
];

function savedToolParts(messages: { parts: SavedPart[] }[]): SavedPart[] {
  return messages.flatMap((message) => message.parts.filter((part) => "toolCallId" in part));
}

it("summarises saved reads after a provider error chunk without running a tool again", async () => {
  const { sessionCookie, path } = await freshOwnerPath(
    "sess-recovery-error-chunk",
    "Recover error chunk",
  );
  const socket = await open(path, sessionCookie);
  const callsBefore = providerCalls;
  providerScript = [{ kind: "tools", calls: READ_CALLS }, { kind: "error" }];
  try {
    const failed = await turnFrame(socket, "recovery-error-chunk-turn", READ_TURN);
    expect(failed).toHaveProperty("error", true);
  } finally {
    providerScript = [];
  }
  // Four reads completed and their outputs are persisted, with no text yet.
  expect(providerCalls - callsBefore).toBe(2);
  const saved = (await history(path, sessionCookie)) as { parts: SavedPart[] }[];
  expect(saved).toHaveLength(2);
  expect(savedToolParts(saved)).toHaveLength(4);
  expect(savedToolParts(saved).every((part) => part.state === "output-available")).toBe(true);
  expect(saved[1].parts.some((part) => part.type === "text" && part.text?.trim())).toBe(false);

  // The continuation offers no tools and reuses the saved outputs.
  const beforeSummary = providerCalls;
  const surfaceBefore = providerHadTools.length;
  const summary = await modelRpc(socket, "summarizeFetched");
  expect(summary.success, JSON.stringify(summary)).toBe(true);
  expect(summary.result).toEqual({ status: "ok" });
  expect(providerCalls - beforeSummary).toBe(1);
  expect(providerHadTools.slice(surfaceBefore)).toEqual([false]);
  expect(lastProviderBody).toContain("read-1");

  const after = (await history(path, sessionCookie)) as { parts: SavedPart[] }[];
  expect(after).toHaveLength(3);
  expect(
    after[2].parts
      .map((part) => part.text ?? "")
      .join("")
      .trim(),
  ).toBe("Native fixture reply.");
  expect(after[2].parts.some((part) => "toolCallId" in part)).toBe(false);
  expect(savedToolParts(after)).toHaveLength(4);
  socket.close();
}, 20000);

it("keeps saved reads across a client transport drop and summarises them without replay", async () => {
  const { sessionCookie, path } = await freshOwnerPath(
    "sess-recovery-disconnect",
    "Recover disconnect",
  );
  const socket = await open(path, sessionCookie);
  const callsBefore = providerCalls;
  providerScript = [{ kind: "tools", calls: READ_CALLS }, { kind: "error" }];
  let dropped!: () => void;
  const transportDropped = new Promise<void>((resolve) => {
    dropped = resolve;
  });
  try {
    // Drop the tab's transport exactly when the final synthesis request starts,
    // after all four reads completed.
    onProviderScriptStep = () => {
      onProviderScriptStep = undefined;
      socket.close();
      dropped();
    };
    socket.send(
      JSON.stringify({
        type: "cf_agent_use_chat_request",
        id: "recovery-disconnect-turn",
        init: {
          method: "POST",
          body: JSON.stringify({ messages: READ_TURN, trigger: "submit-message" }),
        },
      }),
    );
    await transportDropped;
    await expect.poll(async () => providerCalls - callsBefore, { timeout: 5000 }).toBe(2);
  } finally {
    onProviderScriptStep = undefined;
    providerScript = [];
  }
  // A fresh connection sees the persisted reads and no reply. It may be asked
  // to resume the interrupted stream, so do not block on the resume probe.
  const resumed = await mf.dispatchFetch(path + "?_pk=" + crypto.randomUUID(), {
    headers: { Cookie: sessionCookie, Origin: origin, Upgrade: "websocket" },
  });
  expect(resumed.status).toBe(101);
  const reopened = resumed.webSocket!;
  reopened.accept();
  const saved = (await history(path, sessionCookie)) as { parts: SavedPart[] }[];
  expect(saved).toHaveLength(2);
  expect(savedToolParts(saved)).toHaveLength(4);
  expect(saved[1].parts.some((part) => part.type === "text" && part.text?.trim())).toBe(false);

  const beforeSummary = providerCalls;
  const surfaceBefore = providerHadTools.length;
  const summary = await modelRpc(reopened, "summarizeFetched");
  expect(summary.success, JSON.stringify(summary)).toBe(true);
  expect(summary.result).toEqual({ status: "ok" });
  expect(providerCalls - beforeSummary).toBe(1);
  expect(providerHadTools.slice(surfaceBefore)).toEqual([false]);
  const after = (await history(path, sessionCookie)) as { parts: SavedPart[] }[];
  expect(after).toHaveLength(3);
  expect(
    after[2].parts
      .map((part) => part.text ?? "")
      .join("")
      .trim(),
  ).toBe("Native fixture reply.");
  expect(savedToolParts(after)).toHaveLength(4);
  reopened.close();
}, 20000);

it("refuses the summary while an approval is still pending", async () => {
  const db = await mf.getD1Database("DB");
  const repo = new HostedRepository(db as unknown as D1Database);
  const tenant = await repo.bootstrapTenant(owner);
  const existing = (await repo.listConnections(tenant.id))[0];
  const connection =
    existing ??
    (await repo.createConnection(
      tenant.id,
      "fixture-google",
      "fixture@example.test",
      "Fixture",
      "[]",
    ));
  await repo.saveToolGrants(tenant.id, connection.id, [
    {
      service: "tasks",
      toolName: "tasks_lists_create",
      enabled: true,
      allowDestructive: false,
      allowBillable: false,
    },
  ]);
  const { sessionCookie, path } = await freshOwnerPath("sess-recovery-pending", "Pending approval");
  const socket = await open(path, sessionCookie);
  nextToolCall = { id: "recovery-pending-approval", connectionId: connection.id };
  await turn(socket, "recovery-pending-turn", [
    {
      id: "recovery-pending-user",
      role: "user",
      parts: [{ type: "text", text: "Propose the fixture write." }],
    },
  ]);
  expect(JSON.stringify(await history(path, sessionCookie))).toContain("approval-requested");
  const callsAfterTurn = providerCalls;
  const summary = await modelRpc(socket, "summarizeFetched");
  expect(summary.success).toBe(true);
  expect(summary.result).toEqual({ status: "error", code: "pending" });
  expect(providerCalls).toBe(callsAfterTurn);
  expect(JSON.stringify(await history(path, sessionCookie))).toContain("approval-requested");
  socket.close();
}, 15000);

async function tenantModelStarts(tenantId: string): Promise<number> {
  const db = await mf.getD1Database("DB");
  const row = await db
    .prepare(
      "SELECT COALESCE(SUM(value),0) AS total FROM hosted_quota_counters WHERE tenant_id=? AND period LIKE 'chat-minute:%'",
    )
    .bind(tenantId)
    .first<{ total: number }>();
  return row?.total ?? 0;
}

it("refuses a second-tab summary while a normal chat turn is in flight", async () => {
  const db = await mf.getD1Database("DB");
  const tenant = await new HostedRepository(db as unknown as D1Database).bootstrapTenant(owner);
  const { sessionCookie, path } = await freshOwnerPath(
    "sess-race-summary-late",
    "Race summary late",
  );
  const tab = await open(path, sessionCookie);
  const other = await open(path, sessionCookie);
  let entered!: () => void;
  let release!: () => void;
  const enteredPromise = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const releasePromise = new Promise<void>((resolve) => {
    release = resolve;
  });
  holdNextText = { entered, release: releasePromise };
  providerScript = [{ kind: "tools", calls: READ_CALLS }];
  const activeTurn = turnFrame(tab, "race-summary-late-turn", READ_TURN);
  try {
    await enteredPromise;
    const startsBefore = await tenantModelStarts(tenant.id);
    const callsBefore = providerCalls;
    const summary = await modelRpc(other, "summarizeFetched");
    expect(summary.success).toBe(true);
    expect(summary.result).toEqual({ status: "error", code: "busy" });
    expect(providerCalls).toBe(callsBefore);
    expect(await tenantModelStarts(tenant.id)).toBe(startsBefore);
  } finally {
    release();
    holdNextText = undefined;
    providerScript = [];
  }
  const finished = await activeTurn;
  expect(finished).not.toHaveProperty("error", true);
  expect(JSON.stringify(await history(path, sessionCookie))).toContain("Native fixture reply.");
  tab.close();
  other.close();
}, 25000);

it("refuses a normal turn while the summary runs without saving its message", async () => {
  const db = await mf.getD1Database("DB");
  const tenant = await new HostedRepository(db as unknown as D1Database).bootstrapTenant(owner);
  const { sessionCookie, path } = await freshOwnerPath("sess-race-chat-late", "Race chat late");
  const tab = await open(path, sessionCookie);
  const other = await open(path, sessionCookie);
  providerScript = [{ kind: "tools", calls: READ_CALLS }, { kind: "error" }];
  try {
    const failed = await turnFrame(tab, "race-chat-late-seed", READ_TURN);
    expect(failed).toHaveProperty("error", true);
  } finally {
    providerScript = [];
  }
  const saved = (await history(path, sessionCookie)) as {
    id: string;
    role: string;
    parts: SavedPart[];
  }[];
  expect(savedToolParts(saved)).toHaveLength(4);
  const tailBefore = saved.at(-1)!.id;

  let entered!: () => void;
  let release!: () => void;
  const enteredPromise = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const releasePromise = new Promise<void>((resolve) => {
    release = resolve;
  });
  holdNextText = { entered, release: releasePromise };
  const pendingSummary = modelRpc(other, "summarizeFetched");
  try {
    await enteredPromise;
    const startsBefore = await tenantModelStarts(tenant.id);
    const callsBefore = providerCalls;
    const refused = await turnFrame(tab, "race-chat-late-turn", [
      ...saved,
      {
        id: "race-chat-late-user",
        role: "user",
        parts: [{ type: "text", text: "Another tab asks while the summary runs" }],
      },
    ]);
    expect(refused).toHaveProperty("error", true);
    expect(String(refused.body)).toBe(SUMMARY_SEND_BLOCKED);
    expect(providerCalls).toBe(callsBefore);
    expect(await tenantModelStarts(tenant.id)).toBe(startsBefore);
    // The route guard refuses before the native handler can persist the user
    // message, whichever UI path sent it.
    const refusedHistory = (await history(path, sessionCookie)) as { id: string }[];
    expect(refusedHistory.at(-1)?.id).toBe(tailBefore);
    expect(JSON.stringify(refusedHistory)).not.toContain("Another tab asks");
  } finally {
    release();
    holdNextText = undefined;
  }
  // The transcript tail did not change, so the held summary still lands.
  const summary = await pendingSummary;
  expect(summary.result).toEqual({ status: "ok" });
  const afterSummary = (await history(path, sessionCookie)) as {
    id: string;
    parts: SavedPart[];
  }[];
  expect(JSON.stringify(afterSummary)).toContain("Native fixture reply.");
  // The queue is free again: the next ordinary turn succeeds.
  await turn(tab, "race-chat-late-next", [
    ...afterSummary,
    {
      id: "race-chat-late-next-user",
      role: "user",
      parts: [{ type: "text", text: "After the summary finished" }],
    },
  ]);
  expect(JSON.stringify(await history(path, sessionCookie))).toContain("Native fixture reply.");
  tab.close();
  other.close();
}, 30000);

it("discards a held summary when another tab changes the transcript", async () => {
  const { sessionCookie, path } = await freshOwnerPath("sess-stale-tail", "Stale tail");
  const socket = await open(path, sessionCookie);
  const other = await open(path, sessionCookie);
  providerScript = [{ kind: "tools", calls: READ_CALLS }, { kind: "error" }];
  try {
    const failed = await turnFrame(socket, "stale-tail-seed", READ_TURN);
    expect(failed).toHaveProperty("error", true);
  } finally {
    providerScript = [];
  }
  const saved = (await history(path, sessionCookie)) as {
    id: string;
    role: string;
    parts: SavedPart[];
  }[];
  let entered!: () => void;
  let release!: () => void;
  const enteredPromise = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const releasePromise = new Promise<void>((resolve) => {
    release = resolve;
  });
  holdNextText = { entered, release: releasePromise };
  const pendingSummary = modelRpc(other, "summarizeFetched");
  try {
    await enteredPromise;
    // A direct save is allowed mid-summary; it changes the tail without a
    // second inference, so the completion must be discarded.
    socket.send(
      JSON.stringify({
        type: "cf_agent_chat_messages",
        messages: [
          ...saved,
          {
            id: "stale-tail-user",
            role: "user",
            parts: [{ type: "text", text: "Changed while the summary ran" }],
          },
        ],
      }),
    );
    await expect
      .poll(async () => (await history(path, sessionCookie)).at(-1)?.id, { timeout: 5000 })
      .toBe("stale-tail-user");
  } finally {
    release();
    holdNextText = undefined;
  }
  const summary = await pendingSummary;
  expect(summary.result).toEqual({ status: "error", code: "stale" });
  const after = (await history(path, sessionCookie)) as { id: string; parts: SavedPart[] }[];
  expect(after.at(-1)?.id).toBe("stale-tail-user");
  expect(JSON.stringify(after)).not.toContain("Native fixture reply.");
  socket.close();
  other.close();
}, 25000);

it("never saves a truncated summary as success", async () => {
  const { sessionCookie, path } = await freshOwnerPath("sess-summary-cut", "Summary cut off");
  const socket = await open(path, sessionCookie);
  providerScript = [{ kind: "tools", calls: READ_CALLS }, { kind: "error" }];
  try {
    const failed = await turnFrame(socket, "summary-cut-seed", READ_TURN);
    expect(failed).toHaveProperty("error", true);
  } finally {
    providerScript = [];
  }
  const before = await history(path, sessionCookie);
  providerScript = [{ kind: "length" }];
  try {
    const summary = await modelRpc(socket, "summarizeFetched");
    expect(summary.result).toEqual({ status: "error", code: "truncated" });
  } finally {
    providerScript = [];
  }
  const after = await history(path, sessionCookie);
  expect(after).toHaveLength(before.length);
  expect(JSON.stringify(after)).not.toContain("Cut off");
  const complete = await modelRpc(socket, "summarizeFetched");
  expect(complete.result).toEqual({ status: "ok" });
  expect(JSON.stringify(await history(path, sessionCookie))).toContain("Native fixture reply.");
  socket.close();
}, 25000);

it("tells a gated regenerate that nothing was re-run", async () => {
  const { sessionCookie, path } = await freshOwnerPath("sess-gate-regenerate", "Gate regenerate");
  const tab = await open(path, sessionCookie);
  const other = await open(path, sessionCookie);
  providerScript = [{ kind: "tools", calls: READ_CALLS }, { kind: "error" }];
  try {
    const failed = await turnFrame(tab, "gate-regenerate-seed", READ_TURN);
    expect(failed).toHaveProperty("error", true);
  } finally {
    providerScript = [];
  }
  const saved = (await history(path, sessionCookie)) as {
    id: string;
    role: string;
    parts: SavedPart[];
  }[];
  let entered!: () => void;
  let release!: () => void;
  const enteredPromise = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const releasePromise = new Promise<void>((resolve) => {
    release = resolve;
  });
  holdNextText = { entered, release: releasePromise };
  const pendingSummary = modelRpc(other, "summarizeFetched");
  try {
    await enteredPromise;
    const callsBefore = providerCalls;
    const refused = await turnFrame(tab, "gate-regenerate-turn", saved, "regenerate-message");
    expect(refused).toHaveProperty("error", true);
    expect(String(refused.body)).toBe(SUMMARY_RERUN_BLOCKED);
    expect(providerCalls).toBe(callsBefore);
    expect(JSON.stringify(await history(path, sessionCookie))).not.toContain(
      "gate-regenerate-turn",
    );
  } finally {
    release();
    holdNextText = undefined;
  }
  expect((await pendingSummary).result).toEqual({ status: "ok" });
  tab.close();
  other.close();
}, 25000);

it("keeps provider failure codes instead of mislabelling them truncated", async () => {
  const { sessionCookie, path } = await freshOwnerPath("sess-summary-provider", "Summary provider");
  const socket = await open(path, sessionCookie);
  providerScript = [{ kind: "tools", calls: READ_CALLS }, { kind: "error" }];
  try {
    await turnFrame(socket, "summary-provider-seed", READ_TURN);
  } finally {
    providerScript = [];
  }
  // 200 with a stream error chunk is a provider failure, not truncation.
  providerScript = [{ kind: "error" }];
  try {
    expect((await modelRpc(socket, "summarizeFetched")).result).toEqual({
      status: "error",
      code: "provider",
    });
  } finally {
    providerScript = [];
  }
  // HTTP 429 keeps its busy classification through the one SDK retry.
  providerFailureStatus = 429;
  providerFailures = 2;
  try {
    expect((await modelRpc(socket, "summarizeFetched")).result).toEqual({
      status: "error",
      code: "provider_busy",
    });
  } finally {
    providerFailures = 0;
  }
  // HTTP 404 keeps its privacy classification instead of "truncated".
  providerFailureStatus = 404;
  providerFailures = 2;
  try {
    expect((await modelRpc(socket, "summarizeFetched")).result).toEqual({
      status: "error",
      code: "privacy",
    });
  } finally {
    providerFailures = 0;
  }
  expect((await modelRpc(socket, "summarizeFetched")).result).toEqual({ status: "ok" });
  socket.close();
}, 30000);

it("saves completed reads when the upstream body read terminates", async () => {
  const { sessionCookie, path } = await freshOwnerPath("sess-body-read", "Body read ends");
  const socket = await open(path, sessionCookie);
  const callsBefore = providerCalls;
  providerScript = [{ kind: "tools", calls: READ_CALLS }, { kind: "body-error" }];
  try {
    const failed = await turnFrame(socket, "body-read-turn", READ_TURN);
    expect(failed).toHaveProperty("error", true);
  } finally {
    providerScript = [];
  }
  expect(providerCalls - callsBefore).toBe(2);
  const saved = (await history(path, sessionCookie)) as { parts: SavedPart[] }[];
  expect(savedToolParts(saved)).toHaveLength(4);
  expect(savedToolParts(saved).every((part) => part.state === "output-available")).toBe(true);
  expect(saved[1].parts.some((part) => part.type === "text" && part.text?.trim())).toBe(false);
  const surfaceBefore = providerHadTools.length;
  const summary = await modelRpc(socket, "summarizeFetched");
  expect(summary.result).toEqual({ status: "ok" });
  expect(providerHadTools.slice(surfaceBefore)).toEqual([false]);
  expect(JSON.stringify(await history(path, sessionCookie))).toContain("Native fixture reply.");
  socket.close();
}, 25000);

it("releases the turn claim after a client stop so the next turn is not busy", async () => {
  const { sessionCookie, path } = await freshOwnerPath("sess-stop-claim", "Stop claim");
  const socket = await open(path, sessionCookie);
  let entered!: () => void;
  let release!: () => void;
  const enteredPromise = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const releasePromise = new Promise<void>((resolve) => {
    release = resolve;
  });
  holdNextText = { entered, release: releasePromise };
  providerScript = [{ kind: "tools", calls: READ_CALLS }];
  const stopped = frame(
    socket,
    (value) =>
      value.type === "cf_agent_use_chat_response" &&
      value.id === "stop-claim-turn" &&
      !!(value.done || value.error),
  );
  try {
    socket.send(
      JSON.stringify({
        type: "cf_agent_use_chat_request",
        id: "stop-claim-turn",
        init: {
          method: "POST",
          body: JSON.stringify({ messages: READ_TURN, trigger: "submit-message" }),
        },
      }),
    );
    await enteredPromise;
    socket.send(JSON.stringify({ type: "cf_agent_chat_request_cancel", id: "stop-claim-turn" }));
  } finally {
    release();
    holdNextText = undefined;
    providerScript = [];
  }
  await stopped;
  // The next ordinary turn must not be refused as busy by a leaked claim.
  const saved = (await history(path, sessionCookie)) as {
    id: string;
    role: string;
    parts: SavedPart[];
  }[];
  await turn(socket, "stop-claim-next", [
    ...saved,
    {
      id: "stop-claim-next-user",
      role: "user",
      parts: [{ type: "text", text: "After the stop" }],
    },
  ]);
  expect(JSON.stringify(await history(path, sessionCookie))).toContain("Native fixture reply.");
  socket.close();
}, 25000);

it("keeps the stream and socket through a transient Clerk outage", async () => {
  const { sessionCookie, path } = await freshOwnerPath("sess-native-clerk-outage", "Clerk outage");
  const socket = await open(path, sessionCookie);
  rateLimitAfterFirstDelta = true;
  try {
    await turn(socket, "clerk-outage-turn", [
      {
        id: "clerk-outage-user",
        role: "user",
        parts: [{ type: "text", text: "Survive the outage" }],
      },
    ]);
  } finally {
    rateLimitAfterFirstDelta = false;
    rateLimited = false;
  }
  expect(socket.readyState).toBe(1);
  expect(JSON.stringify(await history(path, sessionCookie))).toContain("Native fixture reply.");
  socket.close();
}, 20000);

it("fits a long replayed tool result into the model context and keeps the thread usable", async () => {
  const { sessionCookie, path } = await freshOwnerPath("sess-native-tool-context", "Tool context");
  const socket = await open(path, sessionCookie);
  const structured = {
    rows: Array.from({ length: 4_000 }, (_, index) => ({
      index,
      text: "x".repeat(60),
    })),
    nextPageToken: "cursor-3",
  };
  // Real MCP tool envelope shape, as produced by handleToolCall.
  const envelope = {
    content: [{ type: "text", text: JSON.stringify(structured) }],
    structuredContent: structured,
  };
  const replay = [
    { id: "tool-context-user", role: "user", parts: [{ type: "text", text: "Old question" }] },
    {
      id: "tool-context-assistant",
      role: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolName: "sheets_read_range",
          toolCallId: "legacy-tool-context",
          state: "output-available",
          input: { connectionId: "fixture", range: "A1:Z4000" },
          output: envelope,
        },
      ],
    },
    { id: "tool-context-next", role: "user", parts: [{ type: "text", text: "Summarise now" }] },
  ];
  expect(new TextEncoder().encode(JSON.stringify(replay)).byteLength).toBeGreaterThan(100_000);
  await turn(socket, "tool-context-turn", replay);
  expect(lastProviderBodyBytes).toBeLessThan(100_000);
  expect(lastProviderBody).toContain("totalItems");
  expect(lastProviderBody).toContain("4000");
  expect(lastProviderBody).toContain("sample");
  expect(lastProviderBody).toContain("nextPageToken");
  expect(lastProviderBody).toContain("cursor-3");
  expect(lastProviderBody).not.toContain("structuredContent");
  expect(JSON.stringify(await history(path, sessionCookie))).toContain("Summarise now");
  socket.close();
}, 15000);

it("never releases a buffered frame to a socket connected during the auth await", async () => {
  const { sessionCookie, path } = await freshOwnerPath("sess-buffer-owner", "Buffered frame");
  const b = await open(path, sessionCookie);
  const c = await open(path, await cookieFor("sess_native_buffer_C"));
  let entered!: () => void;
  let release!: () => void;
  const enteredPromise = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const releasePromise = new Promise<void>((resolve) => {
    release = resolve;
  });
  heldSessionCheck = { sessionId: "sess_native_buffer_C", entered, release: releasePromise };
  try {
    const selected = modelRpc(b, "selectModel", ["xing-free"]);
    await enteredPromise;
    // This tab connects after delivery captured its recipient snapshot and
    // before the buffered frame is released.
    const e = await open(path, await cookieFor("sess_native_buffer_E"));
    const seenE: string[] = [];
    e.addEventListener("message", (event) => seenE.push(String(event.data)));
    release();
    await selected;
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(seenE.join("")).not.toContain("gog-model-changed");
    b.close();
    c.close();
    e.close();
  } finally {
    release();
    heldSessionCheck = undefined;
  }
}, 15000);

it("sends an unavailable approval notice only to the requesting tab", async () => {
  const { path } = await freshOwnerPath("sess-notice-owner", "Notice tab");
  const a = await open(path, await cookieFor("sess_native_notice_A"));
  const b = await open(path, await cookieFor("sess_native_notice_B"));
  const seenB: string[] = [];
  b.addEventListener("message", (event) => seenB.push(String(event.data)));
  rateLimited = true;
  try {
    const notice = frame(a, (value) => value.type === "gog-approval-unavailable");
    a.send(
      JSON.stringify({
        type: "cf_agent_tool_approval",
        toolCallId: "unavailable-approval",
        approved: true,
        autoContinue: true,
      }),
    );
    expect(await notice).toMatchObject({ type: "gog-approval-unavailable" });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(seenB.join("")).not.toContain("gog-approval-unavailable");
    expect(a.readyState).toBe(1);
  } finally {
    rateLimited = false;
    a.close();
    b.close();
  }
}, 15000);

it("fails closed on save and clear mutations while authorization is unavailable", async () => {
  const { sessionCookie, path } = await freshOwnerPath("sess-auth-mutations", "Auth mutations");
  const socket = await open(path, sessionCookie);
  await turn(socket, "auth-seed-turn", [
    { id: "auth-seed-user", role: "user", parts: [{ type: "text", text: "Keep this" }] },
  ]);
  const seeded = await history(path, sessionCookie);
  expect(seeded).toHaveLength(2);

  const saveSocket = await open(path, sessionCookie);
  rateLimited = true;
  const saveClosed = closed(saveSocket);
  saveSocket.send(
    JSON.stringify({
      type: "cf_agent_chat_messages",
      messages: [
        { id: "unverified-save", role: "user", parts: [{ type: "text", text: "Unverified save" }] },
      ],
    }),
  );
  expect(await saveClosed).toBe(1013);
  rateLimited = false;
  expect(JSON.stringify(await history(path, sessionCookie))).not.toContain("Unverified save");

  const clearSocket = await open(path, sessionCookie);
  rateLimited = true;
  const clearClosed = closed(clearSocket);
  clearSocket.send(JSON.stringify({ type: "cf_agent_chat_clear" }));
  expect(await clearClosed).toBe(1013);
  rateLimited = false;
  expect(await history(path, sessionCookie)).toHaveLength(2);
  socket.close();
}, 20000);

it("retries a transport failure once on the same model and clears the stale failure code", async () => {
  const { sessionCookie, path } = await freshOwnerPath("sess-native-network", "Network retry");
  const socket = await open(path, sessionCookie);
  const callsBefore = providerCalls;
  const modelsBefore = providerModels.length;
  networkFailures = 1;
  try {
    await turn(socket, "network-retry-turn", [
      {
        id: "network-retry-user",
        role: "user",
        parts: [{ type: "text", text: "Retry the network failure" }],
      },
    ]);
  } finally {
    networkFailures = 0;
  }
  expect(providerCalls - callsBefore).toBe(2);
  expect(new Set(providerModels.slice(modelsBefore))).toEqual(
    new Set(["deepseek/deepseek-v4.1-flash-1017"]),
  );
  expect(JSON.stringify(await history(path, sessionCookie))).toContain("Native fixture reply.");
  socket.close();
}, 20000);

it("does not surface a stale busy error after a successful retry", async () => {
  const { sessionCookie, path } = await freshOwnerPath("sess-native-stale", "Stale failure");
  const socket = await open(path, sessionCookie);
  providerFailureStatus = 429;
  providerFailures = 1;
  failAfterDeltas = 5;
  const failed = await turnFrame(socket, "stale-code-turn", [
    { id: "stale-code-user", role: "user", parts: [{ type: "text", text: "Retry then fail" }] },
  ]);
  providerFailures = 0;
  failAfterDeltas = 0;
  expect(failed).toHaveProperty("error", true);
  expect(String(failed.body)).not.toContain("busy");
  expect(String(failed.body)).toContain("could not respond");
  await turn(socket, "stale-code-next", [
    { id: "stale-code-next-user", role: "user", parts: [{ type: "text", text: "Continue" }] },
  ]);
  expect(JSON.stringify(await history(path, sessionCookie))).toContain("Continue");
  socket.close();
}, 20000);

it("recovers an expired approval with one notice, no dispatch and a usable thread", async () => {
  let expiryToolPending = true;
  let expiryConnectionId = "";
  const expiryFetch = async (request: Request) => {
    const url = new URL(request.url);
    if (url.origin === "https://openrouter.ai" && url.pathname === "/api/v1/key")
      return Response.json({
        data: {
          limit: 1,
          limit_remaining: 1,
          limit_reset: "monthly",
          include_byok_in_limit: true,
        },
      });
    if (url.origin === "https://openrouter.ai" && url.pathname === "/api/v1/chat/completions") {
      const payload = (await request.clone().json()) as { model: string };
      const chunk = {
        id: "expiry-reply",
        object: "chat.completion.chunk",
        created: 1,
        model: payload.model,
      };
      if (expiryToolPending) {
        expiryToolPending = false;
        const frames = [
          {
            ...chunk,
            choices: [
              {
                index: 0,
                delta: {
                  role: "assistant",
                  tool_calls: [
                    {
                      index: 0,
                      id: "expired-approval-call",
                      type: "function",
                      function: {
                        name: "tasks_lists_create",
                        arguments: JSON.stringify({
                          title: "Expiry fixture",
                          connectionId: expiryConnectionId,
                        }),
                      },
                    },
                  ],
                },
                finish_reason: null,
              },
            ],
          },
          { ...chunk, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
        ];
        return new Response(
          frames.map((value) => "data: " + JSON.stringify(value) + "\n\n").join("") +
            "data: [DONE]\n\n",
          { headers: { "Content-Type": "text/event-stream" } },
        );
      }
      const frames = Array.from("Expiry fixture reply.", (letter, index) => ({
        ...chunk,
        choices: [
          {
            index: 0,
            delta: { ...(index === 0 ? { role: "assistant" } : {}), content: letter },
            finish_reason: null,
          },
        ],
      }));
      frames.push({ ...chunk, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] } as never);
      return new Response(
        frames.map((value) => "data: " + JSON.stringify(value) + "\n\n").join("") +
          "data: [DONE]\n\n",
        { headers: { "Content-Type": "text/event-stream" } },
      );
    }
    if (url.origin !== "https://api.clerk.com" || !url.pathname.startsWith("/v1/sessions/"))
      throw new Error("Unexpected expiry fixture request");
    const sessionId = url.pathname.split("/").at(-1)!;
    return Response.json({
      object: "session",
      id: sessionId,
      client_id: "client_expiry",
      user_id: owner,
      status: "active",
      expire_at: Date.now() + 3600000,
      abandon_at: Date.now() + 3600000,
      last_active_at: Date.now(),
      created_at: Date.now(),
      updated_at: Date.now(),
      actor: null,
    });
  };

  const expiryMf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: "native-expiry-approval",
          modules: true,
          script: bundleScript,
          compatibilityDate: "2026-09-18",
          compatibilityFlags: ["nodejs_compat"],
          d1Databases: { DB: "native-expiry-approval" },
          durableObjects: { Chat: { className: "Chat", useSQLite: true } },
          bindings: {
            CLERK_SECRET_KEY: "sk_test_native_fixture_only",
            CLERK_PUBLISHABLE_KEY: "pk_test_b3JpZW50ZWQtd29tYmF0LTI4MTMuY2xlcmsuYWNjb3VudHMuZGV2JA",
            CLERK_ISSUER: "https://oriented-wombat-2813.clerk.accounts.dev",
            CLERK_AUTHORIZED_PARTIES: origin,
            CLERK_JWT_KEY: keys.publicPem,
            CHAT_OWNER_USER_ID: owner,
            OPENROUTER_API_KEY: "fixture-only-not-a-real-provider-key",
            CHAT_PAID_MODELS_ENABLED: "true",
            CHAT_TENANT_MONTHLY_BUDGET_MICRO_USD: "1000000",
            CHAT_GLOBAL_MONTHLY_BUDGET_MICRO_USD: "1000000",
            CHAT_APPROVAL_TTL_SECONDS: "1",
          },
          outboundService: expiryFetch,
        },
      ],
    }),
  );
  try {
    const db = await expiryMf.getD1Database("DB");
    for (const file of [
      "0001_initial_schema.sql",
      "0003_rate_limit_counters.sql",
      "0004_mcp_signal_counters.sql",
      "0005_tool_grants.sql",
      "0010_tool_billable_project.sql",
      "0007_chat_threads.sql",
    ])
      for (const sql of splitMigrationStatements(loadMigrationSql(file)))
        await db.prepare(sql).run();
    const repo = new HostedRepository(db as unknown as D1Database);
    const tenant = await repo.bootstrapTenant(owner);
    const connection = await repo.createConnection(
      tenant.id,
      "expiry-google",
      "expiry@example.test",
      "Expiry",
      "[]",
    );
    expiryConnectionId = connection.id;
    await repo.saveToolGrants(tenant.id, connection.id, [
      {
        service: "tasks",
        toolName: "tasks_lists_create",
        enabled: true,
        allowDestructive: false,
        allowBillable: false,
      },
    ]);
    const sessionCookie = await cookieFor("sess-native-expiry");
    const headers = { Cookie: sessionCookie, Origin: origin, "Content-Type": "application/json" };
    const created = await expiryMf.dispatchFetch(origin + "/api/chat/threads", {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "Expired approval" }),
    });
    expect(created.status).toBe(201);
    const { thread } = (await created.json()) as { thread: { id: string } };
    const meta = await expiryMf.dispatchFetch(origin + "/api/chat/session?thread=" + thread.id, {
      headers,
    });
    const path =
      origin + "/agents/chat/" + ((await meta.json()) as { conversation: string }).conversation;
    const response = await expiryMf.dispatchFetch(path + "?_pk=" + crypto.randomUUID(), {
      headers: { Cookie: sessionCookie, Origin: origin, Upgrade: "websocket" },
    });
    expect(response.status).toBe(101);
    const socket = response.webSocket!;
    socket.accept();
    const ready = frame(socket, (value) => value.type === "cf_agent_stream_resume_none");
    socket.send(
      JSON.stringify({ type: "cf_agent_stream_resume_request", probeId: crypto.randomUUID() }),
    );
    await ready;
    const historyAt = async () => {
      const result = await expiryMf.dispatchFetch(path + "/get-messages", {
        headers: { Cookie: sessionCookie },
      });
      expect(result.status).toBe(200);
      return (await result.json()) as { role: string; parts: { type: string; text?: string }[] }[];
    };
    const sendTurn = (id: string, messages: unknown[]) => {
      const done = frame(
        socket,
        (value) =>
          value.type === "cf_agent_use_chat_response" &&
          value.id === id &&
          !!(value.done || value.error),
      );
      socket.send(
        JSON.stringify({
          type: "cf_agent_use_chat_request",
          id,
          init: { method: "POST", body: JSON.stringify({ messages, trigger: "submit-message" }) },
        }),
      );
      return done;
    };
    const notices: string[] = [];
    socket.addEventListener("message", (event) => {
      if (String(event.data).includes("gog-approval-expired")) notices.push(String(event.data));
    });
    const first = await sendTurn("expiry-turn", [
      {
        id: "expiry-user",
        role: "user",
        parts: [{ type: "text", text: "Propose the expiry action" }],
      },
    ]);
    expect(first).not.toHaveProperty("error", true);
    await expect
      .poll(async () => JSON.stringify(await historyAt()))
      .toContain("approval-requested");
    await new Promise((resolve) => setTimeout(resolve, 1300));
    socket.send(
      JSON.stringify({
        type: "cf_agent_tool_approval",
        toolCallId: "expired-approval-call",
        approved: true,
        autoContinue: true,
      }),
    );
    await expect.poll(async () => JSON.stringify(await historyAt())).toContain("output-denied");
    await expect
      .poll(async () => JSON.stringify(await historyAt()))
      .toContain("Expiry fixture reply.");
    await expect.poll(async () => notices.length).toBe(1);
    const assistants = (await historyAt()).filter((message) => message.role === "assistant");
    expect(
      assistants
        .flatMap((message) => message.parts.filter((part) => part.type === "text"))
        .map((part) => part.text)
        .filter(Boolean),
    ).toEqual(["Expiry fixture reply."]);
    expect(
      (await db
        .prepare(
          "SELECT COUNT(*) AS count FROM hosted_audit_events WHERE action = 'mcp.tools.call'",
        )
        .first<{ count: number }>())!.count,
    ).toBe(0);
    const next = await sendTurn("expiry-next-turn", [
      ...(await historyAt()),
      { id: "expiry-next-user", role: "user", parts: [{ type: "text", text: "After expiry" }] },
    ]);
    expect(next).not.toHaveProperty("error", true);
    expect(JSON.stringify(await historyAt())).toContain("After expiry");
    socket.close();
  } finally {
    await expiryMf.dispose();
  }
}, 30000);
