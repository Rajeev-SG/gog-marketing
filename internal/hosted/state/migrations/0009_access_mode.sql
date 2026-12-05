-- Approved onboarding default (Option A): a new connection is ready to use
-- every audit-free service the account shared, without per-asset or per-tool
-- toggles. Existing connections keep today's explicit choices until the owner
-- opts in, so the migration default is `custom`.
--
-- `read-only` exposes only read tools; `all` exposes read and write tools.
-- Writes still require a first-party exact-argument approval before provider
-- dispatch. Destructive operations also require an explicit per-connection
-- permission; nothing is implicitly destructive-allowed.
ALTER TABLE hosted_google_connections
  ADD COLUMN access_mode TEXT NOT NULL DEFAULT 'custom'
  CHECK (access_mode IN ('all', 'read-only', 'custom'));

-- Destructive permission is separate from the mode and off for every existing
-- connection. It only matters for direct modes; Custom keeps its per-tool
-- allow_destructive grants.
ALTER TABLE hosted_google_connections
  ADD COLUMN allow_destructive INTEGER NOT NULL DEFAULT 0
  CHECK (allow_destructive IN (0, 1));

-- The mode is chosen when consent starts but applied only after Google
-- confirms the grant, so a cancelled or failed consent never widens access.
ALTER TABLE hosted_oauth_states
  ADD COLUMN access_mode TEXT NOT NULL DEFAULT 'custom'
  CHECK (access_mode IN ('all', 'read-only', 'custom'));
