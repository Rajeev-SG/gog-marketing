# Google Ads → BigQuery daily transfer

Owner-run setup for the minimum paid-media report. This uses Google's own
BigQuery Data Transfer Service (DTS) Google Ads connector; it does not add a
scheduler, ingestion engine or Ads OAuth to gog-marketing.

Official references:

- [Load Google Ads data into BigQuery](https://docs.cloud.google.com/bigquery/docs/google-ads-transfer)
- [Google Ads report transformation and column mapping](https://docs.cloud.google.com/bigquery/docs/google-ads-transformation)
- [BigQuery pricing — Data Transfer Service](https://cloud.google.com/bigquery/pricing#data-transfer-service)
- [Enable the BigQuery Data Transfer Service](https://docs.cloud.google.com/bigquery/docs/enable-transfer-service)

## Minimum daily paid report contract

Proposed for parent alignment; the SQL and fixture in this directory implement
it. One row per **customer, campaign and report date**.

| Field | Source | Unit / rule |
|---|---|---|
| `customer_id` | `CampaignBasicStats` / `Campaign` | Opaque Ads customer ID; keep out of model-facing text when not needed |
| `campaign_id` | `CampaignBasicStats` | Ads campaign ID |
| `campaign_name` | `Campaign` | Display only; names can change |
| `report_date` | `CampaignBasicStats.segments_date` | Ads account date; `YYYY-MM-DD` |
| `cost_micros` | `SUM(metrics_cost_micros)` | Millionths of the account currency |
| `cost` | `cost_micros / 1000000` | Account currency, 2 decimals |
| `currency_code` | `Customer.customer_currency_code` | ISO 4217 account currency |
| `conversions` | `SUM(metrics_conversions)` | Count; may be fractional |
| `conversions_value` | `SUM(metrics_conversions_value)` | Account currency units |
| `clicks` / `impressions` | `CampaignBasicStats` | Optional supporting units |
| `account_time_zone` | `Customer.customer_time_zone` | Needed to reconcile with the Ads UI |
| `latest_partition_date` | `MAX(_DATA_DATE)` | Transfer freshness for the row |
| `latest_report_date` | `MAX(segments_date)` per customer | Latest date present |

Bounds: a saved report must filter `report_date` to an explicit range (maximum
31 days in this template) and `LIMIT 1000`. The view itself is not limited; the
report query is.

## Prerequisites

- A Google Cloud project with billing enabled, the BigQuery API and the BigQuery
  Data Transfer Service API enabled.
- A BigQuery dataset in the intended location (the example uses `EU`).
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
export DATASET="google_ads"
export LOCATION="EU"
export CUSTOMER_ID="000-000-0000"   # replace with the owner's Ads customer ID
```

Create the dataset once:

```sh
bq --location="$LOCATION" mk --dataset "$PROJECT_ID:$DATASET"
```

Create the daily transfer with only the minimum tables:

```sh
bq mk \
  --transfer_config \
  --project_id="$PROJECT_ID" \
  --target_dataset="$DATASET" \
  --display_name="Google Ads daily paid report" \
  --data_source=google_ads \
  --table_filter="Campaign,CampaignBasicStats,Customer" \
  --schedule="every 24 hours" \
  --refresh_window_days=7 \
  --params="{\"customer_id\":\"$CUSTOMER_ID\",\"exclude_removed_items\":\"true\"}"
```

The connector is also available in the console at **BigQuery → Data transfers
→ Create transfer → Google Ads**. Select **Standard** reports, the dataset above,
a daily schedule, and the same refresh window. If the transfer uses a service
account, pass `--service_account_name` (or select it in the console) and grant
that service account read access in Google Ads.

Do not add a second scheduler. The DTS owns the daily run and retries.

## What the transfer creates

DTS creates ingestion-time partitioned tables and generated views per customer.
The table names follow the transformation reference:

- `p_ads_CampaignBasicStats_<customer_id>` — `customer_id`, `campaign_id`,
  `segments_date`, `metrics_cost_micros`, `metrics_conversions`,
  `metrics_conversions_value`, `metrics_clicks`, `metrics_impressions`,
  `_DATA_DATE`, `_LATEST_DATE`.
- `p_ads_Campaign_<customer_id>` — `campaign_id`, `campaign_name`,
  `campaign_status`, `campaign_advertising_channel_type`, `_DATA_DATE`,
  `_LATEST_DATE`.
- `p_ads_Customer_<customer_id>` — `customer_id`, `customer_currency_code`,
  `customer_time_zone`, `customer_descriptive_name`, `_DATA_DATE`,
  `_LATEST_DATE`.

Generated views such as `CampaignBasicStats_<customer_id>` are also available.
The template uses the `p_ads_` tables so it can apply the documented
`_DATA_DATE`/`_LATEST_DATE` filters. Confirm the exact names with
`bq ls "$PROJECT_ID:$DATASET"` after the first run; the connector has used
`ads_*` aliases in older samples.

## Refresh and cost

- Frequency: daily (maximum once every 24 hours).
- Refresh window: 1–30 days, default **7**. Each run rewrites/backfills the
  recent partitions; a partition is overwritten, not duplicated.
- Match tables (`Campaign`, `Customer`) are snapshotted once per day; backfills
  and refresh-window runs do not update those snapshots.
- Backfills can retrieve older history subject to Google Ads retention.
- The Google Ads connector itself is **free** under DTS transfer orchestration.
  BigQuery storage and query processing are billed normally. Use a dry run and
  an explicit date range/row limit for the first reads.

## Create the views

Copy `campaign_daily.sql` and `transfer_freshness.sql` into the owner's SQL
client, replace `PROJECT`, `DATASET` and `CUSTOMER_ID`, and run them. They are
read-only views; they do not create a transfer or change Ads data.

## First live read and reconciliation

1. Confirm the transfer and latest run:

```sh
bq ls --transfer_config --project_id="$PROJECT_ID" --transfer_location="$LOCATION"
bq show --transfer_config "projects/$PROJECT_ID/locations/$LOCATION/transferConfigs/CONFIG_ID"
bq ls --transfer_run "projects/$PROJECT_ID/locations/$LOCATION/transferConfigs/CONFIG_ID"
```

2. Dry-run the bounded report (free, no data processed):

```sh
bq query --use_legacy_sql=false --dry_run \
  'SELECT customer_id, campaign_id, report_date, cost, conversions
   FROM `PROJECT.DATASET.google_ads_campaign_daily`
   WHERE report_date BETWEEN DATE "2026-12-01" AND DATE "2026-12-07"
   LIMIT 1000'
```

3. Run the bounded report with `campaign_daily_report.sql` and an explicit
   `--parameter` range. Compare the same customer/date range in the Google Ads
   UI:

- Spend: `cost_micros / 1000000`, in `currency_code`.
- Conversions and conversions value: same conversion-action inclusion rules as
  the Ads UI; attribution and time-zone boundaries can differ.
- Freshness: `latest_partition_date` and `latest_report_date` should reflect the
  latest successful transfer. A missing date is a transfer/refresh issue, not a
  zero.
- Row count: one row per customer/campaign/date; the report limit is 1,000.

4. Re-run the dry run after any schema change. Do not query unbounded history
   during acceptance.

## Optional GA4 combination

Only if the owner already has an approved GA4 BigQuery export and trustworthy
campaign IDs are present in both datasets, join on `campaign_id` and
`report_date` in a separate owner-approved view. Do not assume GA4 campaign IDs
are populated or match Ads; do not make the Ads transfer depend on GA4.

## Ads Scripts fallback

Only if the Google-managed DTS connector is unavailable for the account. Ads
Scripts can write a bounded CSV for a manual import, but it is not the primary
path, does not replace DTS scheduling, and is out of scope for this setup.

## Track A boundary

This directory is documentation, SQL templates and a local fixture test only.
It does not add BigQuery execution, a runtime, a generated catalogue entry or
saved-report wiring. Track A owns those; it can consume
`google_ads_campaign_daily` and `google_ads_transfer_freshness` once the owner
creates the transfer and views.
