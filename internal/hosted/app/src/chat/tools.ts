/** In-process MCP bridge: the same catalogue, grants, quota, audit and runner as /mcp.
 * No OAuth client, self-issued bearer token, or browser-supplied tenant authority.
 */
import { jsonSchema, tool, type ToolSet } from "ai";
import type { AuthSession } from "../auth.js";
import { handleToolCall, policyTools, type McpEnv } from "../mcp.js";
import { executableTool } from "../tool-permissions.js";
import { HostedRepository } from "../../../state/src/repository.js";
import { chatLog } from "./chat-log.js";

const ENCODER = new TextEncoder();
/** Long tool output is capped for the model and the saved transcript. */
export const MAX_TOOL_RESULT_BYTES = 16_000;
export const MAX_TURN_TOOL_RESULT_BYTES = 40_000;
const TRUNCATION_NOTE =
  "Result exceeded the chat size limit. Totals are complete; request a narrower range, fewer columns or the next page to retrieve the rest.";

function jsonBytes(value: unknown): number {
  try {
    return ENCODER.encode(JSON.stringify(value)).byteLength;
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

/**
 * Keep a bounded, honest preview: complete totals plus as many leading items or
 * keys as fit, so the model can narrow or page the same tool instead of losing
 * the thread to an oversized transcript.
 */
export function capToolResult(
  toolName: string,
  value: unknown,
  budgetBytes = MAX_TOOL_RESULT_BYTES,
): { value: unknown; bytes: number } {
  const totalBytes = jsonBytes(value);
  if (totalBytes <= budgetBytes) return { value, bytes: totalBytes };
  const base = { truncatedForTool: true, tool: toolName, totalBytes };
  const finish = (preview: Record<string, unknown>) => {
    const candidate = { ...base, ...preview, note: TRUNCATION_NOTE };
    return { value: candidate, bytes: jsonBytes(candidate) };
  };
  if (Array.isArray(value)) {
    let items: unknown[] = [];
    for (const item of value) {
      const next = [...items, item];
      const candidate = finish({
        totalItems: value.length,
        returnedItems: next.length,
        nextOffset: next.length,
        items: next,
      });
      if (candidate.bytes > budgetBytes) break;
      items = next;
    }
    return finish({
      totalItems: value.length,
      returnedItems: items.length,
      nextOffset: items.length,
      items,
    });
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    let preview: Record<string, unknown> = {};
    const totals = {
      totalKeys: entries.length,
      ...(collectionTotal(value) === undefined ? {} : { totalItems: collectionTotal(value) }),
    };
    for (const [key, item] of entries) {
      const next = { ...preview, [key]: item };
      const candidate = finish({
        ...totals,
        returnedKeys: Object.keys(next).length,
        preview: next,
      });
      if (candidate.bytes > budgetBytes) break;
      preview = next;
    }
    const candidate = finish({
      ...totals,
      returnedKeys: Object.keys(preview).length,
      preview,
    });
    // A pagination cursor is the one field worth keeping even when the body is large.
    const cursor = entries.find(([key]) =>
      ["nextPageToken", "next_page_token", "pageToken"].includes(key),
    );
    if (cursor && !(cursor[0] in preview)) {
      const withCursor = finish({
        ...totals,
        returnedKeys: 1,
        preview: { [cursor[0]]: cursor[1] },
      });
      if (withCursor.bytes <= budgetBytes) return withCursor;
    }
    return candidate;
  }
  const text = typeof value === "string" ? value : String(value);
  const marker = finish({ preview: "" });
  const room = Math.max(0, budgetBytes - marker.bytes);
  const encoded = ENCODER.encode(text);
  return finish({
    preview: new TextDecoder().decode(encoded.slice(0, Math.max(0, room - 4))),
  });
}

/**
 * Count the primary collection in a tool result so a trimmed context summary
 * still reports a complete total.
 */
function collectionTotal(value: unknown): number | undefined {
  if (Array.isArray(value)) return value.length;
  if (value !== null && typeof value === "object")
    for (const key of ["rows", "items", "values", "results", "files", "messages"]) {
      const candidate = (value as Record<string, unknown>)[key];
      if (Array.isArray(candidate)) return candidate.length;
    }
  return undefined;
}

/**
 * Bound the model context without rewriting saved history: older tool outputs
 * become totals-only summaries until the payload fits. User text is untouched.
 */
export function fitToolContext<M>(messages: M[], maxBytes: number): M[] | null {
  if (jsonBytes(messages) <= maxBytes) return messages;
  let copy: M[];
  try {
    copy = JSON.parse(JSON.stringify(messages)) as M[];
  } catch {
    return null;
  }
  for (const message of copy as unknown[]) {
    const parts = (message as { parts?: unknown[] })?.parts;
    if (!Array.isArray(parts)) continue;
    for (const raw of parts) {
      const part = raw as Record<string, unknown> | null;
      if (
        !part ||
        part.state !== "output-available" ||
        part.output === undefined ||
        part.truncatedForContext === true
      )
        continue;
      const output = part.output;
      const total = collectionTotal(output);
      part.output = {
        truncatedForContext: true,
        totalBytes: jsonBytes(output),
        ...(total !== undefined ? { totalItems: total } : {}),
        note: TRUNCATION_NOTE,
      };
      if (jsonBytes(copy) <= maxBytes) return copy;
    }
  }
  return jsonBytes(copy) <= maxBytes ? copy : null;
}

// A bounded starter surface, not CLI parity. These are existing fixed runner mappings.
const CHAT_GOOGLE_TOOLS = new Set([
  "drive_get",
  "drive_permissions",
  "drive_audit_sharing",
  "drive_audit_user",
  "docs_get",
  "docs_write",
  "docs_find_range",
  "docs_named_range_create",
  "docs_named_range_delete",
  "docs_named_range_replace",
  "docs_format",
  "docs_page_layout",
  "docs_section_columns",
  "docs_insert",
  "docs_delete",
  "docs_clear",
  "docs_find_replace",
  "sheets_metadata",
  "sheets_read_range",
  "sheets_update_range",
  "sheets_append_range",
  "calendar_events",
  "calendar_event_get",
  "calendar_event_create",
  "calendar_event_update",
  "analytics_accounts",
  "analytics_properties_list",
  "analytics_properties_get",
  "analytics_properties_create",
  "analytics_report",
  "analytics_realtime",
  "analytics_datastreams_list",
  "analytics_datastreams_create",
  "analytics_metadata_get",
  "analytics_retention_get",
  "analytics_retention_update",
  "searchconsole_sites_list",
  "searchconsole_sites_add",
  "searchconsole_verification_token",
  "searchconsole_verification_verify",
  "searchconsole_sitemaps_list",
  "searchconsole_sitemaps_submit",
  "searchconsole_query",
  "searchconsole_inspect",
  "bigquery_datasets_list",
  "bigquery_tables_list",
  "bigquery_table_get",
  "bigquery_table_rows",
  "tagmanager_containers_list",
  "tagmanager_workspaces_list",
  "tagmanager_tags_list",
  "tagmanager_tags_get",
  "slides_list_slides",
  "slides_update_notes",
  "slides_new_slide",
  "slides_duplicate_slide",
  "slides_move_slide",
  "slides_delete_slide",
  "tasks_lists",
  "tasks_list",
  "tasks_get",
  "tasks_add",
  "tasks_update",
  "tasks_done",
  "tasks_delete",
  "tasks_lists_create",
  "tasks_lists_get",
  "tasks_lists_rename",
  "tasks_lists_delete",
  "tasks_move",
  "contacts_list",
  "contacts_search",
  "contacts_get",
  "contacts_create",
  "contacts_update",
  "drivelabels_list",
  "drivelabels_get",
  "groups_list",
  "groups_members",
  "meet_space_get",
  "meet_space_create",
  "adsense_accounts_list",
  "adsense_accounts_get",
  "sites_get",
  "sites_url",
  "forms_get",
  "forms_responses_list",
  "appscript_get",
  "appscript_content",
  "appscript_create",
  "appscript_bound_create",
  "appscript_push",
  "appscript_versions",
  "appscript_version_create",
  "appscript_deployments",
  "appscript_deployment_create",
  "appscript_deployment_delete",
  "appscript_deployment_update",
  "appscript_run",
  "chat_spaces_list",
  "chat_messages_send",
  "classroom_courses_list",
  "classroom_courses_get",
  "youtube_playlists_list",
  "youtube_playlists_create",
  "people_me",
  "photos_list",
  "photos_get",
  "photos_search",
]);
const PREFIX = "google-approval:";
const TTL = 10 * 60_000;
interface Approval {
  name: string;
  input: string;
  tenantId: string;
  userId: string;
  expiresAt: number;
  state: "pending" | "approved" | "denied" | "consumed" | "expired";
}
// Object-key order is not authority; all other input differences invalidate approval.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object")
    return (
      "{" +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => JSON.stringify(key) + ":" + canonical(item))
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}

export type ApprovalDecision = "ok" | "expired" | "not_found" | "forbidden" | "replayed";

/** Durable, one-use approval independently gates writes even if browser history is forged. */
export class GoogleApprovals {
  constructor(private storage: DurableObjectStorage) {}
  async request(
    id: string,
    name: string,
    input: unknown,
    session: AuthSession,
  ): Promise<"user-approval" | "approved" | "denied"> {
    if (!id || id.length > 256) throw new Error("Invalid tool call.");
    const entries = await this.storage.list<Approval>({ prefix: PREFIX });
    // Retain compact tombstones: an old call ID must never acquire a fresh approval.
    for (const [key, value] of entries) {
      if (value.expiresAt <= Date.now() && value.state !== "expired")
        await this.storage.put(key, { ...value, name: "", input: "", state: "expired" });
    }
    const active = [...entries.values()].filter((value) => value.expiresAt > Date.now()).length;
    if (active >= 100 && !entries.has(PREFIX + id)) throw new Error("Too many pending actions.");
    return this.storage.transaction(async (tx) => {
      const existing = await tx.get<Approval>(PREFIX + id);
      if (existing) {
        if (existing.expiresAt <= Date.now() || existing.state === "expired") return "denied";
        if (
          existing.name !== name ||
          existing.input !== canonical(input) ||
          existing.userId !== session.userId ||
          existing.tenantId !== session.tenant.id
        )
          throw new Error("Tool call arguments changed.");
        return existing.state === "pending"
          ? "user-approval"
          : existing.state === "approved"
            ? "approved"
            : "denied";
      }
      await tx.put<Approval>(PREFIX + id, {
        name,
        input: canonical(input),
        tenantId: session.tenant.id,
        userId: session.userId,
        expiresAt: Date.now() + TTL,
        state: "pending",
      });
      return "user-approval";
    });
  }
  async respond(id: string, approved: boolean, session: AuthSession): Promise<boolean> {
    return (await this.decide(id, approved, session)) === "ok";
  }
  async decide(id: string, approved: boolean, session: AuthSession): Promise<ApprovalDecision> {
    return this.storage.transaction(async (tx) => {
      const record = await tx.get<Approval>(PREFIX + id);
      if (!record) {
        chatLog("chat.approval", { state: "not_found" });
        return "not_found";
      }
      if (record.userId !== session.userId || record.tenantId !== session.tenant.id) {
        chatLog("chat.approval", { state: "forbidden" });
        return "forbidden";
      }
      // Expiry is a normal user-visible outcome: deny and let the turn continue.
      if (record.expiresAt <= Date.now() || record.state === "expired") {
        if (record.state !== "expired")
          await tx.put(PREFIX + id, { ...record, name: "", input: "", state: "expired" });
        chatLog("chat.approval", { state: "expired", tool: record.name });
        return "expired";
      }
      // A connection can disappear between durable decision and native apply.
      // Repeat delivery of the same decision is safe; reversal/re-execution is not.
      if (record.state === (approved ? "approved" : "denied")) {
        chatLog("chat.approval", { state: "decided", tool: record.name });
        return "ok";
      }
      if (record.state !== "pending") {
        chatLog("chat.approval", { state: "replayed", tool: record.name });
        return "replayed";
      }
      await tx.put(PREFIX + id, { ...record, state: approved ? "approved" : "denied" });
      chatLog("chat.approval", { state: approved ? "decided" : "denied", tool: record.name });
      return "ok";
    });
  }
  async consume(id: string, name: string, input: unknown, session: AuthSession): Promise<boolean> {
    return this.storage.transaction(async (tx) => {
      const record = await tx.get<Approval>(PREFIX + id);
      if (
        !record ||
        record.state !== "approved" ||
        record.expiresAt <= Date.now() ||
        record.userId !== session.userId ||
        record.tenantId !== session.tenant.id ||
        record.name !== name ||
        record.input !== canonical(input)
      )
        return false;
      // Mark before dispatch. An interrupted/unknown write is never blindly retried.
      await tx.put(PREFIX + id, { ...record, state: "consumed" });
      return true;
    });
  }
}

export async function googleTools(
  env: McpEnv,
  repo: HostedRepository,
  session: AuthSession,
  approvals: GoogleApprovals,
  authorize: () => Promise<void>,
): Promise<ToolSet> {
  let turnToolBytes = MAX_TURN_TOOL_RESULT_BYTES;
  const capped = (name: string, value: unknown) => {
    const result = capToolResult(
      name,
      value,
      Math.max(512, Math.min(MAX_TOOL_RESULT_BYTES, turnToolBytes)),
    );
    turnToolBytes = Math.max(0, turnToolBytes - result.bytes);
    return result.value;
  };
  const available = (await policyTools(repo, session.tenant)).filter((t) =>
    CHAT_GOOGLE_TOOLS.has(t.name),
  );
  const tools: ToolSet = {
    google_access: tool({
      description:
        "List this user's enabled Google accounts, tools and selected resource IDs. Use before choosing a Google account/resource. Does not grant access.",
      inputSchema: jsonSchema<Record<string, unknown>>({
        type: "object",
        properties: {},
        additionalProperties: false,
      }),
      execute: async () => {
        await authorize();
        const current = (await policyTools(repo, session.tenant)).filter((t) =>
          CHAT_GOOGLE_TOOLS.has(t.name),
        );
        const accounts = [];
        for (const connection of await repo.listConnections(session.tenant.id)) {
          if (connection.status !== "active") continue;
          const names = current
            .filter((t) => {
              const properties = t.inputSchema.properties as Record<string, { enum?: string[] }>;
              return properties.connectionId?.enum?.includes(connection.id);
            })
            .map((t) => t.name);
          if (!names.length) continue;
          const resources = (await repo.listResourceGrants(session.tenant.id, connection.id))
            .filter(
              (g) => g.enabled && names.some((name) => executableTool(name)?.service === g.service),
            )
            .map((g) => ({
              service: g.service,
              type: g.resourceType,
              id: g.resourceId,
              name: g.displayName,
            }));
          accounts.push({
            connectionId: connection.id,
            email: connection.email,
            tools: names,
            resources,
          });
        }
        return capped("google_access", {
          accounts,
          note: "Only enabled tools/resources may be used. Writes require approval of exact arguments. Manage access in Google settings.",
        });
      },
    }),
  };
  for (const definition of available) {
    const write = executableTool(definition.name)!.write;
    tools[definition.name] = tool({
      description: definition.description,
      inputSchema: jsonSchema<Record<string, unknown>>({
        ...definition.inputSchema,
        required: [
          ...new Set([...((definition.inputSchema.required as string[]) ?? []), "connectionId"]),
        ],
      }),
      execute: async (input, options) => {
        await authorize();
        if (options.abortSignal?.aborted) throw new Error("Action cancelled.");
        if (
          write &&
          !(await approvals.consume(options.toolCallId, definition.name, input, session))
        )
          throw new Error(
            "A fresh approval of these exact arguments is required; nothing was executed.",
          );
        // This is the existing MCP execution path, including fresh grant resolution and auditing.
        const response = await handleToolCall(
          options.toolCallId,
          { name: definition.name, arguments: input },
          env,
          repo,
          session,
        );
        const body = response.body as { result?: unknown; error?: unknown };
        return capped(
          definition.name,
          body.result ?? {
            isError: true,
            message: "Google action unavailable or denied. Check Google settings before retrying.",
          },
        );
      },
    });
  }
  return tools;
}
