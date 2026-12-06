import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(here, name), "utf8");

const view = read("campaign_daily.sql");
const viewCode = view.replace(/--.*$/gm, "");
const freshness = read("transfer_freshness.sql");
const report = read("campaign_daily_report.sql");
const reportCheck = read("campaign_daily_report_check.sql");
const docs = read("README.md");
const fixture = JSON.parse(read("fixtures/campaign_daily.json"));
const source = JSON.parse(read("fixtures/source_rows.json"));

const schema = {
  p_ads_Campaign: [
    "customer_id",
    "campaign_id",
    "campaign_name",
    "campaign_status",
    "campaign_advertising_channel_type",
    "_PARTITIONTIME",
  ],
  p_ads_CampaignBasicStats: [
    "customer_id",
    "campaign_id",
    "segments_date",
    "metrics_cost_micros",
    "metrics_conversions",
    "metrics_conversions_value",
    "metrics_clicks",
    "metrics_impressions",
    "_PARTITIONTIME",
  ],
  p_ads_Customer: [
    "customer_id",
    "customer_currency_code",
    "customer_time_zone",
    "_PARTITIONTIME",
  ],
};

test("SQL uses exactly the raw Ads tables with _PARTITIONTIME", () => {
  const tables = new Set([...view.matchAll(/p_ads_([A-Za-z]+)_CUSTOMER_ID/g)].map((m) => m[1]));
  assert.deepEqual([...tables].sort(), Object.keys(schema).map((name) => name.replace("p_ads_", "")).sort());
  for (const columns of Object.values(schema))
    for (const column of columns) assert.ok(viewCode.includes(column), `view is missing ${column}`);
  assert.match(viewCode, /_PARTITIONTIME/);
  assert.doesNotMatch(viewCode, /_DATA_DATE|_LATEST_DATE/, "raw tables must not use generated-view columns");
  assert.doesNotMatch(viewCode, /DATE_SUB|CURRENT_DATE/, "view must not hide a rolling window");
  assert.match(viewCode, /cost_micros \/ 1000000 AS cost/);
  assert.doesNotMatch(viewCode, /ROUND\(/, "cost_micros is canonical");
  assert.match(viewCode, /REPORTING_DATASET/);
  assert.match(viewCode, /SOURCE_DATASET/);
});

test("partition pseudo-column is aliased and consumed by alias", () => {
  for (const [name, sql] of [
    ["campaign_daily.sql", viewCode],
    ["transfer_freshness.sql", freshness],
  ]) {
    assert.match(sql, /_PARTITIONTIME AS partition_time/, `${name} must project the alias`);
    assert.match(sql, /QUALIFY partition_time = MAX\(partition_time\)/, `${name} must qualify on the alias`);
    assert.doesNotMatch(sql, /QUALIFY _PARTITIONTIME/, `${name} must not qualify on the pseudo-column`);
    assert.doesNotMatch(sql, /MAX\(_PARTITIONTIME\)/, `${name} must not aggregate the pseudo-column`);
  }
  assert.match(viewCode, /MAX\(partition_time\) AS latest_partition_time/);
  assert.match(freshness, /MAX\(partition_time\) AS latest_partition_time/);
});

test("freshness view exposes coverage, not transfer health", () => {
  for (const needle of ["MAX(segments_date)", "MAX(partition_time)", "COUNT(DISTINCT segments_date)"])
    assert.ok(freshness.includes(needle), `freshness view is missing ${needle}`);
  assert.doesNotMatch(freshness, /DATE_SUB|CURRENT_DATE/);
});

test("saved report check rejects out-of-window ranges; runner stays one statement", () => {
  assert.match(reportCheck, /ASSERT DATE_DIFF\(report_end, report_start, DAY\) BETWEEN 0 AND 30/);
  assert.match(reportCheck, /report_date BETWEEN report_start AND report_end/);
  assert.match(reportCheck, /LIMIT 1000/);
  assert.match(reportCheck, /ORDER BY report_date, customer_id, campaign_id/);
  assert.match(report, /report_date BETWEEN @start_date AND @end_date/);
  assert.match(report, /LIMIT 1000/);
  assert.match(report, /ORDER BY report_date, customer_id, campaign_id/);
  assert.doesNotMatch(report, /ASSERT|DECLARE/, "production runner must be a single bounded statement");
});

test("docs separate health, coverage, no activity, stale and missing", () => {
  for (const needle of [
    "latest DTS transfer run",
    "latest_report_date",
    "No activity",
    "Stale",
    "Missing",
    "REPORTING_DATASET",
    "dataViewer",
    "jobUser",
    "jobs.query",
    "bigquery.readonly",
    "tabledata.list",
    "exclude_removed_items",
    "never sum spend across different",
    "campaign_status_latest_snapshot",
    "no dashes",
    "Live verification gap",
    "synthetic",
    "ASSERT",
    "single statement",
  ])
    assert.ok(docs.includes(needle), `README is missing ${needle}`);
});

test("synthetic source fixture matches the raw DTS schemas", () => {
  assert.equal(source.synthetic, true);
  for (const [name, columns] of Object.entries(schema)) {
    const table = source.tables[`${name}_<customer_id>`];
    assert.ok(table, `source fixture is missing ${name}`);
    assert.deepEqual(
      table.columns.map((column) => column.name).sort(),
      [...columns].sort(),
      `${name} columns drift from the view contract`,
    );
    assert.ok(table.rows.length > 0, `${name} needs at least one row`);
  }
  const stats = source.tables["p_ads_CampaignBasicStats_<customer_id>"];
  const partitions = stats.rows.map((row) => row._PARTITIONTIME);
  assert.ok(new Set(partitions).size > 1, "fixture must include multiple partitions");
  assert.ok(
    stats.rows.some((row) => row.metrics_cost_micros === 0 && row.metrics_impressions === 0),
    "fixture must include an inactive/empty campaign row",
  );
  assert.ok(
    stats.rows.filter((row) => row.campaign_id === 111 && row.segments_date === "2026-12-01")
      .length > 1,
    "fixture must include duplicate segments for the same key",
  );
  assert.equal(source.expected_output, "fixtures/campaign_daily.json");
});

test("fixture keeps the latest partition per key and includes inactive/empty rows", () => {
  const latest = new Map();
  for (const row of fixture.rows) {
    const key = `${row.customer_id}\u0000${row.campaign_id}\u0000${row.report_date}`;
    const current = latest.get(key);
    if (!current || row.partition_time > current.partition_time) latest.set(key, row);
  }
  const groups = new Map();
  for (const row of fixture.rows) {
    const key = `${row.customer_id}\u0000${row.campaign_id}\u0000${row.report_date}`;
    const winner = latest.get(key);
    if (!winner || row.partition_time !== winner.partition_time) continue;
    const group = groups.get(key) ?? {
      customer_id: row.customer_id,
      campaign_id: row.campaign_id,
      campaign_status: row.campaign_status,
      report_date: row.report_date,
      cost_micros: 0,
      conversions: 0,
      conversions_value: 0,
      clicks: 0,
      impressions: 0,
    };
    group.cost_micros += row.cost_micros;
    group.conversions += row.conversions;
    group.conversions_value += row.conversions_value;
    group.clicks += row.clicks;
    group.impressions += row.impressions;
    groups.set(key, group);
  }
  const rows = [...groups.values()].map((row) => ({
    ...row,
    cost: row.cost_micros / 1_000_000,
  }));
  const byCampaign = (campaignId) => rows.find((row) => row.campaign_id === campaignId);

  assert.equal(rows.length, fixture.expected.row_count);
  assert.equal(byCampaign("111").cost_micros, fixture.expected.campaign_111_cost_micros);
  assert.equal(byCampaign("111").cost, fixture.expected.campaign_111_cost);
  assert.equal(byCampaign("111").conversions, fixture.expected.campaign_111_conversions);
  assert.equal(
    byCampaign("111").conversions_value,
    fixture.expected.campaign_111_conversions_value,
  );
  assert.equal(byCampaign("111").clicks, fixture.expected.campaign_111_clicks);
  assert.equal(byCampaign("222").cost_micros, fixture.expected.campaign_222_cost_micros);
  assert.equal(byCampaign("222").campaign_status, fixture.expected.campaign_222_status);
  assert.equal(
    rows.map((row) => row.report_date).sort().at(-1),
    fixture.expected.latest_report_date,
  );
  assert.equal(fixture.currency_code, fixture.expected.currency_code);
  assert.equal(fixture.account_time_zone, "Europe/London");
});

test("transfer health and data coverage are distinct states", () => {
  const now = Date.parse(fixture.now);
  const health = (transfer) => {
    if (!transfer.last_success_at || transfer.last_status !== "SUCCEEDED") return "missing";
    return now - Date.parse(transfer.last_success_at) > 36 * 3600_000 ? "stale" : "healthy";
  };
  const coverage = (transfer) => (transfer.rows.length ? "present" : "none");

  assert.equal(health(fixture.transfers.healthy), "healthy");
  assert.equal(coverage(fixture.transfers.healthy), "present");
  assert.equal(health(fixture.transfers.no_activity), "healthy");
  assert.equal(coverage(fixture.transfers.no_activity), "none");
  assert.equal(health(fixture.transfers.stale), "stale");
  assert.equal(coverage(fixture.transfers.stale), "present");
  assert.equal(health(fixture.transfers.missing), "missing");
  assert.equal(coverage(fixture.transfers.missing), "none");
  assert.notEqual(health(fixture.transfers.no_activity), health(fixture.transfers.stale));
});
