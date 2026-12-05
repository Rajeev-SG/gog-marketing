/**
 * Browser-native WebMCP adapter for the shared access actions (#155).
 *
 * Registers the same server-validated diagnosis/settings actions that chat
 * renders. The tools accept only bounded opaque references, never a URL or
 * tenant, and every navigation target is rebuilt from the server's action.
 *
 * WebMCP is an origin-trial/progressive enhancement: any missing or denied
 * browser surface leaves the normal UI untouched. No DOM lib types are used
 * here so the module is testable in plain Node.
 */
import {
  accessQueryFromInput,
  parseAccessDiagnosis,
  settingsActionHref,
  type AccessDiagnosis,
  type AccessQuery,
} from "./ui-actions.js";

export interface WebMcpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, boolean>;
  execute: (input: unknown) => Promise<unknown>;
}

interface ModelContext {
  registerTool?: (tool: WebMcpTool, options?: { signal?: AbortSignal }) => unknown;
  unregisterTool?: (name: string) => unknown;
}

export interface WebMcpDeps {
  /** Re-reads the authenticated server diagnosis. Deps must not trust the page. */
  diagnose: (query: AccessQuery) => Promise<AccessDiagnosis | null>;
  /** Applies an already-validated first-party path. */
  navigate: (href: string) => void;
}

export type WebMcpStatus = "registered" | "unsupported" | "denied";

export interface WebMcpRegistration {
  /**
   * "registered" while optimistic; flips to "denied" if the host rejects a
   * registration, synchronously or through a returned promise.
   */
  readonly status: WebMcpStatus;
  names: string[];
  dispose: () => void;
  /** Resolves with the final status once every registerTool result settles. */
  settled: Promise<WebMcpStatus>;
}

const QUERY_SCHEMA = {
  type: "object",
  properties: {
    service: { type: "string", description: "Google service key, for example analytics." },
    account: { type: "string", description: "Connected Google account email or ID." },
    resource: { type: "string", description: "Property, site or other discovered asset ID." },
    tool: { type: "string", description: "Exact enabled Google tool name." },
  },
  additionalProperties: false,
} as const;

const INVALID_INPUT = "That Google access reference is not valid.";
const UNAVAILABLE = "Google access could not be checked right now. Nothing was changed.";

function modelContext(): ModelContext | null {
  const candidate = (globalThis as { document?: { modelContext?: unknown } }).document
    ?.modelContext;
  if (!candidate || typeof candidate !== "object") return null;
  return candidate as ModelContext;
}

function query(value: unknown): AccessQuery | null {
  return accessQueryFromInput(value);
}

/**
 * Register read-only diagnosis and the single settings navigation. Registration
 * is best-effort and reversible: the returned dispose aborts the registration
 * signal (the documented unregister path) in every case.
 */
export function registerWebMcpAccessActions(deps: WebMcpDeps): WebMcpRegistration {
  const context = modelContext();
  if (!context || typeof context.registerTool !== "function")
    return {
      status: "unsupported",
      names: [],
      dispose: () => {},
      settled: Promise.resolve("unsupported"),
    };

  const controller = new AbortController();
  const names: string[] = [];
  let denied = false;
  let resolveSettled!: (status: WebMcpStatus) => void;
  const settled = new Promise<WebMcpStatus>((resolve) => {
    resolveSettled = resolve;
  });
  const dispose = () => {
    try {
      controller.abort();
    } catch {
      /* already aborted */
    }
    for (const name of names) {
      try {
        context.unregisterTool?.(name);
      } catch {
        /* older/cross-origin surfaces may not support this */
      }
    }
  };
  /** A denied or failed registration unregisters everything and reports it. */
  const deny = () => {
    if (denied) return;
    denied = true;
    try {
      dispose();
    } catch {
      /* cleanup is best-effort */
    }
    names.length = 0;
  };

  const diagnose = async (input: unknown): Promise<AccessDiagnosis> => {
    const parsed = query(input);
    if (!parsed) throw new Error(INVALID_INPUT);
    const result = await deps.diagnose(parsed);
    if (!result) throw new Error(UNAVAILABLE);
    return result;
  };

  const tools: WebMcpTool[] = [
    {
      name: "diagnose_google_access",
      description:
        "Explain why a Google account, service, property/site or tool is unavailable, using the signed-in user's saved access. Read-only; never changes grants.",
      inputSchema: QUERY_SCHEMA,
      annotations: { readOnlyHint: true, consequentialHint: false, untrustedContentHint: false },
      execute: async (input) => JSON.stringify(await diagnose(input)),
    },
    {
      name: "open_google_access_settings",
      description:
        "Diagnose missing Google access, then open the exact signed-in Settings section for the account, asset or tool. Navigation only; it cannot grant consent.",
      inputSchema: QUERY_SCHEMA,
      annotations: { readOnlyHint: false, consequentialHint: false, untrustedContentHint: false },
      execute: async (input) => {
        const result = await diagnose(input);
        const action = result.action;
        if (!action) return result.summary;
        // Rebuilt from the validated action; an input href/origin is impossible.
        deps.navigate(settingsActionHref(action));
        return result.summary + " Opened " + action.label + ".";
      },
    },
  ];

  // Abort after registration so a later dispose unregisters the same tools.
  let pending = tools.length;
  const settleOne = () => {
    pending -= 1;
    if (pending === 0) resolveSettled(denied ? "denied" : "registered");
  };
  try {
    for (const tool of tools) {
      names.push(tool.name);
      const returned = context.registerTool(tool, { signal: controller.signal });
      if (returned && typeof (returned as Promise<unknown>).then === "function") {
        // Some hosts deny asynchronously (permissions policy, trial gate).
        void (returned as Promise<unknown>).then(
          () => settleOne(),
          () => {
            deny();
            settleOne();
          },
        );
      } else settleOne();
    }
  } catch {
    deny();
    while (pending > 0) settleOne();
    return {
      get status() {
        return "denied" as const;
      },
      names,
      dispose,
      settled,
    };
  }
  // Abort after registration so a later dispose unregisters the same tools.
  if (controller.signal.aborted) deny();
  return {
    get status() {
      return denied ? ("denied" as const) : ("registered" as const);
    },
    names,
    dispose,
    settled,
  };
}

export function webMcpSupported(): boolean {
  return typeof modelContext()?.registerTool === "function";
}

export { parseAccessDiagnosis };
