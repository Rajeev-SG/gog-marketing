# Search Console diagnostics

Five derived, read-only answers over the Search Console data `gog` already
fetches. They exist because `searchconsole query` is a transport: you supply
dates, dimensions and row limits, then read raw rows. These commands supply the
judgement an SEO would otherwise do by hand.

All five:

- are read-only and use the existing `webmasters.readonly` scope and the same
  OAuth client as Gmail and Drive (no new scope, no new API enablement),
- default to the last 28 days ending 3 days ago, because Search Console data
  lags and the most recent days are incomplete,
- accept an optional `siteUrl`. When the account has exactly one visible
  property it is resolved automatically; with more than one you get a usage
  error listing the candidates rather than a guess,
- emit `site_url`, `window`, `summary` and `rows` in `--json`.

```bash
gog searchconsole diagnostics striking-distance [siteUrl] [flags]
gog searchconsole diagnostics ctr-leak          [siteUrl] [flags]
gog searchconsole diagnostics cannibalization   [siteUrl] [flags]
gog searchconsole diagnostics index-audit       [siteUrl] [flags]
gog searchconsole diagnostics question-clusters [siteUrl] [flags]
```

`diagnostics` is also available as `diag`. See the
[command reference](commands/README.md) for every flag.

## The five questions

| Command | Question | Data |
|---|---|---|
| `striking-distance` | Which queries sit at 4–20 with real impressions and are one edit from page 1? | `SearchAnalytics.Query` (QUERY,PAGE) |
| `ctr-leak` | Which pages earn far less CTR than their position predicts? | `SearchAnalytics.Query` (QUERY,PAGE) |
| `cannibalization` | Which queries have 2+ of my pages competing? | `SearchAnalytics.Query` (QUERY,PAGE) |
| `index-audit` | Which URLs were dropped, or are unindexed right now? | window diff on PAGE; optional URL Inspection |
| `question-clusters` | Which intent clusters should I write for AEO/AI Overviews? | `SearchAnalytics.Query` (QUERY,PAGE) |

## The CTR curve is a prior, not Google data

`striking-distance` and `ctr-leak` compare actual CTR against an expected CTR
derived from average position. That expectation is **an internal heuristic
prior, not a Google signal**. It is a single named map so the judgement is
explicit and reviewable:

- `--curve default` — blended organic CTR by position band (1, 2, 3, 4–6,
  7–10, 11–15, 16–20, 21+),
- `--curve conservative` — a lower bound for sites with heavy SERP-feature or
  AI-Overview cannibalisation,
- `--curve @file.json` — your own curve: `{"name": "...", "bands": {"1": 0.3,
  ...}}`. Missing bands fall back to the default so a partial file cannot
  silently produce a zero expectation.

The JSON output echoes `"curve": "default"` and the help text restates the
caveat. If you disagree with the prior, override it; do not treat the defaults
as ground truth.

Scoring:

- `click_gap = impressions × max(0, expected_ctr − ctr)` — the clicks left on
  the table inside the window.
- `striking-distance` ranks by `click_gap` and labels each row with its position
  `band`, so a 4.2 and a 19.8 are never ranked as equals. `action` is
  `rewrite-title-meta` when CTR is below the curve, otherwise
  `add-depth-or-links`.
- `ctr-leak` flags a page when `actual / expected < --threshold` (default 0.8)
  and lists its `top_queries`.
- `cannibalization` reports `top_share = top_page_impressions / total` and sets
  `conflict` when `top_share < --min-share` and at least `--min-pages` pages
  compete. Queries are grouped token-for-token, not semantically, so brand and
  singular/plural variants may look like conflicts.
- `question-clusters` classifies each query into four fixed intent buckets
  (`question`, `comparison`, `commercial`, else `informational`; commercial wins
  ties) and groups by intent. `has_target_page` is a heuristic meaning at least
  one page in the cluster earned 10+ impressions in the window. `aeo_likely` is
  a heuristic, only set with `--aeo`, and means intent is
  question/informational, the cluster clears `--min-impressions`, and its best
  position is 20 or better.

## Windows and quotas

- The default window ends 3 days ago. `--from`/`--to` always win; the resolved
  window is echoed in the output and in the notes.
- `index-audit` defaults to `--mode dropped`, which compares the current window
  against the `--compare-days` window ending the day before it and costs **no**
  inspection quota. Rows carry `verdict: "VISIBILITY_LOST"`, which means zero
  impressions in the current window — **not** proof of de-indexing. If either
  window hits the 25,000-row API cap, `summary.notes` emits a truncation warning.
- `--mode inspect` reads URLs from `--urls` (`@file`, a path, `-`, or a
  comma/newline list) and calls URL Inspection serially. URL Inspection quota is
  per-property per-day, so `--max-inspections` (default 50) is a hard cap; any
  additional URLs beyond the cap are noted in `summary.notes`, and a mid-batch
  quota error (HTTP 429) returns partial completed results with a warning note
  instead of discarding earlier inspections. `--mode both` adds visibility-lost
  pages and prefers inspection detail for URLs that appear in both.
- `--page-prefix` is an `INCLUDING_REGEX` filter on PAGE, e.g.
  `^https://example.com/sg/`; `--device` and `--country` are `EQUALS` filters.

## MCP

Five read-only tools mirror the commands, so an agent with one connected
property calls a tool with `{}` and gets a decision-ready answer:

`searchconsole_striking_distance`, `searchconsole_ctr_leak`,
`searchconsole_cannibalization`, `searchconsole_index_audit`,
`searchconsole_question_clusters`.

Optional `site_url` overrides property resolution. They are read-risk tools, so
they ship under the default read-only allowlist with no extra flags.

## Example

```bash
gog --account you@example.com searchconsole diagnostics striking-distance \
  --page-prefix '^https://example\.com/sg/' --min-impressions 20 --json
```
