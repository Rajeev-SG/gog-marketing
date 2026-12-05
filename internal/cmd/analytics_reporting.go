package cmd

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"regexp"
	"strings"

	analyticsdata "google.golang.org/api/analyticsdata/v1beta"

	"github.com/openclaw/gogcli/internal/outfmt"
	"github.com/openclaw/gogcli/internal/ui"
)

const (
	analyticsReportMaxRows       = 250000
	analyticsReportMaxDimensions = 9
	analyticsReportMaxMetrics    = 10
	analyticsReportMaxOrderBys   = 10
	analyticsReportMaxBatch      = 5
	analyticsReportMaxPivots     = 5
	analyticsReportMaxFilterDeep = 10
	analyticsReportMaxFilterNode = 50
	analyticsReportingMaxJSON    = 128 << 10
)

var (
	analyticsReportingPropertyID = regexp.MustCompile(`^[1-9][0-9]*$`)
	analyticsReportingFieldName  = regexp.MustCompile(`^[A-Za-z0-9_:.-]+$`)
)

// analyticsReportingProperty bounds every new reporting command to one numeric
// GA4 property path instead of accepting arbitrary resource strings.
func analyticsReportingProperty(raw string) (string, error) {
	property := normalizeAnalyticsProperty(raw)
	id := strings.TrimPrefix(property, "properties/")
	if !analyticsReportingPropertyID.MatchString(id) {
		return "", usage("a positive numeric GA4 property ID is required")
	}
	return "properties/" + id, nil
}

func decodeAnalyticsReportingJSON(raw string, flag string, dest any) error {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return usagef("empty --%s", flag)
	}
	if len(raw) > analyticsReportingMaxJSON {
		return usagef("--%s exceeds %d bytes", flag, analyticsReportingMaxJSON)
	}
	decoder := json.NewDecoder(strings.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(dest); err != nil {
		return usagef("invalid --%s JSON: %v", flag, err)
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		return usagef("invalid --%s JSON: trailing content", flag)
	}
	return nil
}

func parseAnalyticsFilterExpression(raw string, flag string) (*analyticsdata.FilterExpression, error) {
	if strings.TrimSpace(raw) == "" {
		return nil, nil //nolint:nilnil // An omitted optional filter must stay absent from the request.
	}
	var expression analyticsdata.FilterExpression
	if err := decodeAnalyticsReportingJSON(raw, flag, &expression); err != nil {
		return nil, err
	}
	if err := validateAnalyticsFilterExpression(&expression); err != nil {
		return nil, err
	}
	return &expression, nil
}

func validateAnalyticsFields(kind string, names []string, limit int) error {
	if len(names) > limit {
		return usagef("at most %d %s are supported", limit, kind)
	}
	seen := make(map[string]bool, len(names))
	for _, name := range names {
		name = strings.TrimSpace(name)
		if name == "" {
			return usagef("empty %s name", kind)
		}
		if !analyticsReportingFieldName.MatchString(name) {
			return usagef("invalid %s name %q", kind, name)
		}
		if seen[name] {
			return usagef("duplicate %s %q", kind, name)
		}
		seen[name] = true
	}
	return nil
}

func analyticsOrderBys(raw string, dimensions, metrics []string) ([]*analyticsdata.OrderBy, error) {
	names := splitCommaList(raw)
	if len(names) == 0 {
		return nil, nil
	}
	if len(names) > analyticsReportMaxOrderBys {
		return nil, usagef("at most %d --order-by entries are supported", analyticsReportMaxOrderBys)
	}
	dimensionSet := make(map[string]bool, len(dimensions))
	for _, name := range dimensions {
		dimensionSet[name] = true
	}
	metricSet := make(map[string]bool, len(metrics))
	for _, name := range metrics {
		metricSet[name] = true
	}
	orderBys := make([]*analyticsdata.OrderBy, 0, len(names))
	for _, token := range names {
		orderBy, err := parseAnalyticsOrderBy(token, dimensionSet, metricSet)
		if err != nil {
			return nil, err
		}
		orderBys = append(orderBys, orderBy)
	}
	return orderBys, nil
}

// parseAnalyticsOrderBy accepts "date", "-sessions", "dimension:date:desc" or
// "metric:sessions:desc"; names containing colons such as customEvent:foo are
// treated as fields unless they use the explicit dimension:/metric: prefix.
func parseAnalyticsOrderBy(token string, dimensions, metrics map[string]bool) (*analyticsdata.OrderBy, error) {
	token = strings.TrimSpace(token)
	if token == "" {
		return nil, usage("empty --order-by entry")
	}
	descending := false
	if strings.HasPrefix(token, "-") {
		descending = true
		token = strings.TrimPrefix(token, "-")
	}
	switch {
	case strings.HasSuffix(token, ":desc"):
		descending = true
		token = strings.TrimSuffix(token, ":desc")
	case strings.HasSuffix(token, ":asc"):
		token = strings.TrimSuffix(token, ":asc")
	}
	kind := ""
	switch {
	case strings.HasPrefix(token, "dimension:"):
		kind = "dimension"
		token = strings.TrimPrefix(token, "dimension:")
	case strings.HasPrefix(token, "metric:"):
		kind = "metric"
		token = strings.TrimPrefix(token, "metric:")
	}
	name := token
	if name == "" {
		return nil, usagef("invalid --order-by entry %q", token)
	}
	switch kind {
	case "":
		switch {
		case dimensions[name]:
			return &analyticsdata.OrderBy{Dimension: &analyticsdata.DimensionOrderBy{DimensionName: name}, Desc: descending}, nil
		case metrics[name]:
			return &analyticsdata.OrderBy{Metric: &analyticsdata.MetricOrderBy{MetricName: name}, Desc: descending}, nil
		default:
			return nil, usagef("--order-by %q is not a requested dimension or metric", name)
		}
	case "dimension":
		if !dimensions[name] {
			return nil, usagef("--order-by dimension %q is not requested", name)
		}
		return &analyticsdata.OrderBy{Dimension: &analyticsdata.DimensionOrderBy{DimensionName: name}, Desc: descending}, nil
	case "metric":
		if !metrics[name] {
			return nil, usagef("--order-by metric %q is not requested", name)
		}
		return &analyticsdata.OrderBy{Metric: &analyticsdata.MetricOrderBy{MetricName: name}, Desc: descending}, nil
	default:
		return nil, usagef("invalid --order-by kind %q", kind)
	}
}

func validateAnalyticsOrderBys(orderBys []*analyticsdata.OrderBy, dimensions, metrics []string) error {
	if len(orderBys) > analyticsReportMaxOrderBys {
		return usagef("at most %d orderBys are supported", analyticsReportMaxOrderBys)
	}
	dimensionSet := make(map[string]bool, len(dimensions))
	for _, name := range dimensions {
		dimensionSet[name] = true
	}
	metricSet := make(map[string]bool, len(metrics))
	for _, name := range metrics {
		metricSet[name] = true
	}
	for _, orderBy := range orderBys {
		if orderBy == nil {
			return usage("empty orderBy")
		}
		switch {
		case orderBy.Dimension != nil && orderBy.Metric == nil:
			name := orderBy.Dimension.DimensionName
			if !analyticsReportingFieldName.MatchString(name) || !dimensionSet[name] {
				return usagef("orderBy dimension %q is not requested", name)
			}
		case orderBy.Metric != nil && orderBy.Dimension == nil:
			name := orderBy.Metric.MetricName
			if !analyticsReportingFieldName.MatchString(name) || !metricSet[name] {
				return usagef("orderBy metric %q is not requested", name)
			}
		default:
			return usage("orderBy must set exactly one of dimension or metric")
		}
	}
	return nil
}

func validateAnalyticsFilterExpression(expression *analyticsdata.FilterExpression) error {
	if expression == nil {
		return usage("empty filter expression")
	}
	nodes := 0
	var walk func(*analyticsdata.FilterExpression, int) error
	walk = func(current *analyticsdata.FilterExpression, depth int) error {
		if current == nil {
			return usage("empty filter expression")
		}
		nodes++
		if nodes > analyticsReportMaxFilterNode {
			return usagef("filter expression has more than %d nodes", analyticsReportMaxFilterNode)
		}
		if depth > analyticsReportMaxFilterDeep {
			return usagef("filter expression is deeper than %d levels", analyticsReportMaxFilterDeep)
		}
		set := 0
		if current.AndGroup != nil {
			set++
			if err := walkAnalyticsFilterList(current.AndGroup.Expressions, depth, walk); err != nil {
				return err
			}
		}
		if current.OrGroup != nil {
			set++
			if err := walkAnalyticsFilterList(current.OrGroup.Expressions, depth, walk); err != nil {
				return err
			}
		}
		if current.NotExpression != nil {
			set++
			if err := walk(current.NotExpression, depth+1); err != nil {
				return err
			}
		}
		if current.Filter != nil {
			set++
			if err := validateAnalyticsFieldFilter(current.Filter); err != nil {
				return err
			}
		}
		if set != 1 {
			return usage("filter expression must set exactly one of andGroup, orGroup, notExpression or filter")
		}
		return nil
	}
	return walk(expression, 1)
}

func walkAnalyticsFilterList(
	expressions []*analyticsdata.FilterExpression,
	depth int,
	walk func(*analyticsdata.FilterExpression, int) error,
) error {
	if len(expressions) == 0 {
		return usage("filter group must contain at least one expression")
	}
	if len(expressions) > analyticsReportMaxFilterNode {
		return usagef("filter group has more than %d expressions", analyticsReportMaxFilterNode)
	}
	for _, expression := range expressions {
		if err := walk(expression, depth+1); err != nil {
			return err
		}
	}
	return nil
}

func validateAnalyticsFieldFilter(filter *analyticsdata.Filter) error {
	if filter == nil {
		return usage("empty field filter")
	}
	if !analyticsReportingFieldName.MatchString(filter.FieldName) {
		return usagef("invalid filter field name %q", filter.FieldName)
	}
	set := 0
	if filter.StringFilter != nil {
		set++
		if strings.TrimSpace(filter.StringFilter.Value) == "" {
			return usage("string filter value is required")
		}
		if len(filter.StringFilter.Value) > 1024 {
			return usage("string filter value is too long")
		}
	}
	if filter.InListFilter != nil {
		set++
		if len(filter.InListFilter.Values) == 0 || len(filter.InListFilter.Values) > 100 {
			return usage("inList filter must contain between 1 and 100 values")
		}
	}
	if filter.NumericFilter != nil {
		set++
		if filter.NumericFilter.Value == nil || strings.TrimSpace(filter.NumericFilter.Operation) == "" {
			return usage("numeric filter operation and value are required")
		}
	}
	if filter.BetweenFilter != nil {
		set++
		if filter.BetweenFilter.FromValue == nil || filter.BetweenFilter.ToValue == nil {
			return usage("between filter from and to values are required")
		}
	}
	if filter.EmptyFilter != nil {
		set++
	}
	if set != 1 {
		return usage("field filter must set exactly one of stringFilter, inListFilter, numericFilter, betweenFilter or emptyFilter")
	}
	return nil
}

func validateAnalyticsDimensionsAndMetrics(dimensions, metrics []string, requireMetrics bool) error {
	if err := validateAnalyticsFields("dimension", dimensions, analyticsReportMaxDimensions); err != nil {
		return err
	}
	if err := validateAnalyticsFields("metric", metrics, analyticsReportMaxMetrics); err != nil {
		return err
	}
	if requireMetrics && len(metrics) == 0 {
		return usage("empty --metrics")
	}
	return nil
}

// AnalyticsPivotCmd runs a GA4 pivot report.
type AnalyticsPivotCmd struct {
	Property            string `arg:"" name:"property" help:"GA4 property ID or resource"`
	From                string `name:"from" help:"Start date" default:"7daysAgo"`
	To                  string `name:"to" help:"End date" default:"today"`
	Dimensions          string `name:"dimensions" help:"Comma-separated dimensions" default:"date"`
	Metrics             string `name:"metrics" help:"Comma-separated metrics" default:"activeUsers"`
	PivotsJSON          string `name:"pivots-json" aliases:"pivots" required:"" help:"JSON array of GA4 Pivot objects"`
	DimensionFilterJSON string `name:"dimension-filter-json" aliases:"dimension-filter" help:"JSON GA4 FilterExpression"`
	KeepEmptyRows       bool   `name:"keep-empty-rows" help:"Include rows with all zero metrics"`
	CurrencyCode        string `name:"currency-code" help:"ISO 4217 currency code"`
	FailEmpty           bool   `name:"fail-empty" aliases:"non-empty,require-results" help:"Exit with code 3 if no rows"`
}

type analyticsPivotPlan struct {
	Property   string
	From       string
	To         string
	Dimensions []string
	Metrics    []string
	Pivots     []*analyticsdata.Pivot
	Request    *analyticsdata.RunPivotReportRequest
}

func newAnalyticsPivotPlan(input analyticsReportInput, pivotsJSON string) (analyticsPivotPlan, error) {
	property, err := analyticsReportingProperty(input.Property)
	if err != nil {
		return analyticsPivotPlan{}, err
	}
	from := strings.TrimSpace(input.From)
	to := strings.TrimSpace(input.To)
	if from == "" {
		from = "7daysAgo"
	}
	if to == "" {
		to = "today"
	}
	dimensions := splitCommaList(input.Dimensions)
	metrics := splitCommaList(input.Metrics)
	if validationErr := validateAnalyticsDimensionsAndMetrics(dimensions, metrics, true); validationErr != nil {
		return analyticsPivotPlan{}, validationErr
	}
	var pivots []*analyticsdata.Pivot
	if validationErr := decodeAnalyticsReportingJSON(pivotsJSON, "pivots-json", &pivots); validationErr != nil {
		return analyticsPivotPlan{}, validationErr
	}
	if len(pivots) == 0 || len(pivots) > analyticsReportMaxPivots {
		return analyticsPivotPlan{}, usagef("--pivots-json must contain between 1 and %d pivots", analyticsReportMaxPivots)
	}
	product := int64(1)
	for _, pivot := range pivots {
		if validationErr := validateAnalyticsPivot(pivot, dimensions); validationErr != nil {
			return analyticsPivotPlan{}, validationErr
		}
		product *= pivot.Limit
		if product > analyticsReportMaxRows {
			return analyticsPivotPlan{}, usagef("the product of pivot limits must not exceed %d", analyticsReportMaxRows)
		}
	}
	filter, err := parseAnalyticsFilterExpression(input.DimensionFilterJSON, "dimension-filter-json")
	if err != nil {
		return analyticsPivotPlan{}, err
	}
	request := &analyticsdata.RunPivotReportRequest{
		DateRanges: []*analyticsdata.DateRange{{StartDate: from, EndDate: to}},
		Dimensions: analyticsDimensions(dimensions),
		Metrics:    analyticsMetrics(metrics),
		Pivots:     pivots,
	}
	if filter != nil {
		request.DimensionFilter = filter
	}
	if input.KeepEmptyRows {
		request.KeepEmptyRows = true
	}
	if code := strings.ToUpper(strings.TrimSpace(input.CurrencyCode)); code != "" {
		if len(code) != 3 || strings.Trim(code, "ABCDEFGHIJKLMNOPQRSTUVWXYZ") != "" {
			return analyticsPivotPlan{}, usage("--currency-code must be a three-letter ISO 4217 code")
		}
		request.CurrencyCode = code
	}
	return analyticsPivotPlan{
		Property: property, From: from, To: to,
		Dimensions: dimensions, Metrics: metrics, Pivots: pivots, Request: request,
	}, nil
}

func validateAnalyticsPivot(pivot *analyticsdata.Pivot, dimensions []string) error {
	if pivot == nil {
		return usage("empty pivot")
	}
	if pivot.Limit <= 0 || pivot.Limit > analyticsReportMaxRows {
		return usagef("pivot limit must be between 1 and %d", analyticsReportMaxRows)
	}
	if pivot.Offset < 0 {
		return usage("pivot offset must be >= 0")
	}
	if len(pivot.FieldNames) == 0 || len(pivot.FieldNames) > analyticsReportMaxDimensions {
		return usagef("pivot fieldNames must contain between 1 and %d dimensions", analyticsReportMaxDimensions)
	}
	requested := make(map[string]bool, len(dimensions))
	for _, name := range dimensions {
		requested[name] = true
	}
	fields := make(map[string]bool, len(pivot.FieldNames))
	for _, name := range pivot.FieldNames {
		if name != "dateRange" && !requested[name] {
			return usagef("pivot field %q is not a requested dimension", name)
		}
		if fields[name] {
			return usagef("duplicate pivot field %q", name)
		}
		fields[name] = true
	}
	for _, aggregation := range pivot.MetricAggregations {
		switch aggregation {
		case "METRIC_AGGREGATION_UNSPECIFIED", "TOTAL", "MINIMUM", "MAXIMUM", "COUNT":
		default:
			return usagef("invalid pivot metric aggregation %q", aggregation)
		}
	}
	for _, orderBy := range pivot.OrderBys {
		if orderBy == nil || orderBy.Dimension == nil || orderBy.Metric != nil {
			return usage("pivot orderBy must be a dimension")
		}
		if !fields[orderBy.Dimension.DimensionName] {
			return usagef("pivot orderBy dimension %q is not a pivot field", orderBy.Dimension.DimensionName)
		}
	}
	return nil
}

func (c *AnalyticsPivotCmd) Run(ctx context.Context, flags *RootFlags) error {
	u := ui.FromContext(ctx)
	plan, err := newAnalyticsPivotPlan(analyticsReportInput{
		Property: c.Property, From: c.From, To: c.To,
		Dimensions: c.Dimensions, Metrics: c.Metrics,
		DimensionFilterJSON: c.DimensionFilterJSON, KeepEmptyRows: c.KeepEmptyRows, CurrencyCode: c.CurrencyCode,
	}, c.PivotsJSON)
	if err != nil {
		return err
	}
	account, err := requireAccount(flags)
	if err != nil {
		return err
	}
	svc, err := analyticsDataService(ctx, account)
	if err != nil {
		return err
	}
	response, err := svc.Properties.RunPivotReport(plan.Property, plan.Request).Context(ctx).Do()
	if err != nil {
		return err
	}
	if outfmt.IsJSON(ctx) {
		if err := outfmt.WriteJSON(ctx, stdoutWriter(ctx), map[string]any{
			"property":         plan.Property,
			"from":             plan.From,
			"to":               plan.To,
			"dimensions":       plan.Dimensions,
			"metrics":          plan.Metrics,
			"pivots":           plan.Pivots,
			"dimensionHeaders": response.DimensionHeaders,
			"metricHeaders":    response.MetricHeaders,
			"pivotHeaders":     response.PivotHeaders,
			"rows":             response.Rows,
			"aggregates":       response.Aggregates,
			"metadata":         response.Metadata,
		}); err != nil {
			return err
		}
		if len(response.Rows) == 0 {
			return failEmptyExit(c.FailEmpty)
		}
		return nil
	}
	if len(response.Rows) == 0 {
		u.Err().Println("No analytics rows")
		return failEmptyExit(c.FailEmpty)
	}
	writeAnalyticsRows(ctx, plan.Dimensions, plan.Metrics, response.Rows)
	return nil
}

// AnalyticsBatchCmd runs up to five GA4 reports in one batch.
type AnalyticsBatchCmd struct {
	Property     string `arg:"" name:"property" help:"GA4 property ID or resource"`
	RequestsJSON string `name:"requests-json" aliases:"requests" required:"" help:"JSON array of up to five RunReportRequest objects"`
	FailEmpty    bool   `name:"fail-empty" aliases:"non-empty,require-results" help:"Exit with code 3 if no rows"`
}

type analyticsBatchPlan struct {
	Property string
	Request  *analyticsdata.BatchRunReportsRequest
}

func newAnalyticsBatchPlan(property, requestsJSON string) (analyticsBatchPlan, error) {
	path, err := analyticsReportingProperty(property)
	if err != nil {
		return analyticsBatchPlan{}, err
	}
	var requests []*analyticsdata.RunReportRequest
	if err := decodeAnalyticsReportingJSON(requestsJSON, "requests-json", &requests); err != nil {
		return analyticsBatchPlan{}, err
	}
	if len(requests) == 0 || len(requests) > analyticsReportMaxBatch {
		return analyticsBatchPlan{}, usagef("--requests-json must contain between 1 and %d reports", analyticsReportMaxBatch)
	}
	for _, request := range requests {
		if err := validateAnalyticsRunReportRequest(request); err != nil {
			return analyticsBatchPlan{}, err
		}
		if request.Property != "" && request.Property != path {
			return analyticsBatchPlan{}, usage("batch report property must match the command property")
		}
	}
	return analyticsBatchPlan{Property: path, Request: &analyticsdata.BatchRunReportsRequest{Requests: requests}}, nil
}

func validateAnalyticsRunReportRequest(request *analyticsdata.RunReportRequest) error {
	if request == nil {
		return usage("empty report request")
	}
	dimensions := analyticsDimensionNames(request.Dimensions)
	metrics := analyticsMetricNames(request.Metrics)
	if err := validateAnalyticsDimensionsAndMetrics(dimensions, metrics, true); err != nil {
		return err
	}
	if err := validateAnalyticsDateRanges(request.DateRanges); err != nil {
		return err
	}
	if request.Limit < 0 || request.Limit > analyticsReportMaxRows {
		return usagef("report limit must be between 0 and %d", analyticsReportMaxRows)
	}
	if request.Offset < 0 {
		return usage("report offset must be >= 0")
	}
	if err := validateAnalyticsFilterExpressionOrNil(request.DimensionFilter); err != nil {
		return err
	}
	if err := validateAnalyticsFilterExpressionOrNil(request.MetricFilter); err != nil {
		return err
	}
	return validateAnalyticsOrderBys(request.OrderBys, dimensions, metrics)
}

func validateAnalyticsPivotReportRequest(request *analyticsdata.RunPivotReportRequest) error {
	if request == nil {
		return usage("empty pivot report request")
	}
	dimensions := analyticsDimensionNames(request.Dimensions)
	metrics := analyticsMetricNames(request.Metrics)
	if err := validateAnalyticsDimensionsAndMetrics(dimensions, metrics, true); err != nil {
		return err
	}
	if err := validateAnalyticsDateRanges(request.DateRanges); err != nil {
		return err
	}
	if len(request.Pivots) == 0 || len(request.Pivots) > analyticsReportMaxPivots {
		return usagef("a pivot report must contain between 1 and %d pivots", analyticsReportMaxPivots)
	}
	product := int64(1)
	for _, pivot := range request.Pivots {
		if err := validateAnalyticsPivot(pivot, dimensions); err != nil {
			return err
		}
		product *= pivot.Limit
		if product > analyticsReportMaxRows {
			return usagef("the product of pivot limits must not exceed %d", analyticsReportMaxRows)
		}
	}
	return validateAnalyticsFilterExpressionOrNil(request.DimensionFilter)
}

func validateAnalyticsFilterExpressionOrNil(expression *analyticsdata.FilterExpression) error {
	if expression == nil {
		return nil
	}
	return validateAnalyticsFilterExpression(expression)
}

func validateAnalyticsDateRanges(ranges []*analyticsdata.DateRange) error {
	if len(ranges) == 0 {
		return usage("at least one date range is required")
	}
	if len(ranges) > 4 {
		return usage("at most four date ranges are supported")
	}
	for _, dateRange := range ranges {
		if dateRange == nil || strings.TrimSpace(dateRange.StartDate) == "" || strings.TrimSpace(dateRange.EndDate) == "" {
			return usage("date ranges require startDate and endDate")
		}
	}
	return nil
}

func analyticsDimensionNames(dimensions []*analyticsdata.Dimension) []string {
	names := make([]string, 0, len(dimensions))
	for _, dimension := range dimensions {
		if dimension == nil {
			names = append(names, "")
			continue
		}
		names = append(names, dimension.Name)
	}
	return names
}

func analyticsMetricNames(metrics []*analyticsdata.Metric) []string {
	names := make([]string, 0, len(metrics))
	for _, metric := range metrics {
		if metric == nil {
			names = append(names, "")
			continue
		}
		names = append(names, metric.Name)
	}
	return names
}

func (c *AnalyticsBatchCmd) Run(ctx context.Context, flags *RootFlags) error {
	u := ui.FromContext(ctx)
	plan, err := newAnalyticsBatchPlan(c.Property, c.RequestsJSON)
	if err != nil {
		return err
	}
	account, err := requireAccount(flags)
	if err != nil {
		return err
	}
	svc, err := analyticsDataService(ctx, account)
	if err != nil {
		return err
	}
	response, err := svc.Properties.BatchRunReports(plan.Property, plan.Request).Context(ctx).Do()
	if err != nil {
		return err
	}
	rows := int64(0)
	for _, report := range response.Reports {
		if report != nil {
			rows += int64(len(report.Rows))
		}
	}
	if outfmt.IsJSON(ctx) {
		if err := outfmt.WriteJSON(ctx, stdoutWriter(ctx), map[string]any{
			"property": plan.Property,
			"reports":  response.Reports,
		}); err != nil {
			return err
		}
		if rows == 0 {
			return failEmptyExit(c.FailEmpty)
		}
		return nil
	}
	if rows == 0 {
		u.Err().Println("No analytics rows")
		return failEmptyExit(c.FailEmpty)
	}
	for index, report := range response.Reports {
		if report == nil {
			continue
		}
		fmt.Fprintf(stdoutWriter(ctx), "REPORT %d\n", index+1)
		writeAnalyticsRows(ctx, analyticsDimensionNames(plan.Request.Requests[index].Dimensions), analyticsMetricNames(plan.Request.Requests[index].Metrics), report.Rows)
	}
	return nil
}

// AnalyticsBatchPivotCmd runs up to five GA4 pivot reports in one batch.
type AnalyticsBatchPivotCmd struct {
	Property     string `arg:"" name:"property" help:"GA4 property ID or resource"`
	RequestsJSON string `name:"requests-json" aliases:"requests" required:"" help:"JSON array of up to five RunPivotReportRequest objects"`
	FailEmpty    bool   `name:"fail-empty" aliases:"non-empty,require-results" help:"Exit with code 3 if no rows"`
}

type analyticsBatchPivotPlan struct {
	Property string
	Request  *analyticsdata.BatchRunPivotReportsRequest
}

func newAnalyticsBatchPivotPlan(property, requestsJSON string) (analyticsBatchPivotPlan, error) {
	path, err := analyticsReportingProperty(property)
	if err != nil {
		return analyticsBatchPivotPlan{}, err
	}
	var requests []*analyticsdata.RunPivotReportRequest
	if err := decodeAnalyticsReportingJSON(requestsJSON, "requests-json", &requests); err != nil {
		return analyticsBatchPivotPlan{}, err
	}
	if len(requests) == 0 || len(requests) > analyticsReportMaxBatch {
		return analyticsBatchPivotPlan{}, usagef("--requests-json must contain between 1 and %d pivot reports", analyticsReportMaxBatch)
	}
	for _, request := range requests {
		if err := validateAnalyticsPivotReportRequest(request); err != nil {
			return analyticsBatchPivotPlan{}, err
		}
		if request.Property != "" && request.Property != path {
			return analyticsBatchPivotPlan{}, usage("batch pivot property must match the command property")
		}
	}
	return analyticsBatchPivotPlan{Property: path, Request: &analyticsdata.BatchRunPivotReportsRequest{Requests: requests}}, nil
}

func (c *AnalyticsBatchPivotCmd) Run(ctx context.Context, flags *RootFlags) error {
	u := ui.FromContext(ctx)
	plan, err := newAnalyticsBatchPivotPlan(c.Property, c.RequestsJSON)
	if err != nil {
		return err
	}
	account, err := requireAccount(flags)
	if err != nil {
		return err
	}
	svc, err := analyticsDataService(ctx, account)
	if err != nil {
		return err
	}
	response, err := svc.Properties.BatchRunPivotReports(plan.Property, plan.Request).Context(ctx).Do()
	if err != nil {
		return err
	}
	rows := int64(0)
	for _, report := range response.PivotReports {
		if report != nil {
			rows += int64(len(report.Rows))
		}
	}
	if outfmt.IsJSON(ctx) {
		if err := outfmt.WriteJSON(ctx, stdoutWriter(ctx), map[string]any{
			"property": plan.Property,
			"reports":  response.PivotReports,
		}); err != nil {
			return err
		}
		if rows == 0 {
			return failEmptyExit(c.FailEmpty)
		}
		return nil
	}
	if rows == 0 {
		u.Err().Println("No analytics rows")
		return failEmptyExit(c.FailEmpty)
	}
	for index, report := range response.PivotReports {
		if report == nil {
			continue
		}
		request := plan.Request.Requests[index]
		fmt.Fprintf(stdoutWriter(ctx), "REPORT %d\n", index+1)
		writeAnalyticsRows(ctx, analyticsDimensionNames(request.Dimensions), analyticsMetricNames(request.Metrics), report.Rows)
	}
	return nil
}

// AnalyticsCompatibilityCmd checks dimensions and metrics against GA4.
type AnalyticsCompatibilityCmd struct {
	Property            string `arg:"" name:"property" help:"GA4 property ID or resource"`
	Dimensions          string `name:"dimensions" help:"Comma-separated dimensions" default:"date"`
	Metrics             string `name:"metrics" help:"Comma-separated metrics" default:"activeUsers"`
	CompatibilityFilter string `name:"compatibility-filter" help:"COMPATIBLE, INCOMPATIBLE or empty"`
	DimensionFilterJSON string `name:"dimension-filter-json" aliases:"dimension-filter" help:"JSON GA4 FilterExpression"`
	FailEmpty           bool   `name:"fail-empty" aliases:"non-empty,require-results" help:"Exit with code 3 if no rows"`
}

type analyticsCompatibilityPlan struct {
	Property   string
	Dimensions []string
	Metrics    []string
	Request    *analyticsdata.CheckCompatibilityRequest
}

func newAnalyticsCompatibilityPlan(input analyticsReportInput) (analyticsCompatibilityPlan, error) {
	property, err := analyticsReportingProperty(input.Property)
	if err != nil {
		return analyticsCompatibilityPlan{}, err
	}
	dimensions := splitCommaList(input.Dimensions)
	metrics := splitCommaList(input.Metrics)
	if len(dimensions) == 0 && len(metrics) == 0 {
		return analyticsCompatibilityPlan{}, usage("--dimensions or --metrics is required")
	}
	if validationErr := validateAnalyticsDimensionsAndMetrics(dimensions, metrics, false); validationErr != nil {
		return analyticsCompatibilityPlan{}, validationErr
	}
	filter, err := parseAnalyticsFilterExpression(input.DimensionFilterJSON, "dimension-filter-json")
	if err != nil {
		return analyticsCompatibilityPlan{}, err
	}
	request := &analyticsdata.CheckCompatibilityRequest{
		Dimensions: analyticsDimensions(dimensions),
		Metrics:    analyticsMetrics(metrics),
	}
	if filter != nil {
		request.DimensionFilter = filter
	}
	if filter := strings.ToUpper(strings.TrimSpace(input.CompatibilityFilter)); filter != "" {
		if filter != "COMPATIBLE" && filter != "INCOMPATIBLE" {
			return analyticsCompatibilityPlan{}, usage("--compatibility-filter must be COMPATIBLE or INCOMPATIBLE")
		}
		request.CompatibilityFilter = filter
	}
	return analyticsCompatibilityPlan{Property: property, Dimensions: dimensions, Metrics: metrics, Request: request}, nil
}

func (c *AnalyticsCompatibilityCmd) Run(ctx context.Context, flags *RootFlags) error {
	u := ui.FromContext(ctx)
	plan, err := newAnalyticsCompatibilityPlan(analyticsReportInput{
		Property: c.Property, Dimensions: c.Dimensions, Metrics: c.Metrics,
		CompatibilityFilter: c.CompatibilityFilter, DimensionFilterJSON: c.DimensionFilterJSON,
	})
	if err != nil {
		return err
	}
	account, err := requireAccount(flags)
	if err != nil {
		return err
	}
	svc, err := analyticsDataService(ctx, account)
	if err != nil {
		return err
	}
	response, err := svc.Properties.CheckCompatibility(plan.Property, plan.Request).Context(ctx).Do()
	if err != nil {
		return err
	}
	if outfmt.IsJSON(ctx) {
		if err := outfmt.WriteJSON(ctx, stdoutWriter(ctx), map[string]any{
			"property":   plan.Property,
			"dimensions": response.DimensionCompatibilities,
			"metrics":    response.MetricCompatibilities,
			"requested":  map[string]any{"dimensions": plan.Dimensions, "metrics": plan.Metrics},
		}); err != nil {
			return err
		}
		if len(response.DimensionCompatibilities) == 0 && len(response.MetricCompatibilities) == 0 {
			return failEmptyExit(c.FailEmpty)
		}
		return nil
	}
	if len(response.DimensionCompatibilities) == 0 && len(response.MetricCompatibilities) == 0 {
		u.Err().Println("No compatibility rows")
		return failEmptyExit(c.FailEmpty)
	}
	w, flush := tableWriter(ctx)
	defer flush()
	fmt.Fprintln(w, "KIND\tNAME\tCOMPATIBILITY")
	for _, item := range response.DimensionCompatibilities {
		if item == nil {
			continue
		}
		name := ""
		if item.DimensionMetadata != nil {
			name = item.DimensionMetadata.ApiName
		}
		fmt.Fprintf(w, "dimension\t%s\t%s\n", sanitizeTab(name), sanitizeTab(item.Compatibility))
	}
	for _, item := range response.MetricCompatibilities {
		if item == nil {
			continue
		}
		name := ""
		if item.MetricMetadata != nil {
			name = item.MetricMetadata.ApiName
		}
		fmt.Fprintf(w, "metric\t%s\t%s\n", sanitizeTab(name), sanitizeTab(item.Compatibility))
	}
	return nil
}

func writeAnalyticsRows(ctx context.Context, dimensions, metrics []string, rows []*analyticsdata.Row) {
	headers := make([]string, 0, len(dimensions)+len(metrics))
	for _, dimension := range dimensions {
		headers = append(headers, strings.ToUpper(dimension))
	}
	for _, metric := range metrics {
		headers = append(headers, strings.ToUpper(metric))
	}
	w, flush := tableWriter(ctx)
	defer flush()
	fmt.Fprintln(w, strings.Join(headers, "\t"))
	for _, row := range rows {
		values := make([]string, 0, len(dimensions)+len(metrics))
		for index := range dimensions {
			values = append(values, sanitizeTab(analyticsDimensionValue(row, index)))
		}
		for index := range metrics {
			values = append(values, sanitizeTab(analyticsMetricValue(row, index)))
		}
		fmt.Fprintln(w, strings.Join(values, "\t"))
	}
}
