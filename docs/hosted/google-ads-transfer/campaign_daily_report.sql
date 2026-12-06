-- Bounded saved-report script. Replace PROJECT and REPORTING_DATASET.
-- Pass @start_date and @end_date as DATE parameters. The ASSERT rejects a
-- range longer than 31 days instead of silently returning a hidden window.
DECLARE report_start DATE DEFAULT @start_date;
DECLARE report_end DATE DEFAULT @end_date;
ASSERT DATE_DIFF(report_end, report_start, DAY) BETWEEN 0 AND 30
  AS 'report range must be 31 days or fewer';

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
  latest_partition_time,
  latest_report_date
FROM `PROJECT.REPORTING_DATASET.google_ads_campaign_daily`
WHERE report_date BETWEEN report_start AND report_end
ORDER BY report_date, customer_id, campaign_id
LIMIT 1000;
