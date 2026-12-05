package cmd

import (
	"fmt"
	"strconv"
	"strings"

	"github.com/mark3labs/mcp-go/mcp"
)

// searchConsoleGetTools defines single-site reads for local and hosted MCP.
func searchConsoleGetTools() []mcpToolSpec {
	return []mcpToolSpec{
		{Name: "searchconsole_sites_get", Service: "searchconsole", Risk: mcpRiskRead, Description: "Get metadata for an explicitly enabled Search Console site.", Options: []mcp.ToolOption{mcp.WithString("site_url", mcp.Required())}, BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
			site, err := requireMCPString(req, "site_url")
			if err != nil {
				return nil, err
			}
			return []string{"searchconsole", "sites", "get", "--", site}, nil
		}},
		{Name: "searchconsole_sitemaps_get", Service: "searchconsole", Risk: mcpRiskRead, Description: "Read one sitemap belonging to an explicitly enabled Search Console site.", Options: []mcp.ToolOption{mcp.WithString("site_url", mcp.Required()), mcp.WithString("feed_path", mcp.Required())}, BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
			site, err := requireMCPString(req, "site_url")
			if err != nil {
				return nil, err
			}
			feed, err := requireMCPString(req, "feed_path")
			if err != nil {
				return nil, err
			}
			return []string{"searchconsole", "sitemaps", "get", "--", site, feed}, nil
		}},
	}
}

// mcpSearchConsoleQueryOptionsTool mirrors the typed CLI query flags: type,
// dimension filters, aggregation, final/fresh/hourly data and offset paging.
func mcpSearchConsoleQueryOptionsTool() mcpToolSpec {
	return mcpToolSpec{Name: "searchconsole_query", Service: "searchconsole", Risk: mcpRiskRead, Description: "Run a Search Console Search Analytics query with type, filters, aggregation, data state and offset pagination.", Options: []mcp.ToolOption{
		mcp.WithString("site_url", mcp.Required()),
		mcp.WithString("from", mcp.Required(), mcp.Description("Start date (YYYY-MM-DD)")),
		mcp.WithString("to", mcp.Required(), mcp.Description("End date (YYYY-MM-DD)")),
		mcp.WithString("dimensions", mcp.DefaultString("QUERY"), mcp.Description("Comma-separated DATE,QUERY,PAGE,COUNTRY,DEVICE,SEARCH_APPEARANCE,HOUR,BRANDED_CLASSIFICATION")),
		mcp.WithString("type", mcp.DefaultString("WEB"), mcp.Enum("WEB", "IMAGE", "VIDEO", "NEWS", "DISCOVER", "GOOGLE_NEWS", "WEB_MULTIMODAL")),
		mcp.WithArray("filters", mcp.WithStringItems(), mcp.MaxItems(20), mcp.Description("Dimension filters: dimension:operator:expression (repeatable)")),
		mcp.WithString("aggregation", mcp.Enum("AUTO", "BY_PROPERTY", "BY_PAGE", "BY_NEWS_SHOWCASE_PANEL")),
		mcp.WithString("data_state", mcp.Enum("FINAL", "ALL", "HOURLY_ALL"), mcp.Description("ALL includes fresh data; HOURLY_ALL is required with HOUR")),
		mcp.WithInteger("max", mcp.DefaultNumber(1000), mcp.Min(1), mcp.Max(25000)),
		mcp.WithInteger("offset", mcp.DefaultNumber(0), mcp.Min(0), mcp.Description("Zero-based row offset for pagination")),
	}, BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
		site, err := requireMCPString(req, "site_url")
		if err != nil {
			return nil, err
		}
		from, err := requireMCPString(req, "from")
		if err != nil {
			return nil, err
		}
		to, err := requireMCPString(req, "to")
		if err != nil {
			return nil, err
		}
		args := []string{
			"searchconsole", "query", site,
			"--from", from, "--to", to,
			"--dimensions", req.GetString("dimensions", "QUERY"),
			"--type", req.GetString("type", "WEB"),
			"--max", strconv.Itoa(clampMCPInt(req.GetInt("max", 1000), 1, 25000)),
			"--offset", strconv.Itoa(max(req.GetInt("offset", 0), 0)),
		}
		if aggregation := strings.TrimSpace(req.GetString("aggregation", "")); aggregation != "" {
			args = append(args, "--aggregation", aggregation)
		}
		if dataState := strings.TrimSpace(req.GetString("data_state", "")); dataState != "" {
			args = append(args, "--data-state", dataState)
		}
		filters, err := searchConsoleMCPFilters(req)
		if err != nil {
			return nil, err
		}
		for _, filter := range filters {
			args = append(args, "--filter", filter)
		}
		return args, nil
	}}
}

func mcpSearchConsoleSitesRemoveTool() mcpToolSpec {
	return mcpToolSpec{Name: "searchconsole_sites_remove", Service: "searchconsole", Risk: mcpRiskWrite, Description: "Remove a site or domain property from Search Console. Destructive: requires --allow-write plus destructive confirmation; hosted deployments must also approve the exact arguments.", Options: []mcp.ToolOption{mcp.WithString("site_url", mcp.Required(), mcp.Description("https://example.com/ or sc-domain:example.com"))}, BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
		site, err := requireMCPString(req, "site_url")
		if err != nil {
			return nil, err
		}
		return []string{"searchconsole", "sites", "remove", "--", site}, nil
	}}
}

func searchConsoleMCPFilters(req mcp.CallToolRequest) ([]string, error) {
	raw, present := req.GetArguments()["filters"]
	if !present || raw == nil {
		return nil, nil
	}
	list, ok := raw.([]any)
	if !ok {
		return nil, fmt.Errorf("filters must be an array of strings")
	}
	filters := make([]string, 0, len(list))
	for _, item := range list {
		value, ok := item.(string)
		if !ok || strings.TrimSpace(value) == "" {
			return nil, fmt.Errorf("filters must be non-empty strings")
		}
		filters = append(filters, strings.TrimSpace(value))
	}
	return filters, nil
}
