-- Owner-run BigQuery view for the minimum daily paid report.
-- Replace PROJECT, DATASET and CUSTOMER_ID (digits only) before running.
-- Source: BigQuery Data Transfer Service Google Ads connector.
-- The DTS connector writes p_ads_* tables; generated *_<customer_id> views
-- also exist. This template uses the tables for _DATA_DATE freshness.
CREATE OR REPLACE VIEW `PROJECT.DATASET.google_ads_campaign_daily` AS
WITH
campaign AS (
  SELECT
    customer_id,
    campaign_id,
    campaign_name,
    campaign_status,
    campaign_advertising_channel_type
  FROM `PROJECT.DATASET.p_ads_Campaign_CUSTOMER_ID`
  WHERE _DATA_DATE = _LATEST_DATE
),
account AS (
  SELECT
    customer_id,
    customer_currency_code,
    customer_time_zone
  FROM `PROJECT.DATASET.p_ads_Customer_CUSTOMER_ID`
  WHERE _DATA_DATE = _LATEST_DATE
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
    MAX(_DATA_DATE) AS latest_partition_date
  FROM `PROJECT.DATASET.p_ads_CampaignBasicStats_CUSTOMER_ID`
  WHERE _DATA_DATE >= DATE_SUB(CURRENT_DATE(), INTERVAL 31 DAY)
  GROUP BY customer_id, campaign_id, segments_date
)
SELECT
  s.customer_id,
  s.campaign_id,
  c.campaign_name,
  c.campaign_status,
  c.campaign_advertising_channel_type,
  s.segments_date AS report_date,
  a.customer_currency_code AS currency_code,
  a.customer_time_zone AS account_time_zone,
  s.cost_micros,
  ROUND(s.cost_micros / 1000000, 2) AS cost,
  s.conversions,
  s.conversions_value,
  s.clicks,
  s.impressions,
  s.latest_partition_date,
  MAX(s.segments_date) OVER (PARTITION BY s.customer_id) AS latest_report_date
FROM stats s
LEFT JOIN campaign c USING (customer_id, campaign_id)
LEFT JOIN account a USING (customer_id);
