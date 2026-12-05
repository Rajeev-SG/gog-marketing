import { describe, expect, it } from "vitest";
import catalog from "./tool-catalog.generated.json";

describe("MCP tool annotations", () => {
  it("marks only delete, replace and publish operations destructive", () => {
    const destructive =
      /(_delete|_replace|_publish|_trash|_clear|_remove_public|_revoke|_purge|_overwrite)/;
    for (const entry of catalog) {
      const annotations = entry.tool.annotations;
      if (entry.write) expect(annotations.readOnlyHint).toBe(false);
      expect(annotations.destructiveHint).toBe(entry.write && destructive.test(entry.name));
    }
  });

  it("keeps additive writes non-destructive", () => {
    for (const name of ["docs_write", "tasks_add", "sheets_append_rows", "calendar_event_create"]) {
      const entry = catalog.find((candidate) => candidate.name === name);
      if (entry) expect(entry.tool.annotations.destructiveHint).toBe(false);
    }
  });
});
