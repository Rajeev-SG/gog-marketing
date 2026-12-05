import { useEffect } from "react";
import { SETTINGS_SECTIONS, type SettingsSection } from "../chat/ui-actions.js";
import { focusTarget, type SettingsFocus } from "./focus.js";

/** Browser side of the validated chat deep link (#155). */

interface WorkspaceConfig {
  focus?: Partial<SettingsFocus> | null;
  returnHref?: unknown;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** The validated focus for this page load, or null. Read from the server config. */
export function readSettingsFocus(): SettingsFocus | null {
  try {
    const raw = document.getElementById("gog-config")?.textContent ?? "{}";
    const config = JSON.parse(raw) as WorkspaceConfig;
    const focus = config.focus;
    if (!focus || typeof focus !== "object") return null;
    const section = focus.section;
    if (typeof section !== "string" || !SETTINGS_SECTIONS.includes(section as SettingsSection))
      return null;
    return {
      section: section as SettingsSection,
      account: text(focus.account),
      service: text(focus.service),
      resource: text(focus.resource),
      tool: text(focus.tool),
      reason: text(focus.reason),
      fromChat: focus.fromChat === true && Boolean(focus.thread),
      thread: text(focus.thread),
      returnHref:
        typeof config.returnHref === "string" && config.returnHref.startsWith("/chat?")
          ? config.returnHref
          : null,
    };
  } catch {
    return null;
  }
}

let cached: SettingsFocus | null | undefined;

/** Same object for the whole page load; no re-parse per render. */
export function settingsFocus(): SettingsFocus | null {
  if (cached === undefined) cached = readSettingsFocus();
  return cached;
}

/** Highlight the exact account, asset or tool once its page content has loaded. */
export function useFocusHighlight(ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    const focus = settingsFocus();
    const target = focus && focusTarget(focus);
    if (!target) return;
    const node = Array.from(document.querySelectorAll("[" + target.attribute + "]")).find(
      (candidate) => candidate.getAttribute(target.attribute) === target.value,
    );
    if (!node) return;
    node.classList.add("is-focus");
    node.setAttribute("tabindex", "-1");
    node.scrollIntoView({ block: "center" });
    try {
      (node as HTMLElement).focus({ preventScroll: true });
    } catch {
      (node as HTMLElement).focus();
    }
  }, [ready]);
}
