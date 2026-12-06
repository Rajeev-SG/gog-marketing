-- Bind a billable tool consent to the exact project the owner confirmed, so a
-- later project swap cannot inherit the older approval.
ALTER TABLE hosted_tool_grants ADD COLUMN billable_project TEXT NOT NULL DEFAULT '';
