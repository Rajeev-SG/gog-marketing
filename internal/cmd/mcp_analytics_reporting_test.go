package cmd

import (
	"io"
	"strings"
	"testing"

	"github.com/mark3labs/mcp-go/mcp"
)

func analyticsMCPRequest(arguments map[string]any) mcp.CallToolRequest {
	return mcp.CallToolRequest{Params: mcp.CallToolParams{Arguments: arguments}}
}

func TestMCPAnalyticsReportRichToolBuildsReportingFlags(t *testing.T) {
	spec := mcpAnalyticsReportRichTool()
	args, err := spec.BuildArgs(analyticsMCPRequest(map[string]any{
		"property":              "123",
		"dimensions":            "date,country",
		"metrics":               "activeUsers,sessions",
		"from":                  "30daysAgo",
		"to":                    "today",
		"max":                   float64(50),
		"offset":                float64(5),
		"dimension_filter_json": `{"filter":{"fieldName":"country","stringFilter":{"value":"US"}}}`,
		"order_by":              "-sessions,date",
		"keep_empty_rows":       true,
		"currency_code":         "USD",
	}))
	if err != nil {
		t.Fatalf("BuildArgs: %v", err)
	}
	joined := strings.Join(args, " ")
	for _, want := range []string{
		"analytics report 123",
		"--dimensions date,country",
		"--metrics activeUsers,sessions",
		"--from 30daysAgo",
		"--to today",
		"--max 50",
		"--offset 5",
		"--dimension-filter-json",
		"--order-by=-sessions,date",
		"--keep-empty-rows",
		"--currency-code=USD",
	} {
		if !strings.Contains(joined, want) {
			t.Fatalf("args %q missing %q", joined, want)
		}
	}
	parser, _, err := newParserWithWriters("Test report arguments", io.Discard, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := parser.Parse(args); err != nil {
		t.Fatalf("the CLI could not parse the MCP arguments: %v", err)
	}
	if _, err := spec.BuildArgs(analyticsMCPRequest(map[string]any{})); err == nil {
		t.Fatal("missing property accepted")
	}
}

func TestMCPAnalyticsReportingToolsBuildArgs(t *testing.T) {
	for _, testCase := range []struct {
		name string
		spec mcpToolSpec
		args map[string]any
		want []string
	}{
		{
			name: "pivot",
			spec: mcpAnalyticsPivotTool(),
			args: map[string]any{
				"property": "123", "dimensions": "date", "metrics": "activeUsers",
				"pivots_json": `[{"fieldNames":["date"],"limit":"10"}]`, "currency_code": "GBP",
			},
			want: []string{"analytics pivot 123", "--pivots-json", "--currency-code=GBP"},
		},
		{
			name: "batch",
			spec: mcpAnalyticsBatchTool(),
			args: map[string]any{"property": "123", "requests_json": `[{"metrics":[{"name":"activeUsers"}]}]`},
			want: []string{"analytics batch 123", "--requests-json"},
		},
		{
			name: "batch pivot",
			spec: mcpAnalyticsBatchPivotTool(),
			args: map[string]any{"property": "123", "requests_json": `[{"pivots":[]}]`},
			want: []string{"analytics batch-pivot 123", "--requests-json"},
		},
		{
			name: "funnel",
			spec: mcpAnalyticsFunnelTool(),
			args: map[string]any{
				"property": "123", "funnel_json": validAnalyticsFunnelJSON,
				"visualization": "TRENDED_FUNNEL", "return_property_quota": true,
			},
			want: []string{"analytics funnel 123", "--funnel-json", "--visualization=TRENDED_FUNNEL", "--return-property-quota"},
		},
		{
			name: "compatibility",
			spec: mcpAnalyticsCompatibilityTool(),
			args: map[string]any{
				"property": "123", "dimensions": "date", "metrics": "activeUsers",
				"compatibility_filter": "INCOMPATIBLE",
			},
			want: []string{"analytics compatibility 123", "--compatibility-filter=INCOMPATIBLE"},
		},
	} {
		testCase := testCase
		t.Run(testCase.name, func(t *testing.T) {
			args, err := testCase.spec.BuildArgs(analyticsMCPRequest(testCase.args))
			if err != nil {
				t.Fatalf("BuildArgs: %v", err)
			}
			joined := strings.Join(args, " ")
			for _, want := range testCase.want {
				if !strings.Contains(joined, want) {
					t.Fatalf("args %q missing %q", joined, want)
				}
			}
		})
	}
}

func TestMCPAnalyticsReportingToolsRequireSelectors(t *testing.T) {
	for _, spec := range mcpAnalyticsReportingTools() {
		if spec.Name == "analytics_compatibility" {
			continue
		}
		if _, err := spec.BuildArgs(analyticsMCPRequest(map[string]any{"property": "123"})); err == nil {
			t.Fatalf("%s accepted missing JSON selector", spec.Name)
		}
	}
	if _, err := mcpAnalyticsFunnelTool().BuildArgs(analyticsMCPRequest(map[string]any{"property": "123", "funnel_json": " "})); err == nil {
		t.Fatal("blank funnel_json accepted")
	}
}
