-- Production runner query: one bounded SELECT, no scripting.
-- Replace PROJECT and REPORTING_DATASET. Pass @start_date and @end_date as DATE.
SELECT
  customer_id,
  campaign_id,
  campaign_name,
  campaign_status_latest_snapshot,
  report_date,
  cost_micros,
  cost,
  currency_code,
  conversions,
  conversions_value,
  clicks,
  impressions,
  latest_partition_time,
  latest_report_date
FROM `PROJECT.REPORTING_DATASET.google_ads_campaign_daily`
WHERE report_date BETWEEN @start_date AND @end_date
ORDER BY report_date, customer_id, campaign_id
LIMIT 1000;
