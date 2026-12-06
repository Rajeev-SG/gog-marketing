import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(here, name), "utf8");

const view = read("campaign_daily.sql");
const freshness = read("transfer_freshness.sql");
const report = read("campaign_daily_report.sql");
const fixture = JSON.parse(read("fixtures/campaign_daily.json"));

test("view selects the documented DTS tables and minimum report fields", () => {
  for (const needle of [
    "p_ads_CampaignBasicStats_",
    "p_ads_Campaign_",
    "p_ads_Customer_",
    "metrics_cost_micros",
    "metrics_conversions",
    "metrics_conversions_value",
    "segments_date",
    "customer_currency_code",
    "customer_time_zone",
    "_DATA_DATE",
    "_LATEST_DATE",
    "DATE_SUB(CURRENT_DATE(), INTERVAL 31 DAY)",
    "latest_partition_date",
    "latest_report_date",
  ])
    assert.ok(view.includes(needle), `view is missing ${needle}`);
  assert.doesNotMatch(view, /select\s+\*/i, "view must project explicit columns");
});

test("freshness view exposes the transfer date and bounded history", () => {
  for (const needle of [
    "MAX(segments_date)",
    "MAX(_DATA_DATE)",
    "COUNT(DISTINCT segments_date)",
    "DATE_SUB(CURRENT_DATE(), INTERVAL 31 DAY)",
  ])
    assert.ok(freshness.includes(needle), `freshness view is missing ${needle}`);
});

test("saved report is date-bounded and row-bounded", () => {
  assert.match(report, /report_date BETWEEN @start_date AND @end_date/);
  assert.match(report, /LIMIT 1000/);
  assert.match(report, /ORDER BY report_date, customer_id, campaign_id/);
});

test("fixture rows aggregate to the minimum daily contract", () => {
  const groups = new Map();
  for (const row of fixture.rows) {
    const key = `${row.customer_id}\u0000${row.campaign_id}\u0000${row.report_date}`;
    const current = groups.get(key) ?? {
      customer_id: row.customer_id,
      campaign_id: row.campaign_id,
      report_date: row.report_date,
      cost_micros: 0,
      conversions: 0,
      conversions_value: 0,
      clicks: 0,
      impressions: 0,
    };
    current.cost_micros += row.cost_micros;
    current.conversions += row.conversions;
    current.conversions_value += row.conversions_value;
    current.clicks += row.clicks;
    current.impressions += row.impressions;
    groups.set(key, current);
  }
  const rows = [...groups.values()].map((row) => ({
    ...row,
    cost: Math.round((row.cost_micros / 1_000_000) * 100) / 100,
  }));
  const byCampaign = (campaignId) => rows.find((row) => row.campaign_id === campaignId);

  assert.equal(rows.length, fixture.expected.row_count);
  assert.ok(rows.length <= 1000);
  assert.equal(byCampaign("111").cost_micros, fixture.expected.campaign_111_cost_micros);
  assert.equal(byCampaign("111").cost, fixture.expected.campaign_111_cost);
  assert.equal(byCampaign("111").conversions, fixture.expected.campaign_111_conversions);
  assert.equal(
    byCampaign("111").conversions_value,
    fixture.expected.campaign_111_conversions_value,
  );
  assert.equal(byCampaign("111").clicks, fixture.expected.campaign_111_clicks);
  assert.equal(byCampaign("222").cost_micros, fixture.expected.campaign_222_cost_micros);
  assert.equal(byCampaign("222").cost, fixture.expected.campaign_222_cost);
  assert.equal(byCampaign("222").conversions, fixture.expected.campaign_222_conversions);
  assert.equal(
    rows.map((row) => row.report_date).sort().at(-1),
    fixture.expected.latest_report_date,
  );
  assert.equal(fixture.currency_code, fixture.expected.currency_code);
  assert.equal(fixture.account_time_zone, "Europe/London");
});
