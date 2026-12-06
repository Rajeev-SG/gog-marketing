# Analytics and Search Console method coverage

Checked-in coverage matrix for every method in the GA4 Admin v1alpha, GA4 Data
v1beta/v1alpha and Search Console v1 discovery snapshots. Snapshots were
fetched on 6 December 2026 from the official discovery documents:

- [GA4 Admin v1alpha](https://analyticsadmin.googleapis.com/$discovery/rest?version=v1alpha) — revision `20261202`, 166 methods
- [GA4 Data v1beta](https://analyticsdata.googleapis.com/$discovery/rest?version=v1beta) — revision `20261202`, 11 methods
- [GA4 Data v1alpha](https://analyticsdata.googleapis.com/$discovery/rest?version=v1alpha) — revision `20261202`, 16 methods
- [Search Console v1](https://searchconsole.googleapis.com/$discovery/rest?version=v1) — revision `20261202`, 11 methods

The approved scope set is `analytics.readonly`, `analytics.edit`,
`webmasters.readonly` and `webmasters`
(`internal/hosted/policy/services.json`). Analytics scopes are Google
*sensitive* scopes, not restricted scopes; Search Console scopes are
non-sensitive. This change adds no scope, requests no consent and changes no
grant.

## Summary

| API | Methods | Implemented | Remaining | Notes |
|---|---:|---:|---:|---|
| GA4 Data v1beta | 11 | 11 | 0 | Audience export list/get/query/create added; create is a guarded write with exact-argument approval and is excluded from the read-only transport. The seven report methods already existed. |
| GA4 Data v1alpha | 16 | 12 | 4 | Typed REST adapter for quotas, report tasks, audience lists and recurring audience lists; three methods are covered by existing v1beta commands; `properties.chat` needs an unconsented scope. |
| GA4 Admin v1alpha | 166 | 94 | 72 | 46 reads, 29 configuration writes and 11 cross-party link operations added; cross-party writes are CLI-only pending verified partner grants. 30 capabilities are served by existing v1beta commands; the rest are access-scope gaps, deletes, provisioning or legal surfaces. |
| Search Console v1 | 11 | 10 | 1 | `urlTestingTools.mobileFriendlyTest` was retired by Google on 1 December 2023 and declares no OAuth scopes ([primary notice](https://developers.google.com/search/blog/2023/04/page-experience-in-search), [retired notice](https://developers.google.com/search/blog/2016/05/a-new-mobile-friendly-testing-tool)). |

Scope class by API: GA4 Data advertises `analytics` and `analytics.readonly`;
GA4 Admin advertises `analytics.edit`, `analytics.readonly` and, for access
bindings only, `analytics.manage.users[.readonly]`; Search Console advertises
`webmasters` and `webmasters.readonly`.

### Prerequisites and role gates

These are documented prerequisites, not automatic exclusions:

- Every Admin read needs the property or account to be visible to the
  signed-in identity. A successful call can still return an empty list when the
  feature is not enabled or the property has no such resources.
- Cross-party link writes additionally need the partner-side resource to exist
  and be visible to the calling identity: the DV360/SA360 advertiser, the
  AdSense client, the Firebase project, or the BigQuery project/dataset. The
  link proposal approval is the owner's explicit grant to that advertiser.
- Display & Video 360 links and proposals, Search Ads 360 links, rollup property
  source links, subproperty event filters/sync configs and expanded data sets
  are Analytics 360, subproperty or linked-product surfaces. Without the
  entitlement Google returns an empty result or a permission error; the adapter
  is still correct and the gap is account configuration.
- Access reports include 360-only dimensions (for example `accessMechanism`,
  `epochTimeMicros`, `userIP`). They are accepted and return an empty result
  without the entitlement.
- Admin writes additionally need `can_edit` on the property or account. Access
  bindings need the separate `analytics.manage.users[.readonly]` grant.
- Search Console reads need siteOwner/full or restricted site permission;
  sitemap and site writes need the full `webmasters` scope.
- Analytics scopes are Google **sensitive** scopes and the public-launch gate is
  Google sensitive-scope verification, not a paid third-party security
  assessment. No method in this matrix is restricted-scope or
  audit-assessment-blocked.

## Added tools

| API | Methods | Native command | Hosted tools |
|---|---|---|---|
| Admin v1alpha | `accountSummaries` and account inventory | `gog analytics account-resources list/get` | `analytics_account-resources_list/get` |
| Admin v1alpha | `accounts.searchChangeHistoryEvents` | `gog analytics change-history` | CLI only — agent exposure gated |
| Admin v1alpha | `accounts.runAccessReport`, `properties.runAccessReport` | `gog analytics access-report account/property` | CLI only — agent exposure gated |
| Admin v1alpha | `getAttributionSettings` | `gog analytics attribution get` | `analytics_attribution_get` |
| Admin v1alpha | `getGoogleSignalsSettings` | `gog analytics google-signals get` | `analytics_google-signals_get` |
| Admin v1alpha | `getReportingIdentitySettings` | `gog analytics reporting-identity get` | `analytics_reporting-identity_get` |
| Admin v1alpha | `getUserProvidedDataSettings` | `gog analytics user-data-settings get` | `analytics_user-data-settings_get` |
| Admin v1alpha | `accounts.getDataSharingSettings` | `gog analytics data-sharing get <accounts/ID>` | `analytics_data-sharing_get` |
| Admin v1alpha | `adSenseLinks`, `calculatedMetrics`, `conversionEvents`, `displayVideo360AdvertiserLinks`, `displayVideo360AdvertiserLinkProposals`, `expandedDataSets`, `reportingDataAnnotations`, `rollupPropertySourceLinks`, `searchAds360Links`, `subpropertyEventFilters`, `subpropertySyncConfigs` list/get | `gog analytics <family> list/get` | `analytics_<family>_list/get` |
| Admin v1alpha | `firebaseLinks.list` | `gog analytics firebase-links list` | `analytics_firebase-links_list` |
| Admin v1alpha | `dataStreams.eventEditRules`, `measurementProtocolSecrets`, `sKAdNetworkConversionValueSchema` list/get | `gog analytics <family> list/get` | `analytics_<family>_list/get` |
| Admin v1alpha | `dataStreams.getGlobalSiteTag`, `getEnhancedMeasurementSettings`, `getDataRedactionSettings` | `gog analytics datastreams global-site-tag/enhanced-measurement/data-redaction get` | `analytics_datastreams_*_get` |
| Data v1beta | `audienceExports.list/get/create` | `gog analytics audience-exports list/get/create` | `analytics_audience-exports_list/get/create` |
| Data v1beta | `audienceExports.query` | `gog analytics audience-exports query` | CLI only — agent exposure gated |
| Admin v1alpha | `properties.updateAttributionSettings` | `gog analytics attribution update` | `analytics_attribution_update` |
| Admin v1alpha | `properties.updateGoogleSignalsSettings` | `gog analytics google-signals update` | `analytics_google-signals_update` |
| Admin v1alpha | `properties.updateReportingIdentitySettings` | `gog analytics reporting-identity update` | `analytics_reporting-identity_update` |
| Admin v1alpha | `accounts.patch` | `gog analytics account-resources update` | `analytics_account-resources_update` |
| Admin v1alpha | `expandedDataSets.create/patch` | `gog analytics expanded-datasets create/update` | `analytics_expanded-datasets_*` |
| Admin v1alpha | `rollupPropertySourceLinks.create` | `gog analytics rollup-source-links create` | CLI only — dual-property authorization pending |
| Admin v1alpha | `calculatedMetrics.create/patch` | `gog analytics calculated-metrics create/update` | `analytics_calculated-metrics_*` |
| Admin v1alpha | `conversionEvents.create/patch` | `gog analytics conversion-events create/update` | `analytics_conversion-events_*` |
| Admin v1alpha | `subpropertySyncConfigs.patch` | `gog analytics subproperty-sync update` | `analytics_subproperty-sync_update` |
| Admin v1alpha | `dataStreams.updateEnhancedMeasurementSettings`, `updateDataRedactionSettings` | `gog analytics datastreams enhanced-measurement/data-redaction update` | `analytics_datastreams_*_update` |
| Admin v1alpha | `channelGroups.create/patch` | `gog analytics channel-groups create/update` | `analytics_channel-groups_*` |
| Admin v1alpha | `eventCreateRules.create/patch` | `gog analytics event-rules create/update` | `analytics_event-rules_*` |
| Admin v1alpha | `eventEditRules.create/patch/reorder` | `gog analytics event-edit-rules create/update/reorder` | `analytics_event-edit-rules_*` |
| Admin v1alpha | `measurementProtocolSecrets.create/patch` | `gog analytics measurement-protocol-secrets create/update` | `analytics_measurement-protocol-secrets_*` |
| Admin v1alpha | `subpropertyEventFilters.create/patch` | `gog analytics subproperty-filters create/update` | CLI only — dual-property authorization pending |
| Admin v1alpha | `reportingDataAnnotations.create/patch` | `gog analytics annotations create/update` | `analytics_annotations_*` |
| Admin v1alpha | `sKAdNetworkConversionValueSchema.create/patch` | `gog analytics skadnetwork-schema create/update` | `analytics_skadnetwork-schema_*` |
| Admin v1alpha | `displayVideo360AdvertiserLinks.create/patch` | `gog analytics dv360-links create/update` | CLI only — verified partner grant pending |
| Admin v1alpha | `displayVideo360AdvertiserLinkProposals.create/approve/cancel` | `gog analytics dv360-link-proposals create/approve/cancel` | CLI only — verified partner grant pending |
| Admin v1alpha | `searchAds360Links.create/patch` | `gog analytics searchads-links create/update` | CLI only — verified partner grant pending |
| Admin v1alpha | `adSenseLinks.create` | `gog analytics adsense-links create` | CLI only — verified partner grant pending |
| Admin v1alpha | `firebaseLinks.create` | `gog analytics firebase-links create` | CLI only — verified partner grant pending |
| Admin v1alpha | `bigQueryLinks.create/patch` | `gog analytics bigquery-links create/update` | CLI only — verified partner grant pending |
| Data v1alpha | `getPropertyQuotasSnapshot` | `gog analytics quotas get` | `analytics_quotas_get` |
| Data v1alpha | `reportTasks.list/get/query/create` | `gog analytics report-tasks list/get/query/create` | `analytics_report-tasks_*` |
| Data v1alpha | `audienceLists.list/get/create` | `gog analytics audience-lists list/get/create` | `analytics_audience-lists_list/get/create` |
| Data v1alpha | `audienceLists.query` | `gog analytics audience-lists query` | CLI only — agent exposure gated |
| Data v1alpha | `recurringAudienceLists.list/get/create` | `gog analytics recurring-audience-lists list/get/create` | `analytics_recurring-audience-lists_*` |

The Data v1alpha methods remain absent from the generated Go client even at
`google.golang.org/api v0.317.0` (the package exposes only six v1alpha
functions), so this slice does not bump the SDK. It uses a local typed adapter
modelled on `analytics_funnel.go`, with fixed methods and paths, bounded
bodies, no caller-supplied URL and no raw proxy.

### Security boundaries

- **Measurement Protocol secrets.** `secretValue` is never returned by normal
  CLI, local MCP or hosted output. List/get project only `name`,
  `displayName` and a `secret_value_present` marker. There is no reveal flag in
  this slice; the secret remains visible only in the Google Analytics UI.
- **User-level audience rows (agent exposure gated).** Audience export,
  audience-list, access-report and change-history commands remain available on
  the CLI with an explicit human `--user-level` flag, but their MCP/hosted tools
  are filtered out of local and hosted catalogues. No agent mode, tool grant or
  delete/replace/publish permission can enable them until a distinct,
  explicitly disclosed exposure permission and revoke path are approved with
  the #159 UI work. This is a local product-safety decision, not a Google scope
  blocker. Defaults remain 100 rows and hosted caps 1,000 if re-enabled.
- **Change history** hosted calls are a single bounded page (max 200, no
  `all`); the native `--all` loop stops at 1,000 events.
- **Audience export creation** is exposed only as a write. It uses the reviewed
  exact audience/dimension body admission, a write grant, one-use
  exact-argument approval in every mode including Custom, and is never allowed
  by the read-only transport (only the exact `:query` POST is).
- Data v1alpha creates are guarded writes: typed bodies, exact property paths,
  `--read-only`/`--dry-run` enforcement, no automatic retries, and one-use
  exact-argument approval in Custom as well as direct modes. The hosted
  admission pins report-task dimensions, metrics and date range, and audience
  list audience/dimensions to the approved arguments, and rejects webhooks,
  foreign audiences and unknown fields.

## Admin v1alpha remaining matrix

Status meanings:

- `implemented` — served by a native command, hosted tool and exact runner
  binding.
- `implemented_cli_only` — native command exists, but agent exposure is
  intentionally disabled pending a distinct exposure permission.
- `covered_by_v1beta` — the same capability is already served by an existing
  Admin v1beta native command; the v1alpha method is a duplicate surface.
- `missing_scope_consent` — official method needs
  `analytics.manage.users[.readonly]`, which is not approved or consented.
- `write_pending` — configuration write; needs `analytics.edit`, exact
  tool/property write grant and one-use exact-argument approval.
- `destructive_pending` — deletes or irreversibly removes data; needs
  destructive permission and explicit approval.
- `external_link_pending` — creates, approves, cancels or removes a link to
  another Google product/account; changes access for another party.
- `provisioning_pending` — creates an account, property, subproperty or rollup
  across resources; needs cross-resource authority design.
- `legal_pending` — a legal acknowledgement, not a mechanical adapter.

| Family | Methods | HTTP | Status | Rationale |
|---|---|---|---|---|
| `accountSummaries` | `accountSummaries.list` | GET | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `accounts` | `accounts.list`, `accounts.get`, `accounts.searchChangeHistoryEvents`, `accounts.getDataSharingSettings`, `accounts.runAccessReport`, `accounts.patch` | GET, PATCH, POST | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `accounts` | `accounts.provisionAccountTicket` | POST | `provisioning_pending` | Creates an account, property, subproperty or rollup across resources; needs cross-resource authority design. |
| `accounts` | `accounts.delete` | DELETE | `destructive_pending` | Deletes or irreversibly removes data. Needs destructive permission, explicit approval and a review that the native delete is intended. Not implemented or executed. |
| `accounts.accessBindings` | `accounts.accessBindings.list`, `accounts.accessBindings.batchCreate`, `accounts.accessBindings.batchDelete`, `accounts.accessBindings.get`, `accounts.accessBindings.batchUpdate`, `accounts.accessBindings.create`, `accounts.accessBindings.delete`, `accounts.accessBindings.patch`, `accounts.accessBindings.batchGet` | DELETE, GET, PATCH, POST | `missing_scope_consent` | Official method requires analytics.manage.users or analytics.manage.users.readonly, absent from the approved scope set. Documented, not added; needs a consent decision. |
| `properties` | `properties.createRollupProperty`, `properties.provisionSubproperty` | POST | `provisioning_pending` | Creates an account, property, subproperty or rollup across resources; needs cross-resource authority design. |
| `properties` | `properties.patch`, `properties.getDataRetentionSettings`, `properties.list`, `properties.get`, `properties.updateDataRetentionSettings`, `properties.create` | GET, PATCH, POST | `covered_by_v1beta` | Capability is served by the existing Admin v1beta native command; the v1alpha method is a duplicate surface. |
| `properties` | `properties.getUserProvidedDataSettings`, `properties.runAccessReport`, `properties.updateGoogleSignalsSettings`, `properties.getGoogleSignalsSettings`, `properties.updateReportingIdentitySettings`, `properties.updateAttributionSettings`, `properties.getAttributionSettings`, `properties.getReportingIdentitySettings` | GET, PATCH, POST | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties` | `properties.acknowledgeUserDataCollection` | POST | `legal_pending` | Legal acknowledgement of user-data collection; a product/legal decision, not a mechanical adapter. |
| `properties` | `properties.delete`, `properties.submitUserDeletion` | DELETE, POST | `destructive_pending` | Deletes or irreversibly removes data. Needs destructive permission, explicit approval and a review that the native delete is intended. Not implemented or executed. |
| `properties.expandedDataSets` | `properties.expandedDataSets.create`, `properties.expandedDataSets.list`, `properties.expandedDataSets.patch`, `properties.expandedDataSets.get` | GET, PATCH, POST | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.expandedDataSets` | `properties.expandedDataSets.delete` | DELETE | `destructive_pending` | Deletes or irreversibly removes data. Needs destructive permission, explicit approval and a review that the native delete is intended. Not implemented or executed. |
| `properties.rollupPropertySourceLinks` | `properties.rollupPropertySourceLinks.delete` | DELETE | `destructive_pending` | Deletes or irreversibly removes data. Needs destructive permission, explicit approval and a review that the native delete is intended. Not implemented or executed. |
| `properties.rollupPropertySourceLinks` | `properties.rollupPropertySourceLinks.list`, `properties.rollupPropertySourceLinks.get` | GET | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.rollupPropertySourceLinks` | `properties.rollupPropertySourceLinks.create` | POST | `implemented_cli_only` | Embeds a second property ID; agent exposure disabled until dual-property approval exists. |
| `properties.customDimensions` | `properties.customDimensions.create`, `properties.customDimensions.patch`, `properties.customDimensions.get`, `properties.customDimensions.archive`, `properties.customDimensions.list` | GET, PATCH, POST | `covered_by_v1beta` | Capability is served by the existing Admin v1beta native command; the v1alpha method is a duplicate surface. |
| `properties.calculatedMetrics` | `properties.calculatedMetrics.list`, `properties.calculatedMetrics.get`, `properties.calculatedMetrics.create`, `properties.calculatedMetrics.patch` | GET, PATCH, POST | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.calculatedMetrics` | `properties.calculatedMetrics.delete` | DELETE | `destructive_pending` | Deletes or irreversibly removes data. Needs destructive permission, explicit approval and a review that the native delete is intended. Not implemented or executed. |
| `properties.displayVideo360AdvertiserLinks` | `properties.displayVideo360AdvertiserLinks.delete` | DELETE | `destructive_pending` | Deletes or irreversibly removes data. Needs destructive permission, explicit approval and a review that the native delete is intended. Not implemented or executed. |
| `properties.displayVideo360AdvertiserLinks` | `properties.displayVideo360AdvertiserLinks.list`, `properties.displayVideo360AdvertiserLinks.get` | GET | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.displayVideo360AdvertiserLinks` | `properties.displayVideo360AdvertiserLinks.create`, `properties.displayVideo360AdvertiserLinks.patch` | POST, PATCH | `implemented_cli_only` | Partner grant absent; CLI-only until a verified partner resource grant exists. |
| `properties.subpropertySyncConfigs` | `properties.subpropertySyncConfigs.list`, `properties.subpropertySyncConfigs.get`, `properties.subpropertySyncConfigs.patch` | GET, PATCH | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.customMetrics` | `properties.customMetrics.create`, `properties.customMetrics.list`, `properties.customMetrics.archive`, `properties.customMetrics.get`, `properties.customMetrics.patch` | GET, PATCH, POST | `covered_by_v1beta` | Capability is served by the existing Admin v1beta native command; the v1alpha method is a duplicate surface. |
| `properties.displayVideo360AdvertiserLinkProposals` | `properties.displayVideo360AdvertiserLinkProposals.get`, `properties.displayVideo360AdvertiserLinkProposals.list`, `properties.displayVideo360AdvertiserLinkProposals.approve`, `properties.displayVideo360AdvertiserLinkProposals.cancel`, `properties.displayVideo360AdvertiserLinkProposals.create` | GET, POST | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.displayVideo360AdvertiserLinkProposals` | `properties.displayVideo360AdvertiserLinkProposals.delete` | DELETE | `destructive_pending` | Deletes or irreversibly removes data. Needs destructive permission, explicit approval and a review that the native delete is intended. Not implemented or executed. |
| `properties.dataStreams.updateDataRedactionSettings` | `properties.dataStreams.updateDataRedactionSettings` | PATCH | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.dataStreams.create` | `properties.dataStreams.create` | POST | `covered_by_v1beta` | Capability is served by the existing Admin v1beta native command; the v1alpha method is a duplicate surface. |
| `properties.dataStreams.getGlobalSiteTag` | `properties.dataStreams.getGlobalSiteTag` | GET | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.dataStreams.patch` | `properties.dataStreams.patch` | PATCH | `covered_by_v1beta` | Capability is served by the existing Admin v1beta native command; the v1alpha method is a duplicate surface. |
| `properties.dataStreams.updateEnhancedMeasurementSettings` | `properties.dataStreams.updateEnhancedMeasurementSettings` | PATCH | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.dataStreams.list` | `properties.dataStreams.list` | GET | `covered_by_v1beta` | Capability is served by the existing Admin v1beta native command; the v1alpha method is a duplicate surface. |
| `properties.dataStreams.getEnhancedMeasurementSettings` | `properties.dataStreams.getEnhancedMeasurementSettings` | GET | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.dataStreams.get` | `properties.dataStreams.get` | GET | `covered_by_v1beta` | Capability is served by the existing Admin v1beta native command; the v1alpha method is a duplicate surface. |
| `properties.dataStreams.getDataRedactionSettings` | `properties.dataStreams.getDataRedactionSettings` | GET | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.dataStreams.delete` | `properties.dataStreams.delete` | DELETE | `covered_by_v1beta` | Capability is served by the existing Admin v1beta native command; the v1alpha method is a duplicate surface. |
| `properties.dataStreams.sKAdNetworkConversionValueSchema` | `properties.dataStreams.sKAdNetworkConversionValueSchema.patch`, `properties.dataStreams.sKAdNetworkConversionValueSchema.create`, `properties.dataStreams.sKAdNetworkConversionValueSchema.get`, `properties.dataStreams.sKAdNetworkConversionValueSchema.list` | GET, PATCH, POST | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.dataStreams.sKAdNetworkConversionValueSchema` | `properties.dataStreams.sKAdNetworkConversionValueSchema.delete` | DELETE | `destructive_pending` | Deletes or irreversibly removes data. Needs destructive permission, explicit approval and a review that the native delete is intended. Not implemented or executed. |
| `properties.dataStreams.eventCreateRules` | `properties.dataStreams.eventCreateRules.patch`, `properties.dataStreams.eventCreateRules.list`, `properties.dataStreams.eventCreateRules.create`, `properties.dataStreams.eventCreateRules.get` | GET, PATCH, POST | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.dataStreams.eventCreateRules` | `properties.dataStreams.eventCreateRules.delete` | DELETE | `destructive_pending` | Deletes or irreversibly removes data. Needs destructive permission, explicit approval and a review that the native delete is intended. Not implemented or executed. |
| `properties.dataStreams.eventEditRules` | `properties.dataStreams.eventEditRules.reorder`, `properties.dataStreams.eventEditRules.get`, `properties.dataStreams.eventEditRules.patch`, `properties.dataStreams.eventEditRules.create`, `properties.dataStreams.eventEditRules.list` | GET, PATCH, POST | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.dataStreams.eventEditRules` | `properties.dataStreams.eventEditRules.delete` | DELETE | `destructive_pending` | Deletes or irreversibly removes data. Needs destructive permission, explicit approval and a review that the native delete is intended. Not implemented or executed. |
| `properties.dataStreams.measurementProtocolSecrets` | `properties.dataStreams.measurementProtocolSecrets.delete` | DELETE | `destructive_pending` | Deletes or irreversibly removes data. Needs destructive permission, explicit approval and a review that the native delete is intended. Not implemented or executed. |
| `properties.dataStreams.measurementProtocolSecrets` | `properties.dataStreams.measurementProtocolSecrets.get`, `properties.dataStreams.measurementProtocolSecrets.patch`, `properties.dataStreams.measurementProtocolSecrets.list`, `properties.dataStreams.measurementProtocolSecrets.create` | GET, PATCH, POST | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.subpropertyEventFilters` | `properties.subpropertyEventFilters.get`, `properties.subpropertyEventFilters.list` | GET | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.subpropertyEventFilters` | `properties.subpropertyEventFilters.create`, `properties.subpropertyEventFilters.patch` | POST, PATCH | `implemented_cli_only` | Embeds a second property ID; agent exposure disabled until dual-property approval exists. |
| `properties.subpropertyEventFilters` | `properties.subpropertyEventFilters.delete` | DELETE | `destructive_pending` | Deletes or irreversibly removes data. Needs destructive permission, explicit approval and a review that the native delete is intended. Not implemented or executed. |
| `properties.googleAdsLinks` | `properties.googleAdsLinks.create`, `properties.googleAdsLinks.patch`, `properties.googleAdsLinks.list`, `properties.googleAdsLinks.delete` | DELETE, GET, PATCH, POST | `covered_by_v1beta` | Capability is served by the existing Admin v1beta native command; the v1alpha method is a duplicate surface. |
| `properties.searchAds360Links` | `properties.searchAds360Links.get`, `properties.searchAds360Links.list` | GET | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.searchAds360Links` | `properties.searchAds360Links.create`, `properties.searchAds360Links.patch` | POST, PATCH | `implemented_cli_only` | Partner grant absent; CLI-only until a verified partner resource grant exists. |
| `properties.searchAds360Links` | `properties.searchAds360Links.delete` | DELETE | `destructive_pending` | Deletes or irreversibly removes data. Needs destructive permission, explicit approval and a review that the native delete is intended. Not implemented or executed. |
| `properties.accessBindings` | `properties.accessBindings.patch`, `properties.accessBindings.create`, `properties.accessBindings.list`, `properties.accessBindings.get`, `properties.accessBindings.batchCreate`, `properties.accessBindings.batchDelete`, `properties.accessBindings.batchGet`, `properties.accessBindings.delete`, `properties.accessBindings.batchUpdate` | DELETE, GET, PATCH, POST | `missing_scope_consent` | Official method requires analytics.manage.users or analytics.manage.users.readonly, absent from the approved scope set. Documented, not added; needs a consent decision. |
| `properties.adSenseLinks` | `properties.adSenseLinks.list`, `properties.adSenseLinks.get` | GET | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.adSenseLinks` | `properties.adSenseLinks.create` | POST | `implemented_cli_only` | Partner grant absent; CLI-only until a verified partner resource grant exists. |
| `properties.adSenseLinks` | `properties.adSenseLinks.delete` | DELETE | `destructive_pending` | Deletes or irreversibly removes data. Needs destructive permission, explicit approval and a review that the native delete is intended. Not implemented or executed. |
| `properties.channelGroups` | `properties.channelGroups.get`, `properties.channelGroups.patch`, `properties.channelGroups.create`, `properties.channelGroups.list` | GET, PATCH, POST | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.channelGroups` | `properties.channelGroups.delete` | DELETE | `destructive_pending` | Deletes or irreversibly removes data. Needs destructive permission, explicit approval and a review that the native delete is intended. Not implemented or executed. |
| `properties.firebaseLinks` | `properties.firebaseLinks.list` | GET | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.firebaseLinks` | `properties.firebaseLinks.create` | POST | `implemented_cli_only` | Partner grant absent; CLI-only until a verified partner resource grant exists. |
| `properties.firebaseLinks` | `properties.firebaseLinks.delete` | DELETE | `destructive_pending` | Deletes or irreversibly removes data. Needs destructive permission, explicit approval and a review that the native delete is intended. Not implemented or executed. |
| `properties.conversionEvents` | `properties.conversionEvents.list`, `properties.conversionEvents.patch`, `properties.conversionEvents.get`, `properties.conversionEvents.create` | GET, PATCH, POST | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.conversionEvents` | `properties.conversionEvents.delete` | DELETE | `destructive_pending` | Deletes or irreversibly removes data. Needs destructive permission, explicit approval and a review that the native delete is intended. Not implemented or executed. |
| `properties.reportingDataAnnotations` | `properties.reportingDataAnnotations.list`, `properties.reportingDataAnnotations.patch`, `properties.reportingDataAnnotations.create`, `properties.reportingDataAnnotations.get` | GET, PATCH, POST | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.reportingDataAnnotations` | `properties.reportingDataAnnotations.delete` | DELETE | `destructive_pending` | Deletes or irreversibly removes data. Needs destructive permission, explicit approval and a review that the native delete is intended. Not implemented or executed. |
| `properties.keyEvents` | `properties.keyEvents.delete`, `properties.keyEvents.patch`, `properties.keyEvents.list`, `properties.keyEvents.get`, `properties.keyEvents.create` | DELETE, GET, PATCH, POST | `covered_by_v1beta` | Capability is served by the existing Admin v1beta native command; the v1alpha method is a duplicate surface. |
| `properties.bigQueryLinks` | `properties.bigQueryLinks.delete` | DELETE | `destructive_pending` | Deletes or irreversibly removes data. Needs destructive permission, explicit approval and a review that the native delete is intended. Not implemented or executed. |
| `properties.bigQueryLinks` | `properties.bigQueryLinks.list`, `properties.bigQueryLinks.get` | GET | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |
| `properties.bigQueryLinks` | `properties.bigQueryLinks.create`, `properties.bigQueryLinks.patch` | POST, PATCH | `implemented_cli_only` | Partner grant absent; CLI-only until a verified partner resource grant exists. |
| `properties.audiences` | `properties.audiences.create`, `properties.audiences.list`, `properties.audiences.get`, `properties.audiences.patch`, `properties.audiences.archive` | GET, PATCH, POST | `implemented` | Implemented by a native command, hosted tool and exact runner binding. |

## Data v1alpha remaining matrix

| Method | HTTP | Status | Rationale |
|---|---|---|---|
| `properties.getMetadata` | GET | `covered_by_v1beta` | Existing `gog analytics metadata get` uses the v1beta method. |
| `properties.runReport` | POST | `covered_by_v1beta` | Existing `gog analytics report` uses the v1beta method. |
| `properties.runFunnelReport` | POST | `covered_by_v1beta` | Existing `analytics_funnel` typed REST adapter. |
| `properties.getPropertyQuotasSnapshot` | GET | `implemented` | `analytics_quotas_get`. |
| `properties.reportTasks.create/get/list/query` | POST/GET | `implemented` | Typed REST adapter; create is a guarded write. |
| `properties.audienceLists.create/get/list` | POST/GET | `implemented` | Typed REST adapter. |
| `properties.audienceLists.query` | POST | `implemented_cli_only` | Typed REST adapter; user-level rows are CLI-only until a distinct exposure permission ships. |
| `properties.recurringAudienceLists.create/get/list` | POST/GET | `implemented` | Typed REST adapter; create is a guarded write; webhooks are not exposed. |
| `properties.chat` | POST | `missing_scope_consent` | Requires `analytics.chatbot.read`, not in the approved scope set or consented grant. |

## Data v1beta remaining matrix

None. Audience export creation is implemented as a guarded write; only the
exact `:query` POST is read-only.

## Search Console remaining matrix

| Method | HTTP | Status | Rationale |
|---|---|---|---|
| `urlTestingTools.mobileFriendlyTest.run` | POST | `retired` | Google retired the Mobile-Friendly Test and API on 1 December 2023 ([primary notice](https://developers.google.com/search/blog/2023/04/page-experience-in-search)); the discovery document still lists it with **no OAuth scopes**, so this product cannot authorize or use it. |

All ten other Search Console v1 methods are implemented: sites list/get/add/
delete, sitemaps list/get/submit/delete, `searchanalytics.query` and
`urlInspection.index.inspect`.

## Constraints vs local decisions

Definite Google requirements:

- Access-binding methods require `analytics.manage.users` or
  `analytics.manage.users.readonly`; the product has not requested or consented
  to those scopes.
- Admin writes require `can_edit` on the property or account. The five live
  properties report `can_edit=false`, so writes cannot be live-verified without
  an owner role change.
- DV360, Search Ads 360, rollup, subproperty and some access-report dimensions
  require Analytics 360 or subproperty entitlements; without them Google returns
  an empty result or permission error.
- Analytics scopes are sensitive but not restricted; the launch gate is Google
  sensitive-scope verification, not a paid security assessment.

Local product-safety decisions (not Google blockers):

- User-level report commands are CLI-only until a distinct exposure permission
  and revoke path ship with the #159 UI coordination.
- Hosted change history is one page (max 200); native `--all` stops at 1,000.
- Data alpha creates require one-use exact-argument approval in Custom and
  direct modes; webhooks are not exposed.
- Audience export/audience list rows default to 100 and cap at 1,000 when
  re-enabled; report-task bodies are pinned to approved fields.
- The Measurement Protocol secret is projected to a presence marker; no reveal
  path exists.

## Exact residual work

1. **Admin writes (0 remaining config or cross-party writes, 3 provisioning
   methods, 1 legal acknowledgement, 20 deletes).** Use the existing
   `analytics.audiences` pattern: typed inline JSON only, allowlisted update
   masks, exact tool/property write grants, one-use exact-argument approval,
   `--dry-run`/read-only guards, and destructive confirmation for delete or
   archive. External links additionally need the other product's grant and must
   not be executed against live accounts.
2. **Access bindings (18 methods).** Official scopes
   `analytics.manage.users[.readonly]` are not in the approved set. Adding them
   is a scope/consent decision, not a code omission; do not request consent
   implicitly.
3. **`properties.chat`.** Requires `analytics.chatbot.read`; classify as
   dormant until a product decision and consent.
4. **Audience export create.** Implemented as a guarded write; remains outside
   the read-only transport and requires per-call approval.
5. **Admin write verification.** All five live properties report
   `can_edit=false`, so write slices cannot be live-verified without an
   account/property role the owner grants.

## Known nonblocking contract edges

- A SKAdNetwork conversion value with an explicit zero event minimum, or an
  empty conversion list on a disabled window, may be omitted by typed
  serialization and then denied by admission rather than silently accepted.
- The CLI accepts uppercase boolean tokens for `apply_conversion_values`; the
  hosted tool path requires the documented lowercase value and denies the
  uppercase form.
- These are fail-closed edges, not coverage claims or blockers.

## Verification boundary

- Fixture tests cover exact paths, selector and field rejection before any
  Google call, read-only and dry-run blocking, secret projection, explicit
  exposure permission in All/Read-only/Custom, custom-mode one-use create
  approval, read-only transport allow/deny, and hosted body admission.
  They do not claim live Google success.
- No live write, delete, consent change or scope grant was performed. The
  Measurement Protocol secret was never read live and no reveal path exists.
- `docs/hosted/cli-hosted-matrix.json` and
  `docs/hosted/live-tool-matrix.json` are regenerated; live verification stays
  false for every added tool.
