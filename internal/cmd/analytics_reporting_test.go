package cmd

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/openclaw/gogcli/internal/app"
)

func TestNewAnalyticsReportPlanFiltersOrderingAndBounds(t *testing.T) {
	plan, err := newAnalyticsReportPlan(analyticsReportInput{
		Property:            "123",
		From:                "7daysAgo",
		To:                  "today",
		Dimensions:          "date,country",
		Metrics:             "activeUsers,sessions",
		Max:                 50,
		Offset:              2,
		DimensionFilterJSON: `{"filter":{"fieldName":"country","stringFilter":{"value":"US"}}}`,
		MetricFilterJSON:    `{"filter":{"fieldName":"sessions","numericFilter":{"operation":"GREATER_THAN","value":{"int64Value":"10"}}}}`,
		OrderBy:             "-sessions,date",
		KeepEmptyRows:       true,
		CurrencyCode:        "gbp",
	})
	if err != nil {
		t.Fatalf("newAnalyticsReportPlan: %v", err)
	}
	request := plan.Request
	if request.Limit != 50 || request.Offset != 2 || !request.KeepEmptyRows || request.CurrencyCode != "GBP" {
		t.Fatalf("unexpected request bounds: %#v", request)
	}
	if request.DimensionFilter == nil || request.DimensionFilter.Filter == nil || request.DimensionFilter.Filter.FieldName != "country" {
		t.Fatalf("unexpected dimension filter: %#v", request.DimensionFilter)
	}
	if request.MetricFilter == nil || request.MetricFilter.Filter == nil || request.MetricFilter.Filter.FieldName != "sessions" {
		t.Fatalf("unexpected metric filter: %#v", request.MetricFilter)
	}
	if len(request.OrderBys) != 2 {
		t.Fatalf("order bys = %#v", request.OrderBys)
	}
	if request.OrderBys[0].Metric == nil || request.OrderBys[0].Metric.MetricName != "sessions" || !request.OrderBys[0].Desc {
		t.Fatalf("first order by = %#v", request.OrderBys[0])
	}
	if request.OrderBys[1].Dimension == nil || request.OrderBys[1].Dimension.DimensionName != "date" || request.OrderBys[1].Desc {
		t.Fatalf("second order by = %#v", request.OrderBys[1])
	}
}

func TestNewAnalyticsReportPlanAllowsEmptyFilter(t *testing.T) {
	plan, err := newAnalyticsReportPlan(analyticsReportInput{
		Property: "123", Dimensions: "country", Metrics: "sessions", Max: 10,
		DimensionFilterJSON: `{"filter":{"fieldName":"country","emptyFilter":{}}}`,
	})
	if err != nil {
		t.Fatal(err)
	}
	body, err := json.Marshal(plan.Request)
	if err != nil || !bytes.Contains(body, []byte(`"emptyFilter":{}`)) {
		t.Fatalf("empty filter missing in request: %s (%v)", body, err)
	}
}

func TestNewAnalyticsReportPlanAllowsCustomDimensionNames(t *testing.T) {
	plan, err := newAnalyticsReportPlan(analyticsReportInput{
		Property: "123", Dimensions: "date,customEvent:signup_source",
		Metrics: "activeUsers,customEvent:signup_value", Max: 10,
		OrderBy: "-customEvent:signup_value,customEvent:signup_source",
	})
	if err != nil {
		t.Fatalf("newAnalyticsReportPlan: %v", err)
	}
	if len(plan.Dimensions) != 2 || plan.Dimensions[1] != "customEvent:signup_source" {
		t.Fatalf("dimensions = %#v", plan.Dimensions)
	}
	if len(plan.Request.OrderBys) != 2 || plan.Request.OrderBys[0].Metric == nil ||
		plan.Request.OrderBys[0].Metric.MetricName != "customEvent:signup_value" {
		t.Fatalf("order bys = %#v", plan.Request.OrderBys)
	}
}

func TestNewAnalyticsReportPlanReportingValidation(t *testing.T) {
	for _, testCase := range []struct {
		name    string
		input   analyticsReportInput
		wantErr string
	}{
		{
			name: "order by missing field",
			input: analyticsReportInput{
				Property: "123", Dimensions: "date", Metrics: "activeUsers",
				Max: 100, OrderBy: "sessions",
			},
			wantErr: "not a requested dimension or metric",
		},
		{
			name: "bad currency",
			input: analyticsReportInput{
				Property: "123", Metrics: "activeUsers", Max: 100, CurrencyCode: "US",
			},
			wantErr: "--currency-code must be",
		},
		{
			name: "unknown filter field",
			input: analyticsReportInput{
				Property: "123", Metrics: "activeUsers", Max: 100,
				DimensionFilterJSON: `{"filter":{"fieldName":"country","stringFilter":{"value":"US"}},"unknown":true}`,
			},
			wantErr: "invalid --dimension-filter-json JSON",
		},
		{
			name: "filter without type",
			input: analyticsReportInput{
				Property: "123", Metrics: "activeUsers", Max: 100,
				DimensionFilterJSON: `{"filter":{"fieldName":"country"}}`,
			},
			wantErr: "exactly one",
		},
		{
			name: "max over api cap",
			input: analyticsReportInput{
				Property: "123", Metrics: "activeUsers", Max: analyticsReportMaxRows + 1,
			},
			wantErr: "--max must be between",
		},
	} {
		testCase := testCase
		t.Run(testCase.name, func(t *testing.T) {
			_, err := newAnalyticsReportPlan(testCase.input)
			if err == nil || !strings.Contains(err.Error(), testCase.wantErr) {
				t.Fatalf("err = %v, want %q", err, testCase.wantErr)
			}
		})
	}
}

func TestNewAnalyticsPivotPlanAndValidation(t *testing.T) {
	input := analyticsReportInput{
		Property: " 123 ", From: "30daysAgo", To: "today",
		Dimensions: "date,country", Metrics: "activeUsers,sessions",
		DimensionFilterJSON: `{"filter":{"fieldName":"country","stringFilter":{"value":"US"}}}`,
		KeepEmptyRows:       true,
		CurrencyCode:        "usd",
	}
	pivots := `[{"fieldNames":["country"],"limit":"100","offset":"0","orderBys":[{"dimension":{"dimensionName":"country"},"desc":true}]}]`
	plan, err := newAnalyticsPivotPlan(input, pivots)
	if err != nil {
		t.Fatalf("newAnalyticsPivotPlan: %v", err)
	}
	if plan.Property != "properties/123" || plan.Request.CurrencyCode != "USD" || !plan.Request.KeepEmptyRows {
		t.Fatalf("plan = %#v", plan)
	}
	if len(plan.Request.Pivots) != 1 || plan.Request.Pivots[0].Limit != 100 || len(plan.Request.Pivots[0].OrderBys) != 1 {
		t.Fatalf("pivots = %#v", plan.Request.Pivots)
	}

	for _, testCase := range []struct {
		name    string
		input   analyticsReportInput
		pivots  string
		wantErr string
	}{
		{
			name: "bad property", input: analyticsReportInput{Property: "abc", Metrics: "activeUsers", Dimensions: "date"},
			pivots: pivots, wantErr: "positive numeric GA4 property",
		},
		{
			name:   "unsupported pivot field",
			input:  analyticsReportInput{Property: "123", Metrics: "activeUsers", Dimensions: "date"},
			pivots: `[{"fieldNames":["country"],"limit":"10"}]`, wantErr: "not a requested dimension",
		},
		{
			name:   "limit product",
			input:  analyticsReportInput{Property: "123", Metrics: "activeUsers", Dimensions: "date"},
			pivots: `[{"fieldNames":["date"],"limit":"200000"},{"fieldNames":["date"],"limit":"2"}]`, wantErr: "product of pivot limits",
		},
		{
			name:   "empty pivots",
			input:  analyticsReportInput{Property: "123", Metrics: "activeUsers", Dimensions: "date"},
			pivots: `[]`, wantErr: "between 1 and",
		},
	} {
		testCase := testCase
		t.Run(testCase.name, func(t *testing.T) {
			_, err := newAnalyticsPivotPlan(testCase.input, testCase.pivots)
			if err == nil || !strings.Contains(err.Error(), testCase.wantErr) {
				t.Fatalf("err = %v, want %q", err, testCase.wantErr)
			}
		})
	}
}

func TestNewAnalyticsBatchPlanBoundsAndValidation(t *testing.T) {
	requests := `[{"dateRanges":[{"startDate":"7daysAgo","endDate":"today"}],"dimensions":[{"name":"date"}],"metrics":[{"name":"activeUsers"}],"limit":"10"}]`
	plan, err := newAnalyticsBatchPlan("123", requests)
	if err != nil {
		t.Fatalf("newAnalyticsBatchPlan: %v", err)
	}
	if plan.Property != "properties/123" || len(plan.Request.Requests) != 1 || plan.Request.Requests[0].Limit != 10 {
		t.Fatalf("plan = %#v", plan)
	}

	six := "[" + strings.TrimSuffix(strings.Repeat(requests[1:len(requests)-1]+",", 6), ",") + "]"
	for _, testCase := range []struct {
		name     string
		requests string
		wantErr  string
	}{
		{name: "too many", requests: six, wantErr: "between 1 and 5"},
		{name: "no date range", requests: `[{"metrics":[{"name":"activeUsers"}]}]`, wantErr: "date range is required"},
		{name: "bad order by", requests: `[{"dateRanges":[{"startDate":"today","endDate":"today"}],"metrics":[{"name":"activeUsers"}],"orderBys":[{"metric":{"metricName":"sessions"}}]}]`, wantErr: "not requested"},
	} {
		testCase := testCase
		t.Run(testCase.name, func(t *testing.T) {
			_, err := newAnalyticsBatchPlan("123", testCase.requests)
			if err == nil || !strings.Contains(err.Error(), testCase.wantErr) {
				t.Fatalf("err = %v, want %q", err, testCase.wantErr)
			}
		})
	}
}

func TestNewAnalyticsBatchPivotPlan(t *testing.T) {
	requests := `[{"dateRanges":[{"startDate":"7daysAgo","endDate":"today"}],"dimensions":[{"name":"date"}],"metrics":[{"name":"activeUsers"}],"pivots":[{"fieldNames":["date"],"limit":"10"}]}]`
	plan, err := newAnalyticsBatchPivotPlan("123", requests)
	if err != nil {
		t.Fatalf("newAnalyticsBatchPivotPlan: %v", err)
	}
	if plan.Property != "properties/123" || len(plan.Request.Requests) != 1 {
		t.Fatalf("plan = %#v", plan)
	}

	_, err = newAnalyticsBatchPivotPlan("123", `[{"dateRanges":[{"startDate":"today","endDate":"today"}],"metrics":[{"name":"activeUsers"}]}]`)
	if err == nil || !strings.Contains(err.Error(), "between 1 and") {
		t.Fatalf("err = %v, want pivot requirement", err)
	}
}

func TestNewAnalyticsCompatibilityPlan(t *testing.T) {
	plan, err := newAnalyticsCompatibilityPlan(analyticsReportInput{
		Property: "123", Dimensions: "date,country", Metrics: "activeUsers",
		CompatibilityFilter: "compatible",
		DimensionFilterJSON: `{"filter":{"fieldName":"country","stringFilter":{"value":"US"}}}`,
	})
	if err != nil {
		t.Fatalf("newAnalyticsCompatibilityPlan: %v", err)
	}
	if plan.Property != "properties/123" || plan.Request.CompatibilityFilter != "COMPATIBLE" {
		t.Fatalf("plan = %#v", plan)
	}
	if plan.Request.DimensionFilter == nil || len(plan.Request.Dimensions) != 2 || len(plan.Request.Metrics) != 1 {
		t.Fatalf("request = %#v", plan.Request)
	}

	if _, err := newAnalyticsCompatibilityPlan(analyticsReportInput{Property: "123"}); err == nil ||
		!strings.Contains(err.Error(), "--dimensions or --metrics") {
		t.Fatalf("empty request err = %v", err)
	}
}

func TestAnalyticsPivotRunUsesBoundedRequest(t *testing.T) {
	var body map[string]any
	svc := newAnalyticsDataTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1beta/properties/123:runPivotReport" {
			t.Fatalf("unexpected request: %s %s", r.Method, r.URL.Path)
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatalf("decode: %v", err)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"pivotHeaders":[],"dimensionHeaders":[{"name":"date"}],"metricHeaders":[{"name":"activeUsers"}],"rows":[{"dimensionValues":[{"value":"20260101"}],"metricValues":[{"value":"2"}]}]}`))
	}))
	result := runAnalyticsReportingCommand(t, &analyticsReportingTestRoot{}, []string{
		"pivot", "123", "--dimensions", "date", "--metrics", "activeUsers",
		"--pivots-json", `[{"fieldNames":["date"],"limit":"10"}]`,
		"--dimension-filter-json", `{"filter":{"fieldName":"date","stringFilter":{"value":"20260101"}}}`,
		"--keep-empty-rows", "--currency-code", "usd",
	}, app.Services{AnalyticsData: fixedAnalyticsDataTestService(svc)})
	if result.err != nil {
		t.Fatalf("Run: %v", result.err)
	}
	if body["currencyCode"] != "USD" || body["keepEmptyRows"] != true {
		t.Fatalf("unexpected body: %#v", body)
	}
	if !strings.Contains(result.stdout, "20260101") {
		t.Fatalf("stdout = %s", result.stdout)
	}
}

func TestAnalyticsBatchRunUsesBatchEndpoint(t *testing.T) {
	var body map[string]any
	svc := newAnalyticsDataTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1beta/properties/123:batchRunReports" {
			t.Fatalf("unexpected request: %s %s", r.Method, r.URL.Path)
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatalf("decode: %v", err)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"reports":[{"rows":[{"dimensionValues":[{"value":"20260101"}],"metricValues":[{"value":"2"}]}]}]}`))
	}))
	requests := `[{"dateRanges":[{"startDate":"7daysAgo","endDate":"today"}],"dimensions":[{"name":"date"}],"metrics":[{"name":"activeUsers"}]}]`
	result := runAnalyticsReportingCommand(t, &analyticsReportingTestRoot{}, []string{"batch", "123", "--requests-json", requests}, app.Services{AnalyticsData: fixedAnalyticsDataTestService(svc)})
	if result.err != nil {
		t.Fatalf("Run: %v", result.err)
	}
	entries, _ := body["requests"].([]any)
	if len(entries) != 1 {
		t.Fatalf("body = %#v", body)
	}
	if !strings.Contains(result.stdout, `"reports"`) {
		t.Fatalf("stdout = %s", result.stdout)
	}
}

type analyticsReportingTestRoot struct {
	AnalyticsReportingCommands `embed:""`
}

func runAnalyticsReportingCommand(t *testing.T, command any, args []string, services app.Services) executeTestResult {
	t.Helper()
	var stdout, stderr bytes.Buffer
	ctx := newCmdRuntimeJSONOutputContext(t, &stdout, &stderr)
	ctx = withTestRuntime(ctx, func(runtime *app.Runtime) { runtime.Services = services })
	err := runKong(t, command, args, ctx, &RootFlags{Account: "a@b.com"})
	return executeTestResult{stdout: stdout.String(), stderr: stderr.String(), err: err}
}
