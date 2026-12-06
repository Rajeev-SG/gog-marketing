/**
 * Structured chat observability with a fixed allowlist. Provider errors,
 * message text, emails, tokens and Google resource identifiers never reach log
 * fields; unknown keys and unsafe strings are redacted before serialisation.
 */
const ALLOWED_FIELDS = new Set([
  "turn",
  "stage",
  "outcome",
  "failedStage",
  "code",
  "steps",
  "modelId",
  "ms",
  "step",
  "http",
  "providerError",
  "where",
  "result",
  "closeCode",
  "midTurn",
  "state",
  "tool",
]);
const SAFE_STRING = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,119}$/;

export type ChatLogFields = Partial<
  Record<
    | "turn"
    | "stage"
    | "outcome"
    | "failedStage"
    | "code"
    | "modelId"
    | "providerError"
    | "where"
    | "result"
    | "state"
    | "tool",
    string
  > &
    Record<"steps" | "ms" | "step" | "http" | "closeCode", number> &
    Record<"midTurn", boolean>
>;

export function chatLog(event: string, fields: ChatLogFields = {}): void {
  const safe: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (!ALLOWED_FIELDS.has(key) || value === undefined) continue;
    if (typeof value === "string") {
      safe[key] = SAFE_STRING.test(value) ? value : "[redacted]";
    } else if (typeof value === "number" && Number.isFinite(value)) {
      safe[key] = value;
    } else if (typeof value === "boolean") {
      safe[key] = value;
    }
  }
  console.log(JSON.stringify({ event, ...safe }));
}
