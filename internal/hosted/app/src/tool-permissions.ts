import catalog from "./tool-catalog.generated.json";
import { HostedRepository } from "../../state/src/repository.js";
import { ConnectError, type ConnectSession } from "./connect.js";
import { billableToolEligibility, directToolPermission } from "./access.js";
import { BILLABLE_TOOL_NAMES } from "./billable-tools.js";

export const EXECUTABLE_TOOLS = catalog;

export function executableTool(name: string) {
  return EXECUTABLE_TOOLS.find((entry) => entry.name === name);
}

export async function toolPermissionView(
  repo: HostedRepository,
  session: ConnectSession,
  connectionId: string,
) {
  const connection = await repo.getConnection(session.tenantId, connectionId);
  if (!connection) throw new ConnectError("connection_not_found", 404);
  const grants = await repo.listToolGrants(session.tenantId, connectionId);
  const resources = await repo.listResourceGrants(session.tenantId, connectionId);
  const direct = connection.accessMode !== "custom";
  return {
    connectionId,
    accessMode: connection.accessMode,
    tools: EXECUTABLE_TOOLS.map((entry) => {
      const grant = grants.find(
        (candidate) => candidate.toolName === entry.name && candidate.service === entry.service,
      );
      const billable = BILLABLE_TOOL_NAMES.has(entry.name);
      const eligibility = billable ? billableToolEligibility(connection, resources, grant) : null;
      return {
        name: entry.name,
        service: entry.service,
        description: entry.tool.description,
        write: entry.write,
        billable,
        billableStatus: eligibility?.status ?? null,
        billableProject: eligibility?.projectName ?? "",
        billableProjectId: eligibility?.projectId ?? "",
        enabled: direct
          ? !billable && directToolPermission(connection, entry, resources)
          : (grant?.enabled ?? false),
        allowDestructive: direct
          ? entry.write && entry.destructive && connection.allowDestructive
          : (grant?.allowDestructive ?? false),
        allowBillable: direct
          ? false
          : grant?.allowBillable === true &&
            grant.billableProject === (eligibility?.projectId ?? ""),
      };
    }),
  };
}

export async function saveToolPermissions(
  repo: HostedRepository,
  session: ConnectSession,
  connectionId: string,
  raw: unknown,
) {
  const connection = await repo.getConnection(session.tenantId, connectionId);
  if (!connection) throw new ConnectError("connection_not_found", 404);
  const resources = await repo.listResourceGrants(session.tenantId, connectionId);
  if (!Array.isArray(raw) || raw.length > EXECUTABLE_TOOLS.length)
    throw new ConnectError("invalid_request", 400);
  const seen = new Set<string>();
  const updates = raw.map((value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new ConnectError("invalid_request", 400);
    const input = value as Record<string, unknown>;
    if (
      Object.keys(input).some(
        (key) =>
          !["toolName", "enabled", "allowDestructive", "allowBillable", "billableProject"].includes(
            key,
          ),
      ) ||
      typeof input.toolName !== "string" ||
      typeof input.enabled !== "boolean" ||
      typeof input.allowDestructive !== "boolean" ||
      (input.allowBillable !== undefined && typeof input.allowBillable !== "boolean") ||
      (input.billableProject !== undefined && typeof input.billableProject !== "string")
    )
      throw new ConnectError("invalid_request", 400);
    const tool = executableTool(input.toolName);
    const billable = tool !== undefined && BILLABLE_TOOL_NAMES.has(tool.name);
    const enabling = input.allowBillable === true;
    if (
      !tool ||
      seen.has(input.toolName) ||
      (!tool.write && input.allowDestructive) ||
      (!input.enabled && input.allowDestructive) ||
      (!billable && enabling) ||
      (!input.enabled && enabling)
    )
      throw new ConnectError("invalid_request", 400);
    // A billable opt-in is only writable in Custom, and only when the saved
    // project is the connection's single enabled project right now. Revocation
    // (allowBillable false) stays valid in every mode.
    if (enabling && connection.accessMode !== "custom")
      throw new ConnectError("invalid_request", 400);
    let billableProject = "";
    if (enabling) {
      const enabledProjects = resources.filter(
        (resource) =>
          resource.enabled &&
          resource.service === "bigquery" &&
          resource.resourceType === "project",
      );
      const requested = typeof input.billableProject === "string" ? input.billableProject : "";
      if (enabledProjects.length !== 1 || enabledProjects[0]!.resourceId !== requested)
        throw new ConnectError("invalid_request", 400);
      billableProject = requested;
    }
    seen.add(input.toolName);
    return {
      toolName: tool.name,
      service: tool.service,
      enabled: input.enabled,
      allowDestructive: input.allowDestructive,
      allowBillable: enabling,
      billableProject,
    };
  });
  await repo.saveToolGrants(session.tenantId, connectionId, updates);
  await repo.appendAudit({
    id: crypto.randomUUID(),
    tenantId: session.tenantId,
    connectionId,
    actorClerkUserId: session.userId,
    action: "google.tools.save",
    result: "allow",
    detailJson: JSON.stringify({ operation: "save", count: updates.length, error: "none" }),
    latencyMs: null,
  });
  return toolPermissionView(repo, session, connectionId);
}
