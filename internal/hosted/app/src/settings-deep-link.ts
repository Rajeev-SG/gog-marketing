/**
 * First-party Settings deep link (#155).
 *
 * Chat actions are the only producer. Input is validated here, on the server,
 * before it reaches the inline Settings script, so the browser never interprets
 * an unvalidated section, account, resource, tool or return target.
 */
import {
  ACCESS_REASONS,
  SETTINGS_SECTIONS,
  isSafeAccountReference,
  isSafeResourceReference,
  isSafeServiceReference,
  isSafeToolReference,
  type AccessReason,
  type SettingsSection,
} from "./chat/ui-actions.js";
import { validThreadId } from "./chat/threads.js";

export interface SettingsFocus {
  section: SettingsSection;
  account: string;
  service: string;
  resource: string;
  tool: string;
  reason: AccessReason | "";
  /** True only for a chat-originated action with a valid owner thread. */
  fromChat: boolean;
  thread: string;
}

function bounded(value: string | null, max: number): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return "";
  return trimmed.length <= max ? trimmed : null;
}

export function parseSettingsFocus(search: URLSearchParams): SettingsFocus | null {
  const section = search.get("section");
  if (!section || !SETTINGS_SECTIONS.includes(section as SettingsSection)) return null;
  const reason = search.get("reason") ?? "";
  if (reason && !ACCESS_REASONS.includes(reason as AccessReason)) return null;
  const account = bounded(search.get("account"), 64);
  const service = bounded(search.get("service"), 32);
  const resource = bounded(search.get("resource"), 2048);
  const tool = bounded(search.get("tool"), 64);
  const thread = bounded(search.get("thread"), 64);
  if (account === null || service === null || resource === null || tool === null || thread === null)
    return null;
  if (
    !isSafeAccountReference(account) ||
    !isSafeServiceReference(service) ||
    !isSafeResourceReference(resource) ||
    !isSafeToolReference(tool)
  )
    return null;
  const fromChat = search.get("from") === "chat" && validThreadId(thread);
  return {
    section: section as SettingsSection,
    account,
    service,
    resource,
    tool,
    reason: reason as AccessReason | "",
    fromChat,
    thread: fromChat ? thread : "",
  };
}

/** Serialize the validated focus for the inline Settings script. */
export function settingsFocusJson(focus: SettingsFocus | null): string {
  if (!focus) return "null";
  return JSON.stringify({
    section: focus.section,
    account: focus.account,
    service: focus.service,
    resource: focus.resource,
    tool: focus.tool,
    reason: focus.reason,
  }).replaceAll("<", "\\u003c");
}

export function settingsReturnHref(focus: SettingsFocus | null): string | null {
  if (!focus?.fromChat || !focus.thread) return null;
  return "/chat?thread=" + encodeURIComponent(focus.thread);
}
