-- Public MCP per-action browser approvals.
--
-- A pending row is created only after the existing tool catalogue, grant and
-- quota checks pass. The authenticated first-party approval page is the only
-- actor that may move pending -> approved; the MCP caller can only retry the
-- same exact canonical arguments and atomically consume an approved row once.
-- Rows are bound to the tenant, Clerk user, connection and exact arguments.
CREATE TABLE IF NOT EXISTS hosted_mcp_action_approvals (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  clerk_user_id TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  service TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  args_hash TEXT NOT NULL,
  args_json TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending', 'approved', 'denied', 'consumed', 'expired')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  consumed_at TEXT,
  FOREIGN KEY (tenant_id) REFERENCES hosted_tenants (id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, connection_id)
    REFERENCES hosted_google_connections (tenant_id, id) ON DELETE CASCADE
);

-- At most one live approval exists for the same exact action. Parallel first
-- calls race on this index; the loser re-reads the winner's row instead of
-- minting a second prompt.
CREATE UNIQUE INDEX IF NOT EXISTS hosted_mcp_action_approvals_live_idx
  ON hosted_mcp_action_approvals
    (tenant_id, clerk_user_id, connection_id, tool_name, args_hash)
  WHERE state IN ('pending', 'approved');

CREATE INDEX IF NOT EXISTS hosted_mcp_action_approvals_lookup_idx
  ON hosted_mcp_action_approvals
    (tenant_id, clerk_user_id, connection_id, tool_name, args_hash, created_at);

CREATE INDEX IF NOT EXISTS hosted_mcp_action_approvals_pending_idx
  ON hosted_mcp_action_approvals (tenant_id, clerk_user_id, state, expires_at);
