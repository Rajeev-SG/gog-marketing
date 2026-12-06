package cmd

import (
	"github.com/mark3labs/mcp-go/mcp"

	"github.com/openclaw/gogcli/internal/bigqueryreport"
)

func hostedBigQueryDatasetGetTool() mcpToolSpec {
	return mcpToolSpec{
		Name: "bigquery_dataset_get", Service: "bigquery", Risk: mcpRiskRead,
		Description: "Get native BigQuery dataset metadata in an explicitly enabled customer project. No SQL job execution or platform billing.",
		Options:     []mcp.ToolOption{mcp.WithString("project", mcp.Required()), mcp.WithString("dataset", mcp.Required())},
		BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
			project, err := requireMCPString(req, "project")
			if err != nil {
				return nil, err
			}
			dataset, err := requireMCPString(req, "dataset")
			if err != nil {
				return nil, err
			}
			return []string{"bigquery", "datasets", "get", "--billing-project=" + project, "--", dataset}, nil
		},
	}
}

// hostedBigQuerySavedReportTool exposes only fixed, parameterised report
// templates over an owner-curated view in the granted project. Caller SQL,
// free-form identifiers and project switching stay unavailable.
func hostedBigQuerySavedReportTool() mcpToolSpec {
	return mcpToolSpec{
		Name: "bigquery_saved_report", Service: "bigquery", Risk: mcpRiskRead,
		Description: "Run a fixed, read-only BigQuery saved report over the owner-curated view in the approved project. google_ads_campaign_daily returns daily Ads cost, conversions and clicks per customer, campaign and account currency. The inclusive report_date range is at most 31 days; results are limited to 1000 rows and the job has a 1 GiB hard billing cap. No caller SQL.",
		Options: []mcp.ToolOption{
			mcp.WithString("report", mcp.Required(), mcp.Description("Saved report key"), mcp.Enum("google_ads_campaign_daily")),
			mcp.WithString("project", mcp.Required(), mcp.Description("BigQuery project holding the curated view; must match the approved resource grant")),
			mcp.WithString("start_date", mcp.Required(), mcp.Description("Inclusive report_date start (YYYY-MM-DD)")),
			mcp.WithString("end_date", mcp.Required(), mcp.Description("Inclusive report_date end (YYYY-MM-DD)")),
		},
		BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
			project, err := requireMCPString(req, "project")
			if err != nil {
				return nil, err
			}

			report, err := requireMCPString(req, "report")
			if err != nil {
				return nil, err
			}

			startDate, err := requireMCPString(req, "start_date")
			if err != nil {
				return nil, err
			}

			endDate, err := requireMCPString(req, "end_date")
			if err != nil {
				return nil, err
			}

			if !bigqueryreport.ValidProject(project) {
				return nil, usage("invalid or platform-owned BigQuery project")
			}

			if _, _, err := bigqueryreport.Build(report, project, startDate, endDate); err != nil {
				return nil, usage(err.Error())
			}

			return []string{"bigquery", "reports", "run", "--report=" + report, "--start-date=" + startDate, "--end-date=" + endDate, "--billing-project=" + project}, nil
		},
	}
}
