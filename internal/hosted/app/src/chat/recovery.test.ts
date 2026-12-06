import { describe, expect, it } from "vitest";
import { fetchedTurnState } from "./recovery.js";

const tool = (state: string, id = "call-1") => ({
  type: "dynamic-tool",
  toolName: "google_access",
  toolCallId: id,
  state,
});

describe("fetchedTurnState", () => {
  it("offers a summary only for completed tools with no text", () => {
    expect(
      fetchedTurnState([tool("output-available"), tool("output-available", "call-2")]),
    ).toEqual({
      kind: "summarisable",
    });
  });

  it("refuses while a tool call or approval is still pending", () => {
    for (const state of ["input-available", "approval-requested", "approval-responded"]) {
      expect(fetchedTurnState([tool("output-available"), tool(state, "call-2")])).toEqual({
        kind: "pending",
      });
    }
  });

  it("refuses when the turn already produced text", () => {
    expect(fetchedTurnState([tool("output-available"), { type: "text", text: "Done." }])).toEqual({
      kind: "answered",
    });
  });

  it("has nothing to summarise without a completed tool result", () => {
    expect(fetchedTurnState([{ type: "text", text: "" }])).toEqual({ kind: "none" });
    expect(fetchedTurnState([tool("output-error")])).toEqual({ kind: "none" });
    expect(fetchedTurnState(undefined)).toEqual({ kind: "none" });
  });
});
