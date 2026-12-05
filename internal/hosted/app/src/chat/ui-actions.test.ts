import { describe, expect, it } from "vitest";
import {
  accessQueryFromInput,
  accessQueryParams,
  parseAccessDiagnosis,
  parseSettingsAction,
  settingsActionHref,
  type AccessDiagnosis,
  type SettingsAction,
} from "./ui-actions.js";

export const READY_DIAGNOSIS: AccessDiagnosis = {
  version: 1,
  status: "ready",
  reason: "ready",
  service: "analytics",
  account: { id: "conn-1", email: "a@example.com" },
  resource: { id: "properties/1", type: "property", name: "Main" },
  tool: "",
  summary: "Access is ready for a@example.com.",
  detail: "The account and selected asset are enabled.",
  action: null,
  choices: [],
  nextRead: {
    tool: "analytics_properties_get",
    connectionId: "conn-1",
    arguments: { property: "properties/1" },
  },
};

export const ACTION: SettingsAction = {
  kind: "settings",
  section: "tools",
  account: "conn-1",
  service: "analytics",
  resource: "",
  tool: "analytics_report",
  reason: "tool_disabled",
  label: "Enable analytics_report",
};

describe("settings action contract (#155)", () => {
  it("builds only a same-origin product path with the allowlisted anchor", () => {
    const href = settingsActionHref(ACTION);
    expect(href.startsWith("/?section=tools")).toBe(true);
    expect(href).toContain("account=conn-1");
    expect(href).toContain("tool=analytics_report");
    expect(href.endsWith("#tool-workspace")).toBe(true);
    expect(href).not.toContain("http");
  });

  it("rejects an absolute or injected account reference", () => {
    for (const account of ["https://evil.example", "//evil.example", "a b", 'a">']) {
      expect(parseSettingsAction({ ...ACTION, account })).toBeNull();
    }
  });

  it("rejects unknown sections, kinds and missing labels", () => {
    expect(parseSettingsAction({ ...ACTION, section: "billing" })).toBeNull();
    expect(
      parseSettingsAction({ ...ACTION, kind: "url", href: "https://evil.example" }),
    ).toBeNull();
    expect(parseSettingsAction({ ...ACTION, label: "" })).toBeNull();
    expect(parseSettingsAction(null)).toBeNull();
  });

  it("accepts a valid action", () => {
    expect(parseSettingsAction(ACTION)).toEqual(ACTION);
  });
});

describe("diagnosis payload validation (#155)", () => {
  it("accepts a ready diagnosis with one bounded read", () => {
    expect(parseAccessDiagnosis(READY_DIAGNOSIS)).toEqual(READY_DIAGNOSIS);
  });

  it("rejects forged versions, reasons, accounts and resources", () => {
    expect(parseAccessDiagnosis({ ...READY_DIAGNOSIS, version: 2 })).toBeNull();
    expect(parseAccessDiagnosis({ ...READY_DIAGNOSIS, reason: "magic" })).toBeNull();
    expect(
      parseAccessDiagnosis({
        ...READY_DIAGNOSIS,
        account: { id: "<script>", email: "x@example.com" },
      }),
    ).toBeNull();
    expect(
      parseAccessDiagnosis({
        ...READY_DIAGNOSIS,
        resource: { id: 'properties/"1', type: "property", name: "x" },
      }),
    ).toBeNull();
  });

  it("drops a forged action rather than rendering it", () => {
    const withAction = {
      ...READY_DIAGNOSIS,
      action: { ...ACTION, account: "javascript:alert(1)" },
    };
    expect(parseAccessDiagnosis(withAction)).toBeNull();
  });

  it("bounds choices to ten", () => {
    const choices = Array.from({ length: 25 }, (_, index) => ({
      id: "conn-" + index,
      email: `user${index}@example.com`,
      label: "user" + index,
    }));
    const parsed = parseAccessDiagnosis({
      ...READY_DIAGNOSIS,
      reason: "ambiguous_account",
      choices,
    });
    expect(parsed?.choices).toHaveLength(10);
  });

  it("accepts one property/site choice per asset id and rejects injected ids", () => {
    const choices = [
      { id: "properties/514235667", email: "", label: "Singulyr EU", service: "analytics" },
      { id: "sc-domain:singulyr.com", email: "", label: "singulyr.com" },
    ];
    const parsed = parseAccessDiagnosis({
      ...READY_DIAGNOSIS,
      status: "action_needed",
      reason: "ambiguous_asset",
      resource: null,
      choices,
    });
    expect(parsed?.choices).toEqual(choices);
    for (const id of ['properties/"1', "properties/1<script>", "x".repeat(2049)]) {
      expect(
        parseAccessDiagnosis({
          ...READY_DIAGNOSIS,
          reason: "ambiguous_asset",
          choices: [{ id, email: "", label: "x" }],
        })?.choices,
      ).toEqual([]);
    }
  });
});

describe("external query validation (#155)", () => {
  it("accepts only the four opaque reference fields", () => {
    expect(accessQueryFromInput(undefined)).toEqual({
      service: "",
      account: "",
      resource: "",
      tool: "",
    });
    expect(
      accessQueryFromInput({
        service: "analytics",
        account: "a@example.com",
        resource: "",
        tool: "",
      }),
    ).toEqual({ service: "analytics", account: "a@example.com", resource: "", tool: "" });
    expect(accessQueryFromInput({ href: "https://evil.example" })).toBeNull();
    expect(accessQueryFromInput({ service: "analytics", url: "https://evil.example" })).toBeNull();
    expect(accessQueryFromInput({ account: "a@example.com\nX: y" })).toBeNull();
    expect(accessQueryFromInput({ service: "analytics;rm -rf" })).toBeNull();
    expect(accessQueryFromInput("account=conn-1")).toBeNull();
  });

  it("serializes only populated fields", () => {
    expect(accessQueryParams({ service: "analytics", account: "", resource: "", tool: "" })).toBe(
      "?service=analytics",
    );
    expect(accessQueryParams({ service: "", account: "", resource: "", tool: "" })).toBe("");
  });
});
