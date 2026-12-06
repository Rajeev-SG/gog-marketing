-- Owner-run consumer view: data coverage only, not transfer health.
-- Replace PROJECT, SOURCE_DATASET, REPORTING_DATASET and CUSTOMER_ID.
CREATE OR REPLACE VIEW `PROJECT.REPORTING_DATASET.google_ads_transfer_freshness` AS
WITH latest AS (
  SELECT
    customer_id,
    campaign_id,
    segments_date,
    _PARTITIONTIME
  FROM `PROJECT.SOURCE_DATASET.p_ads_CampaignBasicStats_CUSTOMER_ID`
  QUALIFY _PARTITIONTIME = MAX(_PARTITIONTIME) OVER (
    PARTITION BY customer_id, campaign_id, segments_date
  )
)
SELECT
  customer_id,
  MAX(segments_date) AS latest_report_date,
  MAX(_PARTITIONTIME) AS latest_partition_time,
  COUNT(DISTINCT segments_date) AS days_present
FROM latest
GROUP BY customer_id;
