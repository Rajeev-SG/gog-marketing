import { modelFailureMessage, safeModelFailureMessage, type ModelFailure } from "./models.js";

/**
 * A turn can fail after Google reads have completed but before the model wrote
 * any text. The completed tool outputs are persisted with the assistant
 * message, so recovery may summarise them; it must never replay them.
 *
 * Shared by the Durable Object (server guard) and the chat UI (button state) so
 * both agree on the same message shape. No DOM or provider dependency.
 */
export type FetchedTurnState =
  | { kind: "summarisable" }
  | { kind: "none" }
  | { kind: "pending" }
  | { kind: "answered" };

/**
 * Whole recovery request budget. The server aborts inside this, and the browser
 * call timeout sits above it so a live server turn is never abandoned unseen.
 */
export const RECOVERY_TIMEOUT_MS = 75_000;

type PartLike = { type?: unknown; text?: unknown; toolCallId?: unknown; state?: unknown };

const SETTLED_STATES = new Set(["output-available", "output-error", "output-denied"]);

function isToolPart(part: PartLike): boolean {
  return (
    typeof part.toolCallId === "string" ||
    part.type === "dynamic-tool" ||
    (typeof part.type === "string" && part.type.startsWith("tool-"))
  );
}

/** Inspect one assistant message's parts for a pre-text failure after completed tools. */
export function fetchedTurnState(parts: unknown): FetchedTurnState {
  if (!Array.isArray(parts)) return { kind: "none" };
  let tools = 0;
  let completed = 0;
  let pending = false;
  let answered = false;
  for (const raw of parts as PartLike[]) {
    if (!raw || typeof raw !== "object") continue;
    if (raw.type === "text" && typeof raw.text === "string" && raw.text.trim()) answered = true;
    if (!isToolPart(raw)) continue;
    tools++;
    if (raw.state === "output-available") completed++;
    else if (!SETTLED_STATES.has(String(raw.state))) pending = true;
  }
  if (answered) return { kind: "answered" };
  if (pending) return { kind: "pending" };
  if (tools && completed) return { kind: "summarisable" };
  return { kind: "none" };
}

/**
 * A provider that ends cleanly (`stop`) after completed tools without writing
 * any text has produced no reply; the saved results still need a summary.
 * Approval pauses finish as `tool-calls`, so they never match.
 */
export function emptySynthesis(
  finishReason: string | undefined,
  text: string,
  completedTools: number,
): boolean {
  return finishReason === "stop" && !text.trim() && completedTools > 0;
}

/**
 * Fixed, data-free notices for a send refused while a summary owns the turn.
 * The socket gate has not persisted the user message, so the copy must not
 * claim it was saved.
 */
export const SUMMARY_SEND_BLOCKED =
  "Gog is finishing the saved-results summary. Your message was not sent and was not saved; it is still in this tab.";
export const SUMMARY_RERUN_BLOCKED =
  "Gog is finishing the saved-results summary. Nothing was re-run; the saved conversation is unchanged.";

/** A normal turn was refused after its user message was already persisted. */
export const TURN_BUSY_SAVED_MESSAGE =
  "Gog is finishing another response. Your message is saved; send again in a moment.";

/** Fixed copy for the recovery action; never surface provider or tool text. */
const RECOVERY_MODEL_CODES = new Set<ModelFailure>([
  "model_not_allowed",
  "paid_not_enabled",
  "budget",
  "budget_tokens",
  "provider_busy",
  "context",
  "privacy",
  "provider",
]);

export function recoveryFailureMessage(code: string | undefined): string {
  if (code === "no_results")
    return "No completed Google results were saved for this turn. Retry the request or ask again.";
  if (code === "pending")
    return "A tool call or approval is still pending. Resolve it before summarising.";
  if (code === "busy") return "Gog is still finishing another response. Try again in a moment.";
  if (code === "stale")
    return "The conversation changed before the summary was saved, so nothing was added. Run the summary again if it is still needed.";
  if (code === "truncated")
    return "The summary was cut off before it finished, so nothing was added. Your saved Google results are unchanged; try again.";
  if (code === "unauthorized" || code === "unavailable")
    return "Your session could not be verified. Nothing was run and no results changed. Sign in again or retry.";
  if (code && RECOVERY_MODEL_CODES.has(code as ModelFailure))
    return modelFailureMessage(code as ModelFailure);
  return safeModelFailureMessage(code);
}
