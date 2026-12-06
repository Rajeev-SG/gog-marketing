# Hosted read acceptance and external connector checks — 6 Dec 2026

Read-only production checks at source `5697a20c` (deployed Worker `f9440709`). No Google
writes, consent, grants, scopes or budgets were changed. Account emails and numeric Google
asset IDs are omitted; names are workspace labels.

## Hosted inventory

| Identity | Enabled tools | Analytics enabled | Search Console enabled |
|---|---:|---:|---:|
| Personal Google account | 136 | 19 of 51 | 10 of 12 |
| Singulyr Google account (active workspace) | 127 | 17 of 51 | 6 of 12 |
| Singulyr Google account (separate workspace) | 134 | 16 of 51 | 6 of 12 |

The 136 / 127 / 134 figures are the **Settings enabled counts** from
`GET /api/google/tools?connectionId=…` (`tools[].enabled`), not the MCP `tools/list` length.
The separate-workspace total is the enabled grant-row count in D1.

All three connections use `access_mode = custom`. For custom connections, `policyTools`
(`mcp.ts`) builds the list from enabled tool grants per connection, and the MCP list is the
tenant union across connections. `all` and `read-only` connections would instead derive the
list from consent. Resource-scoped tools also require a resource-type grant (for example a
site grant for Search Console), and the shared/stranded service view aggregates scope-derived
services with resource-grant services.

The newer catalogue reads absent from the external connector (pivot, batch, batch pivot,
funnel, compatibility, audiences, channel groups, BigQuery links, event rules) are disabled
grants, not missing server code. `properties_list`, `properties_get`, `report` and
`metadata_get` are enabled.

## Owned-property reads (hosted chat tool bridge)

Surface: the hosted chat tool bridge (model-driven), not the external connector. Date range
2026-11-01 to 2026-12-05, metric `sessions`, `max` 5. `max` is applied: each response returned
5 row objects; `row_count` is Google's total matching-row count.

| Property | properties_get | metadata_get | report |
|---|---|---|---|
| rajeev.com main (owned) | pass | pass, truncated by tool | pass, 5 returned / `row_count` 18 |
| Paid Media Decoded (owned) | pass | pass, truncated by tool | pass, 5 returned / `row_count` 8 |
| singulyr.com (owned) | pass | pass, truncated by tool | pass, 5 returned / `row_count` 6 |

## Hosted-bridge runs blocked by quota

The two Google demo properties and the two Personal Search Console sites were **not run on the
hosted chat bridge**: the chat daily budget reached 20/20 at 01:20Z before the tool loop. No
Google demo restriction was observed on that surface. The external connector results below
are separate evidence and do not change the hosted-bridge status.

## External connector checks (Codex MCP)

Surface: the existing authenticated `gog-marketing` MCP connector in Codex. Same
`connectionId` for the Personal account. No token was created and no grant changed.

### Demo properties

| Call | Result |
|---|---|
| `analytics_properties_get` on GA4 - Flood-It! | pass (`Etc/GMT+7`, USD) |
| `analytics_metadata_get` on GA4 - Flood-It! | pass (395 dimensions, 167 metrics; truncated) |
| `analytics_report` on GA4 - Flood-It! | fail: first `runner_unreachable: timeout`, then `runnerStatus 502`, `runnerBodyJson:false`, on both wide and 1-day ranges |
| `analytics_properties_get` on GA4 - Google Merch Shop | pass (`America/Los_Angeles`, USD) |
| `analytics_report` on GA4 - Google Merch Shop | fail: `runnerStatus 502`, `runnerBodyJson:false`, on both wide and 1-day ranges |

Control: `analytics_report` on the owned rajeev.com main property with the same tool, dates and
`max` 5 returned 5 rows and `row_count` 15. The runner therefore works for an owned property,
and the demo failure is specific to the demo-property path. The external error does not expose
Google's response, so a demo-property restriction is **not proven**; the observed failure is a
hosted runner 502 with an empty body.

### Personal Search Console sites

| Call | rajeev.com | paidmediadecoded.com |
|---|---|---|
| `sites_get` | pass (`siteOwner`) | pass (`siteOwner`) |
| `query` (2026-11-08 to 2026-12-05, QUERY, max 5) | pass, 5 rows | pass, 5 rows |
| `sitemaps_list` | pass (`sitemap.xml`, 22 submitted) | pass (`sitemap.xml`, 61 submitted) |
| `inspect` | fail: first `runnerStatus 400`, `runnerBodyJson:true`; retry without trailing slash `policy_denied` / `grant_denied` | pass: “Submitted and indexed”, `PASS` |

The rajeev.com inspect failure is not settled as a Google restriction: the first response was a
runner-level 400 and the retry was denied by the hosted grant gate before Google. The site grant
otherwise works for `sites_get`, `query` and `sitemaps_list`.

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
“Opened from chat” and Pivot only (“0 of 1 on”). Re-calling the diagnosis endpoint returned the
same state; this is a recheck of current state, not a recheck after a fix. No consent or grant
changed.

## Stranded tool counts

The Home warning counts enabled tools whose Google service is not shared: 32 for the Personal
connection across 13 services, 16 for the **active-workspace Singulyr connection** across 9
services (the separate Singulyr workspace is not the 16). Property counts are not involved.
The third Analytics account returns zero live properties; the hosted property list has no
`showDeleted`, so deleted-vs-never-created remains unresolved and is unrelated to the count.
