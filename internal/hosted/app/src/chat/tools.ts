/** In-process MCP bridge: the same catalogue, grants, quota, audit and runner as /mcp.
 * No OAuth client, self-issued bearer token, or browser-supplied tenant authority.
 */
import { jsonSchema, tool, type ToolSet } from "ai";
import type { AuthSession } from "../auth.js";
import { handleToolCall, policyTools, type McpEnv } from "../mcp.js";
import { executableTool } from "../tool-permissions.js";
import { HostedRepository } from "../../../state/src/repository.js";
import { diagnoseAccess } from "./access-diagnosis.js";
import { accessQueryFromInput } from "./ui-actions.js";
import { chatLog } from "./chat-log.js";

const ENCODER = new TextEncoder();
/** Long tool output is capped for the model and the saved transcript. */
export const MAX_TOOL_RESULT_BYTES = 16_000;
export const MAX_TURN_TOOL_RESULT_BYTES = 40_000;
const TRUNCATION_NOTE =
  "Result exceeded the chat size limit. Totals are complete; request a narrower range, fewer columns or the next page to retrieve the rest.";
const PAGING_KEYS = ["nextPageToken", "next_page_token", "pageToken"];

function jsonBytes(value: unknown): number {
  try {
    return ENCODER.encode(JSON.stringify(value)).byteLength;
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

/**
 * The MCP bridge wraps tool output as {content:[{type:"text",text:<JSON>}],
 * structuredContent}. Cap the structured value itself so rows, totals and the
 * paging cursor survive; never keep the original unbounded text alongside it.
 */
export function mcpToolValue(result: unknown): unknown {
  if (result === null || typeof result !== "object" || Array.isArray(result)) return result;
  const record = result as Record<string, unknown>;
  if (record.structuredContent !== undefined && record.structuredContent !== null)
    return record.structuredContent;
  if (Array.isArray(record.content)) {
    const text = record.content
      .map((part) =>
        part !== null && typeof part === "object"
          ? (part as Record<string, unknown>).text
          : undefined,
      )
      .find((value): value is string => typeof value === "string");
    if (typeof text === "string") {
      try {
        return JSON.parse(text) as unknown;
      } catch {
        return text;
      }
    }
  }
  return result;
}

/** The primary array in a tool value, plus the key that holds it. */
function collectionInfo(value: unknown): { key?: string; items: unknown[] } | undefined {
  if (Array.isArray(value)) return { items: value };
  if (value !== null && typeof value === "object")
    for (const key of ["rows", "items", "values", "results", "files", "messages"])
      if (Array.isArray((value as Record<string, unknown>)[key]))
        return { key, items: (value as Record<string, unknown>)[key] as unknown[] };
  return undefined;
}

function sampleItems(items: unknown[], maxBytes: number): unknown[] {
  const sample: unknown[] = [];
  for (const item of items.slice(0, 20)) {
    const next = [...sample, item];
    if (jsonBytes(next) > maxBytes) break;
    sample.push(item);
  }
  return sample;
}

/** Rebuild the MCP envelope from the bounded value; never keep the original text. */
export function rebuildMcpResult(original: unknown, bounded: unknown): unknown {
  if (
    original === null ||
    typeof original !== "object" ||
    Array.isArray(original) ||
    (!("structuredContent" in (original as Record<string, unknown>)) &&
      !Array.isArray((original as Record<string, unknown>).content))
  )
    return bounded;
  return {
    content: [{ type: "text", text: JSON.stringify(bounded) }],
    ...(bounded !== null && typeof bounded === "object" && !Array.isArray(bounded)
      ? { structuredContent: bounded }
      : {}),
  };
}

/**
 * Keep a bounded, honest preview: complete totals plus as many leading items or
 * keys as fit, so the model can narrow or page the same tool instead of losing
 * the thread to an oversized transcript.
 */
export function capToolResult(
  toolName: string,
  rawValue: unknown,
  budgetBytes = MAX_TOOL_RESULT_BYTES,
): { value: unknown; bytes: number } {
  const value = mcpToolValue(rawValue);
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
    const cursor = entries.find(([key]) => PAGING_KEYS.includes(key));
    const totals = {
      totalKeys: entries.length,
      ...(collectionInfo(value) === undefined
        ? {}
        : { totalItems: collectionInfo(value)!.items.length }),
    };
    const build = (preview: Record<string, unknown>, omitted: number) => {
      const merged = { ...preview, ...(cursor ? { [cursor[0]]: cursor[1] } : {}) };
      return finish({
        ...totals,
        returnedKeys: Object.keys(merged).length,
        ...(omitted ? { omittedKeys: omitted } : {}),
        preview: merged,
      });
    };
    let preview: Record<string, unknown> = {};
    let omitted = 0;
    for (const [key, item] of entries) {
      if (cursor && key === cursor[0]) continue;
      const direct = { ...preview, [key]: item };
      if (build(direct, omitted).bytes <= budgetBytes) {
        preview = direct;
        continue;
      }
      const collection = collectionInfo(item);
      if (collection?.items.length) {
        let low = 1;
        let high = collection.items.length;
        let best = 0;
        let bestValue: unknown;
        while (low <= high) {
          const middle = Math.floor((low + high) / 2);
          const wrapped =
            collection.key === undefined
              ? {
                  truncatedForTool: true,
                  totalItems: collection.items.length,
                  items: collection.items.slice(0, middle),
                  nextOffset: middle,
                }
              : {
                  ...(item as Record<string, unknown>),
                  [collection.key]: {
                    truncatedForTool: true,
                    totalItems: collection.items.length,
                    items: collection.items.slice(0, middle),
                    nextOffset: middle,
                  },
                };
          if (build({ ...preview, [key]: wrapped }, omitted).bytes <= budgetBytes) {
            best = middle;
            bestValue = wrapped;
            low = middle + 1;
          } else high = middle - 1;
        }
        if (best > 0) {
          preview = { ...preview, [key]: bestValue };
          continue;
        }
      }
      omitted++;
    }
    return build(preview, omitted);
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
 * Bound the model context without rewriting saved history: older tool outputs
 * become totals/sample summaries until the payload fits. User text is untouched.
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
      const normalized = mcpToolValue(output);
      const collection = collectionInfo(normalized);
      const sample = collection ? sampleItems(collection.items, 600) : [];
      const cursor =
        normalized !== null && typeof normalized === "object" && !Array.isArray(normalized)
          ? PAGING_KEYS.map(
              (key) => [key, (normalized as Record<string, unknown>)[key]] as const,
            ).find(([, value]) => value !== undefined)
          : undefined;
      part.output = {
        truncatedForContext: true,
        totalBytes: jsonBytes(output),
        ...(collection
          ? {
              totalItems: collection.items.length,
              sample,
              nextOffset: sample.length,
            }
          : {}),
        ...(cursor ? { [cursor[0]]: cursor[1] } : {}),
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
  "analytics_pivot",
  "analytics_batch",
  "analytics_batch_pivot",
  "analytics_funnel",
  "analytics_compatibility",
  "analytics_properties_update",
  "analytics_audiences_get",
  "analytics_audiences_list",
  "analytics_audiences_create",
  "analytics_audiences_update",
  "analytics_audiences_archive",
  "analytics_channel-groups_get",
  "analytics_channel-groups_list",
  "analytics_bigquery-links_get",
  "analytics_bigquery-links_list",
  "analytics_event-rules_get",
  "analytics_event-rules_list",
  "analytics_realtime",
  "analytics_datastreams_list",
  "analytics_datastreams_create",
  "analytics_metadata_get",
  "analytics_retention_get",
  "analytics_retention_update",
  "searchconsole_sites_list",
  "searchconsole_sites_add",
  "searchconsole_sites_remove",
  "searchconsole_sites_get",
  "searchconsole_sitemaps_get",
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

/** Optional operator shortening of the approval window; never longer than 10 minutes. */
export function approvalTtlMs(env: { CHAT_APPROVAL_TTL_SECONDS?: string }): number {
  const raw = (env.CHAT_APPROVAL_TTL_SECONDS ?? "").trim();
  if (!/^\d{1,3}$/.test(raw)) return TTL;
  const seconds = Number(raw);
  return seconds >= 1 && seconds <= 600 ? seconds * 1000 : TTL;
}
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
  constructor(
    private storage: DurableObjectStorage,
    private ttlMs: number = TTL,
  ) {}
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
        expiresAt: Date.now() + this.ttlMs,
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
        "List this user's enabled Google accounts, tools and selected resource IDs. Use before choosing a Google account/resource. It lists only enabled IDs: a named property or site that is missing here may still be discovered, so call google_access_diagnose with that name before saying it is unavailable. Does not grant access.",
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
  // Read-only diagnosis: explains missing access and returns one validated
  // settings action. It never changes grants and is not a write/approval tool.
  tools.google_access_diagnose = tool({
    description:
      "Explain why a Google account, service, property/site or tool is unavailable, from the user's current saved access. Read-only. Returns a reason, one validated in-app Settings action, and (when ready) one bounded read to offer. Pass the service and, when the user named one, the property/site by display name or bare GA4 property number; an exact id is not required. Call this before guessing about missing access, including with only a service.",
    inputSchema: jsonSchema<Record<string, unknown>>({
      type: "object",
      properties: {
        service: {
          type: "string",
          description: "Google service key, e.g. analytics or searchconsole.",
        },
        account: { type: "string", description: "Connected Google account email or ID." },
        resource: {
          type: "string",
          description:
            "Property, site or other discovered asset ID, or the name the user said (for example 'Singulyr property' or a bare GA4 property number).",
        },
        tool: { type: "string", description: "Exact Google tool name." },
      },
      additionalProperties: false,
    }),
    execute: async (input) => {
      await authorize();
      const query = accessQueryFromInput(input ?? {});
      if (!query)
        return {
          isError: true,
          message: "That Google access reference is not valid. Nothing was changed.",
        };
      return diagnoseAccess(repo, session.tenant.id, query);
    },
  });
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
        const raw =
          body.result === undefined
            ? {
                isError: true,
                message:
                  "Google action unavailable or denied. Check Google settings before retrying.",
              }
            : body.result;
        return rebuildMcpResult(raw, capped(definition.name, raw));
      },
    });
  }
  return tools;
}
