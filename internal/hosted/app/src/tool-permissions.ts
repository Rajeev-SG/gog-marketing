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
        enabled: direct
          ? !billable && directToolPermission(connection, entry, resources)
          : (grant?.enabled ?? false),
        allowDestructive: direct
          ? entry.write && entry.destructive && connection.allowDestructive
          : (grant?.allowDestructive ?? false),
        allowBillable: direct ? false : (grant?.allowBillable ?? false),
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
  if (!(await repo.getConnection(session.tenantId, connectionId)))
    throw new ConnectError("connection_not_found", 404);
  if (!Array.isArray(raw) || raw.length > EXECUTABLE_TOOLS.length)
    throw new ConnectError("invalid_request", 400);
  const seen = new Set<string>();
  const updates = raw.map((value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new ConnectError("invalid_request", 400);
    const input = value as Record<string, unknown>;
    if (
      Object.keys(input).some(
        (key) => !["toolName", "enabled", "allowDestructive", "allowBillable"].includes(key),
      ) ||
      typeof input.toolName !== "string" ||
      typeof input.enabled !== "boolean" ||
      typeof input.allowDestructive !== "boolean" ||
      (input.allowBillable !== undefined && typeof input.allowBillable !== "boolean")
    )
      throw new ConnectError("invalid_request", 400);
    const tool = executableTool(input.toolName);
    const billable = tool !== undefined && BILLABLE_TOOL_NAMES.has(tool.name);
    const allowBillable = billable && input.allowBillable === true;
    if (
      !tool ||
      seen.has(input.toolName) ||
      (!tool.write && input.allowDestructive) ||
      (!input.enabled && input.allowDestructive) ||
      (!billable && input.allowBillable === true) ||
      (!input.enabled && allowBillable)
    )
      throw new ConnectError("invalid_request", 400);
    seen.add(input.toolName);
    return {
      toolName: tool.name,
      service: tool.service,
      enabled: input.enabled,
      allowDestructive: input.allowDestructive,
      allowBillable,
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
