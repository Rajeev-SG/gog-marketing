import { describe, expect, it } from "vitest";
import { emptySynthesis, fetchedTurnState, recoveryFailureMessage } from "./recovery.js";
import { modelFailureMessage } from "./models.js";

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

describe("emptySynthesis", () => {
  it("flags a clean stop after completed tools with no text", () => {
    expect(emptySynthesis("stop", "", 2)).toBe(true);
    expect(emptySynthesis("stop", "  ", 1)).toBe(true);
  });

  it("never flags text, an approval pause or a turn without tools", () => {
    expect(emptySynthesis("stop", "Answer", 2)).toBe(false);
    expect(emptySynthesis("tool-calls", "", 2)).toBe(false);
    expect(emptySynthesis("stop", "", 0)).toBe(false);
    expect(emptySynthesis(undefined, "", 2)).toBe(false);
  });
});

it("maps known recovery model codes and redacts unknown text", () => {
  for (const code of ["budget", "budget_tokens", "context"] as const)
    expect(recoveryFailureMessage(code)).toBe(modelFailureMessage(code));
  expect(recoveryFailureMessage("upstream-secret-text")).toBe(modelFailureMessage("provider"));
  expect(recoveryFailureMessage("pending")).toContain("still pending");
});
