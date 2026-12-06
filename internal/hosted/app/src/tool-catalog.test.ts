import { describe, expect, it } from "vitest";
import catalog from "./tool-catalog.generated.json";

describe("MCP tool annotations", () => {
  it("never weakens a runner-destructive tool's hint", () => {
    for (const entry of catalog) {
      if (entry.write) expect(entry.tool.annotations.readOnlyHint).toBe(false);
      // Hints are advisory. The shared runner binding decides destructive
      // permission; the hint must never contradict it.
      if (entry.destructive) expect(entry.tool.annotations.destructiveHint).toBe(true);
    }
  });

  it("covers sharing, script execution and argument-dependent replacement", () => {
    for (const name of [
      "drive_share",
      "drive_unshare",
      "appscript_run",
      "appscript_push",
      "drive_bulk_update_role",
      "analytics_retention_update",
      "tagmanager_versions_publish",
      "slides_delete_slide",
      "slides_update_notes",
      "docs_write",
      "slides_replace_text",
      "forms_publish",
      "sheets_update_note",
      "docs_cell_update",
      "docs_named_range_replace",
      "docs_find_replace",
      "slides_insert_text",
      "analytics_properties_update",
    ]) {
      const entry = catalog.find((candidate) => candidate.name === name);
      expect(entry, name).toBeDefined();
      expect(entry!.destructive, name).toBe(true);
      expect(entry!.tool.annotations.destructiveHint, name).toBe(true);
    }
  });

  it("keeps additive writes non-destructive", () => {
    for (const name of ["tasks_add", "calendar_event_create", "sheets_append_range"]) {
      const entry = catalog.find((candidate) => candidate.name === name);
      if (entry) {
        expect(entry.destructive, name).toBe(false);
        expect(entry.tool.annotations.destructiveHint, name).toBe(false);
      }
    }
  });
});
