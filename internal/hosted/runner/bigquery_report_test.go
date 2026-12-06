package runner

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/openclaw/gogcli/internal/bigqueryreport"
	"github.com/openclaw/gogcli/internal/googleapi"
)

const bigQueryReportFixtureRows = `{"jobReference":{"projectId":"customer-proj","jobId":"job_fixture"},"jobComplete":true,` +
	`"totalRows":"1","totalBytesProcessed":"2048","totalBytesBilled":"2048","cacheHit":false,` +
	`"schema":{"fields":[` +
	`{"name":"customer_id","type":"STRING"},{"name":"campaign_id","type":"INTEGER"},{"name":"campaign_name","type":"STRING"},` +
	`{"name":"campaign_status_latest_snapshot","type":"STRING"},{"name":"report_date","type":"DATE"},` +
	`{"name":"cost_micros","type":"INTEGER"},{"name":"cost","type":"FLOAT"},{"name":"currency_code","type":"STRING"},` +
	`{"name":"conversions","type":"FLOAT"},{"name":"conversions_value","type":"FLOAT"},{"name":"clicks","type":"INTEGER"},` +
	`{"name":"impressions","type":"INTEGER"},{"name":"latest_partition_time","type":"TIMESTAMP"},{"name":"latest_report_date","type":"DATE"}]},` +
	`"rows":[{"f":[{"v":"0000000000"},{"v":"111"},{"v":"Brand renamed"},{"v":"ENABLED"},{"v":"2026-12-01"},` +
	`{"v":"750000"},{"v":"0.75"},{"v":"GBP"},{"v":"1"},{"v":"15"},{"v":"7"},{"v":"70"},` +
	`{"v":"1796256000000000"},{"v":"2026-12-01"}]}]}`

func bigQueryReportHarness(t *testing.T, handler func(*http.Request) (*http.Response, error), calls *atomic.Int64) *testHarness {
	t.Helper()

	return newHarness(t, func(engine *Engine, _ *recordedDiscoverer) {
		engine.NativeServices.BigQuery = func(ctx context.Context, _ string, project string) (googleapi.BigQueryClient, error) {
			transport := nativeFixtureTransport(func(r *http.Request) (*http.Response, error) {
				calls.Add(1)

				return handler(r)
			})

			return googleapi.NewBigQueryWithHTTPClient(ctx, project, &http.Client{Transport: googleapi.GuardedTransport(ctx, transport)})
		}
	})
}

// bigQueryReportCall signs one invocation. An empty grantProject defaults to the
// requested project, which is what a normal owner-granted call looks like.
func bigQueryReportCall(t *testing.T, harness *testHarness, args map[string]any, grantProject string) capturedResponse {
	t.Helper()

	project, _ := args["project"].(string)
	if project == "" {
		project = "customer-proj"
		args["project"] = project
	}

	if grantProject == "" {
		grantProject = project
	}

	body := nativeToolBody(t, func(req *Request) {
		req.Tool = &ToolInvocation{
			Name: "bigquery_saved_report", Arguments: args,
			Authorization: ToolAuthorization{
				Service: "bigquery", AllowedTools: []string{"bigquery_saved_report"},
				Scopes:        []string{"https://www.googleapis.com/auth/bigquery"},
				AllowBillable: true,
				Resource:      &ResourceGrantInput{Service: "bigquery", ResourceType: "project", ResourceID: grantProject, Enabled: true},
			},
		}
	})

	return postExecute(t, harness.server, signInvocation(t, body, func(claims map[string]any) { claims["operation"] = OperationToolCall }), body)
}

func TestBigQuerySavedReportRunsFixedSQLWithDryRunAndCap(t *testing.T) {
	var calls atomic.Int64
	bodies := make([]map[string]any, 0, 2)

	harness := bigQueryReportHarness(t, func(r *http.Request) (*http.Response, error) {
		body, _ := io.ReadAll(r.Body)
		decoded := map[string]any{}

		if err := json.Unmarshal(body, &decoded); err != nil {
			t.Errorf("decode request body: %v", err)
		}
		bodies = append(bodies, decoded)

		if r.Method != http.MethodPost || r.URL.Path != "/bigquery/v2/projects/customer-proj/queries" {
			t.Errorf("unexpected BigQuery operation %s %s", r.Method, r.URL.Path)
		}

		payload := bigQueryReportFixtureRows
		if decoded["dryRun"] == true {
			payload = `{"totalBytesProcessed":"1024","totalBytesBilled":"0"}`
		}

		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(payload)), Request: r}, nil
	}, &calls)

	response := bigQueryReportCall(t, harness, map[string]any{"report": "google_ads_campaign_daily", "start_date": "2026-12-01", "end_date": "2026-12-07"}, "")
	if !response.OK {
		t.Fatalf("saved report failed: %s", response.Body)
	}

	if calls.Load() != 2 || len(bodies) != 2 {
		t.Fatalf("calls = %d, want dry run plus one execution", calls.Load())
	}

	sql, err := bigqueryreport.SQLFor("google_ads_campaign_daily", "customer-proj")
	if err != nil {
		t.Fatal(err)
	}

	if bodies[0]["dryRun"] != true || bodies[1]["dryRun"] != nil {
		t.Fatalf("expected dry run then execution, got %v", bodies)
	}

	for index, body := range bodies {
		if body["query"] != sql {
			t.Fatalf("request %d did not carry the fixed template", index)
		}

		if capBytes, ok := bigQueryReportByteCap(body["maximumBytesBilled"]); !ok || capBytes != bigqueryreport.MaxBytesBilled {
			t.Fatalf("request %d cap = %v", index, body["maximumBytesBilled"])
		}

		parameters, _ := body["queryParameters"].([]any)
		if len(parameters) != 2 {
			t.Fatalf("request %d parameters = %v", index, parameters)
		}

		for paramIndex, want := range []struct{ name, value string }{{"start_date", "2026-12-01"}, {"end_date", "2026-12-07"}} {
			parameter, _ := parameters[paramIndex].(map[string]any)
			parameterType, _ := parameter["parameterType"].(map[string]any)

			parameterValue, _ := parameter["parameterValue"].(map[string]any)
			if parameter["name"] != want.name || parameterType["type"] != "DATE" || parameterValue["value"] != want.value {
				t.Fatalf("request %d parameter %d = %v", index, paramIndex, parameter)
			}
		}
	}

	envelope := map[string]any{}
	if err := json.Unmarshal(response.Result, &envelope); err != nil {
		t.Fatalf("decode result: %v", err)
	}

	if envelope["report"] != "google_ads_campaign_daily" || envelope["project"] != "customer-proj" {
		t.Fatalf("unexpected result envelope: %v", envelope)
	}

	inner, _ := envelope["result"].(map[string]any)
	if rows, _ := inner["rows"].([]any); len(rows) != 1 {
		t.Fatalf("rows = %v", inner["rows"])
	}

	if inner["job_id"] != "job_fixture" {
		t.Fatalf("job id = %v", inner["job_id"])
	}
}

func TestBigQuerySavedReportDistinguishesDeniedFromEmpty(t *testing.T) {
	var calls atomic.Int64
	harness := bigQueryReportHarness(t, func(r *http.Request) (*http.Response, error) {
		body, _ := io.ReadAll(r.Body)
		decoded := map[string]any{}
		_ = json.Unmarshal(body, &decoded)

		payload := `{"jobReference":{"projectId":"customer-proj","jobId":"job_empty"},"jobComplete":true,"totalRows":"0","schema":{"fields":[{"name":"customer_id","type":"STRING"}]},"rows":[]}`
		if decoded["dryRun"] == true {
			payload = `{"totalBytesProcessed":"512"}`
		}

		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(payload)), Request: r}, nil
	}, &calls)

	denied := bigQueryReportCall(t, harness, map[string]any{"report": "google_ads_campaign_daily", "start_date": "2026-12-01", "end_date": "2026-12-07"}, "foreign-proj")
	if denied.OK || (denied.Status != http.StatusBadRequest && denied.Status != http.StatusForbidden) {
		t.Fatalf("foreign grant was not denied: %d %s", denied.Status, denied.Body)
	}

	if calls.Load() != 0 {
		t.Fatal("denied request reached Google")
	}

	empty := bigQueryReportCall(t, harness, map[string]any{"report": "google_ads_campaign_daily", "start_date": "2026-12-01", "end_date": "2026-12-07"}, "")
	if !empty.OK {
		t.Fatalf("empty result was treated as an error: %s", empty.Body)
	}

	if calls.Load() != 2 {
		t.Fatalf("calls = %d, want dry run plus execution", calls.Load())
	}
}

func TestBigQuerySavedReportRejectsForeignProjectAndOversizedCap(t *testing.T) {
	var calls atomic.Int64
	harness := bigQueryReportHarness(t, func(r *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(`{"totalBytesProcessed":"1"}`)), Request: r}, nil
	}, &calls)

	for name, args := range map[string]map[string]any{
		"platform project": {"report": "google_ads_campaign_daily", "project": "gog-marketing-prod", "start_date": "2026-12-01", "end_date": "2026-12-07"},
		"unknown report":   {"report": "arbitrary_sql", "project": "customer-proj", "start_date": "2026-12-01", "end_date": "2026-12-07"},
		"unbounded range":  {"report": "google_ads_campaign_daily", "project": "customer-proj", "start_date": "2025-01-01", "end_date": "2026-12-07"},
	} {
		if response := bigQueryReportCall(t, harness, args, ""); response.OK {
			t.Fatalf("%s was allowed", name)
		}
	}

	if calls.Load() != 0 {
		t.Fatal("invalid report request reached Google")
	}

	invocation := &ToolInvocation{
		Name: "bigquery_saved_report",
		Arguments: map[string]any{
			"report": "google_ads_campaign_daily", "project": "customer-proj",
			"start_date": "2026-12-01", "end_date": "2026-12-07",
		},
	}
	guard := nativeRequestGuard(invocation)

	sql, err := bigqueryreport.SQLFor("google_ads_campaign_daily", "customer-proj")
	if err != nil {
		t.Fatal(err)
	}

	cases := []struct{ name, body string }{
		{"caller SQL", `{"query":"SELECT 1","useLegacySql":false,"maximumBytesBilled":1073741824}`},
		{"oversized cap", `{"query":` + quoteJSON(sql) + `,"useLegacySql":false,"maximumBytesBilled":"10737418240"}`},
		{"missing cap", `{"query":` + quoteJSON(sql) + `,"useLegacySql":false}`},
		{"secondary dataset", `{"query":` + quoteJSON(sql) + `,"useLegacySql":false,"maximumBytesBilled":1073741824,"defaultDataset":{"projectId":"foreign-proj","datasetId":"x"}}`},
	}

	for _, testCase := range cases {
		request, _ := http.NewRequestWithContext(context.Background(), http.MethodPost, "https://bigquery.googleapis.com/bigquery/v2/projects/customer-proj/queries", strings.NewReader(testCase.body))
		if guard(request) == nil {
			t.Fatalf("%s was admitted", testCase.name)
		}
	}

	submission, _ := http.NewRequestWithContext(context.Background(), http.MethodPost, "https://bigquery.googleapis.com/bigquery/v2/projects/customer-proj/queries", strings.NewReader(`{}`))
	poll, _ := http.NewRequestWithContext(context.Background(), http.MethodGet, "https://bigquery.googleapis.com/bigquery/v2/projects/customer-proj/queries/job_abc", nil)
	foreignPoll, _ := http.NewRequestWithContext(context.Background(), http.MethodGet, "https://bigquery.googleapis.com/bigquery/v2/projects/foreign-proj/queries/job_abc", nil)
	jobsInsert, _ := http.NewRequestWithContext(context.Background(), http.MethodPost, "https://bigquery.googleapis.com/bigquery/v2/projects/customer-proj/jobs", nil)

	if handled, allowed := admitBigQueryReportPath(invocation, submission); !handled || !allowed {
		t.Fatal("granted project submission path denied")
	}

	if handled, allowed := admitBigQueryReportPath(invocation, poll); !handled || !allowed {
		t.Fatal("granted project polling path denied")
	}

	if handled, allowed := admitBigQueryReportPath(invocation, foreignPoll); !handled || allowed {
		t.Fatal("foreign project polling path admitted")
	}

	if handled, allowed := admitBigQueryReportPath(invocation, jobsInsert); !handled || allowed {
		t.Fatal("jobs.insert path admitted")
	}
}

func TestBigQuerySavedReportRefusesEstimateAboveCap(t *testing.T) {
	var calls atomic.Int64
	harness := bigQueryReportHarness(t, func(r *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(`{"totalBytesProcessed":"4294967296"}`)), Request: r}, nil
	}, &calls)

	response := bigQueryReportCall(t, harness, map[string]any{"report": "google_ads_campaign_daily", "start_date": "2026-12-01", "end_date": "2026-12-07"}, "")
	if response.OK {
		t.Fatal("oversized estimate was executed")
	}

	if calls.Load() != 1 {
		t.Fatalf("calls = %d, want only the dry run", calls.Load())
	}
}

func TestBigQuerySavedReportSurfacesUnavailableIAMWithoutRetry(t *testing.T) {
	var calls atomic.Int64
	harness := bigQueryReportHarness(t, func(r *http.Request) (*http.Response, error) {
		body, _ := io.ReadAll(r.Body)
		if strings.Contains(string(body), `"dryRun":true`) {
			return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(`{"totalBytesProcessed":"1024"}`)), Request: r}, nil
		}

		return &http.Response{StatusCode: 403, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(`{"error":{"code":403,"message":"accessDenied"}}`)), Request: r}, nil
	}, &calls)

	response := bigQueryReportCall(t, harness, map[string]any{"report": "google_ads_campaign_daily", "start_date": "2026-12-01", "end_date": "2026-12-07"}, "")
	if response.OK {
		t.Fatal("unavailable IAM reported success")
	}

	if calls.Load() > 2 {
		t.Fatalf("calls = %d, want no retry storm", calls.Load())
	}
}

func TestBigQuerySavedReportPollsGrantedJobOnly(t *testing.T) {
	var calls atomic.Int64
	paths := make([]string, 0, 2)

	harness := bigQueryReportHarness(t, func(r *http.Request) (*http.Response, error) {
		paths = append(paths, r.Method+" "+r.URL.Path)
		body := []byte{}

		if r.Body != nil {
			body, _ = io.ReadAll(r.Body)
		}

		switch {
		case r.Method == http.MethodPost && strings.Contains(string(body), `"dryRun":true`):
			return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(`{"totalBytesProcessed":"1024"}`)), Request: r}, nil
		case r.Method == http.MethodPost:
			return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(`{"jobReference":{"projectId":"customer-proj","jobId":"job_abc"},"jobComplete":false}`)), Request: r}, nil
		default:
			return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(bigQueryReportFixtureRows)), Request: r}, nil
		}
	}, &calls)

	response := bigQueryReportCall(t, harness, map[string]any{"report": "google_ads_campaign_daily", "start_date": "2026-12-01", "end_date": "2026-12-07"}, "")
	if !response.OK {
		t.Fatalf("polling saved report failed: %s", response.Body)
	}

	if len(paths) < 3 || paths[0] != "POST /bigquery/v2/projects/customer-proj/queries" || paths[1] != "POST /bigquery/v2/projects/customer-proj/queries" {
		t.Fatalf("paths = %v, want two query submissions then job polling", paths)
	}

	for _, path := range paths[2:] {
		if path != "GET /bigquery/v2/projects/customer-proj/queries/job_abc" {
			t.Fatalf("unexpected polling path = %v", path)
		}
	}
}

func quoteJSON(value string) string {
	encoded, _ := json.Marshal(value)
	return string(encoded)
}

func TestBigQuerySavedReportAdmitsFixedWireBody(t *testing.T) {
	invocation := &ToolInvocation{
		Name: "bigquery_saved_report",
		Arguments: map[string]any{
			"report": "google_ads_campaign_daily", "project": "customer-proj",
			"start_date": "2026-12-01", "end_date": "2026-12-07",
		},
	}

	sql, err := bigqueryreport.SQLFor("google_ads_campaign_daily", "customer-proj")
	if err != nil {
		t.Fatal(err)
	}

	body := `{"query":` + quoteJSON(sql) + `,"useLegacySql":false,"maximumBytesBilled":"1073741824",` +
		`"queryParameters":[{"name":"start_date","parameterType":{"type":"DATE"},"parameterValue":{"value":"2026-12-01"}},` +
		`{"name":"end_date","parameterType":{"type":"DATE"},"parameterValue":{"value":"2026-12-07"}}],` +
		`"requestId":"request_abc","formatOptions":{"useInt64Timestamp":true}}`

	request, _ := http.NewRequestWithContext(context.Background(), http.MethodPost, "https://bigquery.googleapis.com/bigquery/v2/projects/customer-proj/queries", strings.NewReader(body))
	if err := admitBigQuerySavedReport(invocation, request); err != nil {
		t.Fatalf("fixed body denied: %v", err)
	}

	if err := nativeRequestGuard(invocation)(request); err != nil {
		t.Fatalf("fixed body denied by guard: %v", err)
	}
}

func TestBigQuerySavedReportRequiresBillableOptIn(t *testing.T) {
	var calls atomic.Int64
	harness := bigQueryReportHarness(t, func(r *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(`{"totalBytesProcessed":"1"}`)), Request: r}, nil
	}, &calls)

	args := map[string]any{
		"report": "google_ads_campaign_daily", "project": "customer-proj",
		"start_date": "2026-12-01", "end_date": "2026-12-07",
	}
	body := nativeToolBody(t, func(req *Request) {
		req.Tool = &ToolInvocation{
			Name: "bigquery_saved_report", Arguments: args,
			Authorization: ToolAuthorization{
				Service: "bigquery", AllowedTools: []string{"bigquery_saved_report"},
				Scopes:   []string{"https://www.googleapis.com/auth/bigquery"},
				Resource: &ResourceGrantInput{Service: "bigquery", ResourceType: "project", ResourceID: "customer-proj", Enabled: true},
			},
		}
	})

	response := postExecute(t, harness.server, signInvocation(t, body, func(claims map[string]any) { claims["operation"] = OperationToolCall }), body)
	if response.OK {
		t.Fatal("billable report ran without the owner opt-in")
	}

	if calls.Load() != 0 {
		t.Fatal("billable report reached Google without the owner opt-in")
	}
}

func TestBigQuerySavedReportFailsOnOverLimitRows(t *testing.T) {
	row := `{"f":[{"v":"0000000000"},{"v":"111"},{"v":"Brand renamed"},{"v":"ENABLED"},{"v":"2026-12-01"},{"v":"750000"},{"v":"0.75"},{"v":"GBP"},{"v":"1"},{"v":"15"},{"v":"7"},{"v":"70"},{"v":"1796256000000000"},{"v":"2026-12-01"}]}`
	payload := func(count int) string {
		rows := make([]string, count)
		for i := range rows {
			rows[i] = row
		}

		return `{"jobReference":{"projectId":"customer-proj","jobId":"job_rows"},"jobComplete":true,"schema":{"fields":[` +
			`{"name":"customer_id","type":"STRING"},{"name":"campaign_id","type":"INTEGER"},{"name":"campaign_name","type":"STRING"},` +
			`{"name":"campaign_status_latest_snapshot","type":"STRING"},{"name":"report_date","type":"DATE"},` +
			`{"name":"cost_micros","type":"INTEGER"},{"name":"cost","type":"FLOAT"},{"name":"currency_code","type":"STRING"},` +
			`{"name":"conversions","type":"FLOAT"},{"name":"conversions_value","type":"FLOAT"},{"name":"clicks","type":"INTEGER"},` +
			`{"name":"impressions","type":"INTEGER"},{"name":"latest_partition_time","type":"TIMESTAMP"},{"name":"latest_report_date","type":"DATE"}]},` +
			`"rows":[` + strings.Join(rows, ",") + `]}`
	}

	for _, testCase := range []struct {
		rows   int
		wantOK bool
	}{
		{rows: bigqueryreport.MaxRows, wantOK: true},
		{rows: bigqueryreport.MaxRows + 1, wantOK: false},
	} {
		rows := testCase.rows
		var calls atomic.Int64
		harness := bigQueryReportHarness(t, func(r *http.Request) (*http.Response, error) {
			body, _ := io.ReadAll(r.Body)
			decoded := map[string]any{}
			_ = json.Unmarshal(body, &decoded)

			result := payload(rows)
			if decoded["dryRun"] == true {
				result = `{"totalBytesProcessed":"1024"}`
			}

			return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(result)), Request: r}, nil
		}, &calls)

		response := bigQueryReportCall(t, harness, map[string]any{"report": "google_ads_campaign_daily", "start_date": "2026-12-01", "end_date": "2026-12-07"}, "")
		if response.OK != testCase.wantOK {
			t.Fatalf("rows=%d ok=%v body=%s", rows, response.OK, response.Body)
		}

		if !testCase.wantOK && (response.Error.Code != "report_too_large" || !strings.Contains(response.Error.Message, "narrow the date range")) {
			t.Fatalf("rows=%d error = %+v", rows, response.Error)
		}
	}
}

func TestBigQuerySavedReportCountsRowsAcrossPages(t *testing.T) {
	row := `{"f":[{"v":"0000000000"},{"v":"111"},{"v":"Brand renamed"},{"v":"ENABLED"},{"v":"2026-12-01"},{"v":"750000"},{"v":"0.75"},{"v":"GBP"},{"v":"1"},{"v":"15"},{"v":"7"},{"v":"70"},{"v":"1796256000000000"},{"v":"2026-12-01"}]}`
	schema := `{"fields":[` +
		`{"name":"customer_id","type":"STRING"},{"name":"campaign_id","type":"INTEGER"},{"name":"campaign_name","type":"STRING"},` +
		`{"name":"campaign_status_latest_snapshot","type":"STRING"},{"name":"report_date","type":"DATE"},` +
		`{"name":"cost_micros","type":"INTEGER"},{"name":"cost","type":"FLOAT"},{"name":"currency_code","type":"STRING"},` +
		`{"name":"conversions","type":"FLOAT"},{"name":"conversions_value","type":"FLOAT"},{"name":"clicks","type":"INTEGER"},` +
		`{"name":"impressions","type":"INTEGER"},{"name":"latest_partition_time","type":"TIMESTAMP"},{"name":"latest_report_date","type":"DATE"}]}`

	for _, testCase := range []struct {
		name   string
		total  int
		wantOK bool
	}{
		{name: "1000 rows across two pages", total: bigqueryreport.MaxRows, wantOK: true},
		{name: "1001 rows across two pages", total: bigqueryreport.MaxRows + 1, wantOK: false},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			var calls atomic.Int64
			harness := bigQueryReportHarness(t, func(r *http.Request) (*http.Response, error) {
				body := []byte{}
				if r.Body != nil {
					body, _ = io.ReadAll(r.Body)
				}

				write := func(payload string) (*http.Response, error) {
					return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(payload)), Request: r}, nil
				}

				switch {
				case r.Method == http.MethodPost && strings.Contains(string(body), `"dryRun":true`):
					return write(`{"totalBytesProcessed":"1024"}`)
				case r.Method == http.MethodPost:
					return write(`{"jobReference":{"projectId":"customer-proj","jobId":"job_pages"},"jobComplete":false}`)
				}

				first := testCase.total - 1
				second := testCase.total - first
				rows := func(count int) string {
					values := make([]string, count)
					for i := range values {
						values[i] = row
					}

					return strings.Join(values, ",")
				}

				if r.URL.Query().Get("pageToken") == "" {
					return write(`{"jobComplete":true,"pageToken":"page-2","totalRows":"` + fmt.Sprintf("%d", testCase.total) + `","schema":` + schema + `,"rows":[` + rows(first) + `]}`)
				}

				return write(`{"jobComplete":true,"totalRows":"` + fmt.Sprintf("%d", testCase.total) + `","schema":` + schema + `,"rows":[` + rows(second) + `]}`)
			}, &calls)

			response := bigQueryReportCall(t, harness, map[string]any{"report": "google_ads_campaign_daily", "start_date": "2026-12-01", "end_date": "2026-12-07"}, "")
			if response.OK != testCase.wantOK {
				t.Fatalf("ok=%v body=%s", response.OK, response.Body)
			}

			if !testCase.wantOK && response.Error.Code != "report_too_large" {
				t.Fatalf("error = %+v", response.Error)
			}

			if calls.Load() < 4 {
				t.Fatalf("calls = %d, want dry run, submission and both pages", calls.Load())
			}
		})
	}
}
