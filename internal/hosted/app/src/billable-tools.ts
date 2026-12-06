/**
 * Tools that create a billable Google job. They never run from direct-mode
 * consent: the owner must explicitly allow billing for the tool and share the
 * exact project it executes in.
 */
export const BILLABLE_TOOL_NAMES: ReadonlySet<string> = new Set(["bigquery_saved_report"]);
