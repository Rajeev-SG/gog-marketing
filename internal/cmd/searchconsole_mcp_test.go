package cmd

import (
	"slices"
	"testing"

	"github.com/mark3labs/mcp-go/mcp"
)

func searchConsoleMCPByName(t *testing.T) map[string]mcpToolSpec {
	t.Helper()
	byName := map[string]mcpToolSpec{}
	for _, spec := range append(searchConsoleGetTools(), mcpSearchConsoleQueryOptionsTool(), mcpSearchConsoleSitesRemoveTool()) {
		if _, duplicate := byName[spec.Name]; duplicate {
			t.Fatalf("duplicate tool %q", spec.Name)
		}
		byName[spec.Name] = spec
	}
	return byName
}

func TestSearchConsoleMCPArguments(t *testing.T) {
	byName := searchConsoleMCPByName(t)

	for _, test := range []struct {
		tool string
		args map[string]any
		want []string
		risk mcpToolRisk
	}{
		{
			tool: "searchconsole_sites_get",
			args: map[string]any{"site_url": "sc-domain:example.com"},
			want: []string{"searchconsole", "sites", "get", "--", "sc-domain:example.com"},
			risk: mcpRiskRead,
		},
		{
			tool: "searchconsole_sitemaps_get",
			args: map[string]any{"site_url": "sc-domain:example.com", "feed_path": "https://example.com/sitemap.xml"},
			want: []string{"searchconsole", "sitemaps", "get", "--", "sc-domain:example.com", "https://example.com/sitemap.xml"},
			risk: mcpRiskRead,
		},
		{
			tool: "searchconsole_sites_remove",
			args: map[string]any{"site_url": "sc-domain:example.com"},
			want: []string{"searchconsole", "sites", "remove", "--", "sc-domain:example.com"},
			risk: mcpRiskWrite,
		},
		{
			tool: "searchconsole_query",
			args: map[string]any{
				"site_url":   "sc-domain:example.com",
				"from":       "2026-02-01",
				"to":         "2026-02-02",
				"dimensions": "hour",
				"type":       "WEB",
				"filters":    []any{"query:contains:shoes", " country:equals:gbr "},
				"max":        50,
				"offset":     25,
			},
			want: []string{
				"searchconsole", "query", "sc-domain:example.com",
				"--from", "2026-02-01", "--to", "2026-02-02",
				"--dimensions", "hour", "--type", "WEB", "--max", "50", "--offset", "25",
				"--filter", "query:contains:shoes", "--filter", "country:equals:gbr",
			},
			risk: mcpRiskRead,
		},
		{
			tool: "searchconsole_query",
			args: map[string]any{
				"site_url": "sc-domain:example.com", "from": "2026-02-01", "to": "2026-02-02",
				"dimensions": "date", "type": "DISCOVER", "aggregation": "AUTO", "data_state": "ALL",
			},
			want: []string{
				"searchconsole", "query", "sc-domain:example.com",
				"--from", "2026-02-01", "--to", "2026-02-02",
				"--dimensions", "date", "--type", "DISCOVER", "--max", "1000", "--offset", "0",
				"--aggregation", "AUTO", "--data-state", "ALL",
			},
			risk: mcpRiskRead,
		},
	} {
		args, err := byName[test.tool].BuildArgs(mcp.CallToolRequest{Params: mcp.CallToolParams{Arguments: test.args}})
		if err != nil || !slices.Equal(args, test.want) {
			t.Fatalf("%s argv=%q error=%v, want %q", test.tool, args, err, test.want)
		}
		if byName[test.tool].Risk != test.risk {
			t.Fatalf("%s risk=%v, want %v", test.tool, byName[test.tool].Risk, test.risk)
		}
	}
}

func TestSearchConsoleMCPRejectsInvalidFilters(t *testing.T) {
	query := mcpSearchConsoleQueryOptionsTool().BuildArgs
	for _, filters := range []any{"query:contains:shoes", []any{1}, []any{"  "}} {
		_, err := query(mcp.CallToolRequest{Params: mcp.CallToolParams{Arguments: map[string]any{
			"site_url": "sc-domain:example.com", "from": "2026-02-01", "to": "2026-02-02", "filters": filters,
		}}})
		if err == nil {
			t.Fatalf("filters %#v were accepted", filters)
		}
	}
}
