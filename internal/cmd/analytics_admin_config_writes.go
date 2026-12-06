package cmd

import (
	"context"
	"regexp"
	"strings"

	analyticsadminalpha "google.golang.org/api/analyticsadmin/v1alpha"

	"github.com/openclaw/gogcli/internal/googleapi"
)

// GA4 Admin configuration writes. Every command exposes only documented
// mutable fields, sends a fixed snake_case mask for supplied values, and uses
// the existing dry-run/read-only and hosted one-use approval paths.

type AnalyticsAccountUpdateCmd struct {
	Account     string `arg:"" name:"account" help:"Analytics account ID or accounts/ID"`
	DisplayName string `name:"display-name" required:""`
}

func (c *AnalyticsAccountUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	account, err := analyticsAlphaAccountParent(c.Account)
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaAccount{Name: account, DisplayName: strings.TrimSpace(c.DisplayName)}
	if body.DisplayName == "" {
		return usage("--display-name must not be empty")
	}
	if guardErr := marketingDryRunExit(ctx, flags, "analytics.accounts.update", map[string]any{"name": account, "update_mask": "display_name", "resource": body}); guardErr != nil {
		return guardErr
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := svc.Accounts.Patch(account, body).UpdateMask("display_name").Context(ctx).Do()
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "account", item)
}

type AnalyticsExpandedDataSetsCreateCmd struct {
	Property       string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	DisplayName    string `name:"display-name" required:""`
	Description    string `name:"description"`
	DimensionNames string `name:"dimensions" required:"" help:"Comma-separated dimension names"`
	MetricNames    string `name:"metrics" required:"" help:"Comma-separated metric names"`
}

func (c *AnalyticsExpandedDataSetsCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	dimensions, err := analyticsNamedList(c.DimensionNames, "dimension", true)
	if err != nil {
		return err
	}
	metrics, err := analyticsNamedList(c.MetricNames, "metric", true)
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaExpandedDataSet{
		DisplayName: strings.TrimSpace(c.DisplayName), Description: strings.TrimSpace(c.Description),
		DimensionNames: dimensions, MetricNames: metrics,
	}
	if body.DisplayName == "" {
		return usage("--display-name must not be empty")
	}
	if guardErr := marketingDryRunExit(ctx, flags, "analytics.expandedDataSets.create", map[string]any{"parent": property, "resource": body}); guardErr != nil {
		return guardErr
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := svc.Properties.ExpandedDataSets.Create(property, body).Context(ctx).Do()
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "expanded_data_set", item)
}

type AnalyticsExpandedDataSetsUpdateCmd struct {
	ExpandedDataSet string `arg:"" name:"expanded-data-set" help:"properties/ID/expandedDataSets/ID"`
	DisplayName     string `name:"display-name"`
	Description     string `name:"description"`
	DimensionNames  string `name:"dimensions" help:"Comma-separated dimension names"`
	MetricNames     string `name:"metrics" help:"Comma-separated metric names"`
}

func (c *AnalyticsExpandedDataSetsUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	path, err := analyticsAlphaChildPath(analyticsAlphaReadSpecs["expanded-datasets"], c.ExpandedDataSet)
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaExpandedDataSet{Name: path}
	var mask []string
	if value := strings.TrimSpace(c.DisplayName); value != "" {
		body.DisplayName = value
		mask = append(mask, "display_name")
	}
	if value := strings.TrimSpace(c.Description); value != "" {
		body.Description = value
		mask = append(mask, "description")
	}
	if strings.TrimSpace(c.DimensionNames) != "" {
		values, dimErr := analyticsNamedList(c.DimensionNames, "dimension", true)
		if dimErr != nil {
			return dimErr
		}
		body.DimensionNames = values
		mask = append(mask, "dimension_names")
	}
	if strings.TrimSpace(c.MetricNames) != "" {
		values, metricErr := analyticsNamedList(c.MetricNames, "metric", true)
		if metricErr != nil {
			return metricErr
		}
		body.MetricNames = values
		mask = append(mask, "metric_names")
	}
	if len(mask) == 0 {
		return usage("at least one expanded data set field is required")
	}
	updateMask := strings.Join(mask, ",")
	if guardErr := marketingDryRunExit(ctx, flags, "analytics.expandedDataSets.update", map[string]any{"name": path, "update_mask": updateMask, "resource": body}); guardErr != nil {
		return guardErr
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := svc.Properties.ExpandedDataSets.Patch(path, body).UpdateMask(updateMask).Context(ctx).Do()
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "expanded_data_set", item)
}

type AnalyticsRollupSourceLinksCreateCmd struct {
	Property       string `arg:"" name:"property" help:"Rollup property ID or properties/ID"`
	SourceProperty string `name:"source-property" required:"" help:"properties/ID of the source property"`
}

func (c *AnalyticsRollupSourceLinksCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	source, err := analyticsNumericProperty(c.SourceProperty)
	if err != nil {
		return err
	}
	if source == property {
		return usage("source property must differ from the rollup property")
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaRollupPropertySourceLink{SourceProperty: source}
	if guardErr := marketingDryRunExit(ctx, flags, "analytics.rollupPropertySourceLinks.create", map[string]any{"parent": property, "resource": body}); guardErr != nil {
		return guardErr
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := svc.Properties.RollupPropertySourceLinks.Create(property, body).Context(ctx).Do()
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "rollup_source_link", item)
}

type AnalyticsCalculatedMetricsCreateCmd struct {
	Property    string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	MetricID    string `name:"calculated-metric-id" required:"" help:"lowercase letters, digits and underscores"`
	DisplayName string `name:"display-name" required:""`
	Description string `name:"description"`
	Formula     string `name:"formula" required:"" help:"Calculated metric formula"`
	MetricUnit  string `name:"metric-unit" required:"" help:"STANDARD, CURRENCY, FEET, MILES, METERS, KILOMETERS, MILLISECONDS, SECONDS, MINUTES or HOURS"`
}

func (c *AnalyticsCalculatedMetricsCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	unit := strings.TrimSpace(c.MetricUnit)
	if !analyticsAllowedValue(unit, analyticsCalculatedMetricUnits) {
		return usagef("unsupported --metric-unit %q", unit)
	}
	metricID := strings.TrimSpace(c.MetricID)
	if !analyticsCalculatedMetricID.MatchString(metricID) {
		return usagef("invalid --calculated-metric-id %q", metricID)
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaCalculatedMetric{
		CalculatedMetricId: metricID,
		DisplayName:        strings.TrimSpace(c.DisplayName), Description: strings.TrimSpace(c.Description),
		Formula: strings.TrimSpace(c.Formula), MetricUnit: unit,
	}
	if body.DisplayName == "" || body.Formula == "" {
		return usage("--display-name and --formula must not be empty")
	}
	if guardErr := marketingDryRunExit(ctx, flags, "analytics.calculatedMetrics.create", map[string]any{"parent": property, "resource": body}); guardErr != nil {
		return guardErr
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := svc.Properties.CalculatedMetrics.Create(property, body).Context(ctx).Do()
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "calculated_metric", item)
}

type AnalyticsCalculatedMetricsUpdateCmd struct {
	CalculatedMetric string `arg:"" name:"calculated-metric" help:"properties/ID/calculatedMetrics/ID"`
	DisplayName      string `name:"display-name"`
	Description      string `name:"description"`
	Formula          string `name:"formula"`
	MetricUnit       string `name:"metric-unit"`
}

func (c *AnalyticsCalculatedMetricsUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	path, err := analyticsAlphaChildPath(analyticsAlphaReadSpecs["calculated-metrics"], c.CalculatedMetric)
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaCalculatedMetric{Name: path}
	var mask []string
	if value := strings.TrimSpace(c.DisplayName); value != "" {
		body.DisplayName = value
		mask = append(mask, "display_name")
	}
	if value := strings.TrimSpace(c.Description); value != "" {
		body.Description = value
		mask = append(mask, "description")
	}
	if value := strings.TrimSpace(c.Formula); value != "" {
		body.Formula = value
		mask = append(mask, "formula")
	}
	if value := strings.TrimSpace(c.MetricUnit); value != "" {
		if !analyticsAllowedValue(value, analyticsCalculatedMetricUnits) {
			return usagef("unsupported --metric-unit %q", value)
		}
		body.MetricUnit = value
		mask = append(mask, "metric_unit")
	}
	if len(mask) == 0 {
		return usage("at least one calculated metric field is required")
	}
	updateMask := strings.Join(mask, ",")
	if guardErr := marketingDryRunExit(ctx, flags, "analytics.calculatedMetrics.update", map[string]any{"name": path, "update_mask": updateMask, "resource": body}); guardErr != nil {
		return guardErr
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := svc.Properties.CalculatedMetrics.Patch(path, body).UpdateMask(updateMask).Context(ctx).Do()
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "calculated_metric", item)
}

type AnalyticsConversionEventsCreateCmd struct {
	Property       string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	EventName      string `name:"event-name" required:""`
	CountingMethod string `name:"counting-method" help:"ONCE_PER_EVENT or ONCE_PER_SESSION"`
}

func (c *AnalyticsConversionEventsCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	event := strings.TrimSpace(c.EventName)
	if !analyticsMetricNamePattern.MatchString(event) {
		return usagef("invalid --event-name %q", event)
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaConversionEvent{EventName: event}
	if value := strings.TrimSpace(c.CountingMethod); value != "" {
		if !analyticsAllowedValue(value, analyticsConversionCountingMethods) {
			return usagef("unsupported --counting-method %q", value)
		}
		body.CountingMethod = value
	}
	if guardErr := marketingDryRunExit(ctx, flags, "analytics.conversionEvents.create", map[string]any{"parent": property, "resource": body}); guardErr != nil {
		return guardErr
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := svc.Properties.ConversionEvents.Create(property, body).Context(ctx).Do()
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "conversion_event", item)
}

type AnalyticsConversionEventsUpdateCmd struct {
	ConversionEvent string `arg:"" name:"conversion-event" help:"properties/ID/conversionEvents/ID"`
	CountingMethod  string `name:"counting-method" required:"" help:"ONCE_PER_EVENT or ONCE_PER_SESSION"`
}

func (c *AnalyticsConversionEventsUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	path, err := analyticsAlphaChildPath(analyticsAlphaReadSpecs["conversion-events"], c.ConversionEvent)
	if err != nil {
		return err
	}
	value := strings.TrimSpace(c.CountingMethod)
	if !analyticsAllowedValue(value, analyticsConversionCountingMethods) {
		return usagef("unsupported --counting-method %q", value)
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaConversionEvent{Name: path, CountingMethod: value}
	return runAnalyticsAlphaUpdate(ctx, flags, "analytics.conversionEvents.update", path, "counting_method", body, "conversion_event", func(svc *analyticsadminalpha.Service, path string, body any, mask string) (any, error) {
		return svc.Properties.ConversionEvents.Patch(path, body.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaConversionEvent)).UpdateMask(mask).Context(ctx).Do()
	})
}

type AnalyticsSubpropertySyncUpdateCmd struct {
	SubpropertySync string `arg:"" name:"subproperty-sync" help:"properties/ID/subpropertySyncConfigs/ID"`
	SyncMode        string `name:"sync-mode" required:"" help:"NONE or ALL"`
}

func (c *AnalyticsSubpropertySyncUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	path, err := analyticsAlphaChildPath(analyticsAlphaReadSpecs["subproperty-sync"], c.SubpropertySync)
	if err != nil {
		return err
	}
	mode := strings.TrimSpace(c.SyncMode)
	if !analyticsAllowedValue(mode, analyticsSubpropertySyncModes) {
		return usagef("unsupported --sync-mode %q", mode)
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaSubpropertySyncConfig{Name: path, CustomDimensionAndMetricSyncMode: mode}
	return runAnalyticsAlphaUpdate(ctx, flags, "analytics.subpropertySync.update", path, "custom_dimension_and_metric_sync_mode", body, "subproperty_sync_config", func(svc *analyticsadminalpha.Service, path string, body any, mask string) (any, error) {
		return svc.Properties.SubpropertySyncConfigs.Patch(path, body.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaSubpropertySyncConfig)).UpdateMask(mask).Context(ctx).Do()
	})
}

type AnalyticsDataStreamEnhancedMeasurementUpdateCmd struct {
	DataStream              string `arg:"" name:"data-stream" help:"properties/ID/dataStreams/ID"`
	StreamEnabled           string `name:"stream-enabled" help:"true or false"`
	ScrollsEnabled          string `name:"scrolls-enabled" help:"true or false"`
	OutboundClicksEnabled   string `name:"outbound-clicks-enabled" help:"true or false"`
	SiteSearchEnabled       string `name:"site-search-enabled" help:"true or false"`
	VideoEngagementEnabled  string `name:"video-engagement-enabled" help:"true or false"`
	FileDownloadsEnabled    string `name:"file-downloads-enabled" help:"true or false"`
	PageChangesEnabled      string `name:"page-changes-enabled" help:"true or false"`
	FormInteractionsEnabled string `name:"form-interactions-enabled" help:"true or false"`
	SearchQueryParameter    string `name:"search-query-parameter"`
	URIQueryParameter       string `name:"uri-query-parameter"`
}

func (c *AnalyticsDataStreamEnhancedMeasurementUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	stream, err := analyticsDataStreamPath(c.DataStream)
	if err != nil {
		return err
	}
	path := stream + "/enhancedMeasurementSettings"
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaEnhancedMeasurementSettings{Name: path}
	var mask []string
	for _, field := range []struct {
		raw, key string
		dst      *bool
	}{
		{c.StreamEnabled, "stream_enabled", &body.StreamEnabled},
		{c.ScrollsEnabled, "scrolls_enabled", &body.ScrollsEnabled},
		{c.OutboundClicksEnabled, "outbound_clicks_enabled", &body.OutboundClicksEnabled},
		{c.SiteSearchEnabled, "site_search_enabled", &body.SiteSearchEnabled},
		{c.VideoEngagementEnabled, "video_engagement_enabled", &body.VideoEngagementEnabled},
		{c.FileDownloadsEnabled, "file_downloads_enabled", &body.FileDownloadsEnabled},
		{c.PageChangesEnabled, "page_changes_enabled", &body.PageChangesEnabled},
		{c.FormInteractionsEnabled, "form_interactions_enabled", &body.FormInteractionsEnabled},
	} {
		if strings.TrimSpace(field.raw) == "" {
			continue
		}
		value, parseErr := analyticsBool(field.raw)
		if parseErr != nil {
			return parseErr
		}
		*field.dst = value
		mask = append(mask, field.key)
	}
	if value := strings.TrimSpace(c.SearchQueryParameter); value != "" {
		body.SearchQueryParameter = value
		mask = append(mask, "search_query_parameter")
	}
	if value := strings.TrimSpace(c.URIQueryParameter); value != "" {
		body.UriQueryParameter = value
		mask = append(mask, "uri_query_parameter")
	}
	if len(mask) == 0 {
		return usage("at least one enhanced measurement field is required")
	}
	updateMask := strings.Join(mask, ",")
	if guardErr := marketingDryRunExit(ctx, flags, "analytics.dataStreams.enhancedMeasurement.update", map[string]any{"name": path, "update_mask": updateMask, "resource": body}); guardErr != nil {
		return guardErr
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := svc.Properties.DataStreams.UpdateEnhancedMeasurementSettings(path, body).UpdateMask(updateMask).Context(ctx).Do()
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "enhanced_measurement_settings", item)
}

type AnalyticsDataStreamDataRedactionUpdateCmd struct {
	DataStream                     string `arg:"" name:"data-stream" help:"properties/ID/dataStreams/ID"`
	EmailRedactionEnabled          string `name:"email-redaction-enabled" help:"true or false"`
	QueryParameterRedactionEnabled string `name:"query-parameter-redaction-enabled" help:"true or false"`
	QueryParameterKeys             string `name:"query-parameter-keys" help:"Comma-separated query parameter keys"`
}

func (c *AnalyticsDataStreamDataRedactionUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	stream, err := analyticsDataStreamPath(c.DataStream)
	if err != nil {
		return err
	}
	path := stream + "/dataRedactionSettings"
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaDataRedactionSettings{Name: path}
	var mask []string
	if strings.TrimSpace(c.EmailRedactionEnabled) != "" {
		value, parseErr := analyticsBool(c.EmailRedactionEnabled)
		if parseErr != nil {
			return parseErr
		}
		body.EmailRedactionEnabled = value
		mask = append(mask, "email_redaction_enabled")
	}
	if strings.TrimSpace(c.QueryParameterRedactionEnabled) != "" {
		value, parseErr := analyticsBool(c.QueryParameterRedactionEnabled)
		if parseErr != nil {
			return parseErr
		}
		body.QueryParameterRedactionEnabled = value
		mask = append(mask, "query_parameter_redaction_enabled")
	}
	if strings.TrimSpace(c.QueryParameterKeys) != "" {
		values, keysErr := analyticsNamedList(c.QueryParameterKeys, "query parameter key", true)
		if keysErr != nil {
			return keysErr
		}
		body.QueryParameterKeys = values
		mask = append(mask, "query_parameter_keys")
	}
	if len(mask) == 0 {
		return usage("at least one data redaction field is required")
	}
	updateMask := strings.Join(mask, ",")
	if guardErr := marketingDryRunExit(ctx, flags, "analytics.dataStreams.dataRedaction.update", map[string]any{"name": path, "update_mask": updateMask, "resource": body}); guardErr != nil {
		return guardErr
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := svc.Properties.DataStreams.UpdateDataRedactionSettings(path, body).UpdateMask(updateMask).Context(ctx).Do()
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "data_redaction_settings", item)
}

func runAnalyticsAlphaUpdate(ctx context.Context, flags *RootFlags, op, path, mask string, body any, outputKey string, update func(*analyticsadminalpha.Service, string, any, string) (any, error)) error {
	if guardErr := marketingDryRunExit(ctx, flags, op, map[string]any{"name": path, "update_mask": mask, "resource": body}); guardErr != nil {
		return guardErr
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := update(svc, path, body, mask)
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, outputKey, item)
}

func analyticsBool(raw string) (bool, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "true":
		return true, nil
	case "false":
		return false, nil
	default:
		return false, usagef("expected true or false, got %q", raw)
	}
}

var analyticsCalculatedMetricID = regexp.MustCompile(`^[a-z][a-z0-9_]{0,39}$`)

var (
	analyticsCalculatedMetricUnits = map[string]bool{
		"STANDARD": true, "CURRENCY": true, "FEET": true, "MILES": true, "METERS": true,
		"KILOMETERS": true, "MILLISECONDS": true, "SECONDS": true, "MINUTES": true, "HOURS": true,
	}
	analyticsConversionCountingMethods = map[string]bool{
		"ONCE_PER_EVENT": true, "ONCE_PER_SESSION": true,
	}
	analyticsSubpropertySyncModes = map[string]bool{"NONE": true, "ALL": true}
)
