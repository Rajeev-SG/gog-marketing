-- Bounded saved-report query. Replace PROJECT and DATASET.
-- Pass @start_date and @end_date as DATE parameters; keep the 1,000-row bound.
SELECT
  customer_id,
  campaign_id,
  campaign_name,
  report_date,
  cost_micros,
  cost,
  currency_code,
  conversions,
  conversions_value,
  clicks,
  impressions,
  latest_partition_date,
  latest_report_date
FROM `PROJECT.DATASET.google_ads_campaign_daily`
WHERE report_date BETWEEN @start_date AND @end_date
ORDER BY report_date, customer_id, campaign_id
LIMIT 1000;
