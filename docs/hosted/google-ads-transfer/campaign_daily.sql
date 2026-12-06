-- Owner-run consumer view for the minimum daily paid report.
-- Replace PROJECT, SOURCE_DATASET (DTS target), REPORTING_DATASET and CUSTOMER_ID.
-- Source: BigQuery Data Transfer Service Google Ads connector.
-- Raw DTS tables are p_ads_* and are ingestion-time partitioned; use
-- _PARTITIONTIME here. Generated ads_* views use _DATA_DATE/_LATEST_DATE; do
-- not mix the two contracts.
CREATE OR REPLACE VIEW `PROJECT.REPORTING_DATASET.google_ads_campaign_daily` AS
WITH
campaign AS (
  SELECT
    customer_id,
    campaign_id,
    campaign_name,
    campaign_status,
    campaign_advertising_channel_type
  FROM `PROJECT.SOURCE_DATASET.p_ads_Campaign_CUSTOMER_ID`
  QUALIFY ROW_NUMBER() OVER (
    PARTITION BY customer_id, campaign_id
    ORDER BY _PARTITIONTIME DESC
  ) = 1
),
account AS (
  SELECT
    customer_id,
    customer_currency_code,
    customer_time_zone
  FROM `PROJECT.SOURCE_DATASET.p_ads_Customer_CUSTOMER_ID`
  QUALIFY ROW_NUMBER() OVER (
    PARTITION BY customer_id
    ORDER BY _PARTITIONTIME DESC
  ) = 1
),
stats_raw AS (
  SELECT
    customer_id,
    campaign_id,
    segments_date,
    metrics_cost_micros,
    metrics_conversions,
    metrics_conversions_value,
    metrics_clicks,
    metrics_impressions,
    _PARTITIONTIME AS partition_time
  FROM `PROJECT.SOURCE_DATASET.p_ads_CampaignBasicStats_CUSTOMER_ID`
  -- Keep every segment row from the latest partition for each key/date, but
  -- never double-count older partitions retained by refresh/backfill runs.
  QUALIFY partition_time = MAX(partition_time) OVER (
    PARTITION BY customer_id, campaign_id, segments_date
  )
),
stats AS (
  SELECT
    customer_id,
    campaign_id,
    segments_date,
    SUM(metrics_cost_micros) AS cost_micros,
    SUM(metrics_conversions) AS conversions,
    SUM(metrics_conversions_value) AS conversions_value,
    SUM(metrics_clicks) AS clicks,
    SUM(metrics_impressions) AS impressions,
    MAX(partition_time) AS latest_partition_time
  FROM stats_raw
  GROUP BY customer_id, campaign_id, segments_date
)
SELECT
  s.customer_id,
  s.campaign_id,
  c.campaign_name,
  c.campaign_status AS campaign_status_latest_snapshot,
  c.campaign_advertising_channel_type,
  s.segments_date AS report_date,
  a.customer_currency_code AS currency_code,
  a.customer_time_zone AS account_time_zone,
  s.cost_micros,
  s.cost_micros / 1000000 AS cost,
  s.conversions,
  s.conversions_value,
  s.clicks,
  s.impressions,
  s.latest_partition_time,
  MAX(s.segments_date) OVER (PARTITION BY s.customer_id) AS latest_report_date
FROM stats s
LEFT JOIN campaign c USING (customer_id, campaign_id)
LEFT JOIN account a USING (customer_id);
