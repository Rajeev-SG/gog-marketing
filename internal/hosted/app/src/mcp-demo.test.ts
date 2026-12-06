import { describe, expect, it } from "vitest";
import { analyticsDemoReportBlocked } from "./mcp.js";

describe("analytics demo report guard", () => {
  it("blocks Data API reports for Google's public demo properties", () => {
    expect(analyticsDemoReportBlocked("analytics_report", "properties/153293282")).toBe(true);
    expect(analyticsDemoReportBlocked("analytics_report", "properties/213025502")).toBe(true);
    expect(analyticsDemoReportBlocked("analytics_pivot", "properties/153293282")).toBe(true);
  });

  it("allows metadata and property reads that Google still serves", () => {
    expect(analyticsDemoReportBlocked("analytics_metadata_get", "properties/153293282")).toBe(
      false,
    );
    expect(analyticsDemoReportBlocked("analytics_properties_get", "properties/153293282")).toBe(
      false,
    );
  });

  it("does not block owned properties or non-report tools", () => {
    expect(analyticsDemoReportBlocked("analytics_report", "properties/498363924")).toBe(false);
    expect(analyticsDemoReportBlocked("analytics_retention_get", "properties/153293282")).toBe(
      false,
    );
  });
});
