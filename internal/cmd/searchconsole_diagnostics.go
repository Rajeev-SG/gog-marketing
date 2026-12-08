package cmd

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	searchconsoleapi "google.golang.org/api/searchconsole/v1"

	"github.com/openclaw/gogcli/internal/outfmt"
	"github.com/openclaw/gogcli/internal/ui"
)

const (
	searchConsoleDiagnosticsIndexAuditRowLimit = 25000
	searchConsoleDiagnosticsMaxInspectionsCap  = 2000
)

// SearchConsoleDiagnosticsCmd exposes derived, read-only Search Console
// answers. Every leaf is read-only and reuses the existing Search Console
// service; no new OAuth scope or Google API is required.
type SearchConsoleDiagnosticsCmd struct {
	StrikingDistance SearchConsoleDiagnosticsStrikingDistanceCmd `cmd:"" name:"striking-distance" help:"Queries at 4-20 with real impressions that are one edit from page 1"`
	CTRLeak          SearchConsoleDiagnosticsCTRLeakCmd          `cmd:"" name:"ctr-leak" help:"Pages earning far less CTR than their position predicts"`
	Cannibalization  SearchConsoleDiagnosticsCannibalizationCmd  `cmd:"" name:"cannibalization" help:"Queries where two or more of your pages compete"`
	IndexAudit       SearchConsoleDiagnosticsIndexAuditCmd       `cmd:"" name:"index-audit" help:"Unindexed or dropped URLs (window diff, optional URL inspection)"`
	QuestionClusters SearchConsoleDiagnosticsQuestionClustersCmd `cmd:"" name:"question-clusters" help:"Question clusters worth writing for AEO/AI Overviews"`
}

// searchConsoleDiagnosticsCommonFlags are the flags shared by the diagnostics
// leaves: optional property resolution, the window, and page/device/country
// scoping.
type searchConsoleDiagnosticsCommonFlags struct {
	SiteURL    string `arg:"" optional:"" name:"siteUrl" help:"Search Console property URL (sc-domain:example.com or https://example.com/); auto-resolved when the account has exactly one property"`
	From       string `name:"from" help:"Window start date (YYYY-MM-DD); default is 28 days ending 3 days ago"`
	To         string `name:"to" help:"Window end date (YYYY-MM-DD); default ends 3 days ago for Search Console data lag"`
	PagePrefix string `name:"page-prefix" help:"PAGE INCLUDING_REGEX filter, e.g. ^https://example.com/sg/"`
	Device     string `name:"device" help:"Optional DEVICE equals filter (DESKTOP, MOBILE, TABLET)"`
	Country    string `name:"country" help:"Optional COUNTRY equals filter (ISO 3166-1 alpha-3)"`
}

type SearchConsoleDiagnosticsStrikingDistanceCmd struct {
	searchConsoleDiagnosticsCommonFlags `embed:""`

	MinImpressions float64 `name:"min-impressions" default:"100" help:"Minimum impressions in the window"`
	MinPosition    float64 `name:"min-position" default:"4" help:"Minimum average position (inclusive)"`
	MaxPosition    float64 `name:"max-position" default:"20" help:"Maximum average position (inclusive)"`
	Dimensions     string  `name:"dimensions" default:"QUERY,PAGE" help:"Comma-separated dimensions; must include QUERY and PAGE"`
	Limit          int     `name:"limit" default:"50" help:"Rows returned after ranking"`
	MaxFetch       int64   `name:"max-fetch" default:"5000" help:"API rows fetched before ranking (1-25000)"`
	Curve          string  `name:"curve" default:"default" help:"CTR prior: default|conservative|@file.json (internal heuristic, not Google data)"`
}

func (c *SearchConsoleDiagnosticsStrikingDistanceCmd) Run(ctx context.Context, flags *RootFlags) error {
	svc, site, window, filters, err := prepareSearchConsoleDiagnostics(ctx, flags, c.searchConsoleDiagnosticsCommonFlags, c.MaxFetch)
	if err != nil {
		return err
	}
	curve, err := resolveSearchConsoleDiagnosticsCurve(ctx, c.Curve)
	if err != nil {
		return err
	}
	if c.Limit <= 0 {
		return usage("--limit must be greater than zero")
	}
	if c.MinImpressions < 0 || c.MinPosition < 0 || c.MaxPosition < c.MinPosition {
		return usage("--min-position/--max-position/--min-impressions are out of range")
	}
	dimensions, err := searchConsoleDiagnosticsQueryPageDimensions(c.Dimensions)
	if err != nil {
		return err
	}
	rows, err := runSearchConsoleDiagnosticsQuery(ctx, svc, site, newSearchConsoleDiagnosticsRequest(window, dimensions, filters, c.MaxFetch))
	if err != nil {
		return err
	}
	ranked := rankSearchConsoleStrikingDistance(rows, curve, searchConsoleStrikingDistanceOptions{
		MinImpressions: c.MinImpressions,
		MinPosition:    c.MinPosition,
		MaxPosition:    c.MaxPosition,
		Limit:          c.Limit,
	})
	totalGap := 0.0
	for _, row := range ranked {
		totalGap += row.ClickGap
	}
	summary := searchConsoleDiagnosticsSummary{
		Candidates:         len(ranked),
		EstimatedClickGain: roundSearchConsoleDiagnostics(totalGap, 2),
		Notes:              searchConsoleDiagnosticsNotes(window, curve.Name),
	}
	return emitSearchConsoleDiagnostics(ctx, searchConsoleDiagnosticsEnvelope{
		SiteURL: site,
		Window:  window,
		Curve:   curve.Name,
		Summary: summary,
		Rows:    ranked,
	}, func() error { return printSearchConsoleStrikingDistance(ctx, summary, ranked) })
}

type SearchConsoleDiagnosticsCTRLeakCmd struct {
	searchConsoleDiagnosticsCommonFlags `embed:""`

	MinImpressions    float64 `name:"min-impressions" default:"200" help:"Minimum page impressions in the window"`
	Threshold         float64 `name:"threshold" default:"0.8" help:"Flag pages whose actual/expected CTR ratio is below this"`
	TopQueriesPerPage int     `name:"top-queries-per-page" default:"5" help:"Queries listed per leaking page"`
	Limit             int     `name:"limit" default:"50" help:"Rows returned after ranking"`
	MaxFetch          int64   `name:"max-fetch" default:"5000" help:"API rows fetched before ranking (1-25000)"`
	Curve             string  `name:"curve" default:"default" help:"CTR prior: default|conservative|@file.json (internal heuristic, not Google data)"`
}

func (c *SearchConsoleDiagnosticsCTRLeakCmd) Run(ctx context.Context, flags *RootFlags) error {
	svc, site, window, filters, err := prepareSearchConsoleDiagnostics(ctx, flags, c.searchConsoleDiagnosticsCommonFlags, c.MaxFetch)
	if err != nil {
		return err
	}
	curve, err := resolveSearchConsoleDiagnosticsCurve(ctx, c.Curve)
	if err != nil {
		return err
	}
	if c.Limit <= 0 || c.Threshold <= 0 || c.Threshold > 1 {
		return usage("--limit must be greater than zero and --threshold must be within (0, 1]")
	}
	rows, err := runSearchConsoleDiagnosticsQuery(ctx, svc, site, newSearchConsoleDiagnosticsRequest(window, []string{"QUERY", "PAGE"}, filters, c.MaxFetch))
	if err != nil {
		return err
	}
	leaks, totalGap := computeSearchConsoleCTRLeaks(rows, curve, searchConsoleCTRLeakOptions{
		MinImpressions:    c.MinImpressions,
		Threshold:         c.Threshold,
		TopQueriesPerPage: c.TopQueriesPerPage,
		Limit:             c.Limit,
	})
	summary := searchConsoleDiagnosticsSummary{
		Candidates:         len(leaks),
		EstimatedClickGain: totalGap,
		Notes:              searchConsoleDiagnosticsNotes(window, curve.Name),
	}
	return emitSearchConsoleDiagnostics(ctx, searchConsoleDiagnosticsEnvelope{
		SiteURL: site,
		Window:  window,
		Curve:   curve.Name,
		Summary: summary,
		Rows:    leaks,
	}, func() error { return printSearchConsoleCTRLeaks(ctx, summary, leaks) })
}

type SearchConsoleDiagnosticsCannibalizationCmd struct {
	searchConsoleDiagnosticsCommonFlags `embed:""`

	MinImpressionsPerPage float64 `name:"min-impressions-per-page" default:"20" help:"Minimum impressions for a page to count as competing"`
	MinPages              int     `name:"min-pages" default:"2" help:"Minimum competing pages per query"`
	MinShare              float64 `name:"min-share" default:"0.6" help:"Top page share below this counts as a real conflict"`
	Limit                 int     `name:"limit" default:"50" help:"Rows returned after ranking"`
	MaxFetch              int64   `name:"max-fetch" default:"5000" help:"API rows fetched before ranking (1-25000)"`
}

func (c *SearchConsoleDiagnosticsCannibalizationCmd) Run(ctx context.Context, flags *RootFlags) error {
	svc, site, window, filters, err := prepareSearchConsoleDiagnostics(ctx, flags, c.searchConsoleDiagnosticsCommonFlags, c.MaxFetch)
	if err != nil {
		return err
	}
	if c.Limit <= 0 || c.MinPages < 2 || c.MinShare <= 0 || c.MinShare > 1 {
		return usage("--limit and --min-pages must be >= 2 and --min-share must be within (0, 1]")
	}
	rows, err := runSearchConsoleDiagnosticsQuery(ctx, svc, site, newSearchConsoleDiagnosticsRequest(window, []string{"QUERY", "PAGE"}, filters, c.MaxFetch))
	if err != nil {
		return err
	}
	conflicts := findSearchConsoleCannibalization(rows, searchConsoleCannibalizationOptions{
		MinImpressionsPerPage: c.MinImpressionsPerPage,
		MinPages:              c.MinPages,
		MinShare:              c.MinShare,
		Limit:                 c.Limit,
	})
	summary := searchConsoleDiagnosticsSummary{
		Candidates: len(conflicts),
		Notes: append(searchConsoleDiagnosticsNotes(window, ""),
			"Queries are grouped token-for-token, not semantically; brand and singular/plural variants may look like conflicts."),
	}
	return emitSearchConsoleDiagnostics(ctx, searchConsoleDiagnosticsEnvelope{
		SiteURL: site,
		Window:  window,
		Summary: summary,
		Rows:    conflicts,
	}, func() error { return printSearchConsoleCannibalization(ctx, summary, conflicts) })
}

type SearchConsoleDiagnosticsIndexAuditCmd struct {
	searchConsoleDiagnosticsCommonFlags `embed:""`

	Mode           string `name:"mode" default:"dropped" enum:"dropped,inspect,both" help:"dropped (no inspection quota), inspect (URLs from --urls), or both"`
	URLs           string `name:"urls" help:"URL list for inspect mode: @file, plain path, -, or comma/inline text"`
	MaxInspections int    `name:"max-inspections" default:"50" help:"Hard cap on URL Inspection calls (per-property daily quota)"`
	CompareDays    int    `name:"compare-days" default:"28" help:"Length of the previous window used to detect dropped pages"`
}

func (c *SearchConsoleDiagnosticsIndexAuditCmd) Run(ctx context.Context, flags *RootFlags) error {
	svc, site, window, filters, err := prepareSearchConsoleDiagnostics(ctx, flags, c.searchConsoleDiagnosticsCommonFlags, searchConsoleDiagnosticsIndexAuditRowLimit)
	if err != nil {
		return err
	}
	if c.MaxInspections <= 0 || c.MaxInspections > searchConsoleDiagnosticsMaxInspectionsCap {
		return usagef("--max-inspections must be between 1 and %d", searchConsoleDiagnosticsMaxInspectionsCap)
	}
	mode := strings.ToLower(strings.TrimSpace(c.Mode))
	if mode != "dropped" && mode != "inspect" && mode != "both" {
		return usagef("invalid --mode %q (expected dropped|inspect|both)", c.Mode)
	}

	extraNotes := []string{}
	droppedRows := []searchConsoleIndexAuditRow{}
	if mode == "dropped" || mode == "both" {
		previous, err := previousSearchConsoleDiagnosticsWindow(window, c.CompareDays)
		if err != nil {
			return err
		}
		rowLimit := searchConsoleDiagnosticsIndexAuditLimit
		current, err := runSearchConsoleDiagnosticsQuery(ctx, svc, site, newSearchConsoleDiagnosticsRequest(window, []string{"PAGE"}, filters, int64(rowLimit)))
		if err != nil {
			return err
		}
		previousRows, err := runSearchConsoleDiagnosticsQuery(ctx, svc, site, newSearchConsoleDiagnosticsRequest(previous, []string{"PAGE"}, filters, int64(rowLimit)))
		if err != nil {
			return err
		}
		if len(current) >= rowLimit || len(previousRows) >= rowLimit {
			extraNotes = append(extraNotes, fmt.Sprintf("warning: PAGE query hit the %d-row cap; results are truncated and VISIBILITY_LOST flags may include pages that still have impressions.", rowLimit))
		}
		for _, page := range findSearchConsoleDroppedPages(current, previousRows) {
			droppedRows = append(droppedRows, searchConsoleIndexAuditRow{URL: page, Verdict: "VISIBILITY_LOST", Dropped: true})
		}
	}

	inspectionRows := []searchConsoleIndexAuditRow{}
	if mode == "inspect" || mode == "both" {
		urls, omitted, err := resolveSearchConsoleDiagnosticsURLs(ctx, c.URLs, c.MaxInspections)
		if err != nil {
			return err
		}
		if omitted > 0 {
			extraNotes = append(extraNotes, fmt.Sprintf("warning: omitted %d additional URLs beyond --max-inspections=%d.", omitted, c.MaxInspections))
		}
		var partialNote string
		inspectionRows, partialNote, err = inspectSearchConsoleURLs(ctx, svc, site, urls)
		if err != nil {
			return err
		}
		if partialNote != "" {
			extraNotes = append(extraNotes, partialNote)
		}
	}

	rows := mergeSearchConsoleIndexAuditRows(droppedRows, inspectionRows)
	notes := append(searchConsoleDiagnosticsNotes(window, ""),
		fmt.Sprintf("dropped mode compares against the %d-day window ending the day before this one and uses no inspection quota; VISIBILITY_LOST means zero impressions in this window, not proof of de-indexing.", c.CompareDays))
	notes = append(notes, extraNotes...)
	summary := searchConsoleDiagnosticsSummary{
		Candidates: len(rows),
		Inspected:  len(inspectionRows),
		Notes:      notes,
	}
	return emitSearchConsoleDiagnostics(ctx, searchConsoleDiagnosticsEnvelope{
		SiteURL: site,
		Window:  window,
		Summary: summary,
		Rows:    rows,
	}, func() error { return printSearchConsoleIndexAudit(ctx, summary, rows) })
}

type SearchConsoleDiagnosticsQuestionClustersCmd struct {
	searchConsoleDiagnosticsCommonFlags `embed:""`

	MinImpressions float64 `name:"min-impressions" default:"10" help:"Minimum cluster impressions"`
	MinClusterSize int     `name:"min-cluster-size" default:"3" help:"Minimum queries in a cluster"`
	AEO            bool    `name:"aeo" help:"Annotate heuristic AI-Overview candidates (question/informational intents)"`
	Limit          int     `name:"limit" default:"50" help:"Rows returned after ranking"`
	MaxFetch       int64   `name:"max-fetch" default:"5000" help:"API rows fetched before ranking (1-25000)"`
}

func (c *SearchConsoleDiagnosticsQuestionClustersCmd) Run(ctx context.Context, flags *RootFlags) error {
	svc, site, window, filters, err := prepareSearchConsoleDiagnostics(ctx, flags, c.searchConsoleDiagnosticsCommonFlags, c.MaxFetch)
	if err != nil {
		return err
	}
	if c.Limit <= 0 || c.MinClusterSize <= 0 || c.MinImpressions < 0 {
		return usage("--limit and --min-cluster-size must be greater than zero")
	}
	rows, err := runSearchConsoleDiagnosticsQuery(ctx, svc, site, newSearchConsoleDiagnosticsRequest(window, []string{"QUERY", "PAGE"}, filters, c.MaxFetch))
	if err != nil {
		return err
	}
	clusters := buildSearchConsoleQuestionClusters(rows, searchConsoleQuestionClusterOptions{
		MinImpressions: c.MinImpressions,
		MinClusterSize: c.MinClusterSize,
		AEO:            c.AEO,
		Limit:          c.Limit,
	})
	summary := searchConsoleDiagnosticsSummary{
		Candidates: len(clusters),
		Notes: append(searchConsoleDiagnosticsNotes(window, ""),
			"Intent labels and the AEO flag are internal heuristics from a token lexicon, not a Google signal."),
	}
	return emitSearchConsoleDiagnostics(ctx, searchConsoleDiagnosticsEnvelope{
		SiteURL: site,
		Window:  window,
		Summary: summary,
		Rows:    clusters,
	}, func() error { return printSearchConsoleQuestionClusters(ctx, summary, clusters) })
}

// searchConsoleDiagnosticsSummary is the plain-English headline beside rows.
type searchConsoleDiagnosticsSummary struct {
	Candidates         int      `json:"candidates"`
	EstimatedClickGain float64  `json:"estimated_click_gain"`
	Inspected          int      `json:"inspected,omitempty"`
	Notes              []string `json:"notes"`
}

type searchConsoleDiagnosticsEnvelope struct {
	SiteURL string                          `json:"site_url"`
	Window  searchConsoleDiagnosticsWindow  `json:"window"`
	Curve   string                          `json:"curve,omitempty"`
	Summary searchConsoleDiagnosticsSummary `json:"summary"`
	Rows    any                             `json:"rows"`
}

func emitSearchConsoleDiagnostics(ctx context.Context, envelope searchConsoleDiagnosticsEnvelope, text func() error) error {
	if outfmt.IsJSON(ctx) {
		return outfmt.WriteJSON(ctx, stdoutWriter(ctx), envelope)
	}
	return text()
}

func searchConsoleDiagnosticsNotes(window searchConsoleDiagnosticsWindow, curve string) []string {
	notes := []string{
		fmt.Sprintf("Window ends at %s; Search Console data lag means the most recent days are incomplete.", window.To),
	}
	if curve != "" {
		notes = append(notes, fmt.Sprintf("CTR curve %q is an internal heuristic prior, not Google data; override with --curve.", curve))
	}
	return notes
}

func prepareSearchConsoleDiagnostics(
	ctx context.Context,
	flags *RootFlags,
	common searchConsoleDiagnosticsCommonFlags,
	maxFetch int64,
) (*searchconsoleapi.Service, string, searchConsoleDiagnosticsWindow, []*searchconsoleapi.ApiDimensionFilter, error) {
	if err := validateSearchConsoleDiagnosticsFetch(maxFetch); err != nil {
		return nil, "", searchConsoleDiagnosticsWindow{}, nil, err
	}
	window, err := resolveSearchConsoleDiagnosticsWindow(time.Now(), common.From, common.To)
	if err != nil {
		return nil, "", searchConsoleDiagnosticsWindow{}, nil, err
	}
	account, err := requireAccount(flags)
	if err != nil {
		return nil, "", searchConsoleDiagnosticsWindow{}, nil, err
	}
	svc, err := searchConsoleService(ctx, account)
	if err != nil {
		return nil, "", searchConsoleDiagnosticsWindow{}, nil, err
	}
	site, err := resolveSearchConsoleDiagnosticsSite(ctx, svc, common.SiteURL)
	if err != nil {
		return nil, "", searchConsoleDiagnosticsWindow{}, nil, err
	}
	filters := searchConsoleDiagnosticsFilters(common.PagePrefix, common.Device, common.Country)
	return svc, site, window, filters, nil
}

func validateSearchConsoleDiagnosticsFetch(maxFetch int64) error {
	if maxFetch <= 0 || maxFetch > maxSearchConsoleRowLimit {
		return usagef("--max-fetch must be between 1 and %d", maxSearchConsoleRowLimit)
	}
	return nil
}

func resolveSearchConsoleDiagnosticsSite(ctx context.Context, svc *searchconsoleapi.Service, requested string) (string, error) {
	requested = strings.TrimSpace(requested)
	if requested != "" {
		return requested, nil
	}
	resp, err := svc.Sites.List().Context(ctx).Do()
	if err != nil {
		return "", wrapSearchConsoleError(err)
	}
	candidates := make([]string, 0, len(resp.SiteEntry))
	for _, entry := range resp.SiteEntry {
		if entry != nil && strings.TrimSpace(entry.SiteUrl) != "" {
			candidates = append(candidates, entry.SiteUrl)
		}
	}
	switch len(candidates) {
	case 0:
		return "", usage("no Search Console properties visible for this account; pass siteUrl")
	case 1:
		return candidates[0], nil
	default:
		sort.Strings(candidates)
		return "", usagef("multiple Search Console properties visible; pass siteUrl. Candidates: %s", strings.Join(candidates, ", "))
	}
}

func resolveSearchConsoleDiagnosticsCurve(ctx context.Context, spec string) (searchConsoleCTRCurve, error) {
	spec = strings.TrimSpace(spec)
	if spec == "" {
		return defaultSearchConsoleCTRCurve, nil
	}
	if curve, ok := searchConsoleDiagnosticsCurveByName(spec); ok {
		return curve, nil
	}
	data, err := resolveInlineOrFileBytes(spec, stdinReader(ctx))
	if err != nil {
		return searchConsoleCTRCurve{}, err
	}
	return parseSearchConsoleCTRCurve(data)
}

func searchConsoleDiagnosticsQueryPageDimensions(raw string) ([]string, error) {
	dimensions, err := normalizeSearchConsoleDimensions(raw)
	if err != nil {
		return nil, err
	}
	hasQuery := false
	hasPage := false
	for _, dimension := range dimensions {
		switch dimension {
		case searchConsoleDimensionQuery:
			hasQuery = true
		case searchConsoleDimensionPage:
			hasPage = true
		}
	}
	if !hasQuery || !hasPage {
		return nil, usage("--dimensions must include QUERY and PAGE")
	}
	return dimensions, nil
}

func searchConsoleDiagnosticsFilters(pagePrefix, device, country string) []*searchconsoleapi.ApiDimensionFilter {
	filters := make([]*searchconsoleapi.ApiDimensionFilter, 0, 3)
	if value := strings.TrimSpace(pagePrefix); value != "" {
		filters = append(filters, &searchconsoleapi.ApiDimensionFilter{
			Dimension:  searchConsoleDimensionPage,
			Operator:   "INCLUDING_REGEX",
			Expression: value,
		})
	}
	if value := strings.TrimSpace(device); value != "" {
		filters = append(filters, &searchconsoleapi.ApiDimensionFilter{
			Dimension:  "DEVICE",
			Operator:   "EQUALS",
			Expression: strings.ToUpper(value),
		})
	}
	if value := strings.TrimSpace(country); value != "" {
		filters = append(filters, &searchconsoleapi.ApiDimensionFilter{
			Dimension:  "COUNTRY",
			Operator:   "EQUALS",
			Expression: strings.ToUpper(value),
		})
	}
	return filters
}

func newSearchConsoleDiagnosticsRequest(
	window searchConsoleDiagnosticsWindow,
	dimensions []string,
	filters []*searchconsoleapi.ApiDimensionFilter,
	rowLimit int64,
) *searchconsoleapi.SearchAnalyticsQueryRequest {
	request := &searchconsoleapi.SearchAnalyticsQueryRequest{
		StartDate:  window.From,
		EndDate:    window.To,
		Dimensions: dimensions,
		Type:       searchConsoleTypeWeb,
		RowLimit:   rowLimit,
	}
	if len(filters) > 0 {
		request.DimensionFilterGroups = []*searchconsoleapi.ApiDimensionFilterGroup{
			{GroupType: searchConsoleGroupAnd, Filters: filters},
		}
	}
	return request
}

func runSearchConsoleDiagnosticsQuery(
	ctx context.Context,
	svc *searchconsoleapi.Service,
	siteURL string,
	request *searchconsoleapi.SearchAnalyticsQueryRequest,
) ([]searchConsoleDiagnosticsRow, error) {
	resp, err := svc.Searchanalytics.Query(siteURL, request).Context(ctx).Do()
	if err != nil {
		return nil, wrapSearchConsoleError(err)
	}
	return searchConsoleDiagnosticsRowsFromAPI(resp.Rows, request.Dimensions), nil
}

func searchConsoleDiagnosticsRowsFromAPI(rows []*searchconsoleapi.ApiDataRow, dimensions []string) []searchConsoleDiagnosticsRow {
	out := make([]searchConsoleDiagnosticsRow, 0, len(rows))
	for _, row := range rows {
		if row == nil {
			continue
		}
		item := searchConsoleDiagnosticsRow{
			Clicks:      row.Clicks,
			Impressions: row.Impressions,
			Ctr:         row.Ctr,
			Position:    row.Position,
		}
		for index, dimension := range dimensions {
			switch strings.ToUpper(strings.TrimSpace(dimension)) {
			case searchConsoleDimensionQuery:
				item.Query = searchConsoleKey(row, index)
			case searchConsoleDimensionPage:
				item.Page = searchConsoleKey(row, index)
			}
		}
		out = append(out, item)
	}
	return out
}

type searchConsoleIndexAuditRow struct {
	URL           string `json:"url"`
	Verdict       string `json:"verdict"`
	CoverageState string `json:"coverage_state"`
	IndexingState string `json:"indexing_state"`
	LastCrawl     string `json:"last_crawl"`
	Dropped       bool   `json:"dropped"`
}

var searchConsoleDiagnosticsIndexAuditLimit = searchConsoleDiagnosticsIndexAuditRowLimit

func resolveSearchConsoleDiagnosticsURLs(ctx context.Context, spec string, limit int) ([]string, int, error) {
	spec = strings.TrimSpace(spec)
	if spec == "" {
		return nil, 0, usage("--urls is required for inspect mode (@file, path, - or comma-separated URLs)")
	}
	var data []byte
	if strings.Contains(spec, "://") || strings.Contains(spec, ",") {
		data = []byte(spec)
	} else {
		resolved, err := resolveInlineOrFileBytes(spec, stdinReader(ctx))
		if err != nil {
			return nil, 0, err
		}
		data = resolved
	}
	raw := strings.FieldsFunc(string(data), func(r rune) bool {
		return r == ',' || r == '\n' || r == '\r'
	})
	urls := make([]string, 0, len(raw))
	seen := map[string]bool{}
	omitted := 0
	for _, item := range raw {
		value := strings.TrimSpace(item)
		if value == "" || seen[value] {
			continue
		}
		seen[value] = true
		if len(urls) >= limit {
			omitted++
			continue
		}
		urls = append(urls, value)
	}
	if len(urls) == 0 {
		return nil, 0, usage("--urls resolved to no URLs")
	}
	return urls, omitted, nil
}

// inspectSearchConsoleURLs is deliberately serial: URL Inspection quota is
// per-property per-day, so a parallel loop would just 429 faster.
func inspectSearchConsoleURLs(
	ctx context.Context,
	svc *searchconsoleapi.Service,
	siteURL string,
	urls []string,
) ([]searchConsoleIndexAuditRow, string, error) {
	rows := make([]searchConsoleIndexAuditRow, 0, len(urls))
	for _, target := range urls {
		resp, err := svc.UrlInspection.Index.Inspect(&searchconsoleapi.InspectUrlIndexRequest{
			SiteUrl:       siteURL,
			InspectionUrl: target,
			LanguageCode:  "en-US",
		}).Context(ctx).Do()
		if err != nil {
			wrapped := wrapSearchConsoleError(err)
			if len(rows) > 0 {
				return rows, fmt.Sprintf("warning: URL Inspection stopped after %d/%d URLs (%v); returning partial results.", len(rows), len(urls), wrapped), nil
			}
			return nil, "", wrapped
		}
		row := searchConsoleIndexAuditRow{URL: target}
		if resp != nil && resp.InspectionResult != nil && resp.InspectionResult.IndexStatusResult != nil {
			status := resp.InspectionResult.IndexStatusResult
			row.Verdict = status.Verdict
			row.CoverageState = status.CoverageState
			row.IndexingState = status.IndexingState
			row.LastCrawl = status.LastCrawlTime
		}
		rows = append(rows, row)
	}
	return rows, "", nil
}

// mergeSearchConsoleIndexAuditRows prefers inspection detail: a dropped URL
// that was also inspected is reported once, with its inspection fields.
func mergeSearchConsoleIndexAuditRows(dropped, inspected []searchConsoleIndexAuditRow) []searchConsoleIndexAuditRow {
	if len(inspected) == 0 {
		return dropped
	}
	inspectedURLs := make(map[string]bool, len(inspected))
	for _, row := range inspected {
		inspectedURLs[row.URL] = true
	}
	merged := make([]searchConsoleIndexAuditRow, 0, len(dropped)+len(inspected))
	for _, row := range dropped {
		if inspectedURLs[row.URL] {
			continue
		}
		merged = append(merged, row)
	}
	return append(merged, inspected...)
}

func printSearchConsoleStrikingDistance(ctx context.Context, summary searchConsoleDiagnosticsSummary, rows []searchConsoleStrikingDistanceRow) error {
	printSearchConsoleDiagnosticsHeadline(ctx, summary)
	w, flush := tableWriter(ctx)
	defer flush()
	fmt.Fprintln(w, "QUERY\tPAGE\tPOSITION\tIMPRESSIONS\tCTR\tEXPECTED_CTR\tCLICK_GAP\tBAND\tACTION")
	for _, row := range rows {
		fmt.Fprintf(w, "%s\t%s\t%.2f\t%.0f\t%.4f\t%.4f\t%.2f\t%s\t%s\n",
			sanitizeTab(row.Query), sanitizeTab(row.Page), row.Position, row.Impressions,
			row.Ctr, row.ExpectedCtr, row.ClickGap, row.Band, row.Action)
	}
	return nil
}

func printSearchConsoleCTRLeaks(ctx context.Context, summary searchConsoleDiagnosticsSummary, rows []searchConsoleCTRLeakRow) error {
	printSearchConsoleDiagnosticsHeadline(ctx, summary)
	w, flush := tableWriter(ctx)
	defer flush()
	fmt.Fprintln(w, "PAGE\tIMPRESSIONS\tCTR\tEXPECTED_CTR\tCLICK_GAP\tTOP_QUERIES")
	for _, row := range rows {
		queries := make([]string, 0, len(row.TopQueries))
		for _, query := range row.TopQueries {
			queries = append(queries, query.Query)
		}
		fmt.Fprintf(w, "%s\t%.0f\t%.4f\t%.4f\t%.2f\t%s\n",
			sanitizeTab(row.Page), row.Impressions, row.Ctr, row.ExpectedCtr, row.ClickGap,
			sanitizeTab(strings.Join(queries, "; ")))
	}
	return nil
}

func printSearchConsoleCannibalization(ctx context.Context, summary searchConsoleDiagnosticsSummary, rows []searchConsoleCannibalizationRow) error {
	printSearchConsoleDiagnosticsHeadline(ctx, summary)
	w, flush := tableWriter(ctx)
	defer flush()
	fmt.Fprintln(w, "QUERY\tPAGES\tTOTAL_IMPRESSIONS\tTOP_PAGE\tTOP_SHARE\tCONFLICT\tRECOMMENDATION")
	for _, row := range rows {
		fmt.Fprintf(w, "%s\t%d\t%.0f\t%s\t%.4f\t%t\t%s\n",
			sanitizeTab(row.Query), len(row.Pages), row.TotalImpressions, sanitizeTab(row.TopPage),
			row.TopShare, row.Conflict, sanitizeTab(row.Recommendation))
	}
	return nil
}

func printSearchConsoleIndexAudit(ctx context.Context, summary searchConsoleDiagnosticsSummary, rows []searchConsoleIndexAuditRow) error {
	printSearchConsoleDiagnosticsHeadline(ctx, summary)
	w, flush := tableWriter(ctx)
	defer flush()
	fmt.Fprintln(w, "URL\tVERDICT\tCOVERAGE_STATE\tINDEXING_STATE\tLAST_CRAWL\tDROPPED")
	for _, row := range rows {
		fmt.Fprintf(w, "%s\t%s\t%s\t%s\t%s\t%t\n",
			sanitizeTab(row.URL), sanitizeTab(row.Verdict), sanitizeTab(row.CoverageState),
			sanitizeTab(row.IndexingState), sanitizeTab(row.LastCrawl), row.Dropped)
	}
	return nil
}

func printSearchConsoleQuestionClusters(ctx context.Context, summary searchConsoleDiagnosticsSummary, rows []searchConsoleQuestionClusterRow) error {
	printSearchConsoleDiagnosticsHeadline(ctx, summary)
	w, flush := tableWriter(ctx)
	defer flush()
	fmt.Fprintln(w, "CLUSTER\tINTENT\tIMPRESSIONS\tCLICKS\tBEST_POSITION\tAEO_LIKELY\tHAS_TARGET_PAGE\tQUERIES")
	for _, row := range rows {
		fmt.Fprintf(w, "%s\t%s\t%.0f\t%.0f\t%.2f\t%t\t%t\t%s\n",
			sanitizeTab(row.Cluster), sanitizeTab(row.Intent), row.Impressions, row.Clicks,
			row.BestPosition, row.AEOLikely, row.HasTargetPage, sanitizeTab(strings.Join(row.Queries, "; ")))
	}
	return nil
}

func printSearchConsoleDiagnosticsHeadline(ctx context.Context, summary searchConsoleDiagnosticsSummary) {
	u := ui.FromContext(ctx)
	if u == nil {
		return
	}
	u.Err().Linef("candidates=%d estimated_click_gain=%.2f", summary.Candidates, summary.EstimatedClickGain)
	for _, note := range summary.Notes {
		u.Err().Linef("# %s", note)
	}
}
