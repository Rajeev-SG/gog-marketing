# Hosted read acceptance — 6 Dec 2026

Read-only production checks at source `5697a20c` (deployed Worker `f9440709`). No Google
writes, consent, grants or scopes were changed. Account emails and numeric asset IDs are
omitted; names are the workspace labels.

## Hosted inventory

| Identity | Enabled tools | Analytics enabled | Search Console enabled |
|---|---:|---:|---:|
| Personal Google account | 136 | 19 of 51 | 10 of 12 |
| Singulyr Google account (active workspace) | 127 | 17 of 51 | 6 of 12 |
| Separate Singulyr workspace | 127-equivalent | 16 of 51 | 6 of 12 |

The MCP tool list comes from enabled tool grants. The newer catalogue reads that are absent
from the external connector (pivot, batch, batch pivot, funnel, compatibility, audiences,
channel groups, BigQuery links, event rules) are disabled grants, not missing server code.
`properties_list`, `properties_get`, `report` and `metadata_get` are enabled.

## Per-property reads

Date range 2026-11-01 to 2026-12-05, metric `sessions`, limit 5.

| Property | properties_get | metadata_get | report |
|---|---|---|---|
| rajeev.com main (owned) | pass | pass, truncated by tool | pass, 18 rows |
| Paid Media Decoded (owned) | pass | pass, truncated by tool | pass, 8 rows |
| singulyr.com (owned) | pass | pass, truncated by tool | pass, 6 rows |
| GA4 - Flood-It! (demo) | not run | not run | not run |
| GA4 - Google Merch Shop (demo) | not run | not run | not run |

The demos were not called: the chat daily budget reached 20/20 at 01:20Z, before the tool
loop started. No demo restriction is asserted. Same blocker for the two Personal Search
Console sites (`query`, `inspect`); their inventory is present and `webmasters.readonly` is
granted.

## Search Console empty vs unavailable

Both Singulyr connections grant `webmasters.readonly`. `searchconsole_sites_list` returned an
empty list with no error, and the access diagnosis returned `ready` with `nextRead`
`searchconsole_sites_list`. Singulyr is an authorized empty result, not an unavailable or
unconsented account.

## Access diagnosis

| Query | Result | Action |
|---|---|---|
| Ready analytics property | `ready` | none; `nextRead` `analytics_properties_get` |
| Unshared service (`tasks`) | `missing_service_scope` | “Add Tasks access…”, section `connect` |
| Disabled tool (`analytics_pivot`) | `tool_disabled` | “Enable analytics_pivot”, section `tools` |
| Unknown property reference | `unknown_reference` | none; generic unavailable summary |
| Singulyr Search Console | `ready` | none; `nextRead` `searchconsole_sites_list` |

The disabled-tool action opened `/settings/tools?...tool=analytics_pivot` with heading
“Opened from chat” and Pivot only (“0 of 1 on”). The “Check again” endpoint was re-called
and returned the same state. No consent or grant changed.

## Stranded tool counts

The Home warning counts enabled tools whose Google service is not shared: 32 for the Personal
connection across 13 services, 16 for Singulyr across 9. Property counts are not involved.
`accounts/116256119` returns zero live properties; the hosted property list has no
`showDeleted`, so deleted-vs-never-created remains unresolved and is unrelated to the count.
