-- Owner-run BigQuery view: one freshness row per Ads customer.
-- Replace PROJECT, DATASET and CUSTOMER_ID before running.
CREATE OR REPLACE VIEW `PROJECT.DATASET.google_ads_transfer_freshness` AS
SELECT
  customer_id,
  MAX(segments_date) AS latest_report_date,
  MAX(_DATA_DATE) AS latest_partition_date,
  COUNT(DISTINCT segments_date) AS days_present
FROM `PROJECT.DATASET.p_ads_CampaignBasicStats_CUSTOMER_ID`
WHERE _DATA_DATE >= DATE_SUB(CURRENT_DATE(), INTERVAL 31 DAY)
GROUP BY customer_id;
