package cmd

import (
	"encoding/json"
	"regexp"
	"strconv"
	"strings"

	"github.com/mark3labs/mcp-go/mcp"
)

// One schema is shared by local MCP and the hosted catalogue: exact canonical
// selectors, inline JSON objects only, and no wildcard masks. The typed CLI
// handlers apply the field allowlists a second time inside the request path.

var (
	analyticsAdminToolPropertyPattern = regexp.MustCompile(`^properties/[0-9]+$`)
	analyticsAdminToolNumericID       = regexp.MustCompile(`^[0-9]+$`)
	analyticsAdminToolBigQueryLinkID  = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$`)
	analyticsAdminToolDataStream      = regexp.MustCompile(`^properties/([0-9]+)/dataStreams/[0-9]+$`)
)

func analyticsAdminExtensionTools() []mcpToolSpec {
	tools := make([]mcpToolSpec, 0, 12)
	tools = append(tools,
		mcpAnalyticsPropertiesUpdateTool(),
		mcpAnalyticsAudiencesListTool(),
		mcpAnalyticsAudiencesGetTool(),
		mcpAnalyticsAudiencesCreateTool(),
		mcpAnalyticsAudiencesUpdateTool(),
		mcpAnalyticsAudiencesArchiveTool(),
		mcpAnalyticsChannelGroupsListTool(),
		mcpAnalyticsChannelGroupsGetTool(),
		mcpAnalyticsBigQueryLinksListTool(),
		mcpAnalyticsBigQueryLinksGetTool(),
		mcpAnalyticsEventRulesListTool(),
		mcpAnalyticsEventRulesGetTool(),
	)
	tools = append(tools, analyticsAlphaReadTools()...)
	tools = append(tools, analyticsAdminRemainingReadTools()...)
	tools = append(tools, analyticsSettingsWriteTools()...)
	tools = append(tools, analyticsConfigWriteTools()...)
	tools = append(tools, analyticsRuleWriteTools()...)
	return tools
}

func mcpAnalyticsPropertiesUpdateTool() mcpToolSpec {
	return mcpToolSpec{
		Name: "analytics_properties_update", Service: "analytics", Risk: mcpRiskWrite,
		Description: "Partially update GA4 property metadata on one explicitly enabled property. Only display_name, time_zone, currency and industry_category can change, and only supplied fields are sent. Requires analytics.edit and exact tool/property write; no arbitrary JSON, wildcard mask, files or retries.",
		Options: []mcp.ToolOption{
			mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
			mcp.WithString("display_name"),
			mcp.WithString("time_zone", mcp.Description("IANA time zone, e.g. Europe/London")),
			mcp.WithString("currency", mcp.Description("ISO 4217 currency code, e.g. GBP")),
			mcp.WithString("industry_category", mcp.Description("Upper snake case GA4 industry category, e.g. TECHNOLOGY")),
		},
		BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
			property, err := analyticsAdminToolProperty(req)
			if err != nil {
				return nil, err
			}
			args := []string{"analytics", "properties", "update"}
			for _, field := range []struct{ key, flag string }{{"display_name", "display-name"}, {"time_zone", "time-zone"}, {"currency", "currency"}, {"industry_category", "industry-category"}} {
				if value := strings.TrimSpace(req.GetString(field.key, "")); value != "" {
					args = append(args, "--"+field.flag+"="+value)
				}
			}
			if len(args) == 3 {
				return nil, usage("at least one of display_name, time_zone, currency or industry_category is required")
			}
			return append(args, "--", property), nil
		},
	}
}

func mcpAnalyticsAudiencesListTool() mcpToolSpec {
	return analyticsAdminListTool("analytics_audiences_list", "list GA4 audience definitions", "audiences", nil, analyticsAdminToolProperty)
}

func mcpAnalyticsAudiencesGetTool() mcpToolSpec {
	return analyticsAdminGetTool("analytics_audiences_get", "read one GA4 audience definition", "audiences", nil, analyticsAdminToolProperty, analyticsAdminToolNumericID, analyticsAdminCombinedTarget)
}

func mcpAnalyticsAudiencesCreateTool() mcpToolSpec {
	return mcpToolSpec{
		Name: "analytics_audiences_create", Service: "analytics", Risk: mcpRiskWrite,
		Description: "Create a GA4 audience definition on one explicitly enabled property. Body must be an inline JSON object; unknown and output-only fields are dropped, the name is assigned by GA4, and displayName, description, filterClauses and membershipDurationDays (1-540) are required. Requires analytics.edit and exact tool/property write.",
		Options: []mcp.ToolOption{
			mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
			mcp.WithString("body_json", mcp.Required(), mcp.Description("Inline audience JSON object only; no files or @file references")),
		},
		BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
			property, err := analyticsAdminToolProperty(req)
			if err != nil {
				return nil, err
			}
			body, err := analyticsAdminToolInlineJSON(req)
			if err != nil {
				return nil, err
			}
			return []string{"analytics", "audiences", "create", "--json-file=" + body, "--", property}, nil
		},
	}
}

func mcpAnalyticsAudiencesUpdateTool() mcpToolSpec {
	return mcpToolSpec{
		Name: "analytics_audiences_update", Service: "analytics", Risk: mcpRiskWrite,
		Description: "Partially update one GA4 audience definition. Only display_name, description and event_trigger can change; every masked field must carry a value in body_json. Filter clauses and membership duration are immutable. Requires analytics.edit and exact tool/property write; no wildcard mask, files or retries.",
		Options: []mcp.ToolOption{
			mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
			mcp.WithString("resource_id", mcp.Required(), mcp.Description("Numeric audience ID within the selected property")),
			mcp.WithString("body_json", mcp.Required(), mcp.Description("Inline audience JSON object only; no files or @file references")),
			mcp.WithString("update_mask", mcp.Required(), mcp.Description("Comma-separated allowlist: display_name, description, event_trigger")),
		},
		BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
			property, err := analyticsAdminToolProperty(req)
			if err != nil {
				return nil, err
			}
			id, err := requireMCPString(req, "resource_id")
			if err != nil {
				return nil, err
			}
			if !analyticsAdminToolNumericID.MatchString(id) {
				return nil, usage("audience ID must be numeric")
			}
			body, err := analyticsAdminToolInlineJSON(req)
			if err != nil {
				return nil, err
			}
			mask, err := requireMCPString(req, "update_mask")
			if err != nil {
				return nil, err
			}
			if strings.Contains(mask, "*") {
				return nil, usage("wildcard update masks are not permitted")
			}
			return []string{"analytics", "audiences", "update", "--json-file=" + body, "--update-mask=" + mask, "--", property + "/audiences/" + id}, nil
		},
	}
}

func mcpAnalyticsAudiencesArchiveTool() mcpToolSpec {
	return mcpToolSpec{
		Name: "analytics_audiences_archive", Service: "analytics", Risk: mcpRiskWrite,
		Description: "Archive one GA4 audience definition. GA4 keeps the resource but stops serving it. Requires analytics.edit, exact tool/property write and destructive permission; no delete is available.",
		Options: []mcp.ToolOption{
			mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
			mcp.WithString("resource_id", mcp.Required(), mcp.Description("Numeric audience ID within the selected property")),
		},
		BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
			target, err := analyticsAdminToolChildTarget(req, "audiences", analyticsAdminToolNumericID)
			if err != nil {
				return nil, err
			}
			return []string{"analytics", "audiences", "archive", "--", target}, nil
		},
	}
}

func mcpAnalyticsChannelGroupsListTool() mcpToolSpec {
	return analyticsAdminListTool("analytics_channel-groups_list", "list GA4 channel group definitions", "channel-groups", nil, analyticsAdminToolProperty)
}

func mcpAnalyticsChannelGroupsGetTool() mcpToolSpec {
	return analyticsAdminGetTool("analytics_channel-groups_get", "read one GA4 channel group definition", "channel-groups", nil, analyticsAdminToolProperty, analyticsAdminToolNumericID, analyticsAdminCombinedTarget)
}

func mcpAnalyticsBigQueryLinksListTool() mcpToolSpec {
	return analyticsAdminListTool("analytics_bigquery-links_list", "list GA4 BigQuery links", "bigquery-links", nil, analyticsAdminToolProperty)
}

func mcpAnalyticsBigQueryLinksGetTool() mcpToolSpec {
	return analyticsAdminGetTool("analytics_bigquery-links_get", "read one GA4 BigQuery link", "bigquery-links", nil, analyticsAdminToolProperty, analyticsAdminToolBigQueryLinkID, analyticsAdminCombinedTarget)
}

func mcpAnalyticsEventRulesListTool() mcpToolSpec {
	return analyticsAdminListTool("analytics_event-rules_list", "list GA4 event create rules for a data stream", "event-rules",
		[]mcp.ToolOption{mcp.WithString("data_stream", mcp.Required(), mcp.Description("Canonical properties/<granted property>/dataStreams/<id>"))},
		analyticsAdminToolStream)
}

func mcpAnalyticsEventRulesGetTool() mcpToolSpec {
	return analyticsAdminGetTool("analytics_event-rules_get", "read one GA4 event create rule", "event-rules",
		[]mcp.ToolOption{mcp.WithString("data_stream", mcp.Required(), mcp.Description("Canonical properties/<granted property>/dataStreams/<id>"))},
		analyticsAdminToolStream, analyticsAdminToolNumericID, analyticsAdminEventRuleTarget)
}

// analyticsAdminListTool builds a bounded list tool for one property child
// collection or a property-scoped stream collection.
func analyticsAdminListTool(name, description, command string, extraOptions []mcp.ToolOption, parent func(mcp.CallToolRequest) (string, error)) mcpToolSpec {
	options := make([]mcp.ToolOption, 0, 1+len(extraOptions)+4)
	options = append(options, mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")))
	options = append(options, extraOptions...)
	options = append(options,
		mcp.WithInteger("max", mcp.DefaultNumber(50), mcp.Min(1), mcp.Max(200)),
		mcp.WithString("page"),
		mcp.WithBoolean("all"),
		mcp.WithBoolean("fail_empty"),
	)
	return mcpToolSpec{
		Name: name, Service: "analytics", Risk: mcpRiskRead,
		Description: "Run native GA4 Admin " + description + " within one explicitly enabled property. Reads are bounded and require analytics.readonly or analytics.edit; no arbitrary Admin path, filter or account-wide access.",
		Options:     options,
		BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
			value, err := parent(req)
			if err != nil {
				return nil, err
			}
			return analyticsAdminToolListArgs(req, command, value), nil
		},
	}
}

func analyticsAdminGetTool(name, description, command string, extraOptions []mcp.ToolOption, parent func(mcp.CallToolRequest) (string, error), idPattern *regexp.Regexp, target func(command, parentPath, id string) []string) mcpToolSpec {
	options := make([]mcp.ToolOption, 0, 1+len(extraOptions)+1)
	options = append(options, mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")))
	options = append(options, extraOptions...)
	options = append(options, mcp.WithString("resource_id", mcp.Required(), mcp.Description("Child resource ID")))
	return mcpToolSpec{
		Name: name, Service: "analytics", Risk: mcpRiskRead,
		Description: "Run native GA4 Admin " + description + " within one explicitly enabled property. Requires analytics.readonly or analytics.edit and an exact tool/property grant.",
		Options:     options,
		BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
			parentPath, err := parent(req)
			if err != nil {
				return nil, err
			}
			id, err := requireMCPString(req, "resource_id")
			if err != nil {
				return nil, err
			}
			if !idPattern.MatchString(id) {
				return nil, usage("invalid child resource ID")
			}
			return target(command, parentPath, id), nil
		},
	}
}

// analyticsAdminCombinedTarget passes one child resource path; the CLI resolves
// the collection segment from the command.
func analyticsAdminCombinedTarget(command, parentPath, id string) []string {
	segment := map[string]string{"audiences": "audiences", "channel-groups": "channelGroups", "bigquery-links": "bigQueryLinks"}[command]
	return []string{"analytics", command, "get", "--", parentPath + "/" + segment + "/" + id}
}

// analyticsAdminEventRuleTarget passes the stream and rule ID as the two
// explicit positional arguments the event-rules command expects.
func analyticsAdminEventRuleTarget(command, stream, id string) []string {
	return []string{"analytics", command, "get", "--", stream, id}
}

func analyticsAdminToolListArgs(req mcp.CallToolRequest, command, parent string) []string {
	args := []string{"analytics", command, "list", "--page-size=" + strconv.Itoa(clampMCPInt(req.GetInt("max", 50), 1, 200))}
	for _, key := range []string{"page", "all", "fail_empty"} {
		switch key {
		case "page":
			if page := strings.TrimSpace(req.GetString("page", "")); page != "" {
				args = append(args, "--page-token="+page)
			}
		default:
			if value, present := req.GetArguments()[key]; present {
				enabled, _ := value.(bool)
				flag := key
				if key == "fail_empty" {
					flag = "fail-empty"
				}
				args = append(args, "--"+flag+"="+strconv.FormatBool(enabled))
			}
		}
	}
	return append(args, "--", parent)
}

func analyticsAdminToolChildTarget(req mcp.CallToolRequest, api string, idPattern *regexp.Regexp) (string, error) {
	property, err := analyticsAdminToolProperty(req)
	if err != nil {
		return "", err
	}
	id, err := requireMCPString(req, "resource_id")
	if err != nil {
		return "", err
	}
	if !idPattern.MatchString(id) {
		return "", usage("invalid child resource ID")
	}
	return property + "/" + api + "/" + id, nil
}

var analyticsAdminToolAccountPattern = regexp.MustCompile(`^accounts/[0-9]+$`)

func analyticsAdminToolAccount(req mcp.CallToolRequest) (string, error) {
	account, err := requireMCPString(req, "account")
	if err != nil {
		return "", err
	}
	if analyticsAdminToolNumericID.MatchString(strings.TrimSpace(account)) {
		account = "accounts/" + strings.TrimSpace(account)
	}
	if !analyticsAdminToolAccountPattern.MatchString(account) {
		return "", usage("account must be accounts/<numeric id>")
	}
	return account, nil
}

func analyticsAdminToolProperty(req mcp.CallToolRequest) (string, error) {
	property, err := requireMCPString(req, "property")
	if err != nil {
		return "", err
	}
	if !analyticsAdminToolPropertyPattern.MatchString(property) {
		return "", usage("property must be canonical properties/<numeric id>")
	}
	return property, nil
}

// analyticsAdminToolStream pins the stream to the granted property and returns
// the canonical stream path; the runner repeats this check on the wire path.
func analyticsAdminToolStream(req mcp.CallToolRequest) (string, error) {
	property, err := analyticsAdminToolProperty(req)
	if err != nil {
		return "", err
	}
	stream, err := requireMCPString(req, "data_stream")
	if err != nil {
		return "", err
	}
	match := analyticsAdminToolDataStream.FindStringSubmatch(stream)
	if match == nil || "properties/"+match[1] != property {
		return "", usage("data_stream must be properties/<granted property>/dataStreams/<id>")
	}
	return stream, nil
}

func analyticsAdminToolInlineJSON(req mcp.CallToolRequest) (string, error) {
	body, err := requireMCPString(req, "body_json")
	if err != nil {
		return "", err
	}
	if strings.HasPrefix(body, "@") || !strings.HasPrefix(body, "{") {
		return "", usage("body_json must be an inline JSON object")
	}
	var value map[string]any
	if json.Unmarshal([]byte(body), &value) != nil || value == nil {
		return "", usage("body_json must be an inline JSON object")
	}
	return body, nil
}
