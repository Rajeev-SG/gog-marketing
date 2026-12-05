/**
 * Shared chat → settings UI action contract (#155).
 *
 * The server builds a diagnosis and at most one action. The chat UI, the
 * Settings deep link and the browser-native WebMCP adapter all consume this
 * one shape. It is intentionally dependency-free so the browser bundle never
 * imports the Google catalogue or server modules.
 *
 * An action never carries a caller-supplied URL: the section is an allowlisted
 * alias and the href is always built from the fixed product origin. Account,
 * resource and tool fields are opaque references that the server re-resolves
 * against the signed-in tenant before anything is opened.
 */

export const SETTINGS_SECTIONS = ["connect", "accounts", "assets", "tools", "settings"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** Stable anchors and selectors shared with the Settings page. Keep names stable. */
export const SETTINGS_SECTION_ANCHORS: Readonly<Record<SettingsSection, string>> = {
  connect: "connect-panel",
  accounts: "google-data",
  assets: "asset-workspace",
  tools: "tool-workspace",
  settings: "settings",
};

/** Stable navigable selectors the simplified setup UI must keep behind Advanced. */
export const SETTINGS_SELECTORS = {
  account: "[data-settings-account]",
  resource: "[data-settings-resource]",
  tool: "[data-settings-tool]",
} as const;

export const ACCESS_REASONS = [
  "ready",
  "not_connected",
  "ambiguous_account",
  "ambiguous_asset",
  "account_needs_reconnect",
  "account_access_paused",
  "missing_service_scope",
  "no_assets",
  "discovery_unavailable",
  "discovery_failed",
  "asset_disabled",
  "tool_disabled",
  "tool_unavailable",
  "unknown_reference",
  "provider_failure",
] as const;
export type AccessReason = (typeof ACCESS_REASONS)[number];

export interface SettingsAction {
  kind: "settings";
  section: SettingsSection;
  /** Opaque connection id, "" when the account is not known. */
  account: string;
  /** Hosted Google service key, "" when not relevant. */
  service: string;
  /** Discovered resource id, "" when not relevant. */
  resource: string;
  /** Existing executable tool name, "" when not relevant. */
  tool: string;
  reason: AccessReason;
  /** Plain-text user-facing action label. */
  label: string;
}

export interface AccessDiagnosis {
  version: 1;
  status: "ready" | "action_needed" | "unavailable";
  reason: AccessReason;
  service: string;
  account: { id: string; email: string } | null;
  resource: { id: string; type: string; name: string } | null;
  tool: string;
  summary: string;
  detail: string;
  action: SettingsAction | null;
  /** One choice only, for an ambiguous account or asset name. Never spans tenants. */
  choices: Array<{ id: string; email: string; label: string; service?: string }>;
  /** Bounded read the model may offer once access is ready. */
  nextRead: { tool: string; connectionId: string; arguments: Record<string, string> } | null;
}

const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SERVICE = /^[a-z0-9]{1,32}$/;
const TOOL = /^[a-z0-9_]{1,64}$/;
// IDs, bare numbers and the human names/domains a user says out loud.
const RESOURCE = /^[A-Za-z0-9_./:@?&=#%+\- (),']{1,2048}$/;

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** True when a reference is safe to place in a first-party settings link. */
export function isSafeAccountReference(value: string): boolean {
  return value === "" || ACCOUNT_ID.test(value);
}

export function isSafeServiceReference(value: string): boolean {
  return value === "" || SERVICE.test(value);
}

export function isSafeToolReference(value: string): boolean {
  return value === "" || TOOL.test(value);
}

export function isSafeResourceReference(value: string): boolean {
  return value === "" || RESOURCE.test(value);
}

/** Build the only navigable form of an action: a same-origin product path. */
export function settingsActionHref(action: SettingsAction): string {
  const params = new URLSearchParams({ section: action.section });
  if (action.account) params.set("account", action.account);
  if (action.service) params.set("service", action.service);
  if (action.resource) params.set("resource", action.resource);
  if (action.tool) params.set("tool", action.tool);
  if (action.reason && action.reason !== "unknown_reference") params.set("reason", action.reason);
  return "/?" + params.toString() + "#" + SETTINGS_SECTION_ANCHORS[action.section];
}

/** Defensive parse of a server-built action. Unknown or unsafe shapes fail closed. */
export function parseSettingsAction(value: unknown): SettingsAction | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (input.kind !== "settings") return null;
  const section = input.section;
  if (typeof section !== "string" || !SETTINGS_SECTIONS.includes(section as SettingsSection))
    return null;
  const account = text(input.account, 64);
  const service = text(input.service, 32);
  const resource = text(input.resource, 2048);
  const tool = text(input.tool, 64);
  const reason = text(input.reason, 32);
  const label = text(input.label, 120);
  if (
    !isSafeAccountReference(account) ||
    !isSafeServiceReference(service) ||
    !isSafeResourceReference(resource) ||
    !isSafeToolReference(tool) ||
    !ACCESS_REASONS.includes(reason as AccessReason) ||
    !label
  )
    return null;
  return {
    kind: "settings",
    section: section as SettingsSection,
    account,
    service,
    resource,
    tool,
    reason: reason as AccessReason,
    label,
  };
}

function parseReason(value: unknown): AccessReason | null {
  return typeof value === "string" && ACCESS_REASONS.includes(value as AccessReason)
    ? (value as AccessReason)
    : null;
}

/**
 * Parse a diagnosis before rendering it. Tool results are untrusted data: a
 * malformed or forged payload renders nothing rather than an action.
 */
export function parseAccessDiagnosis(value: unknown): AccessDiagnosis | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (input.version !== 1) return null;
  const reason = parseReason(input.reason);
  if (!reason) return null;
  if (!["ready", "action_needed", "unavailable"].includes(String(input.status))) return null;
  const status = input.status as AccessDiagnosis["status"];
  const service = text(input.service, 32);
  if (!isSafeServiceReference(service)) return null;
  const rawAccount = input.account;
  let account: AccessDiagnosis["account"] = null;
  if (rawAccount && typeof rawAccount === "object" && !Array.isArray(rawAccount)) {
    const candidate = rawAccount as Record<string, unknown>;
    const id = text(candidate.id, 64);
    const email = text(candidate.email, 254);
    if (!ACCOUNT_ID.test(id)) return null;
    account = { id, email };
  }
  const rawResource = input.resource;
  let resource: AccessDiagnosis["resource"] = null;
  if (rawResource && typeof rawResource === "object" && !Array.isArray(rawResource)) {
    const candidate = rawResource as Record<string, unknown>;
    const id = text(candidate.id, 2048);
    if (!RESOURCE.test(id)) return null;
    resource = {
      id,
      type: text(candidate.type, 32),
      name: text(candidate.name, 120),
    };
  }
  const tool = text(input.tool, 64);
  if (!isSafeToolReference(tool)) return null;
  const rawChoices = Array.isArray(input.choices) ? input.choices.slice(0, 10) : [];
  const choices = rawChoices.flatMap((choice) => {
    if (!choice || typeof choice !== "object" || Array.isArray(choice)) return [];
    const candidate = choice as Record<string, unknown>;
    // Account or asset id: both are opaque references the action re-validates.
    const id = typeof candidate.id === "string" ? candidate.id.trim() : "";
    if (!id || id.length > 2048 || !RESOURCE.test(id)) return [];
    const service = text(candidate.service, 32);
    return [
      {
        id,
        email: text(candidate.email, 254),
        label: text(candidate.label, 120),
        ...(isSafeServiceReference(service) && service ? { service } : {}),
      },
    ];
  });
  const rawNext = input.nextRead;
  let nextRead: AccessDiagnosis["nextRead"] = null;
  if (rawNext && typeof rawNext === "object" && !Array.isArray(rawNext)) {
    const candidate = rawNext as Record<string, unknown>;
    const name = text(candidate.tool, 64);
    const connectionId = text(candidate.connectionId, 64);
    const args = candidate.arguments;
    if (
      TOOL.test(name) &&
      ACCOUNT_ID.test(connectionId) &&
      args &&
      typeof args === "object" &&
      !Array.isArray(args)
    ) {
      nextRead = {
        tool: name,
        connectionId,
        arguments: Object.fromEntries(
          Object.entries(args as Record<string, unknown>)
            .slice(0, 8)
            .map(([key, item]) => [text(key, 32), text(item, 256)]),
        ),
      };
    }
  }
  const action = input.action === null ? null : parseSettingsAction(input.action);
  if (input.action !== null && !action) return null;
  return {
    version: 1,
    status,
    reason,
    service,
    account,
    resource,
    tool,
    summary: text(input.summary, 400),
    detail: text(input.detail, 800),
    action,
    choices,
    nextRead,
  };
}

/**
 * Validate an external (WebMCP/agent) query. Only these bounded, opaque fields
 * are accepted; an href, origin, tenant or URL field is never honoured.
 */
export interface AccessQuery {
  service: string;
  account: string;
  resource: string;
  tool: string;
}

export function accessQueryFromInput(value: unknown): AccessQuery | null {
  if (value === undefined || value === null)
    return { service: "", account: "", resource: "", tool: "" };
  if (typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((key) => !["service", "account", "resource", "tool"].includes(key)))
    return null;
  const service = text(input.service, 32);
  const account = text(input.account, 254);
  const resource = text(input.resource, 2048);
  const tool = text(input.tool, 64);
  if (
    !isSafeServiceReference(service) ||
    !isSafeToolReference(tool) ||
    !isSafeResourceReference(resource) ||
    account.length > 254 ||
    Array.from(account).some((character) => character.charCodeAt(0) < 32)
  )
    return null;
  return { service, account, resource, tool };
}

export function accessQueryParams(query: AccessQuery): string {
  const params = new URLSearchParams();
  if (query.service) params.set("service", query.service);
  if (query.account) params.set("account", query.account);
  if (query.resource) params.set("resource", query.resource);
  if (query.tool) params.set("tool", query.tool);
  const value = params.toString();
  return value ? "?" + value : "";
}
