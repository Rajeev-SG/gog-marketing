/**
 * Direct access modes (Option A). Consent is the authority: a service whose
 * read scopes were granted is available without a second asset or tool grant.
 * Custom keeps the explicit grant layer.
 */
import { HOSTED_SERVICES } from "./scopes.js";
import type { GoogleConnection, ResourceGrant, ToolGrant } from "../../state/src/types.js";

/** Minimal catalogue shape shared by MCP policy and access diagnosis. */
export interface ToolPermissionDefinition {
  service: string;
  write: boolean;
  destructive: boolean;
  resource_type: string;
}

function grantedScopesFor(connection: GoogleConnection): string[] {
  try {
    const parsed = JSON.parse(connection.grantedScopesJson);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function serviceConsented(connection: GoogleConnection, service: string): boolean {
  const info = HOSTED_SERVICES[service];
  if (!info) return false;
  const granted = grantedScopesFor(connection);
  return info.scopes.every((scope) => granted.includes(scope));
}

export function modeAllowsTool(
  connection: GoogleConnection,
  service: string,
  write: boolean,
  destructive = false,
): boolean {
  if (connection.accessMode === "custom") return false;
  if (!serviceConsented(connection, service)) return false;
  if (connection.accessMode === "read-only" && write) return false;
  // Google can leave a write scope unticked while the read scope is granted.
  // Do not advertise a write tool the token cannot run.
  const writeScopes = HOSTED_SERVICES[service]?.writeScopes ?? [];
  if (write && !writeScopes.every((scope) => grantedScopesFor(connection).includes(scope)))
    return false;
  // Destructive permission is explicit; All never implies it.
  if (destructive && !connection.allowDestructive) return false;
  return true;
}

/** An enabled Picker-selected or app-created file grant for this service. */
function hasSelectedFile(
  resources: readonly Pick<ResourceGrant, "service" | "resourceType" | "enabled">[],
  service: string,
): boolean {
  return resources.some(
    (resource) =>
      resource.enabled && resource.service === service && resource.resourceType === "file",
  );
}

/**
 * Effective direct-mode permission, including file's selected-file boundary.
 * `file` tools still need a real Picker/app-created grant for that service;
 * the server never synthesizes an enabled grant from a caller-supplied ID.
 */
export function directToolPermission(
  connection: GoogleConnection,
  definition: ToolPermissionDefinition,
  resources: readonly Pick<ResourceGrant, "service" | "resourceType" | "enabled">[],
): boolean {
  if (!modeAllowsTool(connection, definition.service, definition.write, definition.destructive))
    return false;
  if (definition.resource_type === "file" && !hasSelectedFile(resources, definition.service))
    return false;
  return true;
}

/** The direct-mode implicit grant used by MCP execution and diagnostics. */
export function effectiveDirectGrant(
  connection: GoogleConnection,
  definition: ToolPermissionDefinition,
): ToolGrant | null {
  if (!modeAllowsTool(connection, definition.service, definition.write, definition.destructive))
    return null;
  return {
    tenantId: connection.tenantId,
    connectionId: connection.id,
    service: definition.service,
    toolName: "",
    enabled: true,
    allowDestructive: connection.allowDestructive && definition.destructive,
    allowBillable: false,
    billableProject: "",
    updatedAt: connection.updatedAt,
  };
}

export type BillableStatus = "ready" | "needs_custom" | "needs_opt_in" | "needs_project";

export interface BillableEligibility {
  status: BillableStatus;
  /** The single confirmed project, or "" when none/ambiguous. */
  projectId: string;
  projectName: string;
}

/**
 * The only eligibility rule for a billable tool. Consent alone never qualifies:
 * it needs Custom access, the owner's persisted opt-in, and exactly one enabled
 * project grant so the billed project is unambiguous and explicitly shared.
 */
export function billableToolEligibility(
  connection: GoogleConnection,
  resources: readonly Pick<
    ResourceGrant,
    "service" | "resourceType" | "enabled" | "resourceId" | "displayName"
  >[],
  grant?: Pick<ToolGrant, "enabled" | "allowBillable" | "billableProject"> | null,
): BillableEligibility {
  const projects = resources.filter(
    (resource) =>
      resource.enabled && resource.service === "bigquery" && resource.resourceType === "project",
  );
  const project = projects.length === 1 ? projects[0]! : null;
  const projectId = project?.resourceId ?? "";
  const projectName = project ? project.displayName || project.resourceId : "";
  if (connection.accessMode !== "custom") return { status: "needs_custom", projectId, projectName };
  if (!grant?.enabled || !grant.allowBillable)
    return { status: "needs_opt_in", projectId, projectName };
  if (!project) return { status: "needs_project", projectId, projectName };
  // Consent names one project. A different or replaced project does not inherit
  // it, so the owner must confirm the new project explicitly.
  if (grant.billableProject !== projectId)
    return { status: "needs_opt_in", projectId, projectName };
  return { status: "ready", projectId, projectName };
}
