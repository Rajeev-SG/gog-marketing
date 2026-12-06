# `gog analytics`

> Generated from `gog schema --json`. Do not edit this page by hand; run `make docs-commands`.

Google Analytics

## Usage

```bash
gog analytics (ga) <command> [flags]
```

## Parent

- [gog](gog.md)

## Subcommands

- [gog analytics access-report](gog-analytics-access-report.md) - Read GA4 data-access reports
- [gog analytics account-resources](gog-analytics-account-resources.md) - Read full GA4 account resources
- [gog analytics accounts](gog-analytics-accounts.md) - List GA4 account summaries
- [gog analytics adsense-links](gog-analytics-adsense-links.md) - Read GA4 AdSense links
- [gog analytics annotations](gog-analytics-annotations.md) - Read GA4 reporting data annotations
- [gog analytics attribution](gog-analytics-attribution.md) - Read GA4 attribution settings
- [gog analytics audience-exports](gog-analytics-audience-exports.md) - GA4 audience exports (Analytics Data API)
- [gog analytics audience-lists](gog-analytics-audience-lists.md) - GA4 audience lists (Data API alpha)
- [gog analytics audiences](gog-analytics-audiences.md) - GA4 audience definitions
- [gog analytics batch](gog-analytics-batch.md) - Run up to five GA4 reports in one batch
- [gog analytics batch-pivot](gog-analytics-batch-pivot.md) - Run up to five GA4 pivot reports in one batch
- [gog analytics bigquery-links](gog-analytics-bigquery-links.md) - Read GA4 BigQuery links
- [gog analytics calculated-metrics](gog-analytics-calculated-metrics.md) - Read GA4 calculated metrics
- [gog analytics change-history](gog-analytics-change-history.md) - Read GA4 account change history
- [gog analytics channel-groups](gog-analytics-channel-groups.md) - Read GA4 channel group definitions
- [gog analytics compatibility](gog-analytics-compatibility.md) - Check GA4 dimension and metric compatibility
- [gog analytics conversion-events](gog-analytics-conversion-events.md) - Read GA4 conversion events
- [gog analytics custom-dimensions](gog-analytics-custom-dimensions.md) - GA4 custom dimensions
- [gog analytics custom-metrics](gog-analytics-custom-metrics.md) - GA4 custom metrics
- [gog analytics data-sharing](gog-analytics-data-sharing.md) - Read GA4 account data-sharing settings
- [gog analytics datastreams](gog-analytics-datastreams.md) - GA4 data streams
- [gog analytics dv360-link-proposals](gog-analytics-dv360-link-proposals.md) - Read GA4 Display & Video 360 link proposals
- [gog analytics dv360-links](gog-analytics-dv360-links.md) - Read GA4 Display & Video 360 advertiser links
- [gog analytics event-edit-rules](gog-analytics-event-edit-rules.md) - Read GA4 event edit rules
- [gog analytics event-rules](gog-analytics-event-rules.md) - Read GA4 event creation rules
- [gog analytics expanded-datasets](gog-analytics-expanded-datasets.md) - Read GA4 expanded data sets
- [gog analytics firebase-links](gog-analytics-firebase-links.md) - Read GA4 Firebase links
- [gog analytics funnel](gog-analytics-funnel.md) - Run a GA4 alpha funnel report
- [gog analytics google-signals](gog-analytics-google-signals.md) - Read GA4 Google Signals settings
- [gog analytics googleads-links](gog-analytics-googleads-links.md) - GA4 Google Ads links
- [gog analytics keyevents](gog-analytics-keyevents.md) - GA4 key events
- [gog analytics measurement-protocol-secrets](gog-analytics-measurement-protocol-secrets.md) - Read GA4 Measurement Protocol secrets
- [gog analytics metadata](gog-analytics-metadata.md) - GA4 Analytics Data API metadata
- [gog analytics pivot](gog-analytics-pivot.md) - Run a GA4 pivot report (Analytics Data API)
- [gog analytics properties](gog-analytics-properties.md) - GA4 properties
- [gog analytics quotas](gog-analytics-quotas.md) - GA4 property quota snapshot (Data API alpha)
- [gog analytics realtime](gog-analytics-realtime.md) - Run a GA4 realtime report (e.g. eventName/eventCount)
- [gog analytics recurring-audience-lists](gog-analytics-recurring-audience-lists.md) - GA4 recurring audience lists (Data API alpha)
- [gog analytics report](gog-analytics-report.md) - Run a GA4 report (Analytics Data API)
- [gog analytics report-tasks](gog-analytics-report-tasks.md) - GA4 asynchronous report tasks (Data API alpha)
- [gog analytics reporting-identity](gog-analytics-reporting-identity.md) - Read GA4 reporting identity settings
- [gog analytics retention](gog-analytics-retention.md) - GA4 retention settings
- [gog analytics rollup-source-links](gog-analytics-rollup-source-links.md) - Read GA4 rollup property source links
- [gog analytics searchads-links](gog-analytics-searchads-links.md) - Read GA4 Search Ads 360 links
- [gog analytics skadnetwork-schema](gog-analytics-skadnetwork-schema.md) - Read GA4 SKAdNetwork conversion value schemas
- [gog analytics subproperty-filters](gog-analytics-subproperty-filters.md) - Read GA4 subproperty event filters
- [gog analytics subproperty-sync](gog-analytics-subproperty-sync.md) - Read GA4 subproperty sync configurations
- [gog analytics user-data-settings](gog-analytics-user-data-settings.md) - Read GA4 user-provided data settings

## Flags

| Flag | Type | Default | Help |
| --- | --- | --- | --- |
| `--access-token` | `string` |  | Use provided access token directly (bypasses stored refresh tokens; token expires in ~1h) |
| `-a`<br>`--account`<br>`--acct` | `string` |  | Account email, alias, or auto for authenticated Google API commands |
| `--client` | `string` |  | OAuth client name (selects stored credentials + token bucket) |
| `--color` | `string` | auto | Color output: auto\|always\|never |
| `--connection` | `string` |  | Named connection supplying default account/client/quota/billing settings (see gog connection) |
| `--disable-commands` | `string` |  | Comma-separated list of disabled commands; dot paths allowed |
| `-n`<br>`--dry-run`<br>`--dryrun`<br>`--noop`<br>`--preview` | `bool` |  | Do not make changes; print intended actions and exit successfully |
| `--enable-commands` | `string` |  | Comma-separated list of enabled command prefixes; dot paths allowed (restricts CLI) |
| `--enable-commands-exact` | `string` |  | Comma-separated list of exact enabled commands; dot paths allowed and parent commands do not enable children |
| `-y`<br>`--force`<br>`--assume-yes`<br>`--yes` | `bool` |  | Skip confirmations for destructive commands |
| `--gmail-no-send` | `bool` | false | Block Gmail send operations (agent safety) |
| `-h`<br>`--help` | `kong.helpFlag` |  | Show context-sensitive help. |
| `--home` | `string` |  | Override gogcli config/data/state/cache root (equivalent to GOG_HOME) |
| `-j`<br>`--json`<br>`--machine` | `bool` | false | Output JSON to stdout (best for scripting) |
| `--no-input`<br>`--non-interactive`<br>`--noninteractive` | `bool` |  | Never prompt; fail instead (useful for CI) |
| `-p`<br>`--plain`<br>`--tsv` | `bool` | false | Output stable, parseable text to stdout (TSV; no colors) |
| `--quota-project` | `string` |  | Google Cloud project to bill for API usage (sent as X-Goog-User-Project; some APIs require it with --access-token or ADC) |
| `--readonly` | `bool` | false | Block mutating API requests at runtime; auth add also requests read-only OAuth scopes |
| `--results-only` | `bool` |  | In JSON mode, emit only the primary result (drops envelope fields like nextPageToken) |
| `--select`<br>`--pick`<br>`--project` | `string` |  | In JSON mode, select comma-separated fields (best-effort; supports dot paths). Desire path: use --fields for most commands. |
| `-v`<br>`--verbose` | `bool` |  | Enable verbose logging |
| `--version` | `kong.VersionFlag` |  | Print version and exit |
| `--wrap-untrusted` | `bool` | false | In JSON/raw output, wrap fetched text fields in external untrusted-content markers |

## See Also

- [gog](gog.md)
- [Command index](README.md)
