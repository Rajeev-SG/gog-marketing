package cmd

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const validAnalyticsFunnelJSON = `{"steps":[{"name":"visit","filterExpression":{"funnelEventFilter":{"eventName":"session_start"}}},{"name":"purchase","filterExpression":{"funnelFieldFilter":{"fieldName":"eventName","stringFilter":{"value":"purchase"}}}}]}`

func TestNewAnalyticsFunnelPlan(t *testing.T) {
	plan, err := newAnalyticsFunnelPlan(analyticsFunnelInput{
		Property: "123", From: "30daysAgo", To: "today",
		FunnelJSON:          validAnalyticsFunnelJSON,
		BreakdownJSON:       `{"breakdownDimension":{"name":"deviceCategory"}}`,
		NextActionJSON:      `{"nextActionDimension":{"name":"eventName"}}`,
		SegmentsJSON:        `[{"name":"buyers","userSegment":{"userInclusionCriteria":{}}}]`,
		DimensionFilterJSON: `{"filter":{"fieldName":"country","stringFilter":{"value":"US"}}}`,
		Visualization:       "TRENDED_FUNNEL",
		Limit:               50,
		ReturnPropertyQuota: true,
	})
	if err != nil {
		t.Fatalf("newAnalyticsFunnelPlan: %v", err)
	}
	request := plan.Request
	if plan.Property != "properties/123" || request.Limit != 50 || !request.ReturnPropertyQuota {
		t.Fatalf("plan = %#v", plan)
	}
	if len(request.Funnel.Steps) != 2 || request.Funnel.Steps[1].Name != "purchase" {
		t.Fatalf("funnel = %#v", request.Funnel)
	}
	if request.FunnelBreakdown == nil || request.FunnelBreakdown.Limit != 5 {
		t.Fatalf("breakdown = %#v", request.FunnelBreakdown)
	}
	if request.FunnelNextAction == nil || request.FunnelNextAction.Limit != 5 {
		t.Fatalf("next action = %#v", request.FunnelNextAction)
	}
	if len(request.Segments) != 1 || request.DimensionFilter == nil || request.FunnelVisualizationType != "TRENDED_FUNNEL" {
		t.Fatalf("request = %#v", request)
	}
}

func TestNewAnalyticsFunnelPlanValidation(t *testing.T) {
	for _, testCase := range []struct {
		name    string
		input   analyticsFunnelInput
		wantErr string
	}{
		{
			name: "bad property", input: analyticsFunnelInput{Property: "abc", FunnelJSON: validAnalyticsFunnelJSON, Limit: 10},
			wantErr: "positive numeric GA4 property",
		},
		{
			name: "limit", input: analyticsFunnelInput{Property: "123", FunnelJSON: validAnalyticsFunnelJSON, Limit: analyticsReportMaxRows + 1},
			wantErr: "--limit must be between",
		},
		{
			name: "empty steps", input: analyticsFunnelInput{Property: "123", FunnelJSON: `{"steps":[]}`, Limit: 10},
			wantErr: "between 1 and 10",
		},
		{
			name: "missing filter", input: analyticsFunnelInput{Property: "123", FunnelJSON: `{"steps":[{"name":"visit"}]}`, Limit: 10},
			wantErr: "filterExpression is required",
		},
		{
			name: "bad duration", input: analyticsFunnelInput{Property: "123", FunnelJSON: `{"steps":[{"name":"visit","withinDurationFromPriorStep":"5","filterExpression":{"funnelEventFilter":{"eventName":"session_start"}}}]}`, Limit: 10},
			wantErr: "duration",
		},
		{
			name: "two filter types", input: analyticsFunnelInput{Property: "123", FunnelJSON: `{"steps":[{"filterExpression":{"funnelEventFilter":{"eventName":"session_start"},"andGroup":{"expressions":[{"funnelEventFilter":{"eventName":"purchase"}}]}}}]}`, Limit: 10},
			wantErr: "exactly one",
		},
		{
			name: "unknown json field", input: analyticsFunnelInput{Property: "123", FunnelJSON: `{"steps":[{"filterExpression":{"funnelEventFilter":{"eventName":"session_start"}}}],"unknown":true}`, Limit: 10},
			wantErr: "invalid --funnel-json JSON",
		},
		{
			name: "breakdown limit", input: analyticsFunnelInput{Property: "123", FunnelJSON: validAnalyticsFunnelJSON, BreakdownJSON: `{"breakdownDimension":{"name":"deviceCategory"},"limit":"16"}`, Limit: 10},
			wantErr: "breakdown limit must be between",
		},
		{
			name: "segment scope", input: analyticsFunnelInput{Property: "123", FunnelJSON: validAnalyticsFunnelJSON, SegmentsJSON: `[{"name":"empty"}]`, Limit: 10},
			wantErr: "exactly one",
		},
	} {
		testCase := testCase
		t.Run(testCase.name, func(t *testing.T) {
			_, err := newAnalyticsFunnelPlan(testCase.input)
			if err == nil || !strings.Contains(err.Error(), testCase.wantErr) {
				t.Fatalf("err = %v, want %q", err, testCase.wantErr)
			}
		})
	}
}

func TestRunAnalyticsFunnelReport(t *testing.T) {
	var body map[string]any
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1alpha/properties/123:runFunnelReport" {
			t.Fatalf("unexpected request: %s %s", r.Method, r.URL.Path)
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatalf("decode: %v", err)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"funnelTable":{"dimensionHeaders":[{"name":"funnelStepName"}],"metricHeaders":[{"name":"activeUsers"}],"rows":[{"dimensionValues":[{"value":"1. visit"}],"metricValues":[{"value":"4"}]}]},"kind":"analyticsData#runFunnelReport"}`))
	}))
	defer server.Close()

	plan, err := newAnalyticsFunnelPlan(analyticsFunnelInput{
		Property: "123", From: "7daysAgo", To: "today",
		FunnelJSON: validAnalyticsFunnelJSON, Limit: 100,
	})
	if err != nil {
		t.Fatalf("newAnalyticsFunnelPlan: %v", err)
	}
	response, err := runAnalyticsFunnelReport(t.Context(), server.Client(), server.URL, plan.Property, plan.Request)
	if err != nil {
		t.Fatalf("runAnalyticsFunnelReport: %v", err)
	}
	if response.Kind != "analyticsData#runFunnelReport" || response.FunnelTable == nil || len(response.FunnelTable.Rows) != 1 {
		t.Fatalf("response = %#v", response)
	}
	dates, _ := body["dateRanges"].([]any)
	if len(dates) != 1 {
		t.Fatalf("body = %#v", body)
	}
	funnel, _ := body["funnel"].(map[string]any)
	if len(funnel["steps"].([]any)) != 2 {
		t.Fatalf("funnel body = %#v", funnel)
	}
}

func TestRunAnalyticsFunnelReportKeepsAPIError(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"error":{"code":400,"message":"bad funnel","status":"INVALID_ARGUMENT"}}`))
	}))
	defer server.Close()

	_, err := runAnalyticsFunnelReport(t.Context(), server.Client(), server.URL, "properties/123", &analyticsFunnelReportRequest{})
	if err == nil || !strings.Contains(err.Error(), "bad funnel") {
		t.Fatalf("err = %v", err)
	}
}
