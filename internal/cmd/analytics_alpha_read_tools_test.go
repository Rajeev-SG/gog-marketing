package cmd

import (
	"strings"
	"testing"
)

func findAnalyticsTool(t *testing.T, name string) mcpToolSpec {
	t.Helper()
	for _, tool := range append(analyticsAdminExtensionTools(), analyticsAudienceExportTools()...) {
		if tool.Name == name {
			return tool
		}
	}
	t.Fatalf("missing %s tool", name)
	return mcpToolSpec{}
}

func TestAnalyticsAlphaReadToolsAreReadOnly(t *testing.T) {
	for _, tool := range analyticsAdminExtensionTools() {
		if tool.Risk == mcpRiskWrite {
			continue
		}
		if tool.Risk != mcpRiskRead {
			t.Fatalf("%s risk = %v, want read", tool.Name, tool.Risk)
		}
	}

	for _, tool := range analyticsAudienceExportTools() {
		want := mcpRiskRead
		if tool.Name == "analytics_audience-exports_create" {
			want = mcpRiskWrite
		}
		if tool.Risk != want {
			t.Fatalf("%s risk = %v, want %v", tool.Name, tool.Risk, want)
		}
	}
}

func TestAnalyticsAlphaSettingsToolCanonicalizesAccount(t *testing.T) {
	tool := findAnalyticsTool(t, "analytics_data-sharing_get")

	args, err := buildHostedAnalyticsArgs(t, tool, map[string]any{"account": "987"})
	if err != nil || strings.Join(args, " ") != "analytics data-sharing get -- accounts/987" {
		t.Fatalf("args = %v, err = %v", args, err)
	}

	if _, err := buildHostedAnalyticsArgs(t, tool, map[string]any{"account": "properties/987"}); err == nil {
		t.Fatal("property selector accepted as an account")
	}
}

func TestAnalyticsAlphaStreamToolPinsProperty(t *testing.T) {
	tool := findAnalyticsTool(t, "analytics_event-edit-rules_get")

	args, err := buildHostedAnalyticsArgs(t, tool, map[string]any{
		"property":    "properties/123",
		"data_stream": "properties/123/dataStreams/456",
		"resource_id": "7",
	})
	want := "analytics event-edit-rules get -- properties/123/dataStreams/456 7"
	if err != nil || strings.Join(args, " ") != want {
		t.Fatalf("args = %v, err = %v", args, err)
	}

	if _, err := buildHostedAnalyticsArgs(t, tool, map[string]any{
		"property":    "properties/999",
		"data_stream": "properties/123/dataStreams/456",
		"resource_id": "7",
	}); err == nil {
		t.Fatal("foreign data stream accepted")
	}
}

func TestAnalyticsAudienceExportCreateTool(t *testing.T) {
	create := findAnalyticsTool(t, "analytics_audience-exports_create")
	args, err := buildHostedAnalyticsArgs(t, create, map[string]any{
		"property":   "properties/123",
		"audience":   "properties/123/audiences/9",
		"dimensions": "deviceId",
	})
	if err != nil || !strings.Contains(strings.Join(args, " "), "--dimensions=deviceId") {
		t.Fatalf("create args = %v, err = %v", args, err)
	}
	if _, err := buildHostedAnalyticsArgs(t, create, map[string]any{
		"property":   "properties/123",
		"audience":   "properties/999/audiences/9",
		"dimensions": "deviceId",
	}); err == nil {
		t.Fatal("foreign audience accepted for export")
	}
	if _, err := buildHostedAnalyticsArgs(t, create, map[string]any{
		"property":   "properties/123",
		"audience":   "properties/123/audiences/9",
		"dimensions": "deviceId,deviceId",
	}); err == nil {
		t.Fatal("duplicate audience dimensions accepted")
	}
}

func TestAnalyticsAudienceExportToolsPinProperty(t *testing.T) {
	get := findAnalyticsTool(t, "analytics_audience-exports_get")
	if _, err := buildHostedAnalyticsArgs(t, get, map[string]any{
		"property":        "properties/123",
		"audience_export": "properties/999/audienceExports/abc",
	}); err == nil {
		t.Fatal("foreign audience export accepted")
	}
}

func TestAnalyticsDualPropertyToolsAbsentFromLocalMCP(t *testing.T) {
	names := map[string]bool{}
	for _, tool := range mcpMarketingTools() {
		names[tool.Name] = true
	}
	for _, name := range []string{
		"analytics_rollup-source-links_create",
		"analytics_subproperty-filters_create",
		"analytics_subproperty-filters_update",
	} {
		if names[name] {
			t.Fatalf("%s must not be exposed to local MCP until both properties are authorized", name)
		}
	}
}
