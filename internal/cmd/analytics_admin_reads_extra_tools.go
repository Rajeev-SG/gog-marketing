package cmd

import (
	"strconv"
	"strings"

	"github.com/mark3labs/mcp-go/mcp"
)

// Hosted schemas for the remaining consented Admin reads. Change history and
// access reports identify users, so the hosted tool requires an explicit
// acknowledgement boolean in addition to the native flag.
func analyticsAdminRemainingReadTools() []mcpToolSpec {
	return []mcpToolSpec{
		{
			Name: "analytics_account-resources_list", Service: "analytics", Risk: mcpRiskRead,
			Description: "List full GA4 account resources. Requires analytics.readonly or analytics.edit; no asset grant is used, matching the existing account-summary inventory.",
			Options: []mcp.ToolOption{
				mcp.WithInteger("max", mcp.DefaultNumber(50), mcp.Min(1), mcp.Max(200)),
				mcp.WithString("page"),
				mcp.WithBoolean("fail_empty"),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				return analyticsAccountsFullArgs(req), nil
			},
		},
		{
			Name: "analytics_account-resources_get", Service: "analytics", Risk: mcpRiskRead,
			Description: "Read one full GA4 account resource. Requires analytics.readonly or analytics.edit and an exact account grant.",
			Options: []mcp.ToolOption{
				mcp.WithString("account", mcp.Required(), mcp.Description("Canonical accounts/<numeric id>")),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				account, err := analyticsAdminToolAccount(req)
				if err != nil {
					return nil, err
				}
				return []string{"analytics", "account-resources", "get", "--", account}, nil
			},
		},
		{
			Name: "analytics_change-history", Service: "analytics", Risk: mcpRiskRead,
			Description: "Read GA4 account change history. Returns actor email addresses, so the tool is exposure-sensitive and stays off until the owner grants the explicit destructive/exposure permission; it does not delete data. Requires analytics.edit and an exact account grant.",
			Options: []mcp.ToolOption{
				mcp.WithString("account", mcp.Required(), mcp.Description("Canonical accounts/<numeric id>")),
				mcp.WithString("from", mcp.Description("RFC3339 start; defaults to 30 days ago")),
				mcp.WithString("to", mcp.Description("RFC3339 end; defaults to now")),
				mcp.WithString("email", mcp.Description("Only changes by this actor email")),
				mcp.WithString("property", mcp.Description("Only changes for properties/<numeric id>")),
				mcp.WithString("resource_type", mcp.Description("Comma-separated resource types")),
				mcp.WithString("action", mcp.Description("CREATED, UPDATED or DELETED")),
				mcp.WithInteger("max", mcp.DefaultNumber(50), mcp.Min(1), mcp.Max(200)),
				mcp.WithString("page"),
				mcp.WithBoolean("fail_empty"),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				account, err := analyticsAdminToolAccount(req)
				if err != nil {
					return nil, err
				}
				args := []string{"analytics", "change-history"}
				for _, field := range []struct{ key, flag string }{
					{"from", "from"},
					{"to", "to"},
					{"email", "email"},
					{"property", "property"},
					{"resource_type", "resource-type"},
					{"action", "action"},
				} {
					if value := strings.TrimSpace(req.GetString(field.key, "")); value != "" {
						args = append(args, "--"+field.flag+"="+value)
					}
				}
				args = append(args, "--max="+strconv.Itoa(clampMCPInt(req.GetInt("max", 50), 1, 200)))
				if page := strings.TrimSpace(req.GetString("page", "")); page != "" {
					args = append(args, "--page="+page)
				}
				if req.GetBool("fail_empty", false) {
					args = append(args, "--fail-empty")
				}
				args = append(args, "--user-level")
				return append(args, "--", account), nil
			},
		},
		{
			Name: "analytics_access-report_account", Service: "analytics", Risk: mcpRiskRead,
			Description: "Run a GA4 account access report. Rows identify users, so the tool is exposure-sensitive and stays off until the owner grants the explicit destructive/exposure permission; it does not delete data. Requires analytics.readonly or analytics.edit and an exact account grant.",
			Options:     append(analyticsAccessReportOptions(), mcp.WithString("account", mcp.Required(), mcp.Description("Canonical accounts/<numeric id>"))),
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				account, err := analyticsAdminToolAccount(req)
				if err != nil {
					return nil, err
				}
				return analyticsAccessReportArgs(req, "account", account)
			},
		},
		{
			Name: "analytics_access-report_property", Service: "analytics", Risk: mcpRiskRead,
			Description: "Run a GA4 property access report. Rows identify users, so the tool is exposure-sensitive and stays off until the owner grants the explicit destructive/exposure permission; it does not delete data. Requires analytics.readonly or analytics.edit and an exact property grant.",
			Options:     append(analyticsAccessReportOptions(), mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>"))),
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				property, err := analyticsAdminToolProperty(req)
				if err != nil {
					return nil, err
				}
				return analyticsAccessReportArgs(req, "property", property)
			},
		},
	}
}

func analyticsAccessReportOptions() []mcp.ToolOption {
	return []mcp.ToolOption{
		mcp.WithString("from", mcp.DefaultString("30daysAgo")),
		mcp.WithString("to", mcp.DefaultString("today")),
		mcp.WithString("dimensions", mcp.Required(), mcp.Description("Comma-separated access dimensions")),
		mcp.WithString("metrics", mcp.Description("Comma-separated access metrics")),
		mcp.WithString("time_zone", mcp.Description("IANA time zone")),
		mcp.WithInteger("max", mcp.DefaultNumber(100), mcp.Min(1), mcp.Max(1000)),
		mcp.WithInteger("offset", mcp.DefaultNumber(0), mcp.Min(0)),
		mcp.WithBoolean("fail_empty"),
	}
}

func analyticsAccessReportArgs(req mcp.CallToolRequest, entityType, entity string) ([]string, error) {
	dimensions := strings.TrimSpace(req.GetString("dimensions", ""))
	if dimensions == "" {
		return nil, usage("dimensions are required")
	}
	args := []string{
		"analytics", "access-report", entityType,
		"--from=" + req.GetString("from", "30daysAgo"),
		"--to=" + req.GetString("to", "today"),
		"--dimensions=" + dimensions,
		"--max=" + strconv.Itoa(clampMCPInt(req.GetInt("max", 100), 1, 1000)),
		"--offset=" + strconv.Itoa(clampMCPInt(req.GetInt("offset", 0), 0, 1000000000)),
		"--user-level",
	}
	if metrics := strings.TrimSpace(req.GetString("metrics", "")); metrics != "" {
		args = append(args, "--metrics="+metrics)
	}
	if zone := strings.TrimSpace(req.GetString("time_zone", "")); zone != "" {
		args = append(args, "--time-zone="+zone)
	}
	if req.GetBool("fail_empty", false) {
		args = append(args, "--fail-empty")
	}
	return append(args, "--", entity), nil
}

func analyticsAccountsFullArgs(req mcp.CallToolRequest) []string {
	return append([]string{"analytics", "account-resources", "list"}, analyticsCommonPageArgs(req, 50)...)
}

func analyticsCommonPageArgs(req mcp.CallToolRequest, defaultMax int) []string {
	args := []string{"--max=" + strconv.Itoa(clampMCPInt(req.GetInt("max", defaultMax), 1, 200))}
	if page := strings.TrimSpace(req.GetString("page", "")); page != "" {
		args = append(args, "--page="+page)
	}
	if req.GetBool("all", false) {
		args = append(args, "--all")
	}
	if req.GetBool("fail_empty", false) {
		args = append(args, "--fail-empty")
	}
	return args
}

// GA4 Admin property-settings writes with fixed masks and documented fields.
func analyticsSettingsWriteTools() []mcpToolSpec {
	return []mcpToolSpec{
		{
			Name: "analytics_attribution_update", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Update GA4 attribution settings on one explicitly enabled property. Only the documented lookback, ads-scope and attribution-model fields can change and only supplied fields are sent. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("acquisition_lookback"),
				mcp.WithString("other_lookback"),
				mcp.WithString("ads_scope"),
				mcp.WithString("model"),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				property, err := analyticsAdminToolProperty(req)
				if err != nil {
					return nil, err
				}
				args := []string{"analytics", "attribution", "update"}
				for _, field := range []struct{ key, flag string }{
					{"acquisition_lookback", "acquisition-lookback"},
					{"other_lookback", "other-lookback"},
					{"ads_scope", "ads-scope"},
					{"model", "model"},
				} {
					if value := strings.TrimSpace(req.GetString(field.key, "")); value != "" {
						args = append(args, "--"+field.flag+"="+value)
					}
				}
				if len(args) == 3 {
					return nil, usage("at least one attribution field is required")
				}
				return append(args, "--", property), nil
			},
		},
		{
			Name: "analytics_google-signals_update", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Update GA4 Google Signals state on one explicitly enabled property. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("state", mcp.Required(), mcp.Description("GOOGLE_SIGNALS_ENABLED or GOOGLE_SIGNALS_DISABLED")),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				property, err := analyticsAdminToolProperty(req)
				if err != nil {
					return nil, err
				}
				state, err := requireMCPString(req, "state")
				if err != nil {
					return nil, err
				}
				return []string{"analytics", "google-signals", "update", "--state=" + state, "--", property}, nil
			},
		},
		{
			Name: "analytics_reporting-identity_update", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Update GA4 reporting identity strategy on one explicitly enabled property. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("identity", mcp.Required(), mcp.Description("BLENDED, OBSERVED or DEVICE_BASED")),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				property, err := analyticsAdminToolProperty(req)
				if err != nil {
					return nil, err
				}
				identity, err := requireMCPString(req, "identity")
				if err != nil {
					return nil, err
				}
				return []string{"analytics", "reporting-identity", "update", "--identity=" + identity, "--", property}, nil
			},
		},
	}
}

// GA4 Admin configuration writes with fixed masks and documented fields.
func analyticsConfigWriteTools() []mcpToolSpec {
	return []mcpToolSpec{
		{
			Name: "analytics_account-resources_update", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Update one GA4 account display name. Requires analytics.edit, an exact account write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("account", mcp.Required(), mcp.Description("Canonical accounts/<numeric id>")),
				mcp.WithString("display_name", mcp.Required()),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				account, err := analyticsAdminToolAccount(req)
				if err != nil {
					return nil, err
				}
				name, err := requireMCPString(req, "display_name")
				if err != nil {
					return nil, err
				}
				return []string{"analytics", "account-resources", "update", "--display-name=" + name, "--", account}, nil
			},
		},
		{
			Name: "analytics_expanded-datasets_create", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Create a GA4 expanded data set with dimension and metric names. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("display_name", mcp.Required()),
				mcp.WithString("description"),
				mcp.WithString("dimensions", mcp.Required(), mcp.Description("Comma-separated dimension names")),
				mcp.WithString("metrics", mcp.Required(), mcp.Description("Comma-separated metric names")),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				property, err := analyticsAdminToolProperty(req)
				if err != nil {
					return nil, err
				}
				name, err := requireMCPString(req, "display_name")
				if err != nil {
					return nil, err
				}
				dimensions, err := requireMCPString(req, "dimensions")
				if err != nil {
					return nil, err
				}
				metrics, err := requireMCPString(req, "metrics")
				if err != nil {
					return nil, err
				}
				args := []string{"analytics", "expanded-datasets", "create", "--display-name=" + name, "--dimensions=" + dimensions, "--metrics=" + metrics}
				if description := strings.TrimSpace(req.GetString("description", "")); description != "" {
					args = append(args, "--description="+description)
				}
				return append(args, "--", property), nil
			},
		},
		{
			Name: "analytics_expanded-datasets_update", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Update one GA4 expanded data set. Only supplied fields change. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("resource_id", mcp.Required()),
				mcp.WithString("display_name"),
				mcp.WithString("description"),
				mcp.WithString("dimensions"),
				mcp.WithString("metrics"),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				return analyticsUpdateArgs(req, "expandedDataSets", "expanded-datasets", "expanded data set", []struct{ key, flag string }{
					{"display_name", "display-name"},
					{"description", "description"},
					{"dimensions", "dimensions"},
					{"metrics", "metrics"},
				})
			},
		},
		{
			Name: "analytics_rollup-source-links_create", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Link one source property to a GA4 rollup property. Requires analytics.edit, an exact rollup property write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical rollup properties/<numeric id>")),
				mcp.WithString("source_property", mcp.Required(), mcp.Description("Canonical source properties/<numeric id>")),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				property, err := analyticsAdminToolProperty(req)
				if err != nil {
					return nil, err
				}
				source, err := requireMCPString(req, "source_property")
				if err != nil {
					return nil, err
				}
				return []string{"analytics", "rollup-source-links", "create", "--source-property=" + source, "--", property}, nil
			},
		},
		{
			Name: "analytics_calculated-metrics_create", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Create a GA4 calculated metric with a documented unit. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("calculated_metric_id", mcp.Required(), mcp.Description("lowercase letters, digits and underscores")),
				mcp.WithString("display_name", mcp.Required()),
				mcp.WithString("description"),
				mcp.WithString("formula", mcp.Required()),
				mcp.WithString("metric_unit", mcp.Required(), mcp.Description("STANDARD, CURRENCY, FEET, MILES, METERS, KILOMETERS, MILLISECONDS, SECONDS, MINUTES or HOURS")),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				property, err := analyticsAdminToolProperty(req)
				if err != nil {
					return nil, err
				}
				metricID, err := requireMCPString(req, "calculated_metric_id")
				if err != nil {
					return nil, err
				}
				name, err := requireMCPString(req, "display_name")
				if err != nil {
					return nil, err
				}
				formula, err := requireMCPString(req, "formula")
				if err != nil {
					return nil, err
				}
				unit, err := requireMCPString(req, "metric_unit")
				if err != nil {
					return nil, err
				}
				args := []string{"analytics", "calculated-metrics", "create", "--calculated-metric-id=" + metricID, "--display-name=" + name, "--formula=" + formula, "--metric-unit=" + unit}
				if description := strings.TrimSpace(req.GetString("description", "")); description != "" {
					args = append(args, "--description="+description)
				}
				return append(args, "--", property), nil
			},
		},
		{
			Name: "analytics_calculated-metrics_update", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Update one GA4 calculated metric. Only supplied fields change. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("resource_id", mcp.Required()),
				mcp.WithString("display_name"),
				mcp.WithString("description"),
				mcp.WithString("formula"),
				mcp.WithString("metric_unit"),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				return analyticsUpdateArgs(req, "calculatedMetrics", "calculated-metrics", "calculated metric", []struct{ key, flag string }{
					{"display_name", "display-name"},
					{"description", "description"},
					{"formula", "formula"},
					{"metric_unit", "metric-unit"},
				})
			},
		},
		{
			Name: "analytics_conversion-events_create", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Create a GA4 conversion event with an optional documented counting method. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("event_name", mcp.Required()),
				mcp.WithString("counting_method", mcp.Description("ONCE_PER_EVENT or ONCE_PER_SESSION")),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				property, err := analyticsAdminToolProperty(req)
				if err != nil {
					return nil, err
				}
				event, err := requireMCPString(req, "event_name")
				if err != nil {
					return nil, err
				}
				args := []string{"analytics", "conversion-events", "create", "--event-name=" + event}
				if method := strings.TrimSpace(req.GetString("counting_method", "")); method != "" {
					args = append(args, "--counting-method="+method)
				}
				return append(args, "--", property), nil
			},
		},
		{
			Name: "analytics_conversion-events_update", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Update one GA4 conversion event counting method. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("resource_id", mcp.Required()),
				mcp.WithString("counting_method", mcp.Required(), mcp.Description("ONCE_PER_EVENT or ONCE_PER_SESSION")),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				target, err := analyticsDataAlphaToolTarget(req, "conversionEvents")
				if err != nil {
					return nil, err
				}
				method, err := requireMCPString(req, "counting_method")
				if err != nil {
					return nil, err
				}
				return []string{"analytics", "conversion-events", "update", "--counting-method=" + method, "--", target}, nil
			},
		},
		{
			Name: "analytics_subproperty-sync_update", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Update one GA4 subproperty sync mode to NONE or ALL. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("resource_id", mcp.Required()),
				mcp.WithString("sync_mode", mcp.Required(), mcp.Description("NONE or ALL")),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				target, err := analyticsDataAlphaToolTarget(req, "subpropertySyncConfigs")
				if err != nil {
					return nil, err
				}
				mode, err := requireMCPString(req, "sync_mode")
				if err != nil {
					return nil, err
				}
				return []string{"analytics", "subproperty-sync", "update", "--sync-mode=" + mode, "--", target}, nil
			},
		},
		{
			Name: "analytics_datastreams_enhanced-measurement_update", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Update GA4 enhanced measurement booleans and query parameters for one data stream. Only supplied fields change. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("resource_id", mcp.Required(), mcp.Description("Data stream ID")),
				mcp.WithString("stream_enabled"),
				mcp.WithString("scrolls_enabled"),
				mcp.WithString("outbound_clicks_enabled"),
				mcp.WithString("site_search_enabled"),
				mcp.WithString("video_engagement_enabled"),
				mcp.WithString("file_downloads_enabled"),
				mcp.WithString("page_changes_enabled"),
				mcp.WithString("form_interactions_enabled"),
				mcp.WithString("search_query_parameter"),
				mcp.WithString("uri_query_parameter"),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				return analyticsDataStreamUpdateArgs(req, []string{"analytics", "datastreams", "enhanced-measurement", "update"}, []struct{ key, flag string }{
					{"stream_enabled", "stream-enabled"},
					{"scrolls_enabled", "scrolls-enabled"},
					{"outbound_clicks_enabled", "outbound-clicks-enabled"},
					{"site_search_enabled", "site-search-enabled"},
					{"video_engagement_enabled", "video-engagement-enabled"},
					{"file_downloads_enabled", "file-downloads-enabled"},
					{"page_changes_enabled", "page-changes-enabled"},
					{"form_interactions_enabled", "form-interactions-enabled"},
					{"search_query_parameter", "search-query-parameter"},
					{"uri_query_parameter", "uri-query-parameter"},
				})
			},
		},
		{
			Name: "analytics_datastreams_data-redaction_update", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Update GA4 data redaction booleans and query parameter keys for one data stream. Only supplied fields change. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("resource_id", mcp.Required(), mcp.Description("Data stream ID")),
				mcp.WithString("email_redaction_enabled"),
				mcp.WithString("query_parameter_redaction_enabled"),
				mcp.WithString("query_parameter_keys", mcp.Description("Comma-separated query parameter keys")),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				return analyticsDataStreamUpdateArgs(req, []string{"analytics", "datastreams", "data-redaction", "update"}, []struct{ key, flag string }{
					{"email_redaction_enabled", "email-redaction-enabled"},
					{"query_parameter_redaction_enabled", "query-parameter-redaction-enabled"},
					{"query_parameter_keys", "query-parameter-keys"},
				})
			},
		},
	}
}

func analyticsUpdateArgs(req mcp.CallToolRequest, collection, command, label string, fields []struct{ key, flag string }) ([]string, error) {
	target, err := analyticsDataAlphaToolTarget(req, collection)
	if err != nil {
		return nil, err
	}
	args := []string{"analytics", command, "update"}
	for _, field := range fields {
		if value := strings.TrimSpace(req.GetString(field.key, "")); value != "" {
			args = append(args, "--"+field.flag+"="+value)
		}
	}
	if len(args) == 3 {
		return nil, usage("at least one " + label + " field is required")
	}
	return append(args, "--", target), nil
}

func analyticsDataStreamUpdateArgs(req mcp.CallToolRequest, command []string, fields []struct{ key, flag string }) ([]string, error) {
	target, err := analyticsDataStreamTarget(req)
	if err != nil {
		return nil, err
	}
	args := append([]string{}, command...)
	for _, field := range fields {
		if value := strings.TrimSpace(req.GetString(field.key, "")); value != "" {
			args = append(args, "--"+field.flag+"="+value)
		}
	}
	if len(args) == len(command) {
		return nil, usage("at least one setting field is required")
	}
	return append(args, "--", target), nil
}

func analyticsDataStreamTarget(req mcp.CallToolRequest) (string, error) {
	property, err := analyticsAdminToolProperty(req)
	if err != nil {
		return "", err
	}
	id, err := requireMCPString(req, "resource_id")
	if err != nil {
		return "", err
	}
	if !analyticsAdminToolNumericID.MatchString(id) {
		return "", usage("data stream ID must be numeric")
	}
	return property + "/dataStreams/" + id, nil
}
