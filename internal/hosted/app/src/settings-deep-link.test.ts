import { describe, expect, it } from "vitest";
import { parseSettingsFocus, settingsFocusJson, settingsReturnHref } from "./settings-deep-link.js";
import { workspaceConfig } from "./workspace-page.js";
import { focusHref, focusTarget, focusSummary } from "./workspace/focus.js";

const THREAD = "00000000-0000-4000-8000-000000000002";
const MCP = "https://workspace.example.com/mcp";
const NUL = "\u0000";

function params(entries: Record<string, string>): URLSearchParams {
  return new URLSearchParams(entries);
}

describe("settings deep link validation (#155)", () => {
  it("accepts one allowlisted section with bounded references", () => {
    const focus = parseSettingsFocus(
      params({
        section: "tools",
        account: "conn-1",
        service: "analytics",
        tool: "analytics_report",
        reason: "tool_disabled",
      }),
    );
    expect(focus).toMatchObject({
      section: "tools",
      account: "conn-1",
      service: "analytics",
      tool: "analytics_report",
      reason: "tool_disabled",
      fromChat: false,
    });
  });

  it("rejects unknown sections, reasons and injected references", () => {
    const cases: Array<Record<string, string>> = [
      { section: "billing" },
      { section: "tools", reason: "made_up" },
      { section: "accounts", account: "javascript:alert(1)" },
      { section: "accounts", account: "a/b" },
      { section: "tools", tool: "analytics report" },
      { section: "assets", resource: 'properties/"1' },
      { section: "assets", resource: "x".repeat(2049) },
    ];
    for (const entries of cases) {
      expect(parseSettingsFocus(params(entries))).toBeNull();
    }
  });

  it("keeps a chat return only for a valid owner thread", () => {
    const valid = parseSettingsFocus(params({ section: "accounts", from: "chat", thread: THREAD }));
    expect(valid?.fromChat).toBe(true);
    expect(settingsReturnHref(valid)).toBe("/chat?thread=" + THREAD);

    const external = parseSettingsFocus(
      params({ section: "accounts", from: "chat", thread: "https://evil.example" }),
    );
    expect(external?.fromChat).toBe(false);
    expect(settingsReturnHref(external)).toBeNull();
  });

  it("serializes only validated fields and escapes markup", () => {
    const focus = parseSettingsFocus(params({ section: "accounts", account: "conn-1" }));
    const json = settingsFocusJson(focus);
    expect(json).toContain('"section":"accounts"');
    expect(json).not.toContain("fromChat");
    expect(settingsFocusJson(null)).toBe("null");
  });
});

describe("workspace config injection (#155)", () => {
  it("injects only the validated focus, refs and chat return", () => {
    const focus = parseSettingsFocus(
      params({
        section: "tools",
        account: "conn-1",
        tool: "analytics_report",
        from: "chat",
        thread: THREAD,
      }),
    );
    const config = JSON.parse(workspaceConfig(MCP, focus)) as {
      mcpUrl: string;
      focus: Record<string, unknown>;
      returnHref: string;
    };
    expect(config.mcpUrl).toBe(MCP);
    expect(config.focus).toMatchObject({
      section: "tools",
      account: "conn-1",
      tool: "analytics_report",
      fromChat: true,
      thread: THREAD,
    });
    expect(config.returnHref).toBe("/chat?thread=" + THREAD);
  });

  it("keeps a plain page load unchanged (no focus keys)", () => {
    expect(JSON.parse(workspaceConfig("", null))).toEqual({ mcpUrl: "" });
  });

  it("never passes a raw query string into the page", () => {
    const focus = parseSettingsFocus(
      params({ section: "accounts", from: "chat", thread: "https://evil.example" }),
    );
    const config = workspaceConfig(MCP, focus);
    expect(config).not.toContain("evil.example");
    expect(config).not.toContain("<");
  });
});

describe("React workspace focus mapping (#155)", () => {
  it("maps every allowlisted section to its React page and keeps the refs", () => {
    const base = parseSettingsFocus(
      params({
        section: "assets",
        account: "conn-1",
        service: "analytics",
        resource: "properties/123",
        from: "chat",
        thread: THREAD,
        reason: "asset_disabled",
      }),
    )!;
    expect(focusHref(base)).toBe(
      `/settings/data?section=assets&account=conn-1&service=analytics&resource=properties%2F123&reason=asset_disabled&from=chat&thread=${THREAD}#assets`,
    );
    expect(focusHref({ ...base, section: "accounts", service: "", resource: "" })).toBe(
      `/settings/accounts?section=accounts&account=conn-1&reason=asset_disabled&from=chat&thread=${THREAD}`,
    );
    expect(focusHref({ ...base, section: "connect", service: "", resource: "" })).toBe(
      `/settings/accounts?section=connect&account=conn-1&reason=asset_disabled&from=chat&thread=${THREAD}&update=conn-1#connect`,
    );
    expect(
      focusHref({ ...base, section: "tools", service: "", resource: "", tool: "analytics_report" }),
    ).toBe(
      `/settings/tools?section=tools&account=conn-1&tool=analytics_report&reason=asset_disabled&from=chat&thread=${THREAD}`,
    );
    expect(focusHref({ ...base, section: "settings", service: "", resource: "" })).toBe(
      `/settings/connect-ai?section=settings&account=conn-1&reason=asset_disabled&from=chat&thread=${THREAD}`,
    );
  });

  it("keeps the exact resource across history replacement and reload", () => {
    const focus = parseSettingsFocus(
      params({
        section: "assets",
        account: "conn-1",
        service: "analytics",
        resource: "properties/123",
        from: "chat",
        thread: THREAD,
      }),
    )!;
    const href = focusHref(focus);
    // The browser replaces the chat URL with this href, then reloads it.
    const reloaded = parseSettingsFocus(
      new URL(href, "https://workspace.example.com").searchParams,
    );
    expect(reloaded).toMatchObject({
      section: "assets",
      account: "conn-1",
      service: "analytics",
      resource: "properties/123",
      fromChat: true,
      thread: THREAD,
    });
    expect(focusHref(reloaded!)).toBe(href);
  });

  it("targets the exact stable selector: tool, then resource, then account", () => {
    const base = parseSettingsFocus(
      params({
        section: "tools",
        account: "conn-1",
        service: "analytics",
        tool: "analytics_report",
      }),
    )!;
    expect(focusTarget(base)).toEqual({
      attribute: "data-settings-tool",
      value: "analytics_report",
    });
    expect(focusTarget({ ...base, tool: "", resource: "properties/123" })).toEqual({
      attribute: "data-settings-resource",
      value: "analytics" + NUL + "properties/123",
    });
    expect(focusTarget({ ...base, tool: "", resource: "" })).toEqual({
      attribute: "data-settings-service",
      value: "analytics",
    });
    expect(focusTarget({ ...base, section: "accounts", tool: "", resource: "" })).toEqual({
      attribute: "data-settings-account",
      value: "conn-1",
    });
    expect(focusTarget({ ...base, account: "", service: "", tool: "", resource: "" })).toBeNull();
  });

  it("uses one plain-language line per reason", () => {
    const focus = parseSettingsFocus(params({ section: "accounts", reason: "no_assets" }))!;
    expect(focusSummary(focus, "owner@example.com")).toContain("owner@example.com");
    expect(focusSummary(focus)).toContain("empty result");
    expect(focusSummary({ ...focus, reason: "not_a_reason" })).toContain("Nothing is changed");
  });
});
