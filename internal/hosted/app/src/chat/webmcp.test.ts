import { afterEach, describe, expect, it, vi } from "vitest";
import { parseAccessDiagnosis, type AccessDiagnosis, type AccessQuery } from "./ui-actions.js";
import { registerWebMcpAccessActions, webMcpSupported } from "./webmcp.js";

const DIAGNOSIS: AccessDiagnosis = {
  version: 1,
  status: "action_needed",
  reason: "tool_disabled",
  service: "analytics",
  account: { id: "conn-1", email: "a@example.com" },
  resource: null,
  tool: "analytics_report",
  summary: "The tool needed for this request is not enabled.",
  detail: "Enable this exact tool in Settings.",
  action: {
    kind: "settings",
    section: "tools",
    account: "conn-1",
    service: "analytics",
    resource: "",
    tool: "analytics_report",
    reason: "tool_disabled",
    label: "Enable analytics_report",
  },
  choices: [],
  nextRead: null,
};

interface FakeContext {
  tools: Map<string, { name: string; annotations?: Record<string, boolean>; execute: Function }>;
  signals: AbortSignal[];
  unregistered: string[];
  registerTool: (tool: unknown, options?: { signal?: AbortSignal }) => void;
  unregisterTool: (name: string) => void;
}

function install(modelContext: unknown): void {
  (globalThis as { document?: unknown }).document = { modelContext };
}

function fakeContext(register?: () => void): FakeContext {
  const context: FakeContext = {
    tools: new Map(),
    signals: [],
    unregistered: [],
    registerTool(tool, options) {
      if (register) register();
      context.tools.set((tool as { name: string }).name, tool as never);
      if (options?.signal) context.signals.push(options.signal);
    },
    unregisterTool(name) {
      context.unregistered.push(name);
      context.tools.delete(name);
    },
  };
  return context;
}

const deps = (
  overrides: {
    diagnose?: (query: AccessQuery) => Promise<AccessDiagnosis | null>;
    navigate?: (href: string) => void;
  } = {},
) => {
  const diagnose = vi.fn(async (_query: AccessQuery): Promise<AccessDiagnosis | null> => DIAGNOSIS);
  const navigate = vi.fn((_href: string) => {});
  if (overrides.diagnose) diagnose.mockImplementation(overrides.diagnose);
  if (overrides.navigate) navigate.mockImplementation(overrides.navigate);
  return { diagnose, navigate };
};

afterEach(() => {
  delete (globalThis as { document?: unknown }).document;
});

describe("WebMCP access actions (#155)", () => {
  it("fails safely when the browser has no modelContext", () => {
    install(undefined);
    expect(webMcpSupported()).toBe(false);
    const registration = registerWebMcpAccessActions(deps());
    expect(registration.status).toBe("unsupported");
    expect(registration.names).toEqual([]);
    expect(() => registration.dispose()).not.toThrow();
  });

  it("reports unsupported when the host lacks document entirely", () => {
    expect(registerWebMcpAccessActions(deps()).status).toBe("unsupported");
  });

  it("registers both tools and unregisters them on cleanup", () => {
    const context = fakeContext();
    install(context);
    const registration = registerWebMcpAccessActions(deps());
    expect(registration.status).toBe("registered");
    expect(registration.names).toEqual(["diagnose_google_access", "open_google_access_settings"]);
    expect([...context.tools.keys()]).toEqual(registration.names);
    expect(context.tools.get("diagnose_google_access")?.annotations?.readOnlyHint).toBe(true);

    registration.dispose();
    expect(context.signals.every((signal) => signal.aborted)).toBe(true);
    expect(context.unregistered).toEqual(registration.names);
    expect(context.tools.size).toBe(0);
    expect(() => registration.dispose()).not.toThrow();
  });

  it("returns a validated server diagnosis for a bounded query", async () => {
    const context = fakeContext();
    install(context);
    const handlers = deps();
    registerWebMcpAccessActions(handlers);
    const tool = context.tools.get("diagnose_google_access")!;
    const result = await tool.execute({ service: "analytics", account: "a@example.com" });
    expect(handlers.diagnose).toHaveBeenCalledWith({
      service: "analytics",
      account: "a@example.com",
      resource: "",
      tool: "",
    });
    expect(parseAccessDiagnosis(JSON.parse(String(result)))).toEqual(DIAGNOSIS);
  });

  it("rejects external href/tenant fields and malformed references before any call", async () => {
    const context = fakeContext();
    install(context);
    const handlers = deps();
    registerWebMcpAccessActions(handlers);
    const tool = context.tools.get("diagnose_google_access")!;
    for (const input of [
      { href: "https://evil.example" },
      { account: "a@example.com\nX-Injected: 1" },
      { service: "analytics;rm" },
      "account=conn-1",
    ]) {
      await expect(tool.execute(input)).rejects.toThrow(
        "That Google access reference is not valid.",
      );
    }
    expect(handlers.diagnose).not.toHaveBeenCalled();
    expect(handlers.navigate).not.toHaveBeenCalled();
  });

  it("navigates only to the server-built settings path", async () => {
    const context = fakeContext();
    install(context);
    const handlers = deps();
    registerWebMcpAccessActions(handlers);
    const tool = context.tools.get("open_google_access_settings")!;
    const result = await tool.execute({ account: "a@example.com" });
    expect(handlers.navigate).toHaveBeenCalledTimes(1);
    const href = String(handlers.navigate.mock.calls[0]![0]);
    expect(href.startsWith("/?section=tools")).toBe(true);
    expect(href).toContain("tool=analytics_report");
    expect(href).not.toContain("http");
    expect(String(result)).toContain("Opened");
  });

  it("does not navigate when the diagnosis has no action", async () => {
    const context = fakeContext();
    install(context);
    const handlers = deps({
      diagnose: async (): Promise<AccessDiagnosis | null> => ({
        ...DIAGNOSIS,
        reason: "no_assets",
        action: null,
      }),
    });
    registerWebMcpAccessActions(handlers);
    const tool = context.tools.get("open_google_access_settings")!;
    await tool.execute({ service: "searchconsole" });
    expect(handlers.navigate).not.toHaveBeenCalled();
  });

  it("does not navigate when the server check fails", async () => {
    const context = fakeContext();
    install(context);
    const handlers = deps({ diagnose: async (): Promise<AccessDiagnosis | null> => null });
    registerWebMcpAccessActions(handlers);
    const tool = context.tools.get("open_google_access_settings")!;
    await expect(tool.execute({ service: "analytics" })).rejects.toThrow(
      "Google access could not be checked right now. Nothing was changed.",
    );
    expect(handlers.navigate).not.toHaveBeenCalled();
  });

  it("degrades to denied when registration is blocked by the browser", () => {
    const context = fakeContext(() => {
      throw new Error("permissions policy");
    });
    install(context);
    const registration = registerWebMcpAccessActions(deps());
    expect(registration.status).toBe("denied");
    expect(registration.names).toEqual([]);
    expect(() => registration.dispose()).not.toThrow();
    return expect(registration.settled).resolves.toBe("denied");
  });

  it("reports denied and cleans up when the host rejects registration asynchronously", async () => {
    const registered = new Map<string, unknown>();
    const unregistered: string[] = [];
    install({
      registerTool(tool: { name: string }) {
        registered.set(tool.name, tool);
        return Promise.reject(new Error("WebMCP is not enabled"));
      },
      unregisterTool(name: string) {
        unregistered.push(name);
        registered.delete(name);
      },
    });
    const registration = registerWebMcpAccessActions(deps());
    // Optimistic until the host answers; the settled result is authoritative.
    expect(registration.status).toBe("registered");
    await expect(registration.settled).resolves.toBe("denied");
    expect(registration.status).toBe("denied");
    expect(registration.names).toEqual([]);
    expect(unregistered).toEqual(["diagnose_google_access", "open_google_access_settings"]);
    expect(registered.size).toBe(0);
    expect(() => registration.dispose()).not.toThrow();
  });

  it("settles as registered when async registration resolves", async () => {
    install({
      registerTool() {
        return Promise.resolve();
      },
      unregisterTool() {},
    });
    const registration = registerWebMcpAccessActions(deps());
    await expect(registration.settled).resolves.toBe("registered");
    expect(registration.status).toBe("registered");
    registration.dispose();
  });
});
