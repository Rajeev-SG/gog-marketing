package cmd

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"time"

	analyticsadminalpha "google.golang.org/api/analyticsadmin/v1alpha"

	"github.com/openclaw/gogcli/internal/googleapi"
)

// GA4 Admin nested-rule writes. Nested conditions/rules are decoded into the
// typed SDK structures (unknown fields dropped), never forwarded as raw JSON.
// Each command sends a fixed mask and uses the shared dry-run/write approval
// path; creates and reorders are writes.

var analyticsAnnotationColors = map[string]bool{
	"PURPLE": true, "BROWN": true, "BLUE": true, "GREEN": true, "RED": true, "CYAN": true,
}

func analyticsJSONList[T any](spec, label string) ([]T, error) {
	raw, err := resolveInlineOrFileBytes(spec, strings.NewReader(""))
	if err != nil {
		return nil, err
	}
	if len(bytes.TrimSpace(raw)) == 0 {
		return nil, usagef("--%s-json is required", label)
	}
	var values []T
	if json.Unmarshal(raw, &values) != nil {
		return nil, usagef("invalid --%s-json JSON array", label)
	}
	return values, nil
}

type AnalyticsChannelGroupsCreateCmd struct {
	Property    string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	DisplayName string `name:"display-name" required:""`
	Description string `name:"description"`
	Grouping    string `name:"grouping-rule-json" required:"" help:"Inline JSON array of grouping rules"`
}

func (c *AnalyticsChannelGroupsCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaChannelGroup{
		DisplayName: strings.TrimSpace(c.DisplayName), Description: strings.TrimSpace(c.Description),
	}
	if body.DisplayName == "" {
		return usage("--display-name must not be empty")
	}
	values, err := analyticsJSONList[*analyticsadminalpha.GoogleAnalyticsAdminV1alphaGroupingRule](c.Grouping, "grouping-rule")
	if err != nil {
		return err
	}
	body.GroupingRule = values
	return analyticsAdminAlphaCreateAndWrite(ctx, flags, "channel_group", "analytics.channelGroups.create", property, body, func(svc *analyticsadminalpha.Service, parent string, value any) (any, error) {
		return svc.Properties.ChannelGroups.Create(parent, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaChannelGroup)).Context(ctx).Do()
	})
}

type AnalyticsChannelGroupsUpdateCmd struct {
	ChannelGroup string `arg:"" name:"channel-group" help:"properties/ID/channelGroups/ID"`
	DisplayName  string `name:"display-name"`
	Description  string `name:"description"`
	Grouping     string `name:"grouping-rule-json"`
}

func (c *AnalyticsChannelGroupsUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	path, err := analyticsChannelGroupPath(c.ChannelGroup)
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaChannelGroup{Name: path}
	var mask []string
	if value := strings.TrimSpace(c.DisplayName); value != "" {
		body.DisplayName = value
		mask = append(mask, "display_name")
	}
	if value := strings.TrimSpace(c.Description); value != "" {
		body.Description = value
		mask = append(mask, "description")
	}
	if strings.TrimSpace(c.Grouping) != "" {
		values, err := analyticsJSONList[*analyticsadminalpha.GoogleAnalyticsAdminV1alphaGroupingRule](c.Grouping, "grouping-rule")
		if err != nil {
			return err
		}
		body.GroupingRule = values
		mask = append(mask, "grouping_rule")
	}
	if len(mask) == 0 {
		return usage("at least one channel group field is required")
	}
	return analyticsAdminAlphaUpdateAndWrite(ctx, flags, "channel_group", "analytics.channelGroups.update", path, strings.Join(mask, ","), body, func(svc *analyticsadminalpha.Service, name string, value any, updateMask string) (any, error) {
		return svc.Properties.ChannelGroups.Patch(name, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaChannelGroup)).UpdateMask(updateMask).Context(ctx).Do()
	})
}

type AnalyticsEventCreateRulesCreateCmd struct {
	DataStream         string `arg:"" name:"data-stream" help:"properties/ID/dataStreams/ID"`
	DestinationEvent   string `name:"destination-event" required:""`
	EventConditions    string `name:"event-conditions-json" required:"" help:"Inline JSON array of matching conditions"`
	ParameterMutations string `name:"parameter-mutations-json" help:"Inline JSON array of parameter mutations"`
	SourceCopy         string `name:"source-copy-parameters" help:"true or false"`
}

func (c *AnalyticsEventCreateRulesCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	stream, err := analyticsDataStreamPath(c.DataStream)
	if err != nil {
		return err
	}
	conditions, err := analyticsJSONList[*analyticsadminalpha.GoogleAnalyticsAdminV1alphaMatchingCondition](c.EventConditions, "event-conditions")
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaEventCreateRule{
		DestinationEvent: strings.TrimSpace(c.DestinationEvent), EventConditions: conditions,
	}
	if body.DestinationEvent == "" {
		return usage("--destination-event must not be empty")
	}
	if strings.TrimSpace(c.ParameterMutations) != "" {
		values, err := analyticsJSONList[*analyticsadminalpha.GoogleAnalyticsAdminV1alphaParameterMutation](c.ParameterMutations, "parameter-mutations")
		if err != nil {
			return err
		}
		body.ParameterMutations = values
	}
	if strings.TrimSpace(c.SourceCopy) != "" {
		value, err := analyticsBool(c.SourceCopy)
		if err != nil {
			return err
		}
		body.SourceCopyParameters = value
	}
	return analyticsAdminAlphaCreateAndWrite(ctx, flags, "event_create_rule", "analytics.eventCreateRules.create", stream, body, func(svc *analyticsadminalpha.Service, parent string, value any) (any, error) {
		return svc.Properties.DataStreams.EventCreateRules.Create(parent, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaEventCreateRule)).Context(ctx).Do()
	})
}

type AnalyticsEventCreateRulesUpdateCmd struct {
	DataStream         string `arg:"" name:"data-stream" help:"properties/ID/dataStreams/ID"`
	EventRule          string `arg:"" name:"event-rule" help:"Numeric event create rule ID"`
	DestinationEvent   string `name:"destination-event"`
	EventConditions    string `name:"event-conditions-json"`
	ParameterMutations string `name:"parameter-mutations-json"`
	SourceCopy         string `name:"source-copy-parameters" help:"true or false"`
}

func (c *AnalyticsEventCreateRulesUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	path, err := analyticsEventRulePathFor(c.DataStream, c.EventRule, "eventCreateRules")
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaEventCreateRule{Name: path}
	var mask []string
	if value := strings.TrimSpace(c.DestinationEvent); value != "" {
		body.DestinationEvent = value
		mask = append(mask, "destination_event")
	}
	if strings.TrimSpace(c.EventConditions) != "" {
		values, err := analyticsJSONList[*analyticsadminalpha.GoogleAnalyticsAdminV1alphaMatchingCondition](c.EventConditions, "event-conditions")
		if err != nil {
			return err
		}
		body.EventConditions = values
		mask = append(mask, "event_conditions")
	}
	if strings.TrimSpace(c.ParameterMutations) != "" {
		values, err := analyticsJSONList[*analyticsadminalpha.GoogleAnalyticsAdminV1alphaParameterMutation](c.ParameterMutations, "parameter-mutations")
		if err != nil {
			return err
		}
		body.ParameterMutations = values
		mask = append(mask, "parameter_mutations")
	}
	if strings.TrimSpace(c.SourceCopy) != "" {
		value, err := analyticsBool(c.SourceCopy)
		if err != nil {
			return err
		}
		body.SourceCopyParameters = value
		mask = append(mask, "source_copy_parameters")
	}
	if len(mask) == 0 {
		return usage("at least one event create rule field is required")
	}
	return analyticsAdminAlphaUpdateAndWrite(ctx, flags, "event_create_rule", "analytics.eventCreateRules.update", path, strings.Join(mask, ","), body, func(svc *analyticsadminalpha.Service, name string, value any, updateMask string) (any, error) {
		return svc.Properties.DataStreams.EventCreateRules.Patch(name, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaEventCreateRule)).UpdateMask(updateMask).Context(ctx).Do()
	})
}

type AnalyticsEventEditRulesCreateCmd struct {
	DataStream      string `arg:"" name:"data-stream" help:"properties/ID/dataStreams/ID"`
	DisplayName     string `name:"display-name" required:""`
	EventConditions string `name:"event-conditions-json" required:""`
	Mutations       string `name:"parameter-mutations-json" required:""`
}

func (c *AnalyticsEventEditRulesCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	stream, err := analyticsDataStreamPath(c.DataStream)
	if err != nil {
		return err
	}
	conditions, err := analyticsJSONList[*analyticsadminalpha.GoogleAnalyticsAdminV1alphaMatchingCondition](c.EventConditions, "event-conditions")
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaEventEditRule{
		DisplayName: strings.TrimSpace(c.DisplayName), EventConditions: conditions,
	}
	if body.DisplayName == "" {
		return usage("--display-name must not be empty")
	}
	mutations, err := analyticsJSONList[*analyticsadminalpha.GoogleAnalyticsAdminV1alphaParameterMutation](c.Mutations, "parameter-mutations")
	if err != nil {
		return err
	}
	body.ParameterMutations = mutations
	return analyticsAdminAlphaCreateAndWrite(ctx, flags, "event_edit_rule", "analytics.eventEditRules.create", stream, body, func(svc *analyticsadminalpha.Service, parent string, value any) (any, error) {
		return svc.Properties.DataStreams.EventEditRules.Create(parent, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaEventEditRule)).Context(ctx).Do()
	})
}

type AnalyticsEventEditRulesUpdateCmd struct {
	DataStream      string `arg:"" name:"data-stream" help:"properties/ID/dataStreams/ID"`
	EventRule       string `arg:"" name:"event-rule" help:"Numeric event edit rule ID"`
	DisplayName     string `name:"display-name"`
	EventConditions string `name:"event-conditions-json"`
	Mutations       string `name:"parameter-mutations-json"`
}

func (c *AnalyticsEventEditRulesUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	path, err := analyticsEventRulePathFor(c.DataStream, c.EventRule, "eventEditRules")
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaEventEditRule{Name: path}
	var mask []string
	if value := strings.TrimSpace(c.DisplayName); value != "" {
		body.DisplayName = value
		mask = append(mask, "display_name")
	}
	if strings.TrimSpace(c.EventConditions) != "" {
		values, err := analyticsJSONList[*analyticsadminalpha.GoogleAnalyticsAdminV1alphaMatchingCondition](c.EventConditions, "event-conditions")
		if err != nil {
			return err
		}
		body.EventConditions = values
		mask = append(mask, "event_conditions")
	}
	if strings.TrimSpace(c.Mutations) != "" {
		values, err := analyticsJSONList[*analyticsadminalpha.GoogleAnalyticsAdminV1alphaParameterMutation](c.Mutations, "parameter-mutations")
		if err != nil {
			return err
		}
		body.ParameterMutations = values
		mask = append(mask, "parameter_mutations")
	}
	if len(mask) == 0 {
		return usage("at least one event edit rule field is required")
	}
	return analyticsAdminAlphaUpdateAndWrite(ctx, flags, "event_edit_rule", "analytics.eventEditRules.update", path, strings.Join(mask, ","), body, func(svc *analyticsadminalpha.Service, name string, value any, updateMask string) (any, error) {
		return svc.Properties.DataStreams.EventEditRules.Patch(name, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaEventEditRule)).UpdateMask(updateMask).Context(ctx).Do()
	})
}

type AnalyticsEventEditRulesReorderCmd struct {
	DataStream string `arg:"" name:"data-stream" help:"properties/ID/dataStreams/ID"`
	RuleIDs    string `name:"rule-ids" required:"" help:"Comma-separated event edit rule IDs in processing order"`
}

func (c *AnalyticsEventEditRulesReorderCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	stream, err := analyticsDataStreamPath(c.DataStream)
	if err != nil {
		return err
	}
	var rules []string
	for _, part := range strings.Split(c.RuleIDs, ",") {
		id := strings.TrimSpace(part)
		if !analyticsNumericIDPattern.MatchString(id) {
			return usagef("invalid rule ID %q", id)
		}
		rules = append(rules, stream+"/eventEditRules/"+id)
	}
	if len(rules) == 0 {
		return usage("--rule-ids requires at least one rule ID")
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaReorderEventEditRulesRequest{EventEditRules: rules}
	if guardErr := marketingDryRunExit(ctx, flags, "analytics.eventEditRules.reorder", map[string]any{"parent": stream, "resource": body}); guardErr != nil {
		return guardErr
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := svc.Properties.DataStreams.EventEditRules.Reorder(stream, body).Context(ctx).Do()
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "event_edit_rules", item)
}

func (c *AnalyticsMeasurementProtocolSecretsUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	path, err := analyticsStreamItemPath(c.Secret, "measurementProtocolSecrets")
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaMeasurementProtocolSecret{Name: path, DisplayName: strings.TrimSpace(c.DisplayName)}
	if body.DisplayName == "" {
		return usage("--display-name must not be empty")
	}
	if guardErr := marketingDryRunExit(ctx, flags, "analytics.measurementProtocolSecrets.update", map[string]any{"name": path, "update_mask": "display_name", "resource": map[string]any{"displayName": body.DisplayName}}); guardErr != nil {
		return guardErr
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := svc.Properties.DataStreams.MeasurementProtocolSecrets.Patch(path, body).UpdateMask("display_name").Context(ctx).Do()
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "measurement_protocol_secret", map[string]any{
		"name": item.Name, "display_name": item.DisplayName, "secret_value_present": item.SecretValue != "",
	})
}

type AnalyticsMeasurementProtocolSecretsCreateCmd struct {
	DataStream  string `arg:"" name:"data-stream" help:"properties/ID/dataStreams/ID"`
	DisplayName string `name:"display-name" required:""`
}

func (c *AnalyticsMeasurementProtocolSecretsCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	stream, err := analyticsDataStreamPath(c.DataStream)
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaMeasurementProtocolSecret{DisplayName: strings.TrimSpace(c.DisplayName)}
	if body.DisplayName == "" {
		return usage("--display-name must not be empty")
	}
	if guardErr := marketingDryRunExit(ctx, flags, "analytics.measurementProtocolSecrets.create", map[string]any{"parent": stream, "resource": map[string]any{"displayName": body.DisplayName}}); guardErr != nil {
		return guardErr
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := svc.Properties.DataStreams.MeasurementProtocolSecrets.Create(stream, body).Context(ctx).Do()
	if err != nil {
		return err
	}
	// Never print or log the created secret value.
	return writeAnalyticsAdminItem(ctx, "measurement_protocol_secret", map[string]any{
		"name": item.Name, "display_name": item.DisplayName, "secret_value_present": item.SecretValue != "",
	})
}

type AnalyticsMeasurementProtocolSecretsUpdateCmd struct {
	Secret      string `arg:"" name:"secret" help:"properties/ID/dataStreams/ID/measurementProtocolSecrets/ID"`
	DisplayName string `name:"display-name" required:""`
}

type AnalyticsSubpropertyFiltersCreateCmd struct {
	Property     string `arg:"" name:"property" help:"Subproperty ID or properties/ID"`
	ApplyTo      string `name:"apply-to-property" required:"" help:"properties/ID the filter applies to"`
	FilterClause string `name:"filter-clauses-json" required:"" help:"Inline JSON array of filter clauses"`
}

func (c *AnalyticsSubpropertyFiltersCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	applyTo, err := analyticsNumericProperty(c.ApplyTo)
	if err != nil {
		return err
	}
	clauses, err := analyticsJSONList[*analyticsadminalpha.GoogleAnalyticsAdminV1alphaSubpropertyEventFilterClause](c.FilterClause, "filter-clauses")
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaSubpropertyEventFilter{ApplyToProperty: applyTo, FilterClauses: clauses}
	return analyticsAdminAlphaCreateAndWrite(ctx, flags, "subproperty_filter", "analytics.subpropertyEventFilters.create", property, body, func(svc *analyticsadminalpha.Service, parent string, value any) (any, error) {
		return svc.Properties.SubpropertyEventFilters.Create(parent, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaSubpropertyEventFilter)).Context(ctx).Do()
	})
}

type AnalyticsSubpropertyFiltersUpdateCmd struct {
	SubpropertyFilter string `arg:"" name:"subproperty-filter" help:"properties/ID/subpropertyEventFilters/ID"`
	ApplyTo           string `name:"apply-to-property"`
	FilterClause      string `name:"filter-clauses-json"`
}

func (c *AnalyticsSubpropertyFiltersUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	path, err := analyticsAlphaChildPath(analyticsAlphaReadSpecs["subproperty-filters"], c.SubpropertyFilter)
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaSubpropertyEventFilter{Name: path}
	var mask []string
	if value := strings.TrimSpace(c.ApplyTo); value != "" {
		applyTo, err := analyticsNumericProperty(value)
		if err != nil {
			return err
		}
		body.ApplyToProperty = applyTo
		mask = append(mask, "apply_to_property")
	}
	if strings.TrimSpace(c.FilterClause) != "" {
		clauses, err := analyticsJSONList[*analyticsadminalpha.GoogleAnalyticsAdminV1alphaSubpropertyEventFilterClause](c.FilterClause, "filter-clauses")
		if err != nil {
			return err
		}
		body.FilterClauses = clauses
		mask = append(mask, "filter_clauses")
	}
	if len(mask) == 0 {
		return usage("at least one subproperty filter field is required")
	}
	return analyticsAdminAlphaUpdateAndWrite(ctx, flags, "subproperty_filter", "analytics.subpropertyEventFilters.update", path, strings.Join(mask, ","), body, func(svc *analyticsadminalpha.Service, name string, value any, updateMask string) (any, error) {
		return svc.Properties.SubpropertyEventFilters.Patch(name, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaSubpropertyEventFilter)).UpdateMask(updateMask).Context(ctx).Do()
	})
}

type AnalyticsAnnotationsCreateCmd struct {
	Property    string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	Title       string `name:"title" required:""`
	Description string `name:"description"`
	Color       string `name:"annotation-color" required:""`
	Date        string `name:"date" help:"Annotation date YYYY-MM-DD"`
	DateRange   string `name:"date-range-json" help:"Inline JSON date range object"`
}

func (c *AnalyticsAnnotationsCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaReportingDataAnnotation{
		Title: strings.TrimSpace(c.Title), Description: strings.TrimSpace(c.Description), Color: strings.TrimSpace(c.Color),
	}
	if body.Title == "" {
		return usage("--title must not be empty")
	}
	if !analyticsAnnotationColors[body.Color] {
		return usagef("unsupported --annotation-color %q", body.Color)
	}
	if err := analyticsAnnotationDates(body, c.Date, c.DateRange); err != nil {
		return err
	}
	return analyticsAdminAlphaCreateAndWrite(ctx, flags, "annotation", "analytics.reportingDataAnnotations.create", property, body, func(svc *analyticsadminalpha.Service, parent string, value any) (any, error) {
		return svc.Properties.ReportingDataAnnotations.Create(parent, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaReportingDataAnnotation)).Context(ctx).Do()
	})
}

type AnalyticsAnnotationsUpdateCmd struct {
	Annotation  string `arg:"" name:"annotation" help:"properties/ID/reportingDataAnnotations/ID"`
	Title       string `name:"title"`
	Description string `name:"description"`
	Color       string `name:"annotation-color"`
	Date        string `name:"date" help:"Annotation date YYYY-MM-DD"`
	DateRange   string `name:"date-range-json"`
}

func (c *AnalyticsAnnotationsUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	path, err := analyticsAlphaChildPath(analyticsAlphaReadSpecs["annotations"], c.Annotation)
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaReportingDataAnnotation{Name: path}
	var mask []string
	if value := strings.TrimSpace(c.Title); value != "" {
		body.Title = value
		mask = append(mask, "title")
	}
	if value := strings.TrimSpace(c.Description); value != "" {
		body.Description = value
		mask = append(mask, "description")
	}
	if value := strings.TrimSpace(c.Color); value != "" {
		if !analyticsAnnotationColors[value] {
			return usagef("unsupported --annotation-color %q", value)
		}
		body.Color = value
		mask = append(mask, "color")
	}
	if strings.TrimSpace(c.Date) != "" {
		date, err := analyticsAnnotationDate(c.Date)
		if err != nil {
			return err
		}
		body.AnnotationDate = date
		mask = append(mask, "annotation_date")
	}
	if strings.TrimSpace(c.DateRange) != "" {
		dateRange, err := analyticsAnnotationDateRange(c.DateRange)
		if err != nil {
			return err
		}
		body.AnnotationDateRange = dateRange
		mask = append(mask, "annotation_date_range")
	}
	if len(mask) == 0 {
		return usage("at least one annotation field is required")
	}
	return analyticsAdminAlphaUpdateAndWrite(ctx, flags, "annotation", "analytics.reportingDataAnnotations.update", path, strings.Join(mask, ","), body, func(svc *analyticsadminalpha.Service, name string, value any, updateMask string) (any, error) {
		return svc.Properties.ReportingDataAnnotations.Patch(name, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaReportingDataAnnotation)).UpdateMask(updateMask).Context(ctx).Do()
	})
}

func analyticsAnnotationDates(body *analyticsadminalpha.GoogleAnalyticsAdminV1alphaReportingDataAnnotation, date, dateRange string) error {
	hasDate := strings.TrimSpace(date) != ""
	hasRange := strings.TrimSpace(dateRange) != ""
	if hasDate == hasRange {
		return usage("exactly one of --date or --date-range-json is required")
	}
	if strings.TrimSpace(date) != "" {
		value, err := analyticsAnnotationDate(date)
		if err != nil {
			return err
		}
		body.AnnotationDate = value
	}
	if strings.TrimSpace(dateRange) != "" {
		value, err := analyticsAnnotationDateRange(dateRange)
		if err != nil {
			return err
		}
		body.AnnotationDateRange = value
	}
	return nil
}

func analyticsAnnotationDate(raw string) (*analyticsadminalpha.GoogleTypeDate, error) {
	parsed, err := time.Parse("2006-01-02", strings.TrimSpace(raw))
	if err != nil {
		return nil, usage("--date must be YYYY-MM-DD")
	}
	return &analyticsadminalpha.GoogleTypeDate{Year: int64(parsed.Year()), Month: int64(parsed.Month()), Day: int64(parsed.Day())}, nil
}

func analyticsAnnotationDateRange(raw string) (*analyticsadminalpha.GoogleAnalyticsAdminV1alphaReportingDataAnnotationDateRange, error) {
	value := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaReportingDataAnnotationDateRange{}
	if err := decodeAnalyticsJSON(raw, value); err != nil {
		return nil, usage("invalid --date-range-json")
	}
	return value, nil
}

func analyticsStreamItemPath(raw, collection string) (string, error) {
	parts := strings.Split(analyticsResourcePath(raw), "/")
	if len(parts) != 6 || parts[0] != "properties" || !analyticsNumericIDPattern.MatchString(parts[1]) ||
		parts[2] != "dataStreams" || !analyticsNumericIDPattern.MatchString(parts[3]) ||
		parts[4] != collection || !analyticsAlphaOpaqueID.MatchString(parts[5]) {
		return "", usagef("invalid %s resource %q", collection, raw)
	}
	return strings.Join(parts, "/"), nil
}

func analyticsEventRulePathFor(streamRaw, id, collection string) (string, error) {
	stream, err := analyticsDataStreamPath(streamRaw)
	if err != nil {
		return "", err
	}
	id = strings.TrimSpace(id)
	if !analyticsNumericIDPattern.MatchString(id) {
		return "", usagef("invalid event rule ID %q", id)
	}
	return stream + "/" + collection + "/" + id, nil
}

func (c *AnalyticsSKAdNetworkSchemaCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	stream, err := analyticsDataStreamPath(c.DataStream)
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaSKAdNetworkConversionValueSchema{}
	if err := analyticsSKAdBody(body, c.PostbackWindows, c.ApplyConversionValues, true); err != nil {
		return err
	}
	return analyticsAdminAlphaCreateAndWrite(ctx, flags, "skadnetwork_schema", "analytics.sKAdNetworkConversionValueSchema.create", stream, body, func(svc *analyticsadminalpha.Service, parent string, value any) (any, error) {
		return svc.Properties.DataStreams.SKAdNetworkConversionValueSchema.Create(parent, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaSKAdNetworkConversionValueSchema)).Context(ctx).Do()
	})
}

type AnalyticsSKAdNetworkSchemaCreateCmd struct {
	DataStream            string `arg:"" name:"data-stream" help:"properties/ID/dataStreams/ID"`
	PostbackWindows       string `name:"postback-windows-json" required:"" help:"Inline JSON object with postbackWindowOne/Two/Three"`
	ApplyConversionValues string `name:"apply-conversion-values" help:"true or false"`
}

type AnalyticsSKAdNetworkSchemaUpdateCmd struct {
	Schema                string `arg:"" name:"schema" help:"properties/ID/dataStreams/ID/sKAdNetworkConversionValueSchema/ID"`
	PostbackWindows       string `name:"postback-windows-json"`
	ApplyConversionValues string `name:"apply-conversion-values" help:"true or false"`
}

func (c *AnalyticsSKAdNetworkSchemaUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	path, err := analyticsStreamItemPath(c.Schema, "sKAdNetworkConversionValueSchema")
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaSKAdNetworkConversionValueSchema{Name: path}
	var mask []string
	if strings.TrimSpace(c.PostbackWindows) != "" {
		if err := analyticsSKAdBody(body, c.PostbackWindows, "", false); err != nil {
			return err
		}
		if body.PostbackWindowOne != nil {
			mask = append(mask, "postback_window_one")
		}
		if body.PostbackWindowTwo != nil {
			mask = append(mask, "postback_window_two")
		}
		if body.PostbackWindowThree != nil {
			mask = append(mask, "postback_window_three")
		}
	}
	if strings.TrimSpace(c.ApplyConversionValues) != "" {
		value, err := analyticsBool(c.ApplyConversionValues)
		if err != nil {
			return err
		}
		body.ApplyConversionValues = value
		body.ForceSendFields = append(body.ForceSendFields, "ApplyConversionValues")
		mask = append(mask, "apply_conversion_values")
	}
	if len(mask) == 0 {
		return usage("at least one schema field must change per update")
	}
	return analyticsAdminAlphaUpdateAndWrite(ctx, flags, "skadnetwork_schema", "analytics.sKAdNetworkConversionValueSchema.update", path, strings.Join(mask, ","), body, func(svc *analyticsadminalpha.Service, name string, value any, updateMask string) (any, error) {
		return svc.Properties.DataStreams.SKAdNetworkConversionValueSchema.Patch(name, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaSKAdNetworkConversionValueSchema)).UpdateMask(updateMask).Context(ctx).Do()
	})
}

func analyticsSKAdBody(body *analyticsadminalpha.GoogleAnalyticsAdminV1alphaSKAdNetworkConversionValueSchema, windowsJSON, applyRaw string, requireFirst bool) error {
	rawBytes, err := resolveInlineOrFileBytes(windowsJSON, strings.NewReader(""))
	if err != nil {
		return err
	}
	windows := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaSKAdNetworkConversionValueSchema{}
	if json.Unmarshal(rawBytes, windows) != nil {
		return usage("invalid --postback-windows-json")
	}
	var raw map[string]any
	if json.Unmarshal(rawBytes, &raw) != nil || raw == nil {
		return usage("invalid --postback-windows-json")
	}
	body.PostbackWindowOne = windows.PostbackWindowOne
	body.PostbackWindowTwo = windows.PostbackWindowTwo
	body.PostbackWindowThree = windows.PostbackWindowThree
	if requireFirst && body.PostbackWindowOne == nil {
		return usage("--postback-windows-json must include postbackWindowOne")
	}
	if body.PostbackWindowOne == nil && body.PostbackWindowTwo == nil && body.PostbackWindowThree == nil {
		return usage("--postback-windows-json must include at least one window")
	}
	for _, item := range []struct {
		key   string
		typed *analyticsadminalpha.GoogleAnalyticsAdminV1alphaPostbackWindow
		role  int
	}{
		{"postbackWindowOne", body.PostbackWindowOne, 1},
		{"postbackWindowTwo", body.PostbackWindowTwo, 2},
		{"postbackWindowThree", body.PostbackWindowThree, 3},
	} {
		if item.typed == nil {
			continue
		}
		rawWindow, _ := raw[item.key].(map[string]any)
		if err := analyticsSKAdForceWindow(rawWindow, item.typed, item.role); err != nil {
			return err
		}
	}
	if strings.TrimSpace(applyRaw) != "" {
		value, err := analyticsBool(applyRaw)
		if err != nil {
			return err
		}
		body.ApplyConversionValues = value
		body.ForceSendFields = append(body.ForceSendFields, "ApplyConversionValues")
	}
	return nil
}

func analyticsSKAdForceWindow(raw map[string]any, window *analyticsadminalpha.GoogleAnalyticsAdminV1alphaPostbackWindow, role int) error {
	enabled := false
	if value, present := raw["postbackWindowSettingsEnabled"]; present {
		flag, ok := value.(bool)
		if !ok {
			return usage("postbackWindowSettingsEnabled must be true or false")
		}
		enabled = flag
		window.PostbackWindowSettingsEnabled = flag
		window.ForceSendFields = append(window.ForceSendFields, "PostbackWindowSettingsEnabled")
	}
	if role == 1 && !enabled {
		return usage("postbackWindowOne postbackWindowSettingsEnabled must be true")
	}
	rawValues, _ := raw["conversionValues"].([]any)
	if enabled && len(rawValues) == 0 {
		return usage("enabled postback windows require conversionValues")
	}
	if len(rawValues) > 128 {
		return usage("conversionValues accepts at most 128 entries")
	}
	if len(rawValues) != len(window.ConversionValues) {
		return usage("invalid conversionValues")
	}
	for i, rawValue := range rawValues {
		entry, _ := rawValue.(map[string]any)
		conversion := window.ConversionValues[i]
		coarse, present := entry["coarseValue"].(string)
		if !present || !analyticsSKAdCoarseValues[coarse] {
			return usage("conversionValues require a valid coarseValue")
		}
		if _, present := entry["fineValue"]; present {
			if role != 1 {
				return usage("fineValue is only valid for postbackWindowOne")
			}
			if conversion.FineValue < 0 || conversion.FineValue > 63 {
				return usage("fineValue must be 0-63")
			}
			conversion.ForceSendFields = append(conversion.ForceSendFields, "FineValue")
		} else if role == 1 && enabled {
			return usage("postbackWindowOne conversionValues require fineValue")
		}
		if _, present := entry["lockEnabled"]; present {
			if _, ok := entry["lockEnabled"].(bool); !ok {
				return usage("lockEnabled must be true or false")
			}
			conversion.ForceSendFields = append(conversion.ForceSendFields, "LockEnabled")
		}
		if enabled {
			mappings, _ := entry["eventMappings"].([]any)
			if len(mappings) < 1 || len(mappings) > 3 {
				return usage("enabled conversionValues require 1-3 eventMappings")
			}
			for _, mapping := range mappings {
				mapped, _ := mapping.(map[string]any)
				if name, _ := mapped["eventName"].(string); strings.TrimSpace(name) == "" {
					return usage("eventMappings require eventName")
				}
				if _, ok := mapped["minEventCount"]; !ok {
					if _, ok := mapped["maxEventCount"]; !ok {
						if _, ok := mapped["minEventValue"]; !ok {
							if _, ok := mapped["maxEventValue"]; !ok {
								return usage("eventMappings require at least one min/max value")
							}
						}
					}
				}
			}
		}
	}
	return nil
}

var analyticsSKAdCoarseValues = map[string]bool{
	"COARSE_VALUE_LOW": true, "COARSE_VALUE_MEDIUM": true, "COARSE_VALUE_HIGH": true,
}
