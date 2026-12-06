/**
 * Read-only access diagnosis for built-in chat (#155).
 *
 * Answers "why can't I see this account, property/site or tool?" from the same
 * tenant-scoped connection, resource-grant, tool-grant and scope state that
 * gates hosted MCP access. No Google call, OAuth consent, grant change or
 * write happens here: opening the returned action only navigates within the
 * signed-in product.
 *
 * Raw credentials, provider errors and internal tenant ids never enter the
 * result. Every reference resolves inside the caller's tenant; an unknown or
 * foreign reference is indistinguishable from stale.
 */
import type { HostedRepository } from "../../../state/src/repository.js";
import type { ConnectionStatus, DiscoveryState } from "../../../state/src/types.js";
import {
  billableToolEligibility,
  directToolPermission,
  modeAllowsTool,
  type BillableStatus,
} from "../access.js";
import { BILLABLE_TOOL_NAMES } from "../billable-tools.js";
import { HOSTED_SERVICES } from "../scopes.js";
import { EXECUTABLE_TOOLS, executableTool } from "../tool-permissions.js";
import type {
  AccessDiagnosis,
  AccessQuery,
  AccessReason,
  SettingsAction,
  SettingsSection,
} from "./ui-actions.js";

interface SnapshotResource {
  service: string;
  id: string;
  type: string;
  name: string;
  enabled: boolean;
}

interface SnapshotTool {
  service: string;
  name: string;
  enabled: boolean;
  /** Same rule as policyTools(): enabled grant plus its resource requirement. */
  available: boolean;
  write: boolean;
  destructive: boolean;
  /** Billable tools carry the real opt-in/project state, not consent alone. */
  billableStatus?: BillableStatus;
}

interface SnapshotAccount {
  id: string;
  email: string;
  displayName: string;
  status: ConnectionStatus;
  lastError: string;
  discovery: DiscoveryState;
  discoveryDetail: string;
  services: string[];
  /** Direct access mode; custom keeps the explicit grant layer. */
  accessMode: "all" | "read-only" | "custom";
  allowDestructive: boolean;
  resources: SnapshotResource[];
  tools: SnapshotTool[];
}

export interface AccessSnapshot {
  accounts: SnapshotAccount[];
}

function servicesForScopes(scopes: string[]): string[] {
  return Object.entries(HOSTED_SERVICES)
    .filter(([, info]) => info.scopes.every((scope) => scopes.includes(scope)))
    .map(([service]) => service);
}

function parseScopes(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

/** Live snapshot assembled from the authoritative tenant-scoped sources. */
async function loadAccessSnapshot(
  repo: HostedRepository,
  tenantId: string,
): Promise<AccessSnapshot> {
  const accounts: SnapshotAccount[] = [];
  for (const connection of await repo.listConnections(tenantId)) {
    // Pending placeholders and unverified rows are not usable access.
    if (!connection.email || !connection.googleSubject) continue;
    if (connection.googleSubject.startsWith("pending-")) continue;
    const services = servicesForScopes(parseScopes(connection.grantedScopesJson));
    const resourceGrants = await repo.listResourceGrants(tenantId, connection.id);
    const resources = resourceGrants.map((grant) => ({
      service: grant.service,
      id: grant.resourceId,
      type: grant.resourceType,
      name: grant.displayName,
      enabled: grant.enabled,
    }));
    // Direct modes are decided by directToolPermission (consent, write scopes,
    // explicit destructive, selected file), never by absent grant rows, so the
    // diagnosis matches public tools/list and tools/call. Custom is unchanged.
    const tools: SnapshotTool[] =
      connection.accessMode !== "custom"
        ? EXECUTABLE_TOOLS.map((definition) => {
            const billable = BILLABLE_TOOL_NAMES.has(definition.name);
            const eligibility = billable
              ? billableToolEligibility(connection, resourceGrants, null)
              : null;
            return {
              service: definition.service,
              name: definition.name,
              enabled:
                !billable &&
                modeAllowsTool(
                  connection,
                  definition.service,
                  definition.write,
                  definition.destructive,
                ),
              available: !billable && directToolPermission(connection, definition, resourceGrants),
              write: definition.write,
              destructive: definition.destructive,
              billableStatus: eligibility?.status,
            };
          })
        : (await repo.listToolGrants(tenantId, connection.id)).map((grant) => {
            const definition = executableTool(grant.toolName);
            const billable = BILLABLE_TOOL_NAMES.has(grant.toolName);
            const eligibility = billable
              ? billableToolEligibility(connection, resourceGrants, grant)
              : null;
            const available = Boolean(
              grant.enabled &&
              definition &&
              definition.service === grant.service &&
              (eligibility === null || eligibility.status === "ready") &&
              (definition.resource_type === "" ||
                resources.some(
                  (resource) =>
                    resource.enabled &&
                    resource.service === definition.service &&
                    resource.type === definition.resource_type,
                )),
            );
            return {
              service: grant.service,
              name: grant.toolName,
              enabled: grant.enabled,
              available,
              write: definition?.write ?? false,
              destructive: definition?.destructive ?? false,
              billableStatus: eligibility?.status,
            };
          });
    accounts.push({
      id: connection.id,
      email: connection.email,
      displayName: connection.displayName || connection.email,
      status: connection.status,
      lastError: connection.lastError,
      discovery: connection.discoveryState,
      discoveryDetail: connection.discoveryDetail,
      services,
      accessMode: connection.accessMode ?? "custom",
      allowDestructive: connection.allowDestructive ?? false,
      resources,
      tools,
    });
  }
  return { accounts };
}

function action(
  section: SettingsSection,
  reason: AccessReason,
  label: string,
  fields: Partial<Pick<SettingsAction, "account" | "service" | "resource" | "tool">> = {},
): SettingsAction {
  return {
    kind: "settings",
    section,
    account: fields.account ?? "",
    service: fields.service ?? "",
    resource: fields.resource ?? "",
    tool: fields.tool ?? "",
    reason,
    label,
  };
}

function base(
  reason: AccessReason,
  status: AccessDiagnosis["status"],
  summary: string,
  detail: string,
): AccessDiagnosis {
  return {
    version: 1,
    status,
    reason,
    service: "",
    account: null,
    resource: null,
    tool: "",
    summary,
    detail,
    action: null,
    choices: [],
    nextRead: null,
  };
}

/** The single bounded read offered only after access is confirmed ready. */
function nextRead(
  account: SnapshotAccount,
  service: string,
  resourceId: string,
): AccessDiagnosis["nextRead"] {
  const enabled = (predicate: (tool: SnapshotTool) => boolean) =>
    account.tools.find((tool) => tool.available && predicate(tool)) ?? null;
  if (service === "searchconsole") {
    const tool = enabled((candidate) => candidate.name === "searchconsole_sites_list");
    if (tool) return { tool: tool.name, connectionId: account.id, arguments: {} };
  }
  if (service === "analytics") {
    const tool = enabled((candidate) => candidate.name === "analytics_properties_get");
    const property =
      resourceId ||
      account.resources.find(
        (candidate) =>
          candidate.enabled && candidate.service === "analytics" && candidate.type === "property",
      )?.id;
    if (tool && property)
      return { tool: tool.name, connectionId: account.id, arguments: { property } };
  }
  return null;
}

function folded(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\s_]+/g, " ")
    .trim();
}

/**
 * The exact names a discovered asset is known by: its id, its display name and,
 * for Search Console, the bare domain or exact URL host. No parent-domain or
 * word-subset aliases: a subdomain or a different name is a different asset.
 */
function resourceAliases(resource: SnapshotResource): string[] {
  const aliases = new Set<string>();
  const add = (value: string) => {
    const candidate = folded(value);
    if (candidate) aliases.add(candidate);
  };
  add(resource.id);
  add(resource.name);
  if (resource.id.startsWith("sc-domain:")) {
    add(resource.id.slice("sc-domain:".length));
  } else if (/^https?:\/\//i.test(resource.id)) {
    try {
      const url = new URL(resource.id);
      // Only a site-root URL means the whole host. A path-prefixed property
      // stays exact: /blog must not answer for /.
      if (url.pathname === "/" || url.pathname === "") add(url.hostname);
    } catch {
      /* not a URL; the plain alias above still applies */
    }
  }
  return [...aliases];
}

/**
 * The reference as given plus only its canonical spellings: a bare GA4 number
 * (Analytics) and an exact URL host. The example's generic trailing "property"
 * is harmless for Analytics; no other word is dropped or approximated.
 */
function referenceAliases(reference: string, service: string): string[] {
  const value = reference.trim();
  const base = folded(value);
  const aliases = new Set<string>([base]);
  if (service === "analytics" || service === "") {
    const withoutSuffix = base.replace(/\s+(?:property|properties)$/, "");
    if (withoutSuffix !== base) aliases.add(withoutSuffix);
    const digits = /^(?:properties\/)?(\d+)$/.exec(value);
    if (digits) aliases.add(folded("properties/" + digits[1]));
  }
  if (/^https?:\/\//i.test(value)) {
    try {
      aliases.add(folded(new URL(value).hostname));
    } catch {
      /* handled as a plain reference */
    }
  }
  return [...aliases];
}

function pickResources(matches: SnapshotResource[]): {
  resource: SnapshotResource | null;
  ambiguous: SnapshotResource[];
} {
  return matches.length === 1
    ? { resource: matches[0]!, ambiguous: [] }
    : { resource: null, ambiguous: matches };
}

/**
 * Resolve one reference inside one account's service pool: exact id, then an
 * exact canonical id/name/domain alias. Several hits are a choice, never a
 * guess; a near name or subdomain is not a match.
 */
function matchResource(
  pool: SnapshotResource[],
  reference: string,
  service: string,
): { resource: SnapshotResource | null; ambiguous: SnapshotResource[] } {
  const exact = pool.filter((candidate) => candidate.id === reference);
  if (exact.length) return pickResources(exact);

  const references = referenceAliases(reference, service);
  const aliasMatches = pool.filter((candidate) =>
    resourceAliases(candidate).some((alias) => references.includes(alias)),
  );
  return pickResources(aliasMatches);
}

/** One discovered but disabled asset, with the exact Settings link. */
function disabledAsset(account: SnapshotAccount, resource: SnapshotResource): AccessDiagnosis {
  const result = base(
    "asset_disabled",
    "action_needed",
    resource.name + " is discovered but not enabled for your AI tools.",
    "Enable this asset for " + account.email + ". Discovery alone never enables an asset.",
  );
  result.resource = { id: resource.id, type: resource.type, name: resource.name };
  result.action = action("assets", "asset_disabled", "Enable " + (resource.name || resource.id), {
    account: account.id,
    service: resource.service,
    resource: resource.id,
  });
  return result;
}

/** Several properties/sites match: one choice, never a guess. */
function ambiguousAsset(account: SnapshotAccount, resources: SnapshotResource[]): AccessDiagnosis {
  const services = new Set(resources.map((resource) => resource.service));
  const result = base(
    "ambiguous_asset",
    "action_needed",
    "More than one property or site matches.",
    "Choose the one this question is about. Nothing is opened or changed until you choose.",
  );
  result.account = { id: account.id, email: account.email };
  result.choices = resources.slice(0, 10).map((resource) => ({
    id: resource.id,
    email: "",
    label: resource.name || resource.id,
    service: resource.service,
  }));
  result.action = action("assets", "ambiguous_asset", "Choose a property or site", {
    account: account.id,
    service: services.size === 1 ? resources[0]!.service : "",
  });
  return result;
}

/** Direct-mode canonical ids that tools/call accepts without a grant row. */
function canonicalDirectResourceId(service: string, reference: string): string | null {
  const value = reference.trim();
  if (service === "analytics") {
    const digits = /^(?:properties\/)?(\d+)$/.exec(value);
    return digits ? "properties/" + digits[1] : null;
  }
  if (service === "searchconsole") {
    if (value.startsWith("sc-domain:") && value.length > "sc-domain:".length) return value;
    try {
      const url = new URL(value);
      if (url.protocol === "https:" || url.protocol === "http:") return value;
    } catch {
      /* not a site URL */
    }
  }
  return null;
}

/** The Advanced control that fixes a direct-mode tool denial. */
function directPermissionAdvice(
  account: SnapshotAccount,
  service: string,
  kind: "read-only" | "destructive",
  tool = "",
): AccessDiagnosis {
  const result = base(
    "tool_disabled",
    "action_needed",
    kind === "read-only"
      ? "This account is read-only, so " + (tool || "change tools") + " cannot run."
      : "Deleting, replacing and publishing are off for this account, so " +
          (tool || "that tool") +
          " cannot run.",
    kind === "read-only"
      ? "Switch this account to everything shared in Settings › Google accounts › Advanced, then retry."
      : "Allow delete, replace and publish tools for this account in Settings › Google accounts › Advanced, then retry. It stays separate from other access.",
  );
  if (tool) result.tool = tool;
  result.action = action(
    "accounts",
    "tool_disabled",
    kind === "read-only"
      ? "Allow changes for " + account.email
      : "Allow destructive tools for " + account.email,
    { account: account.id, service },
  );
  return result;
}

/**
 * A service-only question is ready only when at least one of that service's
 * tools can actually run. Otherwise name the asset or tool that is blocking it.
 */
function serviceGap(account: SnapshotAccount, service: string): AccessDiagnosis {
  const label = HOSTED_SERVICES[service]?.label ?? service;
  const resources = account.resources.filter((resource) => resource.service === service);
  const enabled = resources.filter((resource) => resource.enabled);
  const disabled = resources.filter((resource) => !resource.enabled);
  if (!enabled.length && disabled.length) {
    if (disabled.length === 1) return disabledAsset(account, disabled[0]!);
    return ambiguousAsset(account, disabled);
  }

  const blocked = account.tools.find(
    (tool) => tool.service === service && tool.enabled && !tool.available,
  );
  if (blocked) {
    const required = executableTool(blocked.name)?.resource_type ?? "";
    const result = base(
      "asset_disabled",
      "action_needed",
      "The " + label + " tool " + blocked.name + " needs an enabled " + (required || "asset") + ".",
      "Enable the specific " +
        (required || "asset") +
        " for " +
        account.email +
        ", then retry the tool.",
    );
    result.tool = blocked.name;
    if (required !== "file")
      result.action = action(
        "assets",
        "asset_disabled",
        "Enable a " + (required || "asset") + " for " + label,
        { account: account.id, service, tool: blocked.name },
      );
    else
      result.action = action("assets", "asset_disabled", "Choose Google files", {
        account: account.id,
        service,
        tool: blocked.name,
      });
    return result;
  }

  if (account.accessMode !== "custom") {
    const denied = account.tools.filter((tool) => tool.service === service && !tool.available);
    if (account.accessMode === "read-only" && denied.some((tool) => tool.write))
      return directPermissionAdvice(account, service, "read-only");
    if (!account.allowDestructive && denied.some((tool) => tool.destructive))
      return directPermissionAdvice(account, service, "destructive");
  }

  if (!resources.length) {
    const result = base(
      "no_assets",
      "action_needed",
      "Google returned no " + label + " assets for " + account.email + ".",
      "This is a successful check with an empty result, not an expired connection. Add or verify the asset inside Google, then check again.",
    );
    result.action = action("accounts", "no_assets", "Review " + account.email, {
      account: account.id,
      service,
    });
    return result;
  }

  const result = base(
    "tool_disabled",
    "action_needed",
    "No " + label + " AI tool is turned on for " + account.email + ".",
    "Turn on the " +
      label +
      " tools you need in Settings. Tool permissions are separate from OAuth consent and asset selection.",
  );
  result.action = action(
    "tools",
    "tool_disabled",
    "Enable " + label + " tools for " + account.email,
    {
      account: account.id,
      service,
    },
  );
  return result;
}

/**
 * Pure reason mapping over a snapshot. Deterministic and independent of I/O so
 * coverage of each reason does not need Google or a database.
 */
export function evaluateAccess(snapshot: AccessSnapshot, query: AccessQuery): AccessDiagnosis {
  const service = query.service;
  const accountQuery = query.account.toLowerCase();

  if (service && !HOSTED_SERVICES[service]) {
    const result = base(
      "unknown_reference",
      "unavailable",
      "That Google service is not available in this workspace.",
      "Nothing was changed. Choose one of the connected Google services.",
    );
    return result;
  }

  const accounts = snapshot.accounts;
  if (!accounts.length) {
    const result = base(
      "not_connected",
      "action_needed",
      "No Google account is connected yet.",
      "Connect an account, then ask again. Connecting starts Google consent; this diagnosis cannot grant access.",
    );
    result.service = service;
    result.action = action(
      "connect",
      "not_connected",
      service
        ? "Add Google account with " + (HOSTED_SERVICES[service]?.label ?? service)
        : "Connect a Google account",
      { service },
    );
    return result;
  }

  let candidates: SnapshotAccount[] = accounts;
  if (accountQuery) {
    candidates = accounts.filter(
      (account) =>
        account.id.toLowerCase() === accountQuery ||
        account.email.toLowerCase() === accountQuery ||
        account.displayName.toLowerCase() === accountQuery,
    );
  } else if (service) {
    candidates = accounts.filter((account) => account.services.includes(service));
  }

  if (!candidates.length) {
    if (service && !accountQuery && accounts.length) {
      const result = base(
        "missing_service_scope",
        "action_needed",
        "None of your connected accounts has access to that Google service.",
        "Add the service for the account you want to use. Existing accounts and grants are unchanged.",
      );
      result.service = service;
      result.action = action(
        "connect",
        "missing_service_scope",
        "Add " + (HOSTED_SERVICES[service]?.label ?? service) + " access",
        { service },
      );
      return result;
    }
    // Stale or foreign reference: no account detail is revealed.
    return base(
      "unknown_reference",
      "unavailable",
      "That Google account is not connected to this workspace.",
      "Nothing was changed. Open Settings to review the accounts connected here.",
    );
  }

  // A named asset can identify its account when the user did not name one.
  // Only an exact asset match narrows the account; several accounts stay a choice.
  if (!accountQuery && service && query.resource && candidates.length > 1) {
    const matching = candidates.filter((candidate) => {
      const pool = candidate.resources.filter((resource) => resource.service === service);
      const matched = matchResource(pool, query.resource, service);
      return Boolean(matched.resource || matched.ambiguous.length);
    });
    if (matching.length === 1) candidates = matching;
    else if (matching.length > 1) {
      const result = base(
        "ambiguous_account",
        "action_needed",
        "More than one connected account has a matching asset.",
        "Choose the account this question is about. Nothing is opened or changed until you choose.",
      );
      result.service = service;
      result.choices = matching.slice(0, 10).map((account) => ({
        id: account.id,
        email: account.email,
        label: account.email,
      }));
      result.action = action("accounts", "ambiguous_account", "Choose a Google account", {
        service,
      });
      return result;
    } else {
      const result = base(
        "unknown_reference",
        "unavailable",
        "That property or site is not available in this workspace.",
        "Nothing was changed. Open Settings to review discovered assets before selecting it.",
      );
      result.service = service;
      return result;
    }
  }

  if (candidates.length > 1) {
    const result = base(
      "ambiguous_account",
      "action_needed",
      "More than one connected account matches.",
      "Choose the one account this question is about. Nothing is opened or changed until you choose.",
    );
    result.service = service;
    result.choices = candidates.slice(0, 10).map((account) => ({
      id: account.id,
      email: account.email,
      label: account.email,
    }));
    result.action = action("accounts", "ambiguous_account", "Choose a Google account", { service });
    return result;
  }

  const account = candidates[0]!;
  const accountRef = { id: account.id, email: account.email };

  const finish = (result: AccessDiagnosis): AccessDiagnosis => {
    result.service = service || result.service;
    result.account = accountRef;
    return result;
  };

  if (account.status !== "active") {
    const reconnect = account.status === "revoked";
    const result = base(
      reconnect ? "account_access_paused" : "account_needs_reconnect",
      "action_needed",
      reconnect
        ? "Access for this Google account is paused."
        : "This Google account needs to be reconnected.",
      "Google must re-authorize this account before its data can be used. Reconnecting keeps the account and its saved selections.",
    );
    result.action = action(
      "connect",
      result.reason,
      reconnect ? "Review Google access" : "Reconnect " + account.email,
      { account: account.id, service },
    );
    return finish(result);
  }

  if (account.lastError) {
    const result = base(
      "provider_failure",
      "action_needed",
      "Google could not be reached for this account at the last check.",
      "No token or provider detail is shown here. Review the account in Settings and retry the check.",
    );
    result.action = action("accounts", "provider_failure", "Review " + account.email, {
      account: account.id,
      service,
    });
    return finish(result);
  }

  let effectiveService = service;
  let toolDefinition: ReturnType<typeof executableTool> | undefined;
  if (query.tool) {
    toolDefinition = executableTool(query.tool);
    if (!toolDefinition || !HOSTED_SERVICES[toolDefinition.service]) {
      return finish(
        base(
          "unknown_reference",
          "unavailable",
          "That tool is not available in this workspace.",
          "Nothing was changed. Open Settings to review the tools enabled for this account.",
        ),
      );
    }
    if (effectiveService && toolDefinition.service !== effectiveService) {
      return finish(
        base(
          "unknown_reference",
          "unavailable",
          "That tool does not belong to the service in question.",
          "Nothing was changed. Check the tool in Settings.",
        ),
      );
    }
    effectiveService = toolDefinition.service;
  }

  if (effectiveService && !account.services.includes(effectiveService)) {
    const label = HOSTED_SERVICES[effectiveService]?.label ?? effectiveService;
    const result = base(
      "missing_service_scope",
      "action_needed",
      account.email + " has not granted access to " + label + ".",
      "Add this service to the account. That starts Google consent for the missing scope; nothing is granted automatically.",
    );
    result.action = action(
      "connect",
      "missing_service_scope",
      "Add " + label + " access to " + account.email,
      { account: account.id, service: effectiveService },
    );
    return finish(result);
  }

  let resource = null as SnapshotAccount["resources"][number] | null;
  let directResourceId = "";
  if (query.resource) {
    const pool = account.resources.filter(
      (candidate) => !effectiveService || candidate.service === effectiveService,
    );
    const matched = matchResource(pool, query.resource, effectiveService);
    if (matched.ambiguous.length) return finish(ambiguousAsset(account, matched.ambiguous));
    if (!matched.resource) {
      // Direct modes hand a canonical non-file id to Google for its own check.
      const canonical =
        account.accessMode !== "custom" && effectiveService
          ? canonicalDirectResourceId(effectiveService, query.resource)
          : null;
      if (!canonical) {
        return finish(
          base(
            "unknown_reference",
            "unavailable",
            "That property or site is not available to this account in this workspace.",
            "Nothing was changed. Open Settings to review discovered assets before selecting it.",
          ),
        );
      }
      directResourceId = canonical;
    } else {
      resource = matched.resource;
      effectiveService = effectiveService || resource.service;
      // Direct non-file access is Google-enforced; files still need a picked grant.
      if (!resource.enabled && (account.accessMode === "custom" || resource.type === "file"))
        return finish(disabledAsset(account, resource));
    }
  }

  if (toolDefinition) {
    const grant = account.tools.find(
      (candidate) =>
        candidate.name === toolDefinition!.name && candidate.service === toolDefinition!.service,
    );
    if (grant?.billableStatus && grant.billableStatus !== "ready") {
      const status = grant.billableStatus;
      const result = base(
        status === "needs_custom"
          ? "tool_unavailable"
          : status === "needs_project"
            ? "asset_disabled"
            : "tool_disabled",
        "action_needed",
        status === "needs_custom"
          ? "Paid BigQuery reports need Custom access for " + account.email + "."
          : status === "needs_project"
            ? "Paid BigQuery reports need exactly one shared BigQuery project for " +
              account.email +
              "."
            : "Paid BigQuery reports are not allowed for " + account.email + " yet.",
        status === "needs_custom"
          ? "Switch this account to Custom in Settings. Nothing is billed until you also share one BigQuery project and allow paid reports."
          : status === "needs_project"
            ? "Share exactly one BigQuery project for this account in Assets, then allow paid reports. Auto-enabled All-mode assets are not billable consent."
            : "Allow paid report queries for this exact tool. Consent, the tool switch and one shared project are all required before a billed job runs.",
      );
      result.tool = toolDefinition.name;
      result.action =
        status === "needs_custom"
          ? action("accounts", "tool_unavailable", "Switch " + account.email + " to Custom", {
              account: account.id,
              service: toolDefinition.service,
            })
          : status === "needs_project"
            ? action("assets", "asset_disabled", "Share one BigQuery project for this account", {
                account: account.id,
                service: toolDefinition.service,
                tool: toolDefinition.name,
              })
            : action("tools", "tool_disabled", "Allow paid report queries for " + account.email, {
                account: account.id,
                service: toolDefinition.service,
                tool: toolDefinition.name,
              });
      return finish(result);
    }
    if (!grant || !grant.enabled) {
      if (account.accessMode === "read-only" && toolDefinition.write)
        return finish(
          directPermissionAdvice(account, toolDefinition.service, "read-only", toolDefinition.name),
        );
      if (
        account.accessMode !== "custom" &&
        toolDefinition.destructive &&
        !account.allowDestructive
      )
        return finish(
          directPermissionAdvice(
            account,
            toolDefinition.service,
            "destructive",
            toolDefinition.name,
          ),
        );
      const result = base(
        "tool_disabled",
        "action_needed",
        "The tool needed for this request is not enabled for " + account.email + ".",
        "Enable this exact tool in Settings. Tool permissions are separate from OAuth consent and asset selection.",
      );
      result.tool = toolDefinition.name;
      result.action = action("tools", "tool_disabled", "Enable " + toolDefinition.name, {
        account: account.id,
        service: toolDefinition.service,
        tool: toolDefinition.name,
      });
      return finish(result);
    }
    if (!grant.available) {
      const required = toolDefinition.resource_type;
      const enabledResource = account.resources.find(
        (candidate) =>
          candidate.enabled &&
          candidate.service === toolDefinition!.service &&
          candidate.type === required,
      );
      if (required && !enabledResource) {
        const result = base(
          "asset_disabled",
          "action_needed",
          "This tool needs an enabled " + required + " first.",
          "Enable the specific " + required + " for " + account.email + ", then retry the tool.",
        );
        result.tool = toolDefinition.name;
        result.action = action(
          "assets",
          "asset_disabled",
          "Enable a " + required + " for this tool",
          { account: account.id, service: toolDefinition.service, tool: toolDefinition.name },
        );
        return finish(result);
      }
    }
  }

  if (!query.resource && !toolDefinition) {
    if (account.discovery === "empty") {
      const result = base(
        "no_assets",
        "action_needed",
        "Google returned no " +
          (service ? (HOSTED_SERVICES[service]?.label ?? service) + " assets" : "assets") +
          " for " +
          account.email +
          ".",
        "This is a successful check with an empty result, not an expired connection. Do not reconnect for this alone; add or verify the asset inside the Google product, then check again.",
      );
      result.action = action("accounts", "no_assets", "Review " + account.email, {
        account: account.id,
        service,
      });
      return finish(result);
    }
    if (
      account.discovery === "unavailable" ||
      account.discovery === "error" ||
      account.discovery === ""
    ) {
      const result = base(
        account.discovery === "error" ? "discovery_failed" : "discovery_unavailable",
        "action_needed",
        "The account is connected but its assets could not be checked.",
        "Google or the asset check is temporarily unavailable. Existing grants are unchanged; retry the check in Settings.",
      );
      result.action = action("accounts", result.reason, "Review " + account.email, {
        account: account.id,
        service,
      });
      return finish(result);
    }
  }

  // A named, enabled asset is not ready on its own: some effective tool for the
  // service must be usable, or the answer names the tool/asset that blocks it.
  if (effectiveService && !toolDefinition) {
    const usable = account.tools.some(
      (candidate) => candidate.service === effectiveService && candidate.available,
    );
    if (!usable) return finish(serviceGap(account, effectiveService));
  }

  const result = base(
    "ready",
    "ready",
    "Access is ready for " + account.email + ".",
    "The account, service and selected asset or tool are enabled for your AI tools.",
  );
  if (resource) result.resource = { id: resource.id, type: resource.type, name: resource.name };
  result.nextRead = nextRead(account, effectiveService, resource?.id ?? directResourceId);
  return finish(result);
}

/** Resolve live state, then map it. Never throws provider or storage details. */
export async function diagnoseAccess(
  repo: HostedRepository,
  tenantId: string,
  query: AccessQuery,
): Promise<AccessDiagnosis> {
  try {
    return evaluateAccess(await loadAccessSnapshot(repo, tenantId), query);
  } catch {
    const result = base(
      "provider_failure",
      "unavailable",
      "Access could not be checked right now.",
      "Your existing Google access is unchanged. Try again in a moment.",
    );
    return result;
  }
}
