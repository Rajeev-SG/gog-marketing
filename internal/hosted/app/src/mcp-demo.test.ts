import { describe, expect, it } from "vitest";
import { analyticsDemoReportBlocked } from "./mcp.js";

describe("analytics demo report guard", () => {
  it("blocks Data API reports for Google's public demo properties", () => {
    expect(
      analyticsDemoReportBlocked("analytics_report", { property: "properties/153293282" }),
    ).toBe(true);
    expect(analyticsDemoReportBlocked("analytics_report", { property: "213025502" })).toBe(true);
    expect(
      analyticsDemoReportBlocked("analytics_pivot", { property: "properties/153293282" }),
    ).toBe(true);
  });

  it("allows metadata and property reads that Google still serves", () => {
    expect(
      analyticsDemoReportBlocked("analytics_metadata_get", { property: "properties/153293282" }),
    ).toBe(false);
    expect(
      analyticsDemoReportBlocked("analytics_properties_get", { property: "properties/153293282" }),
    ).toBe(false);
  });

  it("does not block owned properties or non-report tools", () => {
    expect(
      analyticsDemoReportBlocked("analytics_report", { property: "properties/498363924" }),
    ).toBe(false);
    expect(
      analyticsDemoReportBlocked("analytics_retention_get", { property: "properties/153293282" }),
    ).toBe(false);
  });
});
