package cmd

import (
	"strconv"
	"strings"

	"github.com/mark3labs/mcp-go/mcp"
)

// searchConsoleDiagnosticsTools exposes the five derived, read-only
// diagnostics as zero-friction MCP tools. With exactly one visible property an
// agent can call each tool with {} and get a decision-ready answer.
func searchConsoleDiagnosticsTools() []mcpToolSpec {
	return []mcpToolSpec{
		mcpSearchConsoleStrikingDistanceTool(),
		mcpSearchConsoleCTRLeakTool(),
		mcpSearchConsoleCannibalizationTool(),
		mcpSearchConsoleIndexAuditTool(),
		mcpSearchConsoleQuestionClustersTool(),
	}
}

func searchConsoleDiagnosticsArgs(leaf, site string, flags []string) []string {
	args := []string{"searchconsole", "diagnostics", leaf}
	if value := strings.TrimSpace(site); value != "" {
		args = append(args, value)
	}
	return append(args, flags...)
}

func mcpSearchConsoleStrikingDistanceTool() mcpToolSpec {
	return mcpToolSpec{Name: "searchconsole_striking_distance", Service: "searchconsole", Risk: mcpRiskRead, Description: "Rank queries at 4-20 with real impressions by estimated click gap (28d window, 3d lag). CTR curve is an internal heuristic prior.", Options: []mcp.ToolOption{
		mcp.WithString("site_url", mcp.Description("Optional property; auto-resolved when the account has exactly one")),
		mcp.WithInteger("min_impressions", mcp.DefaultNumber(100), mcp.Min(0)),
		mcp.WithInteger("limit", mcp.DefaultNumber(50), mcp.Min(1), mcp.Max(500)),
		mcp.WithString("page_prefix", mcp.Description("PAGE INCLUDING_REGEX filter, e.g. ^https://example.com/sg/")),
	}, BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
		flags := []string{
			"--min-impressions", strconv.Itoa(max(req.GetInt("min_impressions", 100), 0)),
			"--limit", strconv.Itoa(clampMCPInt(req.GetInt("limit", 50), 1, 500)),
		}
		if prefix := strings.TrimSpace(req.GetString("page_prefix", "")); prefix != "" {
			flags = append(flags, "--page-prefix", prefix)
		}
		return searchConsoleDiagnosticsArgs("striking-distance", req.GetString("site_url", ""), flags), nil
	}}
}

func mcpSearchConsoleCTRLeakTool() mcpToolSpec {
	return mcpToolSpec{Name: "searchconsole_ctr_leak", Service: "searchconsole", Risk: mcpRiskRead, Description: "Find pages whose CTR is far below the position-expected CTR (28d window, 200-impression floor, ratio < 0.8).", Options: []mcp.ToolOption{
		mcp.WithString("site_url", mcp.Description("Optional property; auto-resolved when the account has exactly one")),
		mcp.WithInteger("min_impressions", mcp.DefaultNumber(200), mcp.Min(0)),
		mcp.WithNumber("threshold", mcp.DefaultNumber(0.8), mcp.Min(0.05), mcp.Max(1)),
		mcp.WithString("page_prefix", mcp.Description("PAGE INCLUDING_REGEX filter")),
	}, BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
		threshold := req.GetFloat("threshold", 0.8)
		if threshold <= 0 || threshold > 1 {
			threshold = 0.8
		}
		flags := []string{
			"--min-impressions", strconv.Itoa(max(req.GetInt("min_impressions", 200), 0)),
			"--threshold", strconv.FormatFloat(threshold, 'f', -1, 64),
		}
		if prefix := strings.TrimSpace(req.GetString("page_prefix", "")); prefix != "" {
			flags = append(flags, "--page-prefix", prefix)
		}
		return searchConsoleDiagnosticsArgs("ctr-leak", req.GetString("site_url", ""), flags), nil
	}}
}

func mcpSearchConsoleCannibalizationTool() mcpToolSpec {
	return mcpToolSpec{Name: "searchconsole_cannibalization", Service: "searchconsole", Risk: mcpRiskRead, Description: "Find queries where two or more pages compete and no page owns a clear majority (28d window, 20 impressions/page, min share 0.6).", Options: []mcp.ToolOption{
		mcp.WithString("site_url", mcp.Description("Optional property; auto-resolved when the account has exactly one")),
		mcp.WithNumber("min_share", mcp.DefaultNumber(0.6), mcp.Min(0.05), mcp.Max(1)),
		mcp.WithString("page_prefix", mcp.Description("PAGE INCLUDING_REGEX filter")),
	}, BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
		share := req.GetFloat("min_share", 0.6)
		if share <= 0 || share > 1 {
			share = 0.6
		}
		flags := []string{"--min-share", strconv.FormatFloat(share, 'f', -1, 64)}
		if prefix := strings.TrimSpace(req.GetString("page_prefix", "")); prefix != "" {
			flags = append(flags, "--page-prefix", prefix)
		}
		return searchConsoleDiagnosticsArgs("cannibalization", req.GetString("site_url", ""), flags), nil
	}}
}

func mcpSearchConsoleIndexAuditTool() mcpToolSpec {
	return mcpToolSpec{Name: "searchconsole_index_audit", Service: "searchconsole", Risk: mcpRiskRead, Description: "List pages that had impressions in the prior window and zero in the current window (verdict VISIBILITY_LOST; indicates lost impressions, not proof of de-indexing). Uses no URL Inspection quota.", Options: []mcp.ToolOption{
		mcp.WithString("site_url", mcp.Description("Optional property; auto-resolved when the account has exactly one")),
		mcp.WithInteger("compare_days", mcp.DefaultNumber(28), mcp.Min(1), mcp.Max(365)),
	}, BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
		flags := []string{
			"--mode", "dropped",
			"--compare-days", strconv.Itoa(clampMCPInt(req.GetInt("compare_days", 28), 1, 365)),
		}
		return searchConsoleDiagnosticsArgs("index-audit", req.GetString("site_url", ""), flags), nil
	}}
}

func mcpSearchConsoleQuestionClustersTool() mcpToolSpec {
	return mcpToolSpec{Name: "searchconsole_question_clusters", Service: "searchconsole", Risk: mcpRiskRead, Description: "Group queries by intent (question/comparison/commercial/informational) for AEO planning, with an optional heuristic AI-Overview flag.", Options: []mcp.ToolOption{
		mcp.WithString("site_url", mcp.Description("Optional property; auto-resolved when the account has exactly one")),
		mcp.WithBoolean("aeo", mcp.Description("Annotate heuristic AI-Overview candidates"), mcp.DefaultBool(false)),
		mcp.WithString("page_prefix", mcp.Description("PAGE INCLUDING_REGEX filter")),
	}, BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
		flags := []string{}
		if req.GetBool("aeo", false) {
			flags = append(flags, "--aeo")
		}
		if prefix := strings.TrimSpace(req.GetString("page_prefix", "")); prefix != "" {
			flags = append(flags, "--page-prefix", prefix)
		}
		return searchConsoleDiagnosticsArgs("question-clusters", req.GetString("site_url", ""), flags), nil
	}}
}
