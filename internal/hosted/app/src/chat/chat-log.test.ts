import { afterEach, expect, it, vi } from "vitest";
import { chatLog } from "./chat-log.js";

afterEach(() => vi.restoreAllMocks());

it("logs only allowlisted, redacted fields", () => {
  const lines: string[] = [];
  vi.spyOn(console, "log").mockImplementation((value?: unknown) => {
    lines.push(String(value));
  });
  chatLog("chat.turn", {
    turn: "turn-1",
    stage: "finished",
    outcome: "error",
    code: "provider_busy",
    modelId: "deepseek/deepseek-v4.1-flash-1017",
    ms: 12,
    steps: 2,
    // @ts-expect-error deliberately simulate an unsafe field
    email: "person@example.test",
    tool: "sheet with spaces and 私人 data",
  });
  const logged = JSON.parse(lines[0]!) as Record<string, unknown>;
  expect(logged).toMatchObject({
    event: "chat.turn",
    turn: "turn-1",
    stage: "finished",
    outcome: "error",
    code: "provider_busy",
    modelId: "deepseek/deepseek-v4.1-flash-1017",
    ms: 12,
    steps: 2,
  });
  expect(logged).not.toHaveProperty("email");
  expect(lines[0]).not.toContain("person@example.test");
  expect(lines[0]).not.toContain("私人");
  expect(logged.tool).toBe("[redacted]");
  // Provider error objects never reach the sink.
  const error = new Error("raw upstream text with Bearer sk-secret");
  chatLog("chat.model", { providerError: error.message });
  expect(lines[1]).not.toContain("sk-secret");
  expect(JSON.parse(lines[1]!).providerError).toBe("[redacted]");
});
