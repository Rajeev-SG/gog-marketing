package cmd

// AnalyticsReportingCommands is embedded by AnalyticsCmd so the reporting
// commands live in this reporting-specific file while the shared inventory
// only gains one embed line.
type AnalyticsReportingCommands struct {
	Pivot         AnalyticsPivotCmd         `cmd:"" name:"pivot" aliases:"pivot-report" help:"Run a GA4 pivot report (Analytics Data API)"`
	Batch         AnalyticsBatchCmd         `cmd:"" name:"batch" aliases:"batch-reports" help:"Run up to five GA4 reports in one batch"`
	BatchPivot    AnalyticsBatchPivotCmd    `cmd:"" name:"batch-pivot" aliases:"batch-pivot-reports" help:"Run up to five GA4 pivot reports in one batch"`
	Funnel        AnalyticsFunnelCmd        `cmd:"" name:"funnel" aliases:"funnel-report" help:"Run a GA4 alpha funnel report"`
	Compatibility AnalyticsCompatibilityCmd `cmd:"" name:"compatibility" aliases:"check-compatibility" help:"Check GA4 dimension and metric compatibility"`
}
