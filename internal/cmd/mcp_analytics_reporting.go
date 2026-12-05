package cmd

import (
	"strconv"
	"strings"

	"github.com/mark3labs/mcp-go/mcp"
)

// mcpAnalyticsReportingTools registers the reporting commands added alongside
// analytics_report. mcpMarketingTools must append these once.
func mcpAnalyticsReportingTools() []mcpToolSpec {
	return []mcpToolSpec{
		mcpAnalyticsPivotTool(),
		mcpAnalyticsBatchTool(),
		mcpAnalyticsBatchPivotTool(),
		mcpAnalyticsFunnelTool(),
		mcpAnalyticsCompatibilityTool(),
	}
}

// mcpAnalyticsReportRichTool replaces the legacy analytics_report builder so
// local and hosted MCP gain the same filters and ordering as the CLI.
func mcpAnalyticsReportRichTool() mcpToolSpec {
	return mcpToolSpec{Name: "analytics_report", Service: "analytics", Risk: mcpRiskRead, Description: "Run a GA4 Data API report with optional filters, ordering, empty rows and currency.", Options: []mcp.ToolOption{
		mcp.WithString("property", mcp.Required()),
		mcp.WithString("dimensions", mcp.DefaultString("date")),
		mcp.WithString("metrics", mcp.DefaultString("activeUsers")),
		mcp.WithString("from", mcp.DefaultString("7daysAgo")),
		mcp.WithString("to", mcp.DefaultString("today")),
		mcp.WithInteger("max", mcp.DefaultNumber(100), mcp.Min(1), mcp.Max(250000)),
		mcp.WithInteger("offset", mcp.DefaultNumber(0), mcp.Min(0)),
		mcp.WithString("dimension_filter_json", mcp.Description("JSON GA4 FilterExpression on dimensions")),
		mcp.WithString("metric_filter_json", mcp.Description("JSON GA4 FilterExpression on metrics")),
		mcp.WithString("order_by", mcp.Description("Comma-separated fields, e.g. -sessions,date")),
		mcp.WithBoolean("keep_empty_rows", mcp.DefaultBool(false)),
		mcp.WithString("currency_code"),
	}, BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
		property, err := requireMCPString(req, "property")
		if err != nil {
			return nil, err
		}
		args := []string{
			"analytics", "report", property,
			"--dimensions", req.GetString("dimensions", "date"),
			"--metrics", req.GetString("metrics", "activeUsers"),
			"--from", req.GetString("from", "7daysAgo"),
			"--to", req.GetString("to", "today"),
			"--max", strconv.Itoa(clampMCPInt(req.GetInt("max", 100), 1, 250000)),
			"--offset", strconv.Itoa(clampMCPInt(req.GetInt("offset", 0), 0, 250000)),
		}
		args = appendAnalyticsReportingMCPArgs(args, req,
			[2]string{"dimension_filter_json", "--dimension-filter-json"},
			[2]string{"metric_filter_json", "--metric-filter-json"},
			[2]string{"order_by", "--order-by"},
			[2]string{"currency_code", "--currency-code"},
		)
		if req.GetBool("keep_empty_rows", false) {
			args = append(args, "--keep-empty-rows")
		}
		return args, nil
	}}
}

func mcpAnalyticsPivotTool() mcpToolSpec {
	return mcpToolSpec{Name: "analytics_pivot", Service: "analytics", Risk: mcpRiskRead, Description: "Run a GA4 pivot report.", Options: []mcp.ToolOption{
		mcp.WithString("property", mcp.Required()),
		mcp.WithString("dimensions", mcp.DefaultString("date")),
		mcp.WithString("metrics", mcp.DefaultString("activeUsers")),
		mcp.WithString("pivots_json", mcp.Required(), mcp.Description("JSON array of GA4 Pivot objects")),
		mcp.WithString("from", mcp.DefaultString("7daysAgo")),
		mcp.WithString("to", mcp.DefaultString("today")),
		mcp.WithString("dimension_filter_json"),
		mcp.WithBoolean("keep_empty_rows", mcp.DefaultBool(false)),
		mcp.WithString("currency_code"),
	}, BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
		property, err := requireMCPString(req, "property")
		if err != nil {
			return nil, err
		}
		pivots, err := requireMCPString(req, "pivots_json")
		if err != nil {
			return nil, err
		}
		args := []string{
			"analytics", "pivot", property,
			"--dimensions", req.GetString("dimensions", "date"),
			"--metrics", req.GetString("metrics", "activeUsers"),
			"--pivots-json", pivots,
			"--from", req.GetString("from", "7daysAgo"),
			"--to", req.GetString("to", "today"),
		}
		args = appendAnalyticsReportingMCPArgs(args, req,
			[2]string{"dimension_filter_json", "--dimension-filter-json"},
			[2]string{"currency_code", "--currency-code"},
		)
		if req.GetBool("keep_empty_rows", false) {
			args = append(args, "--keep-empty-rows")
		}
		return args, nil
	}}
}

func mcpAnalyticsBatchTool() mcpToolSpec {
	return mcpToolSpec{Name: "analytics_batch", Service: "analytics", Risk: mcpRiskRead, Description: "Run up to five GA4 reports in one batch.", Options: []mcp.ToolOption{
		mcp.WithString("property", mcp.Required()),
		mcp.WithString("requests_json", mcp.Required(), mcp.Description("JSON array of up to five RunReportRequest objects")),
	}, BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
		property, err := requireMCPString(req, "property")
		if err != nil {
			return nil, err
		}
		requests, err := requireMCPString(req, "requests_json")
		if err != nil {
			return nil, err
		}
		return []string{"analytics", "batch", property, "--requests-json", requests}, nil
	}}
}

func mcpAnalyticsBatchPivotTool() mcpToolSpec {
	return mcpToolSpec{Name: "analytics_batch_pivot", Service: "analytics", Risk: mcpRiskRead, Description: "Run up to five GA4 pivot reports in one batch.", Options: []mcp.ToolOption{
		mcp.WithString("property", mcp.Required()),
		mcp.WithString("requests_json", mcp.Required(), mcp.Description("JSON array of up to five RunPivotReportRequest objects")),
	}, BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
		property, err := requireMCPString(req, "property")
		if err != nil {
			return nil, err
		}
		requests, err := requireMCPString(req, "requests_json")
		if err != nil {
			return nil, err
		}
		return []string{"analytics", "batch-pivot", property, "--requests-json", requests}, nil
	}}
}

func mcpAnalyticsFunnelTool() mcpToolSpec {
	return mcpToolSpec{Name: "analytics_funnel", Service: "analytics", Risk: mcpRiskRead, Description: "Run a GA4 alpha funnel report.", Options: []mcp.ToolOption{
		mcp.WithString("property", mcp.Required()),
		mcp.WithString("funnel_json", mcp.Required(), mcp.Description("JSON GA4 Funnel object with steps")),
		mcp.WithString("from", mcp.DefaultString("7daysAgo")),
		mcp.WithString("to", mcp.DefaultString("today")),
		mcp.WithString("breakdown_json"),
		mcp.WithString("next_action_json"),
		mcp.WithString("segments_json"),
		mcp.WithString("dimension_filter_json"),
		mcp.WithString("visualization", mcp.Enum("STANDARD_FUNNEL", "TRENDED_FUNNEL")),
		mcp.WithInteger("limit", mcp.DefaultNumber(10000), mcp.Min(1), mcp.Max(250000)),
		mcp.WithBoolean("return_property_quota", mcp.DefaultBool(false)),
	}, BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
		property, err := requireMCPString(req, "property")
		if err != nil {
			return nil, err
		}
		funnel, err := requireMCPString(req, "funnel_json")
		if err != nil {
			return nil, err
		}
		args := []string{
			"analytics", "funnel", property,
			"--funnel-json", funnel,
			"--from", req.GetString("from", "7daysAgo"),
			"--to", req.GetString("to", "today"),
			"--limit", strconv.Itoa(clampMCPInt(req.GetInt("limit", 10000), 1, 250000)),
		}
		args = appendAnalyticsReportingMCPArgs(args, req,
			[2]string{"breakdown_json", "--breakdown-json"},
			[2]string{"next_action_json", "--next-action-json"},
			[2]string{"segments_json", "--segments-json"},
			[2]string{"dimension_filter_json", "--dimension-filter-json"},
			[2]string{"visualization", "--visualization"},
		)
		if req.GetBool("return_property_quota", false) {
			args = append(args, "--return-property-quota")
		}
		return args, nil
	}}
}

func mcpAnalyticsCompatibilityTool() mcpToolSpec {
	return mcpToolSpec{Name: "analytics_compatibility", Service: "analytics", Risk: mcpRiskRead, Description: "Check GA4 dimension and metric compatibility.", Options: []mcp.ToolOption{
		mcp.WithString("property", mcp.Required()),
		mcp.WithString("dimensions", mcp.DefaultString("date")),
		mcp.WithString("metrics", mcp.DefaultString("activeUsers")),
		mcp.WithString("compatibility_filter", mcp.Enum("COMPATIBLE", "INCOMPATIBLE")),
		mcp.WithString("dimension_filter_json"),
	}, BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
		property, err := requireMCPString(req, "property")
		if err != nil {
			return nil, err
		}
		args := []string{
			"analytics", "compatibility", property,
			"--dimensions", req.GetString("dimensions", "date"),
			"--metrics", req.GetString("metrics", "activeUsers"),
		}
		args = appendAnalyticsReportingMCPArgs(args, req,
			[2]string{"compatibility_filter", "--compatibility-filter"},
			[2]string{"dimension_filter_json", "--dimension-filter-json"},
		)
		return args, nil
	}}
}

func appendAnalyticsReportingMCPArgs(args []string, req mcp.CallToolRequest, pairs ...[2]string) []string {
	for _, pair := range pairs {
		if value := strings.TrimSpace(req.GetString(pair[0], "")); value != "" {
			args = append(args, pair[1]+"="+value)
		}
	}
	return args
}
