import type { SettingsSection } from "../chat/ui-actions.js";

/**
 * Settings focus from chat (#155), applied to the React workspace.
 *
 * These are the pure mappings: the server validates the deep link
 * (`settings-deep-link.ts`), injects the bounded fields, and the browser only
 * maps them to a React page and a stable selector. Dom/React helpers live in
 * `focus-dom.ts` so this module stays testable in Node.
 */
export type FocusFields = {
  section: SettingsSection;
  account: string;
  service: string;
  resource: string;
  tool: string;
  reason: string;
  fromChat: boolean;
  thread: string;
};

export type SettingsFocus = FocusFields & { returnHref: string | null };

/** One plain-language line per reason; unknown reasons get the neutral line. */
const FOCUS_REASONS: Readonly<Record<string, string>> = {
  ready: "Access is ready. Return to chat to run the read.",
  not_connected:
    "Connect the Google account you want to use. Nothing is granted until Google consent.",
  ambiguous_account: "More than one account matches. Choose the one account this is about.",
  account_needs_reconnect:
    "Reconnect this account before its data can be used. Saved selections are kept.",
  account_access_paused:
    "This account’s Google access is paused. Review it here; saved selections are kept.",
  missing_service_scope:
    "This service isn’t shared for the account. Add it here to start Google consent for it.",
  no_assets:
    "Google returned no assets for this account. That is an empty result, not an expired connection.",
  discovery_unavailable:
    "The account is connected, but its assets couldn’t be checked. Existing grants are unchanged.",
  discovery_failed: "The asset check failed. Existing grants are unchanged.",
  provider_failure: "Google couldn’t be reached at the last check. Existing grants are unchanged.",
  asset_disabled: "This asset is discovered but not enabled. Turn it on here.",
  tool_disabled: "This tool isn’t enabled for the account. Enable exactly this tool here.",
  tool_unavailable: "This tool needs a service the account doesn’t share yet.",
  unknown_reference: "That reference isn’t available in this workspace. Nothing was changed.",
};

const NEUTRAL_FOCUS =
  "Review the highlighted account and permission. Nothing is changed until you choose it.";

const NUL = "\u0000";

/** The workspace page that shows this focus, keeping the refs for reloads and Back. */
export function focusHref(focus: FocusFields): string {
  const params = new URLSearchParams({ section: focus.section });
  if (focus.account) params.set("account", focus.account);
  if (focus.service) params.set("service", focus.service);
  if (focus.resource) params.set("resource", focus.resource);
  if (focus.tool) params.set("tool", focus.tool);
  if (focus.reason) params.set("reason", focus.reason);
  if (focus.fromChat && focus.thread) {
    params.set("from", "chat");
    params.set("thread", focus.thread);
  }
  switch (focus.section) {
    case "connect":
      if (focus.account) params.set("update", focus.account);
      return "/settings/accounts?" + params.toString() + "#connect";
    case "accounts":
      return "/settings/accounts?" + params.toString();
    case "assets":
      return "/settings/data?" + params.toString() + "#assets";
    case "tools":
      return "/settings/tools?" + params.toString();
    case "settings":
      return "/settings/connect-ai?" + params.toString();
  }
}

/** The stable selector (`data-settings-*`) and value for the exact target. */
export function focusTarget(focus: FocusFields): { attribute: string; value: string } | null {
  if (focus.tool) return { attribute: "data-settings-tool", value: focus.tool };
  if (focus.resource)
    return { attribute: "data-settings-resource", value: focus.service + NUL + focus.resource };
  // A service-only tool denial lands on that service's group in AI tools.
  if (focus.section === "tools" && focus.service)
    return { attribute: "data-settings-service", value: focus.service };
  if (focus.account) return { attribute: "data-settings-account", value: focus.account };
  return null;
}

export function focusSummary(focus: { reason: string }, accountEmail = ""): string {
  const reason = FOCUS_REASONS[focus.reason] ?? NEUTRAL_FOCUS;
  return (accountEmail ? accountEmail + " — " : "") + reason;
}
