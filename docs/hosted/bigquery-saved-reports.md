# BigQuery saved reports (hosted)

Hosted tool `bigquery_saved_report` runs one fixed, read-only BigQuery report
over an owner-curated view. Callers choose a report key and an inclusive date
range; they cannot supply SQL, a second project, a dataset, a destination table
or a larger billing cap. The first report is `google_ads_campaign_daily` over the
Google Ads transfer view documented in
`docs/hosted/google-ads-transfer/` (owner-run setup).

Status: implemented and fixture-tested; live Google acceptance is separate and
not claimed by the catalogue.

## Interface

| Field | Rule |
| --- | --- |
| `report` | Fixed key. Currently only `google_ads_campaign_daily`. |
| `project` | Customer project that holds the consumer dataset and receives the job. Must equal the enabled project grant. `gog-marketing-prod` is never allowed. |
| `start_date`, `end_date` | Inclusive `report_date` bounds, `YYYY-MM-DD`. At most 31 days. |

CLI equivalent: `gog bigquery reports run --report google_ads_campaign_daily
--start-date 2026-12-01 --end-date 2026-12-07 --billing-project <project>`.

The report SQL is a constant in `internal/bigqueryreport`, not caller text:

```sql
SELECT customer_id, campaign_id, campaign_name, campaign_status_latest_snapshot,
       report_date, cost_micros, cost, currency_code, conversions, conversions_value,
       clicks, impressions, latest_partition_time, latest_report_date
FROM `<project>.google_ads_reporting.google_ads_campaign_daily`
WHERE report_date BETWEEN @start_date AND @end_date
ORDER BY report_date, customer_id, campaign_id
LIMIT 1001
```

`LIMIT 1001` is a diagnostic sentinel, not the published row bound: 1000 rows
succeed, and a 1001st row fails the call with "narrow the date range" instead of
silently truncating the report. The owner view stays a plain view; Track B's
`campaign_daily_report.sql` shows the same query with `LIMIT 1000` for manual
use.

`@start_date` and `@end_date` are bound `DATE` parameters. The hosted runner
recomputes the expected SQL and parameter list from the tool arguments and
compares the request body against them, so a modified body, a wider cap or an
extra dataset is denied before Google is called.

## View contract

`google_ads_campaign_daily` (one row per customer, campaign and report date):

| Column | Type | Meaning |
| --- | --- | --- |
| `customer_id` | STRING | Ads customer ID |
| `campaign_id` | INT64 | Ads campaign ID (JSON number) |
| `campaign_name` | STRING | Display only; latest name snapshot, so it can change |
| `campaign_status_latest_snapshot` | STRING | Latest campaign status snapshot |
| `report_date` | DATE | Ads account date |
| `cost_micros` | INT64 | Canonical spend, millionths of the account currency |
| `cost` | FLOAT | `cost_micros / 1000000`, display only |
| `currency_code` | STRING | ISO 4217 account currency |
| `conversions` | FLOAT | Platform conversions; may be fractional |
| `conversions_value` | FLOAT | Account-currency value |
| `clicks`, `impressions` | INT64 | Supporting units |
| `latest_partition_time` | TIMESTAMP | Latest source partition for the row (UTC) |
| `latest_report_date` | DATE | Latest `report_date` present for the customer |

Rules the view must keep:

- No implicit date window. The report applies the only date filter; a view that
  silently limits history makes empty results ambiguous.
- Do not blend currencies. Each row keeps its own `currency_code`; consumers
  must group by currency before summing `cost_micros` or `conversions_value`.
- Do not join platforms. GA4 data stays out of this view so paid cost and
  attribution revenue are never mixed in one grain.

The view is created in the consumer dataset `google_ads_reporting` in the granted
project. If the owner's data lives in another project, expose it as a linked
dataset (or authorized view) in the granted project: the report never receives a
second project selector.

## Authorization and cost

- OAuth: the existing `https://www.googleapis.com/auth/bigquery` connection
  scope. No `bigquery.readonly` requirement is added and no Ads API, adwords
  scope or new generic scope is introduced.
- The tool is available in **Custom** access mode only. All and Read-only never
  advertise it and never synthesize a grant for it, because consent alone cannot
  authorize a billable job.
- The owner must do three explicit things: enable the tool, turn on "Allow paid
  report queries billed to the shared project" (persisted `allow_billable`), and
  share the exact BigQuery project as an enabled project grant. Revoking the
  opt-in, disabling the grant or switching access mode stops the tool before any
  token or runner call.
- The owner also grants the reader dataset/view access and
  `roles/bigquery.jobUser` on the billing project. The shared project grant is
  the server-side authorization; the opt-in is the cost consent.
- Every invocation runs a dry run first and refuses to execute when the estimate
  exceeds the cap. Both requests carry `maximumBytesBilled = 1 GiB`; the runner
  rejects any larger value in the wire body. The cap is **per job**, not a
  cumulative budget: each invocation gets its own 1 GiB ceiling.
- Results are bounded to 1000 rows, the 31-day window and the runner's 20 s
  execution timeout. Only `jobs.query` and query-result fetches under the
  granted project are admitted; job IDs stay opaque and are never taken from
  tool arguments. `jobs.insert`, `tabledata.list`, destination tables and
  sessions are denied.
- The hosted result page has its own output budget (1 MiB for this tool) so one
  full 1000-row page fits; anything larger is an explicit error, never a
  partial page.

## Reading the result

- Empty rows mean the view returned no rows for that range. They do not mean the
  transfer failed and they are not evidence of zero spend.
- `latest_report_date` and `latest_partition_time` describe data coverage. Actual
  transfer health is a separate check (`google_ads_transfer_freshness` in the
  owner setup docs), never inferred from an empty report.
- A policy denial, a missing grant or a failed job is reported as an error, never
  as an empty result.

## Deferred

A GA4 daily report needs an owner-approved view with matching campaign keys; it
is not part of this interface and must not be inferred from the Ads view.
