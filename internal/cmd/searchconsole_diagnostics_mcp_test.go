package cmd

import (
	"slices"
	"testing"

	"github.com/mark3labs/mcp-go/mcp"
)

func searchConsoleDiagnosticsMCPByName(t *testing.T) map[string]mcpToolSpec {
	t.Helper()
	byName := map[string]mcpToolSpec{}
	for _, spec := range searchConsoleDiagnosticsTools() {
		if _, duplicate := byName[spec.Name]; duplicate {
			t.Fatalf("duplicate tool %q", spec.Name)
		}
		byName[spec.Name] = spec
	}
	return byName
}

func TestSearchConsoleDiagnosticsMCPArguments(t *testing.T) {
	byName := searchConsoleDiagnosticsMCPByName(t)
	for _, test := range []struct {
		tool string
		args map[string]any
		want []string
	}{
		{
			tool: "searchconsole_striking_distance",
			args: map[string]any{},
			want: []string{"searchconsole", "diagnostics", "striking-distance", "--min-impressions", "100", "--limit", "50"},
		},
		{
			tool: "searchconsole_striking_distance",
			args: map[string]any{"site_url": "sc-domain:example.com", "min_impressions": 20, "limit": 10, "page_prefix": "^https://example.com/sg/"},
			want: []string{"searchconsole", "diagnostics", "striking-distance", "sc-domain:example.com", "--min-impressions", "20", "--limit", "10", "--page-prefix", "^https://example.com/sg/"},
		},
		{
			tool: "searchconsole_ctr_leak",
			args: map[string]any{},
			want: []string{"searchconsole", "diagnostics", "ctr-leak", "--min-impressions", "200", "--threshold", "0.8"},
		},
		{
			tool: "searchconsole_ctr_leak",
			args: map[string]any{"site_url": "sc-domain:example.com", "threshold": 0.5},
			want: []string{"searchconsole", "diagnostics", "ctr-leak", "sc-domain:example.com", "--min-impressions", "200", "--threshold", "0.5"},
		},
		{
			tool: "searchconsole_cannibalization",
			args: map[string]any{},
			want: []string{"searchconsole", "diagnostics", "cannibalization", "--min-share", "0.6"},
		},
		{
			tool: "searchconsole_cannibalization",
			args: map[string]any{"site_url": "sc-domain:example.com", "min_share": 0.75},
			want: []string{"searchconsole", "diagnostics", "cannibalization", "sc-domain:example.com", "--min-share", "0.75"},
		},
		{
			tool: "searchconsole_index_audit",
			args: map[string]any{},
			want: []string{"searchconsole", "diagnostics", "index-audit", "--mode", "dropped", "--compare-days", "28"},
		},
		{
			tool: "searchconsole_index_audit",
			args: map[string]any{"site_url": "sc-domain:example.com", "compare_days": 14},
			want: []string{"searchconsole", "diagnostics", "index-audit", "sc-domain:example.com", "--mode", "dropped", "--compare-days", "14"},
		},
		{
			tool: "searchconsole_question_clusters",
			args: map[string]any{},
			want: []string{"searchconsole", "diagnostics", "question-clusters"},
		},
		{
			tool: "searchconsole_question_clusters",
			args: map[string]any{"site_url": "sc-domain:example.com", "aeo": true, "page_prefix": "^https://example.com/decoded"},
			want: []string{"searchconsole", "diagnostics", "question-clusters", "sc-domain:example.com", "--aeo", "--page-prefix", "^https://example.com/decoded"},
		},
	} {
		args, err := byName[test.tool].BuildArgs(mcp.CallToolRequest{Params: mcp.CallToolParams{Arguments: test.args}})
		if err != nil || !slices.Equal(args, test.want) {
			t.Fatalf("%s argv=%q error=%v, want %q", test.tool, args, err, test.want)
		}
		if byName[test.tool].Risk != mcpRiskRead || byName[test.tool].Service != "searchconsole" {
			t.Fatalf("%s risk/service = %v/%v, want read/searchconsole", test.tool, byName[test.tool].Risk, byName[test.tool].Service)
		}
	}
}

func TestSearchConsoleDiagnosticsMCPRegistered(t *testing.T) {
	present := map[string]bool{}
	for _, spec := range mcpMarketingTools() {
		present[spec.Name] = true
	}
	for _, name := range []string{
		"searchconsole_striking_distance",
		"searchconsole_ctr_leak",
		"searchconsole_cannibalization",
		"searchconsole_index_audit",
		"searchconsole_question_clusters",
	} {
		if !present[name] {
			t.Fatalf("MCP tool %q is not registered in mcpMarketingTools", name)
		}
	}
}
