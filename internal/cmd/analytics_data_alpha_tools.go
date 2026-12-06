package cmd

import (
	"strconv"
	"strings"

	"github.com/mark3labs/mcp-go/mcp"
)

// Hosted schemas for the Data API v1alpha adapter. The official methods accept
// analytics.readonly or the full analytics scope; creates are still writes and
// use the hosted approval and read-only/dry-run guards.
func analyticsDataAlphaTools() []mcpToolSpec {
	return []mcpToolSpec{
		{
			Name: "analytics_quotas_get", Service: "analytics", Risk: mcpRiskRead,
			Description: "Read the GA4 property quota snapshot. Requires analytics.readonly or the full analytics scope and an exact property grant.",
			Options:     []mcp.ToolOption{mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>"))},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				property, err := analyticsAdminToolProperty(req)
				if err != nil {
					return nil, err
				}
				return []string{"analytics", "quotas", "get", "--", property}, nil
			},
		},
		analyticsDataAlphaListTool("analytics_report-tasks_list", "report tasks", "report-tasks", "report_tasks"),
		analyticsDataAlphaGetTool("analytics_report-tasks_get", "report task", "report-tasks", "reportTasks"),
		analyticsDataAlphaQueryTool("analytics_report-tasks_query", "report task", "report-tasks", "reportTasks", false),
		{
			Name: "analytics_report-tasks_create", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Create an asynchronous GA4 report task. Consumes Data API quota; no data is deleted. Requires an exact property write grant, one-use exact-argument approval, and honours --read-only/--dry-run.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("dimensions", mcp.Required(), mcp.Description("Comma-separated dimensions")),
				mcp.WithString("metrics", mcp.Required(), mcp.Description("Comma-separated metrics")),
				mcp.WithString("from", mcp.DefaultString("28daysAgo")),
				mcp.WithString("to", mcp.DefaultString("today")),
				mcp.WithInteger("limit", mcp.DefaultNumber(10000), mcp.Min(1), mcp.Max(250000)),
			},
			BuildArgs: analyticsReportTaskCreateArgs,
		},
		analyticsDataAlphaListTool("analytics_audience-lists_list", "audience lists", "audience-lists", "audience_lists"),
		analyticsDataAlphaGetTool("analytics_audience-lists_get", "audience list", "audience-lists", "audienceLists"),
		analyticsDataAlphaQueryTool("analytics_audience-lists_query", "audience list", "audience-lists", "audienceLists", true),
		{
			Name: "analytics_audience-lists_create", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Create a GA4 audience list snapshot. Consumes Data API quota; no data is deleted. Requires an exact property write grant and one-use exact-argument approval, and honours --read-only/--dry-run.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("audience", mcp.Required(), mcp.Description("Canonical properties/<same property>/audiences/<id>")),
				mcp.WithString("dimensions", mcp.Required(), mcp.Description("Comma-separated audience dimension names")),
			},
			BuildArgs: analyticsAudienceListCreateArgs,
		},
		analyticsDataAlphaListTool("analytics_recurring-audience-lists_list", "recurring audience lists", "recurring-audience-lists", "recurring_audience_lists"),
		analyticsDataAlphaGetTool("analytics_recurring-audience-lists_get", "recurring audience list", "recurring-audience-lists", "recurringAudienceLists"),
		{
			Name: "analytics_recurring-audience-lists_create", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Create a GA4 recurring audience list snapshot schedule. Consumes Data API quota; no data is deleted. Requires an exact property write grant and one-use exact-argument approval, and honours --read-only/--dry-run. Webhook notifications are not exposed.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("audience", mcp.Required(), mcp.Description("Canonical properties/<same property>/audiences/<id>")),
				mcp.WithString("dimensions", mcp.Required(), mcp.Description("Comma-separated audience dimension names")),
			},
			BuildArgs: analyticsRecurringAudienceListCreateArgs,
		},
	}
}

func analyticsDataAlphaListTool(name, description, command, _ string) mcpToolSpec {
	return mcpToolSpec{
		Name: name, Service: "analytics", Risk: mcpRiskRead,
		Description: "List GA4 " + description + " for one explicitly enabled property. Requires analytics.readonly or the full analytics scope and an exact property grant.",
		Options: []mcp.ToolOption{
			mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
			mcp.WithInteger("max", mcp.DefaultNumber(50), mcp.Min(1), mcp.Max(200)),
			mcp.WithString("page"),
			mcp.WithBoolean("all"),
			mcp.WithBoolean("fail_empty"),
		},
		BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
			property, err := analyticsAdminToolProperty(req)
			if err != nil {
				return nil, err
			}
			return append([]string{"analytics", command, "list"}, append(analyticsCommonPageArgs(req, 50), "--", property)...), nil
		},
	}
}

func analyticsDataAlphaGetTool(name, description, command, collection string) mcpToolSpec {
	return mcpToolSpec{
		Name: name, Service: "analytics", Risk: mcpRiskRead,
		Description: "Read one GA4 " + description + ". Requires analytics.readonly or the full analytics scope and an exact property grant.",
		Options: []mcp.ToolOption{
			mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
			mcp.WithString("resource_id", mcp.Required(), mcp.Description("Child resource ID")),
		},
		BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
			target, err := analyticsDataAlphaToolTarget(req, collection)
			if err != nil {
				return nil, err
			}
			return []string{"analytics", command, "get", "--", target}, nil
		},
	}
}

func analyticsDataAlphaQueryTool(name, description, command, collection string, userLevel bool) mcpToolSpec {
	options := []mcp.ToolOption{
		mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
		mcp.WithString("resource_id", mcp.Required(), mcp.Description("Child resource ID")),
		mcp.WithInteger("limit", mcp.DefaultNumber(100), mcp.Min(1), mcp.Max(1000)),
		mcp.WithInteger("offset", mcp.DefaultNumber(0), mcp.Min(0)),
		mcp.WithBoolean("fail_empty"),
	}
	descriptionText := "Query one GA4 " + description + ". Requires analytics.readonly or the full analytics scope and an exact property grant."
	if userLevel {
		descriptionText = "Query rows from one GA4 " + description + ". Rows contain pseudonymous user identifiers, so the tool is exposure-sensitive and stays off until the owner grants the explicit destructive/exposure permission; it does not delete data. Requires analytics.readonly or the full analytics scope and an exact property grant."
	}
	return mcpToolSpec{
		Name: name, Service: "analytics", Risk: mcpRiskRead,
		Description: descriptionText,
		Options:     options,
		BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
			target, err := analyticsDataAlphaToolTarget(req, collection)
			if err != nil {
				return nil, err
			}
			args := []string{
				"analytics", command, "query",
				"--limit=" + strconv.Itoa(clampMCPInt(req.GetInt("limit", 100), 1, 1000)),
				"--offset=" + strconv.Itoa(clampMCPInt(req.GetInt("offset", 0), 0, 1000000000)),
			}
			if userLevel {
				args = append(args, "--user-level")
			}
			if req.GetBool("fail_empty", false) {
				args = append(args, "--fail-empty")
			}
			return append(args, "--", target), nil
		},
	}
}

func analyticsDataAlphaToolTarget(req mcp.CallToolRequest, collection string) (string, error) {
	property, err := analyticsAdminToolProperty(req)
	if err != nil {
		return "", err
	}
	id, err := requireMCPString(req, "resource_id")
	if err != nil {
		return "", err
	}
	if !analyticsAdminToolNumericID.MatchString(id) && !analyticsAdminToolBigQueryLinkID.MatchString(id) {
		return "", usage("invalid child resource ID")
	}
	return property + "/" + collection + "/" + id, nil
}

func analyticsReportTaskCreateArgs(req mcp.CallToolRequest) ([]string, error) {
	property, err := analyticsAdminToolProperty(req)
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
	return []string{
		"analytics", "report-tasks", "create",
		"--dimensions=" + dimensions,
		"--metrics=" + metrics,
		"--from=" + req.GetString("from", "28daysAgo"),
		"--to=" + req.GetString("to", "today"),
		"--limit=" + strconv.Itoa(clampMCPInt(req.GetInt("limit", 10000), 1, 250000)),
		"--", property,
	}, nil
}

func analyticsAudienceListCreateArgs(req mcp.CallToolRequest) ([]string, error) {
	property, audience, dimensions, err := analyticsAudienceCreateInput(req)
	if err != nil {
		return nil, err
	}
	return []string{"analytics", "audience-lists", "create", "--audience=" + audience, "--dimensions=" + dimensions, "--", property}, nil
}

func analyticsRecurringAudienceListCreateArgs(req mcp.CallToolRequest) ([]string, error) {
	property, audience, dimensions, err := analyticsAudienceCreateInput(req)
	if err != nil {
		return nil, err
	}
	return []string{"analytics", "recurring-audience-lists", "create", "--audience=" + audience, "--dimensions=" + dimensions, "--", property}, nil
}

func analyticsAudienceCreateInput(req mcp.CallToolRequest) (string, string, string, error) {
	property, err := analyticsAdminToolProperty(req)
	if err != nil {
		return "", "", "", err
	}
	audience, err := requireMCPString(req, "audience")
	if err != nil {
		return "", "", "", err
	}
	canonical, err := analyticsAudiencePath(audience)
	if err != nil || !strings.HasPrefix(canonical, property+"/") {
		return "", "", "", usage("audience must belong to the selected property")
	}
	dimensions, err := requireMCPString(req, "dimensions")
	if err != nil {
		return "", "", "", err
	}
	if _, err := analyticsNamedList(dimensions, "audience dimension", true); err != nil {
		return "", "", "", err
	}
	return property, canonical, dimensions, nil
}
