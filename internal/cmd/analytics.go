package cmd

import (
	"context"
	"fmt"
	"strings"

	analyticsadmin "google.golang.org/api/analyticsadmin/v1beta"
	analyticsdata "google.golang.org/api/analyticsdata/v1beta"

	"github.com/openclaw/gogcli/internal/outfmt"
	"github.com/openclaw/gogcli/internal/ui"
)

type AnalyticsCmd struct {
	AnalyticsReportingCommands
	Audiences        AnalyticsAudiencesCmd        `cmd:"" name:"audiences" help:"GA4 audience definitions"`
	ChannelGroups    AnalyticsChannelGroupsCmd    `cmd:"" name:"channel-groups" help:"Read GA4 channel group definitions"`
	BigQueryLinks    AnalyticsBigQueryLinksCmd    `cmd:"" name:"bigquery-links" help:"Read GA4 BigQuery links"`
	EventRules       AnalyticsEventRulesCmd       `cmd:"" name:"event-rules" help:"Read GA4 event creation rules"`
	Retention        AnalyticsRetentionCmd        `cmd:"" name:"retention" help:"GA4 retention settings"`
	Accounts         AnalyticsAccountsCmd         `cmd:"" name:"accounts" aliases:"list,ls" default:"withargs" help:"List GA4 account summaries"`
	Metadata         AnalyticsMetadataCmd         `cmd:"" name:"metadata" help:"GA4 Analytics Data API metadata"`
	Report           AnalyticsReportCmd           `cmd:"" name:"report" help:"Run a GA4 report (Analytics Data API)"`
	Realtime         AnalyticsRealtimeCmd         `cmd:"" name:"realtime" aliases:"run-realtime-report,realtime-report" help:"Run a GA4 realtime report (e.g. eventName/eventCount)"`
	Properties       AnalyticsPropertiesCmd       `cmd:"" name:"properties" help:"GA4 properties"`
	DataStreams      AnalyticsDataStreamsCmd      `cmd:"" name:"datastreams" aliases:"data-streams" help:"GA4 data streams"`
	KeyEvents        AnalyticsKeyEventsCmd        `cmd:"" name:"keyevents" aliases:"key-events" help:"GA4 key events"`
	CustomDimensions AnalyticsCustomDimensionsCmd `cmd:"" name:"custom-dimensions" help:"GA4 custom dimensions"`
	CustomMetrics    AnalyticsCustomMetricsCmd    `cmd:"" name:"custom-metrics" help:"GA4 custom metrics"`
	GoogleAdsLinks   AnalyticsGoogleAdsLinksCmd   `cmd:"" name:"googleads-links" aliases:"google-ads-links" help:"GA4 Google Ads links"`

	AdSenseLinks               AnalyticsAdSenseLinksCmd               `cmd:"" name:"adsense-links" help:"Read GA4 AdSense links"`
	CalculatedMetrics          AnalyticsCalculatedMetricsCmd          `cmd:"" name:"calculated-metrics" help:"Read GA4 calculated metrics"`
	ConversionEvents           AnalyticsConversionEventsCmd           `cmd:"" name:"conversion-events" help:"Read GA4 conversion events"`
	DV360Links                 AnalyticsDV360LinksCmd                 `cmd:"" name:"dv360-links" help:"Read GA4 Display & Video 360 advertiser links"`
	DV360LinkProposals         AnalyticsDV360LinkProposalsCmd         `cmd:"" name:"dv360-link-proposals" help:"Read GA4 Display & Video 360 link proposals"`
	ExpandedDataSets           AnalyticsExpandedDataSetsCmd           `cmd:"" name:"expanded-datasets" help:"Read GA4 expanded data sets"`
	Annotations                AnalyticsAnnotationsCmd                `cmd:"" name:"annotations" help:"Read GA4 reporting data annotations"`
	RollupSourceLinks          AnalyticsRollupSourceLinksCmd          `cmd:"" name:"rollup-source-links" help:"Read GA4 rollup property source links"`
	SearchAdsLinks             AnalyticsSearchAdsLinksCmd             `cmd:"" name:"searchads-links" help:"Read GA4 Search Ads 360 links"`
	SubpropertyFilters         AnalyticsSubpropertyFiltersCmd         `cmd:"" name:"subproperty-filters" help:"Read GA4 subproperty event filters"`
	SubpropertySync            AnalyticsSubpropertySyncCmd            `cmd:"" name:"subproperty-sync" help:"Read GA4 subproperty sync configurations"`
	FirebaseLinks              AnalyticsFirebaseLinksCmd              `cmd:"" name:"firebase-links" help:"Read GA4 Firebase links"`
	EventEditRules             AnalyticsEventEditRulesCmd             `cmd:"" name:"event-edit-rules" help:"Read GA4 event edit rules"`
	MeasurementProtocolSecrets AnalyticsMeasurementProtocolSecretsCmd `cmd:"" name:"measurement-protocol-secrets" help:"Read GA4 Measurement Protocol secrets"`
	SKAdNetworkSchema          AnalyticsSKAdNetworkSchemaCmd          `cmd:"" name:"skadnetwork-schema" help:"Read GA4 SKAdNetwork conversion value schemas"`
	Attribution                AnalyticsAttributionCmd                `cmd:"" name:"attribution" help:"Read GA4 attribution settings"`
	GoogleSignals              AnalyticsGoogleSignalsCmd              `cmd:"" name:"google-signals" help:"Read GA4 Google Signals settings"`
	ReportingIdentity          AnalyticsReportingIdentityCmd          `cmd:"" name:"reporting-identity" help:"Read GA4 reporting identity settings"`
	UserDataSettings           AnalyticsUserDataSettingsCmd           `cmd:"" name:"user-data-settings" help:"Read GA4 user-provided data settings"`
	DataSharing                AnalyticsDataSharingCmd                `cmd:"" name:"data-sharing" help:"Read GA4 account data-sharing settings"`
	AudienceExports            AnalyticsAudienceExportsCmd            `cmd:"" name:"audience-exports" help:"GA4 audience exports (Analytics Data API)"`
	ChangeHistory              AnalyticsChangeHistoryCmd              `cmd:"" name:"change-history" help:"Read GA4 account change history"`
	AccessReport               AnalyticsAccessReportCmd               `cmd:"" name:"access-report" help:"Read GA4 data-access reports"`
	Quotas                     AnalyticsQuotasCmd                     `cmd:"" name:"quotas" help:"GA4 property quota snapshot (Data API alpha)"`
	ReportTasks                AnalyticsReportTasksCmd                `cmd:"" name:"report-tasks" help:"GA4 asynchronous report tasks (Data API alpha)"`
	AudienceLists              AnalyticsAudienceListsCmd              `cmd:"" name:"audience-lists" help:"GA4 audience lists (Data API alpha)"`
	RecurringAudienceLists     AnalyticsRecurringAudienceListsCmd     `cmd:"" name:"recurring-audience-lists" help:"GA4 recurring audience lists (Data API alpha)"`
	AccountResources           AnalyticsAccountResourcesCmd           `cmd:"" name:"account-resources" help:"Read full GA4 account resources"`
}

type AnalyticsAccountsCmd struct {
	Max       int64  `name:"max" aliases:"limit" help:"Max account summaries per page (API max 200)" default:"50"`
	Page      string `name:"page" aliases:"cursor" help:"Page token"`
	All       bool   `name:"all" aliases:"all-pages,allpages" help:"Fetch all pages"`
	FailEmpty bool   `name:"fail-empty" aliases:"non-empty,require-results" help:"Exit with code 3 if no results"`
}

func (c *AnalyticsAccountsCmd) Run(ctx context.Context, flags *RootFlags) error {
	u := ui.FromContext(ctx)
	account, err := requireAccount(flags)
	if err != nil {
		return err
	}
	if c.Max <= 0 {
		return usage("--max must be > 0")
	}

	svc, err := analyticsAdminService(ctx, account)
	if err != nil {
		return err
	}

	fetch := func(pageToken string) ([]*analyticsadmin.GoogleAnalyticsAdminV1betaAccountSummary, string, error) {
		call := svc.AccountSummaries.List().PageSize(c.Max).Context(ctx)
		if strings.TrimSpace(pageToken) != "" {
			call = call.PageToken(pageToken)
		}
		resp, callErr := call.Do()
		if callErr != nil {
			return nil, "", callErr
		}
		return resp.AccountSummaries, resp.NextPageToken, nil
	}

	var items []*analyticsadmin.GoogleAnalyticsAdminV1betaAccountSummary
	nextPageToken := ""
	if c.All {
		all, collectErr := collectAllPages(c.Page, fetch)
		if collectErr != nil {
			return collectErr
		}
		items = all
	} else {
		items, nextPageToken, err = fetch(c.Page)
		if err != nil {
			return err
		}
	}

	if outfmt.IsJSON(ctx) {
		if err := outfmt.WriteJSON(ctx, stdoutWriter(ctx), map[string]any{
			"account_summaries": items,
			"nextPageToken":     nextPageToken,
		}); err != nil {
			return err
		}
		if len(items) == 0 {
			return failEmptyExit(c.FailEmpty)
		}
		return nil
	}

	if len(items) == 0 {
		u.Err().Println("No Analytics accounts")
		return failEmptyExit(c.FailEmpty)
	}

	w, flush := tableWriter(ctx)
	defer flush()
	fmt.Fprintln(w, "ACCOUNT\tDISPLAY_NAME\tPROPERTIES")
	for _, item := range items {
		if item == nil {
			continue
		}
		fmt.Fprintf(w, "%s\t%s\t%d\n",
			sanitizeTab(analyticsResourceID(item.Account)),
			sanitizeTab(item.DisplayName),
			len(item.PropertySummaries),
		)
	}
	printNextPageHintWithAll(u, nextPageToken, "--all/--all-pages")
	return nil
}

type AnalyticsReportCmd struct {
	Property            string `arg:"" name:"property" help:"GA4 property ID or resource (e.g. 123456789 or properties/123456789)"`
	From                string `name:"from" help:"Start date (YYYY-MM-DD or GA relative date like 7daysAgo)" default:"7daysAgo"`
	To                  string `name:"to" help:"End date (YYYY-MM-DD or GA relative date like today)" default:"today"`
	Dimensions          string `name:"dimensions" help:"Comma-separated dimensions (e.g. date,country)" default:"date"`
	Metrics             string `name:"metrics" help:"Comma-separated metrics (e.g. activeUsers,sessions)" default:"activeUsers"`
	Max                 int64  `name:"max" aliases:"limit" help:"Max rows to return (1-250000)" default:"100"`
	Offset              int64  `name:"offset" help:"Row offset for pagination" default:"0"`
	DimensionFilterJSON string `name:"dimension-filter-json" aliases:"dimension-filter" help:"JSON GA4 FilterExpression on dimensions"`
	MetricFilterJSON    string `name:"metric-filter-json" aliases:"metric-filter" help:"JSON GA4 FilterExpression on metrics"`
	OrderBy             string `name:"order-by" help:"Comma-separated fields, e.g. -sessions,date or metric:sessions:desc"`
	KeepEmptyRows       bool   `name:"keep-empty-rows" help:"Include rows with all zero metrics"`
	CurrencyCode        string `name:"currency-code" help:"ISO 4217 currency code"`
	FailEmpty           bool   `name:"fail-empty" aliases:"non-empty,require-results" help:"Exit with code 3 if no rows"`
}

func (c *AnalyticsReportCmd) Run(ctx context.Context, flags *RootFlags) error {
	u := ui.FromContext(ctx)
	account, err := requireAccount(flags)
	if err != nil {
		return err
	}

	plan, err := newAnalyticsReportPlan(analyticsReportInput{
		Property:            c.Property,
		From:                c.From,
		To:                  c.To,
		Dimensions:          c.Dimensions,
		Metrics:             c.Metrics,
		Max:                 c.Max,
		Offset:              c.Offset,
		DimensionFilterJSON: c.DimensionFilterJSON,
		MetricFilterJSON:    c.MetricFilterJSON,
		OrderBy:             c.OrderBy,
		KeepEmptyRows:       c.KeepEmptyRows,
		CurrencyCode:        c.CurrencyCode,
	})
	if err != nil {
		return err
	}

	svc, err := analyticsDataService(ctx, account)
	if err != nil {
		return err
	}

	resp, err := svc.Properties.RunReport(plan.Property, plan.Request).Context(ctx).Do()
	if err != nil {
		return err
	}

	if outfmt.IsJSON(ctx) {
		if err := outfmt.WriteJSON(ctx, stdoutWriter(ctx), map[string]any{
			"property":         plan.Property,
			"from":             plan.From,
			"to":               plan.To,
			"dimensions":       plan.Dimensions,
			"metrics":          plan.Metrics,
			"row_count":        resp.RowCount,
			"dimensionHeaders": resp.DimensionHeaders,
			"metricHeaders":    resp.MetricHeaders,
			"rows":             resp.Rows,
		}); err != nil {
			return err
		}
		if len(resp.Rows) == 0 {
			return failEmptyExit(c.FailEmpty)
		}
		return nil
	}

	if len(resp.Rows) == 0 {
		u.Err().Println("No analytics rows")
		return failEmptyExit(c.FailEmpty)
	}

	headers := make([]string, 0, len(plan.Dimensions)+len(plan.Metrics))
	for _, d := range plan.Dimensions {
		headers = append(headers, strings.ToUpper(d))
	}
	for _, m := range plan.Metrics {
		headers = append(headers, strings.ToUpper(m))
	}

	w, flush := tableWriter(ctx)
	defer flush()
	fmt.Fprintln(w, strings.Join(headers, "\t"))
	for _, row := range resp.Rows {
		values := make([]string, 0, len(plan.Dimensions)+len(plan.Metrics))
		for i := range plan.Dimensions {
			values = append(values, sanitizeTab(analyticsDimensionValue(row, i)))
		}
		for i := range plan.Metrics {
			values = append(values, sanitizeTab(analyticsMetricValue(row, i)))
		}
		fmt.Fprintln(w, strings.Join(values, "\t"))
	}
	return nil
}

func analyticsDimensionValue(row *analyticsdata.Row, index int) string {
	if row == nil || index < 0 || index >= len(row.DimensionValues) || row.DimensionValues[index] == nil {
		return ""
	}
	return row.DimensionValues[index].Value
}

func analyticsMetricValue(row *analyticsdata.Row, index int) string {
	if row == nil || index < 0 || index >= len(row.MetricValues) || row.MetricValues[index] == nil {
		return ""
	}
	return row.MetricValues[index].Value
}

func analyticsResourceID(resource string) string {
	resource = strings.TrimSpace(resource)
	if resource == "" {
		return ""
	}
	if i := strings.LastIndex(resource, "/"); i >= 0 && i+1 < len(resource) {
		return resource[i+1:]
	}
	return resource
}
