package cmd

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"

	analyticsdata "google.golang.org/api/analyticsdata/v1beta"
	apierror "google.golang.org/api/googleapi"

	"github.com/openclaw/gogcli/internal/googleapi"
	"github.com/openclaw/gogcli/internal/googleauth"
	"github.com/openclaw/gogcli/internal/outfmt"
	"github.com/openclaw/gogcli/internal/ui"
)

// Funnel reporting is alpha-only and is not part of the generated Analytics
// Data v1beta client, so this file keeps its REST payload isolated.
const (
	analyticsFunnelDefaultLimit = 10000
	analyticsFunnelMaxBytes     = 4 << 20
	analyticsFunnelEndpoint     = "https://analyticsdata.googleapis.com"
)

var analyticsFunnelDuration = regexp.MustCompile(`^[0-9]+(\.[0-9]{1,9})?s$`)

func analyticsFunnelHTTPClient(ctx context.Context, account string) (*http.Client, error) {
	return googleapi.NewHTTPClient(ctx, googleauth.ServiceAnalytics, account)
}

type analyticsFunnelReportRequest struct {
	DateRanges              []*analyticsdata.DateRange      `json:"dateRanges,omitempty"`
	Funnel                  *analyticsFunnel                `json:"funnel,omitempty"`
	FunnelBreakdown         *analyticsFunnelBreakdown       `json:"funnelBreakdown,omitempty"`
	FunnelNextAction        *analyticsFunnelNextAction      `json:"funnelNextAction,omitempty"`
	FunnelVisualizationType string                          `json:"funnelVisualizationType,omitempty"`
	Segments                []json.RawMessage               `json:"segments,omitempty"`
	Limit                   int64                           `json:"limit,omitempty,string"`
	DimensionFilter         *analyticsdata.FilterExpression `json:"dimensionFilter,omitempty"`
	ReturnPropertyQuota     bool                            `json:"returnPropertyQuota,omitempty"`
}

type analyticsFunnel struct {
	IsOpenFunnel bool                   `json:"isOpenFunnel,omitempty"`
	Steps        []*analyticsFunnelStep `json:"steps,omitempty"`
}

type analyticsFunnelStep struct {
	Name                        string                           `json:"name,omitempty"`
	IsDirectlyFollowedBy        bool                             `json:"isDirectlyFollowedBy,omitempty"`
	FilterExpression            *analyticsFunnelFilterExpression `json:"filterExpression,omitempty"`
	WithinDurationFromPriorStep string                           `json:"withinDurationFromPriorStep,omitempty"`
}

type analyticsFunnelFilterExpression struct {
	AndGroup          *analyticsFunnelFilterExpressionList `json:"andGroup,omitempty"`
	OrGroup           *analyticsFunnelFilterExpressionList `json:"orGroup,omitempty"`
	NotExpression     *analyticsFunnelFilterExpression     `json:"notExpression,omitempty"`
	FunnelFieldFilter *analyticsFunnelFieldFilter          `json:"funnelFieldFilter,omitempty"`
	FunnelEventFilter *analyticsFunnelEventFilter          `json:"funnelEventFilter,omitempty"`
}

type analyticsFunnelFilterExpressionList struct {
	Expressions []*analyticsFunnelFilterExpression `json:"expressions,omitempty"`
}

type analyticsFunnelFieldFilter struct {
	FieldName     string                       `json:"fieldName,omitempty"`
	StringFilter  *analyticsdata.StringFilter  `json:"stringFilter,omitempty"`
	InListFilter  *analyticsdata.InListFilter  `json:"inListFilter,omitempty"`
	NumericFilter *analyticsdata.NumericFilter `json:"numericFilter,omitempty"`
	BetweenFilter *analyticsdata.BetweenFilter `json:"betweenFilter,omitempty"`
}

type analyticsFunnelEventFilter struct {
	EventName                       string                                    `json:"eventName,omitempty"`
	FunnelParameterFilterExpression *analyticsFunnelParameterFilterExpression `json:"funnelParameterFilterExpression,omitempty"`
}

type analyticsFunnelParameterFilterExpression struct {
	AndGroup              *analyticsFunnelParameterFilterExpressionList `json:"andGroup,omitempty"`
	OrGroup               *analyticsFunnelParameterFilterExpressionList `json:"orGroup,omitempty"`
	NotExpression         *analyticsFunnelParameterFilterExpression     `json:"notExpression,omitempty"`
	FunnelParameterFilter *analyticsFunnelParameterFilter               `json:"funnelParameterFilter,omitempty"`
}

type analyticsFunnelParameterFilterExpressionList struct {
	Expressions []*analyticsFunnelParameterFilterExpression `json:"expressions,omitempty"`
}

type analyticsFunnelParameterFilter struct {
	EventParameterName string                       `json:"eventParameterName,omitempty"`
	ItemParameterName  string                       `json:"itemParameterName,omitempty"`
	StringFilter       *analyticsdata.StringFilter  `json:"stringFilter,omitempty"`
	InListFilter       *analyticsdata.InListFilter  `json:"inListFilter,omitempty"`
	NumericFilter      *analyticsdata.NumericFilter `json:"numericFilter,omitempty"`
	BetweenFilter      *analyticsdata.BetweenFilter `json:"betweenFilter,omitempty"`
}

type analyticsFunnelBreakdown struct {
	BreakdownDimension *analyticsdata.Dimension `json:"breakdownDimension,omitempty"`
	Limit              int64                    `json:"limit,omitempty,string"`
}

type analyticsFunnelNextAction struct {
	NextActionDimension *analyticsdata.Dimension `json:"nextActionDimension,omitempty"`
	Limit               int64                    `json:"limit,omitempty,string"`
}

type analyticsFunnelResponse struct {
	FunnelTable         *analyticsFunnelSubReport    `json:"funnelTable,omitempty"`
	FunnelVisualization *analyticsFunnelSubReport    `json:"funnelVisualization,omitempty"`
	PropertyQuota       *analyticsdata.PropertyQuota `json:"propertyQuota,omitempty"`
	Kind                string                       `json:"kind,omitempty"`
}

type analyticsFunnelSubReport struct {
	DimensionHeaders []*analyticsdata.DimensionHeader `json:"dimensionHeaders,omitempty"`
	MetricHeaders    []*analyticsdata.MetricHeader    `json:"metricHeaders,omitempty"`
	Rows             []*analyticsdata.Row             `json:"rows,omitempty"`
	Metadata         *analyticsFunnelMetadata         `json:"metadata,omitempty"`
}

type analyticsFunnelMetadata struct {
	SamplingMetadatas []*analyticsdata.SamplingMetadata `json:"samplingMetadatas,omitempty"`
	CurrencyCode      string                            `json:"currencyCode,omitempty"`
	TimeZone          string                            `json:"timeZone,omitempty"`
}

type analyticsFunnelPlan struct {
	Property string
	Request  *analyticsFunnelReportRequest
}

// AnalyticsFunnelCmd runs a GA4 alpha funnel report.
type AnalyticsFunnelCmd struct {
	Property            string `arg:"" name:"property" help:"GA4 property ID or resource"`
	From                string `name:"from" help:"Start date" default:"7daysAgo"`
	To                  string `name:"to" help:"End date" default:"today"`
	FunnelJSON          string `name:"funnel-json" aliases:"funnel" required:"" help:"JSON GA4 Funnel object with steps"`
	BreakdownJSON       string `name:"breakdown-json" aliases:"breakdown" help:"JSON GA4 FunnelBreakdown object"`
	NextActionJSON      string `name:"next-action-json" aliases:"next-action" help:"JSON GA4 FunnelNextAction object"`
	SegmentsJSON        string `name:"segments-json" aliases:"segments" help:"JSON array of up to four GA4 Segment objects"`
	DimensionFilterJSON string `name:"dimension-filter-json" aliases:"dimension-filter" help:"JSON GA4 FilterExpression"`
	Visualization       string `name:"visualization" help:"STANDARD_FUNNEL or TRENDED_FUNNEL"`
	Limit               int64  `name:"limit" aliases:"max" help:"Max rows to return (1-250000)" default:"10000"`
	ReturnPropertyQuota bool   `name:"return-property-quota" help:"Include this property's quota state"`
	FailEmpty           bool   `name:"fail-empty" aliases:"non-empty,require-results" help:"Exit with code 3 if no rows"`
}

func newAnalyticsFunnelPlan(input analyticsFunnelInput) (analyticsFunnelPlan, error) {
	property, propertyErr := analyticsReportingProperty(input.Property)
	if propertyErr != nil {
		return analyticsFunnelPlan{}, propertyErr
	}
	from := strings.TrimSpace(input.From)
	to := strings.TrimSpace(input.To)
	if from == "" {
		from = "7daysAgo"
	}
	if to == "" {
		to = "today"
	}
	if input.Limit <= 0 || input.Limit > analyticsReportMaxRows {
		return analyticsFunnelPlan{}, usagef("--limit must be between 1 and %d", analyticsReportMaxRows)
	}
	var funnel *analyticsFunnel
	if validationErr := decodeAnalyticsReportingJSON(input.FunnelJSON, "funnel-json", &funnel); validationErr != nil {
		return analyticsFunnelPlan{}, validationErr
	}
	if funnel == nil {
		return analyticsFunnelPlan{}, usage("--funnel-json is required")
	}
	if validationErr := validateAnalyticsFunnel(funnel); validationErr != nil {
		return analyticsFunnelPlan{}, validationErr
	}
	request := &analyticsFunnelReportRequest{
		DateRanges:          []*analyticsdata.DateRange{{StartDate: from, EndDate: to}},
		Funnel:              funnel,
		Limit:               input.Limit,
		ReturnPropertyQuota: input.ReturnPropertyQuota,
	}
	if input.Visualization != "" {
		switch input.Visualization {
		case "STANDARD_FUNNEL", "TRENDED_FUNNEL":
			request.FunnelVisualizationType = input.Visualization
		default:
			return analyticsFunnelPlan{}, usage("--visualization must be STANDARD_FUNNEL or TRENDED_FUNNEL")
		}
	}
	if strings.TrimSpace(input.BreakdownJSON) != "" {
		var breakdown analyticsFunnelBreakdown
		if validationErr := decodeAnalyticsReportingJSON(input.BreakdownJSON, "breakdown-json", &breakdown); validationErr != nil {
			return analyticsFunnelPlan{}, validationErr
		}
		if breakdown.BreakdownDimension == nil || !analyticsReportingFieldName.MatchString(breakdown.BreakdownDimension.Name) {
			return analyticsFunnelPlan{}, usage("--breakdown-json requires a valid breakdownDimension name")
		}
		if breakdown.Limit == 0 {
			breakdown.Limit = 5
		}
		if breakdown.Limit < 1 || breakdown.Limit > 15 {
			return analyticsFunnelPlan{}, usage("breakdown limit must be between 1 and 15")
		}
		request.FunnelBreakdown = &breakdown
	}
	if strings.TrimSpace(input.NextActionJSON) != "" {
		var nextAction analyticsFunnelNextAction
		if err := decodeAnalyticsReportingJSON(input.NextActionJSON, "next-action-json", &nextAction); err != nil {
			return analyticsFunnelPlan{}, err
		}
		if nextAction.NextActionDimension == nil || !analyticsReportingFieldName.MatchString(nextAction.NextActionDimension.Name) {
			return analyticsFunnelPlan{}, usage("--next-action-json requires a valid nextActionDimension name")
		}
		if nextAction.Limit == 0 {
			nextAction.Limit = 5
		}
		if nextAction.Limit < 1 || nextAction.Limit > 5 {
			return analyticsFunnelPlan{}, usage("next action limit must be between 1 and 5")
		}
		request.FunnelNextAction = &nextAction
	}
	if strings.TrimSpace(input.SegmentsJSON) != "" {
		var segments []json.RawMessage
		if err := decodeAnalyticsReportingJSON(input.SegmentsJSON, "segments-json", &segments); err != nil {
			return analyticsFunnelPlan{}, err
		}
		if len(segments) == 0 || len(segments) > 4 {
			return analyticsFunnelPlan{}, usage("--segments-json must contain between 1 and 4 segments")
		}
		for _, segment := range segments {
			if err := validateAnalyticsFunnelSegment(segment); err != nil {
				return analyticsFunnelPlan{}, err
			}
		}
		request.Segments = segments
	}
	filter, err := parseAnalyticsFilterExpression(input.DimensionFilterJSON, "dimension-filter-json")
	if err != nil {
		return analyticsFunnelPlan{}, err
	}
	if filter != nil {
		request.DimensionFilter = filter
	}
	return analyticsFunnelPlan{Property: property, Request: request}, nil
}

type analyticsFunnelInput struct {
	Property            string
	From                string
	To                  string
	FunnelJSON          string
	BreakdownJSON       string
	NextActionJSON      string
	SegmentsJSON        string
	DimensionFilterJSON string
	Visualization       string
	Limit               int64
	ReturnPropertyQuota bool
}

func validateAnalyticsFunnel(funnel *analyticsFunnel) error {
	if len(funnel.Steps) == 0 || len(funnel.Steps) > 10 {
		return usage("funnel steps must contain between 1 and 10 steps")
	}
	for _, step := range funnel.Steps {
		if step == nil {
			return usage("empty funnel step")
		}
		if len(step.Name) > 256 {
			return usage("funnel step name is too long")
		}
		if step.FilterExpression == nil {
			return usage("funnel step filterExpression is required")
		}
		if step.WithinDurationFromPriorStep != "" && !analyticsFunnelDuration.MatchString(step.WithinDurationFromPriorStep) {
			return usage("funnel step withinDurationFromPriorStep must be a duration like 3.5s")
		}
		if err := validateAnalyticsFunnelFilterExpression(step.FilterExpression); err != nil {
			return err
		}
	}
	return nil
}

func validateAnalyticsFunnelFilterExpression(expression *analyticsFunnelFilterExpression) error {
	if expression == nil {
		return usage("empty funnel filter expression")
	}
	nodes := 0
	var walk func(*analyticsFunnelFilterExpression, int) error
	walk = func(current *analyticsFunnelFilterExpression, depth int) error {
		if current == nil {
			return usage("empty funnel filter expression")
		}
		nodes++
		if nodes > analyticsReportMaxFilterNode {
			return usagef("funnel filter expression has more than %d nodes", analyticsReportMaxFilterNode)
		}
		if depth > analyticsReportMaxFilterDeep {
			return usagef("funnel filter expression is deeper than %d levels", analyticsReportMaxFilterDeep)
		}
		set := 0
		if current.AndGroup != nil {
			set++
			if err := walkAnalyticsFunnelFilterList(current.AndGroup.Expressions, depth, walk); err != nil {
				return err
			}
		}
		if current.OrGroup != nil {
			set++
			if err := walkAnalyticsFunnelFilterList(current.OrGroup.Expressions, depth, walk); err != nil {
				return err
			}
		}
		if current.NotExpression != nil {
			set++
			if err := walk(current.NotExpression, depth+1); err != nil {
				return err
			}
		}
		if current.FunnelFieldFilter != nil {
			set++
			if err := validateAnalyticsFunnelFieldFilter(current.FunnelFieldFilter); err != nil {
				return err
			}
		}
		if current.FunnelEventFilter != nil {
			set++
			if err := validateAnalyticsFunnelEventFilter(current.FunnelEventFilter); err != nil {
				return err
			}
		}
		if set != 1 {
			return usage("funnel filter expression must set exactly one filter type")
		}
		return nil
	}
	return walk(expression, 1)
}

func walkAnalyticsFunnelFilterList(
	expressions []*analyticsFunnelFilterExpression,
	depth int,
	walk func(*analyticsFunnelFilterExpression, int) error,
) error {
	if len(expressions) == 0 {
		return usage("funnel filter group must contain at least one expression")
	}
	if len(expressions) > analyticsReportMaxFilterNode {
		return usagef("funnel filter group has more than %d expressions", analyticsReportMaxFilterNode)
	}
	for _, expression := range expressions {
		if err := walk(expression, depth+1); err != nil {
			return err
		}
	}
	return nil
}

func validateAnalyticsFunnelFieldFilter(filter *analyticsFunnelFieldFilter) error {
	if filter == nil || !analyticsReportingFieldName.MatchString(filter.FieldName) {
		return usage("funnel field filter requires a valid fieldName")
	}
	set := 0
	if filter.StringFilter != nil {
		set++
		if strings.TrimSpace(filter.StringFilter.Value) == "" {
			return usage("funnel string filter value is required")
		}
	}
	if filter.InListFilter != nil {
		set++
		if len(filter.InListFilter.Values) == 0 || len(filter.InListFilter.Values) > 100 {
			return usage("funnel inList filter must contain between 1 and 100 values")
		}
	}
	if filter.NumericFilter != nil {
		set++
		if filter.NumericFilter.Value == nil || strings.TrimSpace(filter.NumericFilter.Operation) == "" {
			return usage("funnel numeric filter operation and value are required")
		}
	}
	if filter.BetweenFilter != nil {
		set++
		if filter.BetweenFilter.FromValue == nil || filter.BetweenFilter.ToValue == nil {
			return usage("funnel between filter from and to values are required")
		}
	}
	if set != 1 {
		return usage("funnel field filter must set exactly one filter")
	}
	return nil
}

func validateAnalyticsFunnelEventFilter(filter *analyticsFunnelEventFilter) error {
	if filter == nil || strings.TrimSpace(filter.EventName) == "" {
		return usage("funnel event filter eventName is required")
	}
	if len(filter.EventName) > 100 {
		return usage("funnel event filter eventName is too long")
	}
	if filter.FunnelParameterFilterExpression == nil {
		return nil
	}
	return validateAnalyticsFunnelParameterFilterExpression(filter.FunnelParameterFilterExpression, 1)
}

func validateAnalyticsFunnelParameterFilterExpression(expression *analyticsFunnelParameterFilterExpression, depth int) error {
	if expression == nil {
		return usage("empty funnel parameter filter expression")
	}
	if depth > analyticsReportMaxFilterDeep {
		return usagef("funnel parameter filter is deeper than %d levels", analyticsReportMaxFilterDeep)
	}
	set := 0
	if expression.AndGroup != nil {
		set++
		if len(expression.AndGroup.Expressions) == 0 || len(expression.AndGroup.Expressions) > analyticsReportMaxFilterNode {
			return usage("funnel parameter filter group must contain between 1 and 50 expressions")
		}
		for _, child := range expression.AndGroup.Expressions {
			if err := validateAnalyticsFunnelParameterFilterExpression(child, depth+1); err != nil {
				return err
			}
		}
	}
	if expression.OrGroup != nil {
		set++
		if len(expression.OrGroup.Expressions) == 0 || len(expression.OrGroup.Expressions) > analyticsReportMaxFilterNode {
			return usage("funnel parameter filter group must contain between 1 and 50 expressions")
		}
		for _, child := range expression.OrGroup.Expressions {
			if err := validateAnalyticsFunnelParameterFilterExpression(child, depth+1); err != nil {
				return err
			}
		}
	}
	if expression.NotExpression != nil {
		set++
		if err := validateAnalyticsFunnelParameterFilterExpression(expression.NotExpression, depth+1); err != nil {
			return err
		}
	}
	if expression.FunnelParameterFilter != nil {
		set++
		if err := validateAnalyticsFunnelParameterFilter(expression.FunnelParameterFilter); err != nil {
			return err
		}
	}
	if set != 1 {
		return usage("funnel parameter filter expression must set exactly one filter type")
	}
	return nil
}

func validateAnalyticsFunnelParameterFilter(filter *analyticsFunnelParameterFilter) error {
	if filter == nil {
		return usage("empty funnel parameter filter")
	}
	names := 0
	if filter.EventParameterName != "" {
		names++
	}
	if filter.ItemParameterName != "" {
		names++
	}
	if names != 1 {
		return usage("funnel parameter filter requires exactly one parameter name")
	}
	set := 0
	if filter.StringFilter != nil {
		set++
		if strings.TrimSpace(filter.StringFilter.Value) == "" {
			return usage("funnel parameter string filter value is required")
		}
	}
	if filter.InListFilter != nil {
		set++
		if len(filter.InListFilter.Values) == 0 || len(filter.InListFilter.Values) > 100 {
			return usage("funnel parameter inList filter must contain between 1 and 100 values")
		}
	}
	if filter.NumericFilter != nil {
		set++
		if filter.NumericFilter.Value == nil || strings.TrimSpace(filter.NumericFilter.Operation) == "" {
			return usage("funnel parameter numeric filter operation and value are required")
		}
	}
	if filter.BetweenFilter != nil {
		set++
		if filter.BetweenFilter.FromValue == nil || filter.BetweenFilter.ToValue == nil {
			return usage("funnel parameter between filter from and to values are required")
		}
	}
	if set != 1 {
		return usage("funnel parameter filter must set exactly one filter")
	}
	return nil
}

func validateAnalyticsFunnelSegment(raw json.RawMessage) error {
	var segment struct {
		Name           string          `json:"name"`
		UserSegment    json.RawMessage `json:"userSegment"`
		SessionSegment json.RawMessage `json:"sessionSegment"`
		EventSegment   json.RawMessage `json:"eventSegment"`
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&segment); err != nil {
		return usagef("invalid funnel segment: %v", err)
	}
	if len(segment.Name) > 256 {
		return usage("funnel segment name is too long")
	}
	set := 0
	for _, value := range []json.RawMessage{segment.UserSegment, segment.SessionSegment, segment.EventSegment} {
		if len(value) != 0 && string(value) != "null" {
			set++
			if !bytes.HasPrefix(bytes.TrimSpace(value), []byte("{")) {
				return usage("funnel segment scope must be a JSON object")
			}
		}
	}
	if set != 1 {
		return usage("funnel segment must set exactly one of userSegment, sessionSegment or eventSegment")
	}
	return nil
}

func (c *AnalyticsFunnelCmd) Run(ctx context.Context, flags *RootFlags) error {
	u := ui.FromContext(ctx)
	plan, err := newAnalyticsFunnelPlan(analyticsFunnelInput{
		Property: c.Property, From: c.From, To: c.To,
		FunnelJSON: c.FunnelJSON, BreakdownJSON: c.BreakdownJSON, NextActionJSON: c.NextActionJSON,
		SegmentsJSON: c.SegmentsJSON, DimensionFilterJSON: c.DimensionFilterJSON,
		Visualization: c.Visualization, Limit: c.Limit, ReturnPropertyQuota: c.ReturnPropertyQuota,
	})
	if err != nil {
		return err
	}
	account, err := requireAccount(flags)
	if err != nil {
		return err
	}
	client, err := analyticsFunnelHTTPClient(ctx, account)
	if err != nil {
		return err
	}
	response, err := runAnalyticsFunnelReport(ctx, client, analyticsFunnelEndpoint, plan.Property, plan.Request)
	if err != nil {
		return err
	}
	rows := analyticsFunnelRowCount(response)
	if outfmt.IsJSON(ctx) {
		if err := outfmt.WriteJSON(ctx, stdoutWriter(ctx), map[string]any{
			"property":            plan.Property,
			"funnelTable":         response.FunnelTable,
			"funnelVisualization": response.FunnelVisualization,
			"propertyQuota":       response.PropertyQuota,
			"kind":                response.Kind,
		}); err != nil {
			return err
		}
		if rows == 0 {
			return failEmptyExit(c.FailEmpty)
		}
		return nil
	}
	if rows == 0 {
		u.Err().Println("No funnel rows")
		return failEmptyExit(c.FailEmpty)
	}
	if response.FunnelTable != nil {
		fmt.Fprintln(stdoutWriter(ctx), "FUNNEL TABLE")
		writeAnalyticsFunnelSubReport(ctx, response.FunnelTable)
	}
	if response.FunnelVisualization != nil && len(response.FunnelVisualization.Rows) > 0 {
		fmt.Fprintln(stdoutWriter(ctx), "FUNNEL VISUALIZATION")
		writeAnalyticsFunnelSubReport(ctx, response.FunnelVisualization)
	}
	return nil
}

func analyticsFunnelRowCount(response *analyticsFunnelResponse) int {
	if response == nil {
		return 0
	}
	count := 0
	if response.FunnelTable != nil {
		count += len(response.FunnelTable.Rows)
	}
	if response.FunnelVisualization != nil {
		count += len(response.FunnelVisualization.Rows)
	}
	return count
}

func writeAnalyticsFunnelSubReport(ctx context.Context, report *analyticsFunnelSubReport) {
	if report == nil {
		return
	}
	headers := make([]string, 0, len(report.DimensionHeaders)+len(report.MetricHeaders))
	for _, header := range report.DimensionHeaders {
		if header == nil {
			continue
		}
		headers = append(headers, strings.ToUpper(header.Name))
	}
	for _, header := range report.MetricHeaders {
		if header == nil {
			continue
		}
		headers = append(headers, strings.ToUpper(header.Name))
	}
	w, flush := tableWriter(ctx)
	defer flush()
	fmt.Fprintln(w, strings.Join(headers, "\t"))
	for _, row := range report.Rows {
		values := make([]string, 0, len(headers))
		if row != nil {
			for _, value := range row.DimensionValues {
				if value == nil {
					values = append(values, "")
					continue
				}
				values = append(values, sanitizeTab(value.Value))
			}
			for _, value := range row.MetricValues {
				if value == nil {
					values = append(values, "")
					continue
				}
				values = append(values, sanitizeTab(value.Value))
			}
		}
		fmt.Fprintln(w, strings.Join(values, "\t"))
	}
}

func runAnalyticsFunnelReport(
	ctx context.Context,
	client *http.Client,
	endpoint string,
	property string,
	request *analyticsFunnelReportRequest,
) (*analyticsFunnelResponse, error) {
	body, err := json.Marshal(request)
	if err != nil {
		return nil, fmt.Errorf("analytics funnel request: %w", err)
	}
	endpoint = strings.TrimRight(strings.TrimSpace(endpoint), "/")
	if endpoint == "" {
		endpoint = analyticsFunnelEndpoint
	}
	url := endpoint + "/v1alpha/" + property + ":runFunnelReport"
	httpRequest, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("analytics funnel request: %w", err)
	}
	httpRequest.Header.Set("Content-Type", "application/json")
	httpRequest.Header.Set("Accept", "application/json")
	response, err := client.Do(httpRequest)
	if err != nil {
		return nil, fmt.Errorf("analytics funnel request: %w", err)
	}
	defer func() { _ = response.Body.Close() }()
	payload, err := io.ReadAll(io.LimitReader(response.Body, analyticsFunnelMaxBytes))
	if err != nil {
		return nil, fmt.Errorf("analytics funnel response: %w", err)
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		var envelope struct {
			Error struct {
				Code    int    `json:"code"`
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(payload, &envelope) == nil && envelope.Error.Message != "" {
			return nil, &apierror.Error{Code: envelope.Error.Code, Message: envelope.Error.Message, Body: string(payload)}
		}
		return nil, fmt.Errorf("analytics funnel response: %s", response.Status)
	}
	var parsed analyticsFunnelResponse
	if err := json.Unmarshal(payload, &parsed); err != nil {
		return nil, fmt.Errorf("analytics funnel response: %w", err)
	}
	return &parsed, nil
}
