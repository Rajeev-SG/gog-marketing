-- Approved onboarding default (Option A): a new connection is ready to use
-- every audit-free service the account shared, without per-asset or per-tool
-- toggles. Existing connections keep today's explicit choices until the owner
-- opts in, so the migration default is `custom`.
--
-- `read-only` exposes only read tools; `all` exposes read and write tools.
-- Writes are still confirmed by the AI app and destructive operations remain
-- marked as such.
ALTER TABLE hosted_google_connections
  ADD COLUMN access_mode TEXT NOT NULL DEFAULT 'custom'
  CHECK (access_mode IN ('all', 'read-only', 'custom'));

-- The mode is chosen when consent starts but applied only after Google
-- confirms the grant, so a cancelled or failed consent never widens access.
ALTER TABLE hosted_oauth_states
  ADD COLUMN access_mode TEXT NOT NULL DEFAULT 'custom'
  CHECK (access_mode IN ('all', 'read-only', 'custom'));
