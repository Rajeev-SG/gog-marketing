package cmd

import (
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"
	"unicode"
)

// This file is deliberately free of Google API calls and CLI plumbing. Every
// window calculation, CTR prior, ranking, grouping and clustering rule lives
// here so the judgement calls are unit-testable in isolation.

const (
	searchConsoleDiagnosticsDateLayout = "2006-01-02"

	searchConsoleDiagnosticsDefaultDays = 28
	searchConsoleDiagnosticsLagDays     = 3

	searchConsoleDiagnosticsCurveDefault      = "default"
	searchConsoleDiagnosticsCurveConservative = "conservative"

	searchConsoleDiagnosticsIntentQuestion      = "question"
	searchConsoleDiagnosticsIntentComparison    = "comparison"
	searchConsoleDiagnosticsIntentCommercial    = "commercial"
	searchConsoleDiagnosticsIntentInformational = "informational"
)

type searchConsoleDiagnosticsWindow struct {
	From string `json:"from"`
	To   string `json:"to"`
	Days int    `json:"days"`
}

// searchConsoleDiagnosticsRow is the neutral, API-independent row shape the
// scoring functions consume. Query and Page are populated according to which
// dimensions were requested.
type searchConsoleDiagnosticsRow struct {
	Query       string
	Page        string
	Clicks      float64
	Impressions float64
	Ctr         float64
	Position    float64
}

// searchConsoleCTRCurve is the position -> expected CTR prior. Bands are keyed
// by position range; the values are an internal heuristic, not Google data.
type searchConsoleCTRCurve struct {
	Name  string             `json:"name"`
	Bands map[string]float64 `json:"bands"`
}

var defaultSearchConsoleCTRCurve = searchConsoleCTRCurve{
	Name: searchConsoleDiagnosticsCurveDefault,
	Bands: map[string]float64{
		"1":     0.284,
		"2":     0.147,
		"3":     0.096,
		"4-6":   0.065,
		"7-10":  0.035,
		"11-15": 0.020,
		"16-20": 0.012,
		"21+":   0.005,
	},
}

var conservativeSearchConsoleCTRCurve = searchConsoleCTRCurve{
	Name: searchConsoleDiagnosticsCurveConservative,
	Bands: map[string]float64{
		"1":     0.213,
		"2":     0.110,
		"3":     0.072,
		"4-6":   0.049,
		"7-10":  0.026,
		"11-15": 0.015,
		"16-20": 0.009,
		"21+":   0.004,
	},
}

// searchConsoleDiagnosticsCurveByName returns a built-in curve.
func searchConsoleDiagnosticsCurveByName(name string) (searchConsoleCTRCurve, bool) {
	switch strings.ToLower(strings.TrimSpace(name)) {
	case searchConsoleDiagnosticsCurveDefault:
		return defaultSearchConsoleCTRCurve, true
	case searchConsoleDiagnosticsCurveConservative:
		return conservativeSearchConsoleCTRCurve, true
	default:
		return searchConsoleCTRCurve{}, false
	}
}

// parseSearchConsoleCTRCurve decodes a custom curve file ({"name": "...",
// "bands": {"1": 0.3, ...}}). Missing bands fall back to the default curve so a
// partial custom curve can never silently produce a zero expectation.
func parseSearchConsoleCTRCurve(data []byte) (searchConsoleCTRCurve, error) {
	if len(strings.TrimSpace(string(data))) == 0 {
		return searchConsoleCTRCurve{}, usage("empty --curve file")
	}
	var curve searchConsoleCTRCurve
	if err := json.Unmarshal(data, &curve); err != nil {
		return searchConsoleCTRCurve{}, fmt.Errorf("decode --curve JSON: %w", err)
	}
	if strings.TrimSpace(curve.Name) == "" {
		curve.Name = "custom"
	}
	if len(curve.Bands) == 0 {
		return searchConsoleCTRCurve{}, usage("--curve file must define a non-empty bands object")
	}
	for _, band := range searchConsoleCTRBands() {
		if _, ok := curve.Bands[band]; !ok {
			curve.Bands[band] = defaultSearchConsoleCTRCurve.Bands[band]
		}
	}
	return curve, nil
}

func searchConsoleCTRBands() []string {
	return []string{"1", "2", "3", "4-6", "7-10", "11-15", "16-20", "21+"}
}

// searchConsoleCurveBand maps an average position onto the documented band.
func searchConsoleCurveBand(position float64) string {
	if position <= 0 {
		return "21+"
	}
	floor := int(math.Floor(position))
	switch {
	case floor <= 1:
		return "1"
	case floor == 2:
		return "2"
	case floor == 3:
		return "3"
	case floor <= 6:
		return "4-6"
	case floor <= 10:
		return "7-10"
	case floor <= 15:
		return "11-15"
	case floor <= 20:
		return "16-20"
	default:
		return "21+"
	}
}

// expectedSearchConsoleCTR is the prior CTR for an average position. Band
// lookups always resolve because the built-in curves are complete.
func expectedSearchConsoleCTR(position float64, curve searchConsoleCTRCurve) float64 {
	band := searchConsoleCurveBand(position)
	if value, ok := curve.Bands[band]; ok {
		return value
	}
	return defaultSearchConsoleCTRCurve.Bands[band]
}

// searchConsoleClickGap is impressions times the positive shortfall between the
// expected and actual CTR: the clicks left on the table in the window.
func searchConsoleClickGap(impressions, ctr, expected float64) float64 {
	if impressions <= 0 || expected <= ctr {
		return 0
	}
	return impressions * (expected - ctr)
}

// resolveSearchConsoleDiagnosticsWindow applies the documented default window
// (28 days ending 3 days ago to respect Search Console data lag) unless both
// --from and --to are supplied.
func resolveSearchConsoleDiagnosticsWindow(now time.Time, from, to string) (searchConsoleDiagnosticsWindow, error) {
	from = strings.TrimSpace(from)
	to = strings.TrimSpace(to)
	if from == "" && to == "" {
		end := now.AddDate(0, 0, -searchConsoleDiagnosticsLagDays)
		start := end.AddDate(0, 0, -(searchConsoleDiagnosticsDefaultDays - 1))
		return searchConsoleDiagnosticsWindow{
			From: start.Format(searchConsoleDiagnosticsDateLayout),
			To:   end.Format(searchConsoleDiagnosticsDateLayout),
			Days: searchConsoleDiagnosticsDefaultDays,
		}, nil
	}
	if from == "" || to == "" {
		return searchConsoleDiagnosticsWindow{}, usage("--from and --to must be supplied together")
	}
	start, err := time.Parse(searchConsoleDiagnosticsDateLayout, from)
	if err != nil {
		return searchConsoleDiagnosticsWindow{}, usage("invalid --from (expected YYYY-MM-DD)")
	}
	end, err := time.Parse(searchConsoleDiagnosticsDateLayout, to)
	if err != nil {
		return searchConsoleDiagnosticsWindow{}, usage("invalid --to (expected YYYY-MM-DD)")
	}
	if end.Before(start) {
		return searchConsoleDiagnosticsWindow{}, usage("--to must be on or after --from")
	}
	days := int(end.Sub(start).Hours()/24) + 1
	return searchConsoleDiagnosticsWindow{
		From: from,
		To:   to,
		Days: days,
	}, nil
}

// previousSearchConsoleDiagnosticsWindow returns the comparison window ending
// the day before the current window starts.
func previousSearchConsoleDiagnosticsWindow(window searchConsoleDiagnosticsWindow, compareDays int) (searchConsoleDiagnosticsWindow, error) {
	if compareDays <= 0 {
		return searchConsoleDiagnosticsWindow{}, usage("--compare-days must be greater than zero")
	}
	start, err := time.Parse(searchConsoleDiagnosticsDateLayout, window.From)
	if err != nil {
		return searchConsoleDiagnosticsWindow{}, usage("invalid window start date")
	}
	end := start.AddDate(0, 0, -1)
	prevStart := end.AddDate(0, 0, -(compareDays - 1))
	return searchConsoleDiagnosticsWindow{
		From: prevStart.Format(searchConsoleDiagnosticsDateLayout),
		To:   end.Format(searchConsoleDiagnosticsDateLayout),
		Days: compareDays,
	}, nil
}

func roundSearchConsoleDiagnostics(value float64, places int) float64 {
	factor := math.Pow(10, float64(places))
	return math.Round(value*factor) / factor
}

type searchConsoleStrikingDistanceOptions struct {
	MinImpressions float64
	MinPosition    float64
	MaxPosition    float64
	Limit          int
}

type searchConsoleStrikingDistanceRow struct {
	Query       string  `json:"query"`
	Page        string  `json:"page"`
	Clicks      float64 `json:"clicks"`
	Impressions float64 `json:"impressions"`
	Ctr         float64 `json:"ctr"`
	Position    float64 `json:"position"`
	Band        string  `json:"band"`
	ExpectedCtr float64 `json:"expected_ctr"`
	ClickGap    float64 `json:"click_gap"`
	Action      string  `json:"action"`
}

// rankSearchConsoleStrikingDistance keeps queries at 4-20 with real
// impressions, scores their click gap and ranks by opportunity.
func rankSearchConsoleStrikingDistance(
	rows []searchConsoleDiagnosticsRow,
	curve searchConsoleCTRCurve,
	opts searchConsoleStrikingDistanceOptions,
) []searchConsoleStrikingDistanceRow {
	candidates := make([]searchConsoleStrikingDistanceRow, 0, len(rows))
	for _, row := range rows {
		if row.Impressions < opts.MinImpressions {
			continue
		}
		if row.Position < opts.MinPosition || row.Position > opts.MaxPosition {
			continue
		}
		expected := expectedSearchConsoleCTR(row.Position, curve)
		gap := searchConsoleClickGap(row.Impressions, row.Ctr, expected)
		action := "add-depth-or-links"
		if row.Ctr < expected {
			action = "rewrite-title-meta"
		}
		candidates = append(candidates, searchConsoleStrikingDistanceRow{
			Query:       row.Query,
			Page:        row.Page,
			Clicks:      roundSearchConsoleDiagnostics(row.Clicks, 0),
			Impressions: roundSearchConsoleDiagnostics(row.Impressions, 0),
			Ctr:         roundSearchConsoleDiagnostics(row.Ctr, 4),
			Position:    roundSearchConsoleDiagnostics(row.Position, 2),
			Band:        searchConsoleCurveBand(row.Position),
			ExpectedCtr: roundSearchConsoleDiagnostics(expected, 4),
			ClickGap:    roundSearchConsoleDiagnostics(gap, 2),
			Action:      action,
		})
	}
	sort.SliceStable(candidates, func(i, j int) bool {
		if candidates[i].ClickGap != candidates[j].ClickGap {
			return candidates[i].ClickGap > candidates[j].ClickGap
		}
		if candidates[i].Impressions != candidates[j].Impressions {
			return candidates[i].Impressions > candidates[j].Impressions
		}
		return candidates[i].Query < candidates[j].Query
	})
	return limitSearchConsoleDiagnosticsRows(candidates, opts.Limit)
}

type searchConsoleCTRLeakOptions struct {
	MinImpressions    float64
	Threshold         float64
	TopQueriesPerPage int
	Limit             int
}

type searchConsoleDiagnosticsTopQuery struct {
	Query       string  `json:"query"`
	Clicks      float64 `json:"clicks"`
	Impressions float64 `json:"impressions"`
	Ctr         float64 `json:"ctr"`
	Position    float64 `json:"position"`
}

type searchConsoleCTRLeakRow struct {
	Page        string                             `json:"page"`
	Clicks      float64                            `json:"clicks"`
	Impressions float64                            `json:"impressions"`
	Ctr         float64                            `json:"ctr"`
	ExpectedCtr float64                            `json:"expected_ctr"`
	ClickGap    float64                            `json:"click_gap"`
	TopQueries  []searchConsoleDiagnosticsTopQuery `json:"top_queries"`
}

// computeSearchConsoleCTRLeaks aggregates QUERY,PAGE rows per page and flags
// pages whose actual CTR sits below threshold x expected.
func computeSearchConsoleCTRLeaks(
	rows []searchConsoleDiagnosticsRow,
	curve searchConsoleCTRCurve,
	opts searchConsoleCTRLeakOptions,
) ([]searchConsoleCTRLeakRow, float64) {
	type pageAggregate struct {
		clicks         float64
		impressions    float64
		positionWeight float64
		queries        []searchConsoleDiagnosticsRow
	}
	aggregates := map[string]*pageAggregate{}
	for _, row := range rows {
		if row.Page == "" {
			continue
		}
		agg := aggregates[row.Page]
		if agg == nil {
			agg = &pageAggregate{}
			aggregates[row.Page] = agg
		}
		agg.clicks += row.Clicks
		agg.impressions += row.Impressions
		agg.positionWeight += row.Position * row.Impressions
		agg.queries = append(agg.queries, row)
	}

	type pageResult struct {
		page        string
		clicks      float64
		impressions float64
		ctr         float64
		expected    float64
		gap         float64
		topQueries  []searchConsoleDiagnosticsTopQuery
	}
	results := make([]pageResult, 0, len(aggregates))
	for page, agg := range aggregates {
		if agg.impressions < opts.MinImpressions || agg.impressions <= 0 {
			continue
		}
		ctr := agg.clicks / agg.impressions
		position := agg.positionWeight / agg.impressions
		expected := expectedSearchConsoleCTR(position, curve)
		if expected <= 0 || ctr >= opts.Threshold*expected {
			continue
		}
		results = append(results, pageResult{
			page:        page,
			clicks:      agg.clicks,
			impressions: agg.impressions,
			ctr:         ctr,
			expected:    expected,
			gap:         searchConsoleClickGap(agg.impressions, ctr, expected),
			topQueries:  topSearchConsoleQueries(agg.queries, opts.TopQueriesPerPage),
		})
	}
	sort.SliceStable(results, func(i, j int) bool {
		if results[i].gap != results[j].gap {
			return results[i].gap > results[j].gap
		}
		return results[i].page < results[j].page
	})
	if opts.Limit > 0 && len(results) > opts.Limit {
		results = results[:opts.Limit]
	}

	out := make([]searchConsoleCTRLeakRow, 0, len(results))
	totalGap := 0.0
	for _, result := range results {
		totalGap += result.gap
		out = append(out, searchConsoleCTRLeakRow{
			Page:        result.page,
			Clicks:      roundSearchConsoleDiagnostics(result.clicks, 0),
			Impressions: roundSearchConsoleDiagnostics(result.impressions, 0),
			Ctr:         roundSearchConsoleDiagnostics(result.ctr, 4),
			ExpectedCtr: roundSearchConsoleDiagnostics(result.expected, 4),
			ClickGap:    roundSearchConsoleDiagnostics(result.gap, 2),
			TopQueries:  result.topQueries,
		})
	}
	return out, roundSearchConsoleDiagnostics(totalGap, 2)
}

func topSearchConsoleQueries(rows []searchConsoleDiagnosticsRow, limit int) []searchConsoleDiagnosticsTopQuery {
	sorted := append([]searchConsoleDiagnosticsRow(nil), rows...)
	sort.SliceStable(sorted, func(i, j int) bool {
		if sorted[i].Impressions != sorted[j].Impressions {
			return sorted[i].Impressions > sorted[j].Impressions
		}
		return sorted[i].Query < sorted[j].Query
	})
	if limit > 0 && len(sorted) > limit {
		sorted = sorted[:limit]
	}
	out := make([]searchConsoleDiagnosticsTopQuery, 0, len(sorted))
	for _, row := range sorted {
		out = append(out, searchConsoleDiagnosticsTopQuery{
			Query:       row.Query,
			Clicks:      roundSearchConsoleDiagnostics(row.Clicks, 0),
			Impressions: roundSearchConsoleDiagnostics(row.Impressions, 0),
			Ctr:         roundSearchConsoleDiagnostics(row.Ctr, 4),
			Position:    roundSearchConsoleDiagnostics(row.Position, 2),
		})
	}
	return out
}

type searchConsoleCannibalizationOptions struct {
	MinImpressionsPerPage float64
	MinPages              int
	MinShare              float64
	Limit                 int
}

type searchConsoleCannibalizationPage struct {
	Page        string  `json:"page"`
	Clicks      float64 `json:"clicks"`
	Impressions float64 `json:"impressions"`
	Ctr         float64 `json:"ctr"`
	Position    float64 `json:"position"`
	Share       float64 `json:"share"`
}

type searchConsoleCannibalizationRow struct {
	Query            string                             `json:"query"`
	Pages            []searchConsoleCannibalizationPage `json:"pages"`
	TotalImpressions float64                            `json:"total_impressions"`
	TopPage          string                             `json:"top_page"`
	TopShare         float64                            `json:"top_share"`
	Conflict         bool                               `json:"conflict"`
	Recommendation   string                             `json:"recommendation"`
}

// findSearchConsoleCannibalization groups QUERY,PAGE rows by query and reports
// queries where several pages compete and no page owns a clear majority.
func findSearchConsoleCannibalization(
	rows []searchConsoleDiagnosticsRow,
	opts searchConsoleCannibalizationOptions,
) []searchConsoleCannibalizationRow {
	type pageEntry struct {
		page           string
		clicks         float64
		impressions    float64
		positionWeight float64
	}
	byQuery := map[string]map[string]*pageEntry{}
	for _, row := range rows {
		if row.Query == "" || row.Page == "" {
			continue
		}
		pages := byQuery[row.Query]
		if pages == nil {
			pages = map[string]*pageEntry{}
			byQuery[row.Query] = pages
		}
		entry := pages[row.Page]
		if entry == nil {
			entry = &pageEntry{page: row.Page}
			pages[row.Page] = entry
		}
		entry.clicks += row.Clicks
		entry.impressions += row.Impressions
		entry.positionWeight += row.Position * row.Impressions
	}

	out := make([]searchConsoleCannibalizationRow, 0, len(byQuery))
	for query, pages := range byQuery {
		entries := make([]*pageEntry, 0, len(pages))
		total := 0.0
		for _, entry := range pages {
			if entry.impressions < opts.MinImpressionsPerPage {
				continue
			}
			entries = append(entries, entry)
			total += entry.impressions
		}
		if len(entries) < opts.MinPages || total <= 0 {
			continue
		}
		sort.SliceStable(entries, func(i, j int) bool {
			if entries[i].impressions != entries[j].impressions {
				return entries[i].impressions > entries[j].impressions
			}
			return entries[i].page < entries[j].page
		})
		top := entries[0]
		topShare := top.impressions / total
		conflict := topShare < opts.MinShare && len(entries) >= opts.MinPages
		recommendation := "monitor"
		if conflict {
			recommendation = "consolidate-to:" + top.page
		}
		pageRows := make([]searchConsoleCannibalizationPage, 0, len(entries))
		for _, entry := range entries {
			ctr := 0.0
			position := 0.0
			if entry.impressions > 0 {
				ctr = entry.clicks / entry.impressions
				position = entry.positionWeight / entry.impressions
			}
			pageRows = append(pageRows, searchConsoleCannibalizationPage{
				Page:        entry.page,
				Clicks:      roundSearchConsoleDiagnostics(entry.clicks, 0),
				Impressions: roundSearchConsoleDiagnostics(entry.impressions, 0),
				Ctr:         roundSearchConsoleDiagnostics(ctr, 4),
				Position:    roundSearchConsoleDiagnostics(position, 2),
				Share:       roundSearchConsoleDiagnostics(entry.impressions/total, 4),
			})
		}
		out = append(out, searchConsoleCannibalizationRow{
			Query:            query,
			Pages:            pageRows,
			TotalImpressions: roundSearchConsoleDiagnostics(total, 0),
			TopPage:          top.page,
			TopShare:         roundSearchConsoleDiagnostics(topShare, 4),
			Conflict:         conflict,
			Recommendation:   recommendation,
		})
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].TotalImpressions != out[j].TotalImpressions {
			return out[i].TotalImpressions > out[j].TotalImpressions
		}
		return out[i].Query < out[j].Query
	})
	if opts.Limit > 0 && len(out) > opts.Limit {
		out = out[:opts.Limit]
	}
	return out
}

// findSearchConsoleDroppedPages returns pages that had impressions in the
// previous window and none in the current window.
func findSearchConsoleDroppedPages(
	current []searchConsoleDiagnosticsRow,
	previous []searchConsoleDiagnosticsRow,
) []string {
	currentImpressions := map[string]float64{}
	for _, row := range current {
		if row.Page == "" {
			continue
		}
		currentImpressions[row.Page] += row.Impressions
	}
	dropped := make([]string, 0, len(previous))
	seen := map[string]bool{}
	for _, row := range previous {
		if row.Page == "" || row.Impressions <= 0 || seen[row.Page] {
			continue
		}
		if currentImpressions[row.Page] <= 0 {
			dropped = append(dropped, row.Page)
			seen[row.Page] = true
		}
	}
	sort.Strings(dropped)
	return dropped
}

type searchConsoleQuestionClusterOptions struct {
	MinImpressions float64
	MinClusterSize int
	AEO            bool
	Limit          int
}

type searchConsoleQuestionClusterRow struct {
	Cluster       string   `json:"cluster"`
	Intent        string   `json:"intent"`
	Impressions   float64  `json:"impressions"`
	Clicks        float64  `json:"clicks"`
	BestPosition  float64  `json:"best_position"`
	Queries       []string `json:"queries"`
	HasTargetPage bool     `json:"has_target_page"`
	AEOLikely     bool     `json:"aeo_likely"`
}

type searchConsoleQueryAggregate struct {
	query          string
	clicks         float64
	impressions    float64
	positionWeight float64
	maxPageImpr    float64
}

// buildSearchConsoleQuestionClusters groups queries by intent and reports which
// intents are worth writing for. The intent lexicon and AEO flag are heuristics.
func buildSearchConsoleQuestionClusters(
	rows []searchConsoleDiagnosticsRow,
	opts searchConsoleQuestionClusterOptions,
) []searchConsoleQuestionClusterRow {
	aggregates := map[string]*searchConsoleQueryAggregate{}
	for _, row := range rows {
		if row.Query == "" {
			continue
		}
		agg := aggregates[row.Query]
		if agg == nil {
			agg = &searchConsoleQueryAggregate{query: row.Query}
			aggregates[row.Query] = agg
		}
		agg.clicks += row.Clicks
		agg.impressions += row.Impressions
		agg.positionWeight += row.Position * row.Impressions
		if row.Impressions > agg.maxPageImpr {
			agg.maxPageImpr = row.Impressions
		}
	}

	type cluster struct {
		intent      string
		impressions float64
		clicks      float64
		best        float64
		hasTarget   bool
		queries     []*searchConsoleQueryAggregate
	}
	clusters := map[string]*cluster{}
	for _, agg := range aggregates {
		if agg.impressions <= 0 {
			continue
		}
		position := agg.positionWeight / agg.impressions
		if position <= 0 {
			continue
		}
		intent := classifySearchConsoleQueryIntent(agg.query)
		entry := clusters[intent]
		if entry == nil {
			entry = &cluster{intent: intent, best: position}
			clusters[intent] = entry
		}
		entry.impressions += agg.impressions
		entry.clicks += agg.clicks
		if position < entry.best {
			entry.best = position
		}
		if agg.maxPageImpr >= opts.MinImpressions {
			entry.hasTarget = true
		}
		entry.queries = append(entry.queries, agg)
	}

	out := make([]searchConsoleQuestionClusterRow, 0, len(clusters))
	for _, entry := range clusters {
		if len(entry.queries) < opts.MinClusterSize || entry.impressions < opts.MinImpressions {
			continue
		}
		sort.SliceStable(entry.queries, func(i, j int) bool {
			if entry.queries[i].impressions != entry.queries[j].impressions {
				return entry.queries[i].impressions > entry.queries[j].impressions
			}
			return entry.queries[i].query < entry.queries[j].query
		})
		queries := make([]string, 0, len(entry.queries))
		for _, agg := range entry.queries {
			queries = append(queries, agg.query)
		}
		aeo := opts.AEO &&
			(entry.intent == searchConsoleDiagnosticsIntentQuestion || entry.intent == searchConsoleDiagnosticsIntentInformational) &&
			entry.impressions >= opts.MinImpressions &&
			entry.best <= 20
		out = append(out, searchConsoleQuestionClusterRow{
			Cluster:       entry.intent,
			Intent:        entry.intent,
			Impressions:   roundSearchConsoleDiagnostics(entry.impressions, 0),
			Clicks:        roundSearchConsoleDiagnostics(entry.clicks, 0),
			BestPosition:  roundSearchConsoleDiagnostics(entry.best, 2),
			Queries:       queries,
			HasTargetPage: entry.hasTarget,
			AEOLikely:     aeo,
		})
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Impressions != out[j].Impressions {
			return out[i].Impressions > out[j].Impressions
		}
		return out[i].Cluster < out[j].Cluster
	})
	return limitSearchConsoleDiagnosticsRows(out, opts.Limit)
}

var searchConsoleQuestionTokens = map[string]bool{
	"who": true, "what": true, "how": true, "why": true, "when": true,
	"where": true, "which": true, "can": true, "should": true, "is": true,
	"does": true, "do": true,
}

var searchConsoleCommercialTokens = map[string]bool{
	"best": true, "top": true, "price": true, "pricing": true, "cost": true,
	"cheap": true, "cheapest": true, "hire": true, "buy": true,
}

// classifySearchConsoleQueryIntent applies a documented token-level lexicon.
// Precedence is commercial, then comparison, then question, else
// informational; "best aircon service singapore" is therefore commercial.
func classifySearchConsoleQueryIntent(query string) string {
	tokens := tokenizeSearchConsoleQuery(query)
	if containsSearchConsolePhrase(tokens, "near", "me") || containsAnySearchConsoleToken(tokens, searchConsoleCommercialTokens) {
		return searchConsoleDiagnosticsIntentCommercial
	}
	if containsAnySearchConsoleToken(tokens, map[string]bool{"vs": true, "versus": true, "or": true}) ||
		containsSearchConsolePhrase(tokens, "better", "than") {
		return searchConsoleDiagnosticsIntentComparison
	}
	if containsAnySearchConsoleToken(tokens, searchConsoleQuestionTokens) {
		return searchConsoleDiagnosticsIntentQuestion
	}
	return searchConsoleDiagnosticsIntentInformational
}

func tokenizeSearchConsoleQuery(query string) []string {
	return strings.FieldsFunc(strings.ToLower(query), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	})
}

func containsAnySearchConsoleToken(tokens []string, set map[string]bool) bool {
	for _, token := range tokens {
		if set[token] {
			return true
		}
	}
	return false
}

func containsSearchConsolePhrase(tokens []string, phrase ...string) bool {
	if len(phrase) == 0 || len(tokens) < len(phrase) {
		return false
	}
	for i := 0; i+len(phrase) <= len(tokens); i++ {
		matched := true
		for j, word := range phrase {
			if tokens[i+j] != word {
				matched = false
				break
			}
		}
		if matched {
			return true
		}
	}
	return false
}

func limitSearchConsoleDiagnosticsRows[T any](rows []T, limit int) []T {
	if limit > 0 && len(rows) > limit {
		return rows[:limit]
	}
	return rows
}
