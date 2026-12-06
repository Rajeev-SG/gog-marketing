# Google Ads → BigQuery daily transfer

Owner-run setup for the minimum paid-media report. This uses Google's
BigQuery Data Transfer Service (DTS) Google Ads connector; it adds no scheduler,
ingestion engine or Ads OAuth to gog-marketing.

Official references:

- [Load Google Ads data into BigQuery](https://docs.cloud.google.com/bigquery/docs/google-ads-transfer)
- [Google Ads report transformation and column mapping](https://docs.cloud.google.com/bigquery/docs/google-ads-transformation)
- [BigQuery pricing — Data Transfer Service](https://cloud.google.com/bigquery/pricing#data-transfer-service)
- [Enable the BigQuery Data Transfer Service](https://docs.cloud.google.com/bigquery/docs/enable-transfer-service)

## Minimum daily paid report contract

Proposed for parent alignment; the SQL and fixture implement it. One row per
**customer, campaign and report date**.

| Field | Source | Unit / rule |
|---|---|---|
| `customer_id` | `CampaignBasicStats` / `Campaign` | Opaque Ads customer ID; keep out of model-facing text when not needed |
| `campaign_id` | `CampaignBasicStats` | Ads campaign ID |
| `campaign_name` | `Campaign` | Display only; names can change |
| `campaign_status_latest_snapshot` | `Campaign` | Latest match snapshot; kept for reconciliation |
| `report_date` | `CampaignBasicStats.segments_date` | Ads account date; `YYYY-MM-DD` |
| `cost_micros` | `SUM(metrics_cost_micros)` | **Canonical** spend, millionths of the account currency |
| `cost` | `cost_micros / 1000000` | Convenience only; do not use for totals |
| `currency_code` | `Customer.customer_currency_code` | ISO 4217 account currency |
| `conversions` | `SUM(metrics_conversions)` | Count; may be fractional |
| `conversions_value` | `SUM(metrics_conversions_value)` | Account currency units |
| `clicks` / `impressions` | `CampaignBasicStats` | Optional supporting units |
| `account_time_zone` | `Customer.customer_time_zone` | Needed to reconcile with the Ads UI |
| `latest_partition_time` | `MAX(_PARTITIONTIME)` | Data coverage timestamp for the row |
| `latest_report_date` | `MAX(segments_date)` per customer | Latest date present |

Rules:

- Sum `cost_micros`, never the rounded `cost`; never sum spend across different
  `currency_code` values.
- Keep removed/disabled rows for reconciliation; filter only in an explicitly
  labelled active-only report.
- The saved report has an explicit date range and `LIMIT 1000`; the view has no
  hidden 31-day window.
- Transfer health is the last successful DTS run; `latest_report_date` is data
  coverage only.

## Prerequisites

- A Google Cloud project with billing enabled, the BigQuery API and the BigQuery
  Data Transfer Service API enabled.
- A source dataset for DTS and a separate consumer/reporting dataset for shared
  views.
- The owner's Google Cloud identity needs `roles/bigquery.admin` (the connector
  requires `bigquery.transfers.update/get`, dataset IAM and job permissions).
- Read access to the Google Ads customer ID or manager account (MCC) used by the
  transfer. User-authorized transfers require 2-Step Verification. A
  project-owned service account with direct Google Ads account access is
  recommended for unattended runs; MFA is not required for service accounts.
- No Google Ads developer token, Ads API client or Apps Script/clasp is needed.

## Owner setup

Set placeholders locally; do not commit the real customer ID.

```sh
export PROJECT_ID="your-gcp-project"
export LOCATION="EU"
export SOURCE_DATASET="google_ads"
export REPORTING_DATASET="google_ads_reporting"
export CUSTOMER_ID="0000000000"   # replace with the owner's Ads customer ID; digits only, no dashes
```

Create the source and consumer datasets once:

```sh
bq --location="$LOCATION" mk --dataset "$PROJECT_ID:$SOURCE_DATASET"
bq --location="$LOCATION" mk --dataset "$PROJECT_ID:$REPORTING_DATASET"
```

Create the daily transfer with only the minimum tables. Keep removed/disabled
items so reconciliation is possible:

```sh
bq mk \
  --transfer_config \
  --project_id="$PROJECT_ID" \
  --target_dataset="$SOURCE_DATASET" \
  --display_name="Google Ads daily paid report" \
  --data_source=google_ads \
  --table_filter="Campaign,CampaignBasicStats,Customer" \
  --schedule="every 24 hours" \
  --refresh_window_days=7 \
  --params="{\"customer_id\":\"$CUSTOMER_ID\",\"exclude_removed_items\":\"false\"}"
```

The console path is **BigQuery → Data transfers → Create transfer → Google
Ads**, Standard reports, the source dataset, daily schedule and the same refresh
window. If using a service account, pass `--service_account_name` (or select it
in the console) and grant that service account read access in Google Ads.

Do not add a second scheduler. DTS owns the daily run and retries.

## Raw tables vs generated views

The transfer creates **ingestion-time partitioned raw tables** named
`p_ads_*_<customer_id>` and generated views. The contracts are different:

Use the 10-digit customer ID **without dashes** in the table suffix; for example
`123-456-7890` becomes `p_ads_Campaign_1234567890`.

- Raw `p_ads_CampaignBasicStats_<customer_id>`, `p_ads_Campaign_<customer_id>`,
  `p_ads_Customer_<customer_id>` use `_PARTITIONTIME`.
- Generated views (`ads_*` aliases or `*_<customer_id>` views) expose
  `_DATA_DATE` and `_LATEST_DATE`.

This template uses the raw tables with `_PARTITIONTIME`. Do not put
`_DATA_DATE`/`_LATEST_DATE` on raw tables, and do not use `_PARTITIONTIME` on the
generated views. Confirm exact object names with
`bq ls "$PROJECT_ID:$SOURCE_DATASET"` after the first run.

Fields used from the raw tables:

- `p_ads_CampaignBasicStats_<customer_id>`: `customer_id`, `campaign_id`,
  `segments_date`, `metrics_cost_micros`, `metrics_conversions`,
  `metrics_conversions_value`, `metrics_clicks`, `metrics_impressions`,
  `_PARTITIONTIME`.
- `p_ads_Campaign_<customer_id>`: `campaign_id`, `campaign_name`,
  `campaign_status`, `campaign_advertising_channel_type`, `_PARTITIONTIME`.
- `p_ads_Customer_<customer_id>`: `customer_id`, `customer_currency_code`,
  `customer_time_zone`, `customer_descriptive_name`, `_PARTITIONTIME`.

The views keep the latest partition per customer/campaign/date, then aggregate
segments. Older refresh/backfill partitions are not double-counted, and history
is not dropped.

## Refresh and cost

- Frequency: daily (maximum once every 24 hours).
- Refresh window: 1–30 days, default **7**. Each run rewrites/backfills the
  recent partitions; a partition is overwritten, not duplicated.
- Match tables (`Campaign`, `Customer`) are snapshotted once per day; backfills
  and refresh-window runs do not update those snapshots.
- The Google Ads connector itself is **free** under DTS transfer orchestration.
  BigQuery storage and query processing are billed normally.
- Dry-run first. Use `--maximum_bytes_billed` and `LIMIT` on the first real read;
  do not run an unbounded history query during acceptance.

## Create the views

Copy `campaign_daily.sql`, `transfer_freshness.sql`,
`campaign_daily_report.sql` and `campaign_daily_report_check.sql` into the
owner's SQL client. Replace `PROJECT`, `SOURCE_DATASET`, `REPORTING_DATASET` and
`CUSTOMER_ID`; run the two `CREATE VIEW` statements. They create read-only views
in the consumer dataset. `campaign_daily_report.sql` is the single-statement
runner query; `campaign_daily_report_check.sql` is the owner-only ASSERT script.

Then authorize each consumer view on the **source** dataset so it can read the
raw tables. In the console: source dataset → **Sharing** → **Authorize view** →
select the reporting dataset and view. Repeat for both views. CLI form:

```sh
bq show --format=prettyjson "$PROJECT_ID:$SOURCE_DATASET" > /tmp/source-dataset.json
# Add to the access array:
# {"view":{"projectId":"PROJECT_ID","datasetId":"REPORTING_DATASET","tableId":"google_ads_campaign_daily"}}
bq update --source /tmp/source-dataset.json "$PROJECT_ID:$SOURCE_DATASET"
```

The source dataset stays private. Do not grant readers access to it.

## Reader access and query path

Grant the reader only:

- `roles/bigquery.dataViewer` on `REPORTING_DATASET` (shared views only).
- `roles/bigquery.jobUser` on the approved billing project, so query jobs can
  run there.

```sh
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="user:reader@example.com" \
  --role="roles/bigquery.jobUser"
```

Do not grant raw-dataset access. Query through `jobs.query` with the
`https://www.googleapis.com/auth/bigquery.readonly` scope and a hard
`maximumBytesBilled`/`maxResults` cap. Do not use `tabledata.list` for reports.

Google's REST `jobs.query` supports `bigquery.readonly`. Current gog's BigQuery
client uses the full `https://www.googleapis.com/auth/bigquery` scope and
requires `--dry-run` then `--acknowledge-cost` with a max-bytes cap; this setup
does not change that. A separate reader must use the read-only query path above.

## Transfer health vs data coverage

These are different signals:

- **Health**: the latest DTS transfer run. Check `bq ls --transfer_run` and the
  last `SUCCEEDED` run's end time.
- **Coverage**: `latest_report_date`/`days_present` from the freshness view.
- **No activity**: a successful transfer with zero rows is healthy; do not call
  it stale or missing.
- **Stale**: the last successful run is older than the expected daily cadence.
- **Missing**: no successful run exists, or the latest run failed.

Never use `latest_report_date` as proof that the transfer ran.

## First live read and reconciliation

1. Confirm the transfer and latest run:

```sh
bq ls --transfer_config --project_id="$PROJECT_ID" --transfer_location="$LOCATION"
bq show --transfer_config "projects/$PROJECT_ID/locations/$LOCATION/transferConfigs/CONFIG_ID"
bq ls --transfer_run "projects/$PROJECT_ID/locations/$LOCATION/transferConfigs/CONFIG_ID"
```

2. Dry-run a bounded single statement (free, no data processed). BigQuery dry
   runs do not execute scripting or `ASSERT`; use the single statement for
   schema/bytes estimates:

```sh
bq query --use_legacy_sql=false --dry_run \
  'SELECT customer_id, campaign_id, report_date, cost_micros, currency_code, conversions
   FROM `PROJECT.REPORTING_DATASET.google_ads_campaign_daily`
   WHERE report_date BETWEEN DATE "2026-12-01" AND DATE "2026-12-07"
   LIMIT 1000'
```

3. Run the owner check script with explicit parameters and a hard cap; the
   production runner uses the single-statement `campaign_daily_report.sql`:

```sh
bq query --use_legacy_sql=false \
  --parameter=start_date:DATE:2026-12-01 \
  --parameter=end_date:DATE:2026-12-07 \
  --maximum_bytes_billed=1000000000 \
  "$(cat campaign_daily_report_check.sql)"
```

   Compare the same customer/date range in the Google Ads UI:

- Spend: `cost_micros`, in `currency_code`; never sum mixed currencies.
- Conversions/value: same conversion-action inclusion rules as Ads; attribution
  and time-zone boundaries can differ.
- Freshness: `latest_report_date` is coverage; the transfer-run status is health.
- Rows: one per customer/campaign/date, `LIMIT 1000`.

4. Re-run the dry run after any schema change. Do not query unbounded history
   during acceptance. The production runner must remain a bounded single
   statement, not the ASSERT script.

## Live verification gap

No live Ads reconciliation is possible yet: the owner has **no Google Ads
account** and prefers not to create or activate one. Google test accounts
cannot serve ads and their serving metrics (cost, impressions, conversions)
are empty, so they cannot validate a transfer or reconciliation. Do not create
a test/production Ads account for this work. The live transfer, first-run
reconciliation and production reader check are a roadmap item until an
authorized Ads account with historical activity exists. Source:
[Google Ads API test accounts](https://developers.google.com/google-ads/api/docs/best-practices/test-accounts).

## Track A synthetic execution fixture

`fixtures/source_rows.json` is a **synthetic** fixture for Track A to load into
temporary BigQuery `p_ads_*` tables and run the views. It is not Google Ads data
and must never be reconciled as such. It includes the three raw table schemas,
duplicate partitions, an inactive/empty campaign, and the expected daily output
in `fixtures/campaign_daily.json`.

## Optional GA4 combination

Only if the owner already has an approved GA4 BigQuery export and trustworthy
campaign IDs in both datasets, join on `campaign_id` and `report_date` in a
separate owner-approved view. Do not assume GA4 campaign IDs are populated or
match Ads; do not make the Ads transfer depend on GA4.

## Ads Scripts fallback

Only if the Google-managed DTS connector is unavailable for the account. Ads
Scripts can write a bounded CSV for a manual import, but it is not the primary
path and does not replace DTS scheduling.

## Track A boundary

This directory is documentation, SQL templates and a local schema/fixture test
only. It does not add BigQuery execution, a runtime, a generated catalogue entry
or saved-report wiring. Track A owns those; it can consume
`google_ads_campaign_daily` and `google_ads_transfer_freshness` once the owner
creates the transfer and authorized views.

## Local evidence

`contract.test.mjs` validates the raw-table/`_PARTITIONTIME` contract, required
columns, the explicit report range assertion, and duplicate/inactive/empty/
freshness fixtures without network access. It is included in `make test`.
