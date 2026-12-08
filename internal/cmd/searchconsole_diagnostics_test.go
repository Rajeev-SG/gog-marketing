package cmd

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"
)

type diagnosticsEnvelopePayload struct {
	SiteURL string `json:"site_url"`
	Window  struct {
		From string `json:"from"`
		To   string `json:"to"`
		Days int    `json:"days"`
	} `json:"window"`
	Curve   string `json:"curve"`
	Summary struct {
		Candidates         int      `json:"candidates"`
		EstimatedClickGain float64  `json:"estimated_click_gain"`
		Inspected          int      `json:"inspected"`
		Notes              []string `json:"notes"`
	} `json:"summary"`
	Rows json.RawMessage `json:"rows"`
}

func decodeDiagnosticsEnvelope(t *testing.T, stdout string) diagnosticsEnvelopePayload {
	t.Helper()
	var parsed diagnosticsEnvelopePayload
	if err := json.Unmarshal([]byte(stdout), &parsed); err != nil {
		t.Fatalf("unmarshal: %v\n%s", err, stdout)
	}
	return parsed
}

func searchConsoleDiagnosticsQueryHandler(t *testing.T, rows []map[string]any) http.HandlerFunc {
	t.Helper()
	return func(w http.ResponseWriter, r *http.Request) {
		if !(r.Method == http.MethodPost && strings.Contains(r.URL.Path, "/searchAnalytics/query")) {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"rows": rows})
	}
}

func TestExecute_SearchConsoleDiagnosticsStrikingDistance_JSON(t *testing.T) {
	svc := newSearchConsoleTestService(t, searchConsoleDiagnosticsQueryHandler(t, []map[string]any{
		{"keys": []string{"how to clean aircon", "https://example.com/a"}, "clicks": 10, "impressions": 500, "ctr": 0.02, "position": 5},
		{"keys": []string{"aircon vs fan", "https://example.com/b"}, "clicks": 1, "impressions": 300, "ctr": 0.0033, "position": 12},
		{"keys": []string{"too few impressions", "https://example.com/c"}, "clicks": 0, "impressions": 10, "ctr": 0, "position": 6},
	}))
	result := executeWithSearchConsoleTestService(t, []string{
		"--json", "--account", "a@b.com",
		"searchconsole", "diagnostics", "striking-distance", "sc-domain:example.com",
		"--from", "2026-11-01", "--to", "2026-11-28",
	}, svc)
	if result.err != nil {
		t.Fatalf("Execute: %v", result.err)
	}
	parsed := decodeDiagnosticsEnvelope(t, result.stdout)
	if parsed.SiteURL != "sc-domain:example.com" || parsed.Window.From != "2026-11-01" || parsed.Window.Days != 28 {
		t.Fatalf("unexpected envelope: %+v", parsed)
	}
	if parsed.Curve != "default" || parsed.Summary.Candidates != 2 {
		t.Fatalf("unexpected summary: %+v", parsed)
	}
	var rows []searchConsoleStrikingDistanceRow
	if err := json.Unmarshal(parsed.Rows, &rows); err != nil {
		t.Fatalf("rows: %v", err)
	}
	if len(rows) != 2 || rows[0].Query != "how to clean aircon" || rows[0].ClickGap != 22.5 {
		t.Fatalf("unexpected ranked rows: %+v", rows)
	}
	if rows[0].Action != "rewrite-title-meta" || rows[0].ExpectedCtr != 0.065 {
		t.Fatalf("unexpected top row: %+v", rows[0])
	}
}

func TestExecute_SearchConsoleDiagnosticsCTRLeak_JSON(t *testing.T) {
	svc := newSearchConsoleTestService(t, searchConsoleDiagnosticsQueryHandler(t, []map[string]any{
		{"keys": []string{"q1", "https://example.com/x"}, "clicks": 1, "impressions": 400, "ctr": 0.0025, "position": 5},
		{"keys": []string{"q2", "https://example.com/x"}, "clicks": 3, "impressions": 600, "ctr": 0.005, "position": 5},
		{"keys": []string{"q3", "https://example.com/y"}, "clicks": 60, "impressions": 1000, "ctr": 0.06, "position": 5},
	}))
	result := executeWithSearchConsoleTestService(t, []string{
		"--json", "--account", "a@b.com",
		"searchconsole", "diagnostics", "ctr-leak", "sc-domain:example.com",
		"--from", "2026-11-01", "--to", "2026-11-28",
	}, svc)
	if result.err != nil {
		t.Fatalf("Execute: %v", result.err)
	}
	parsed := decodeDiagnosticsEnvelope(t, result.stdout)
	if parsed.Summary.Candidates != 1 || parsed.Summary.EstimatedClickGain != 61 {
		t.Fatalf("unexpected summary: %+v", parsed.Summary)
	}
	var rows []searchConsoleCTRLeakRow
	if err := json.Unmarshal(parsed.Rows, &rows); err != nil {
		t.Fatalf("rows: %v", err)
	}
	if len(rows) != 1 || rows[0].Page != "https://example.com/x" || len(rows[0].TopQueries) != 2 {
		t.Fatalf("unexpected leak rows: %+v", rows)
	}
}

func TestExecute_SearchConsoleDiagnosticsCannibalization_JSON(t *testing.T) {
	svc := newSearchConsoleTestService(t, searchConsoleDiagnosticsQueryHandler(t, []map[string]any{
		{"keys": []string{"aircon service", "https://example.com/a"}, "clicks": 30, "impressions": 500, "ctr": 0.06, "position": 3},
		{"keys": []string{"aircon service", "https://example.com/b"}, "clicks": 20, "impressions": 500, "ctr": 0.04, "position": 9},
	}))
	result := executeWithSearchConsoleTestService(t, []string{
		"--json", "--account", "a@b.com",
		"searchconsole", "diagnostics", "cannibalization", "sc-domain:example.com",
		"--from", "2026-11-01", "--to", "2026-11-28",
	}, svc)
	if result.err != nil {
		t.Fatalf("Execute: %v", result.err)
	}
	parsed := decodeDiagnosticsEnvelope(t, result.stdout)
	var rows []searchConsoleCannibalizationRow
	if err := json.Unmarshal(parsed.Rows, &rows); err != nil {
		t.Fatalf("rows: %v", err)
	}
	if len(rows) != 1 || !rows[0].Conflict || len(rows[0].Pages) != 2 {
		t.Fatalf("unexpected cannibalization rows: %+v", rows)
	}
	if rows[0].TopShare != 0.5 {
		t.Fatalf("top share = %v, want 0.5", rows[0].TopShare)
	}
}

func TestExecute_SearchConsoleDiagnosticsIndexAuditDropped_JSON(t *testing.T) {
	svc := newSearchConsoleTestService(t, func() http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if !(r.Method == http.MethodPost && strings.Contains(r.URL.Path, "/searchAnalytics/query")) {
				http.NotFound(w, r)
				return
			}
			var req map[string]any
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				t.Fatalf("decode request: %v", err)
			}
			rows := []map[string]any{
				{"keys": []string{"https://example.com/keep"}, "clicks": 1, "impressions": 10, "ctr": 0.1, "position": 5},
			}
			if req["startDate"] != "2026-11-01" {
				rows = []map[string]any{
					{"keys": []string{"https://example.com/keep"}, "clicks": 1, "impressions": 5, "ctr": 0.2, "position": 4},
					{"keys": []string{"https://example.com/dropped"}, "clicks": 1, "impressions": 7, "ctr": 0.1, "position": 6},
				}
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"rows": rows})
		}
	}())
	result := executeWithSearchConsoleTestService(t, []string{
		"--json", "--account", "a@b.com",
		"searchconsole", "diagnostics", "index-audit", "sc-domain:example.com",
		"--from", "2026-11-01", "--to", "2026-11-28",
	}, svc)
	if result.err != nil {
		t.Fatalf("Execute: %v", result.err)
	}
	parsed := decodeDiagnosticsEnvelope(t, result.stdout)
	if parsed.Summary.Candidates != 1 || parsed.Summary.Inspected != 0 {
		t.Fatalf("unexpected summary: %+v", parsed.Summary)
	}
	var rows []searchConsoleIndexAuditRow
	if err := json.Unmarshal(parsed.Rows, &rows); err != nil {
		t.Fatalf("rows: %v", err)
	}
	if len(rows) != 1 || rows[0].URL != "https://example.com/dropped" || !rows[0].Dropped || rows[0].Verdict != "VISIBILITY_LOST" {
		t.Fatalf("unexpected dropped rows: %+v", rows)
	}
}

func TestExecute_SearchConsoleDiagnosticsIndexAuditTruncationWarning_JSON(t *testing.T) {
	prevLimit := searchConsoleDiagnosticsIndexAuditLimit
	searchConsoleDiagnosticsIndexAuditLimit = 2
	t.Cleanup(func() { searchConsoleDiagnosticsIndexAuditLimit = prevLimit })

	calls := 0
	svc := newSearchConsoleTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !(r.Method == http.MethodPost && strings.Contains(r.URL.Path, "/searchAnalytics/query")) {
			http.NotFound(w, r)
			return
		}
		calls++
		w.Header().Set("Content-Type", "application/json")
		if calls == 1 {
			_ = json.NewEncoder(w).Encode(map[string]any{"rows": []map[string]any{
				{"keys": []string{"https://example.com/a"}, "clicks": 10, "impressions": 100},
				{"keys": []string{"https://example.com/b"}, "clicks": 8, "impressions": 80},
			}})
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"rows": []map[string]any{
			{"keys": []string{"https://example.com/a"}, "clicks": 10, "impressions": 100},
			{"keys": []string{"https://example.com/c"}, "clicks": 2, "impressions": 20},
		}})
	}))
	result := executeWithSearchConsoleTestService(t, []string{
		"--json", "--account", "a@b.com",
		"searchconsole", "diagnostics", "index-audit", "sc-domain:example.com",
		"--mode", "dropped", "--from", "2026-11-01", "--to", "2026-11-28",
	}, svc)
	if result.err != nil {
		t.Fatalf("Execute: %v", result.err)
	}
	parsed := decodeDiagnosticsEnvelope(t, result.stdout)
	foundWarning := false
	for _, note := range parsed.Summary.Notes {
		if strings.Contains(note, "truncated") && strings.Contains(note, "VISIBILITY_LOST") {
			foundWarning = true
		}
	}
	if !foundWarning {
		t.Fatalf("expected truncation warning in notes, got: %+v", parsed.Summary.Notes)
	}
}

func TestExecute_SearchConsoleDiagnosticsIndexAuditPartial429AndOmittedURLs_JSON(t *testing.T) {
	calls := 0
	svc := newSearchConsoleTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !(r.Method == http.MethodPost && strings.Contains(r.URL.Path, "/urlInspection/index:inspect")) {
			http.NotFound(w, r)
			return
		}
		calls++
		if calls == 2 {
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"error":{"code":429,"message":"quota exceeded"}}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"inspectionResult": map[string]any{
				"indexStatusResult": map[string]any{"verdict": "PASS"},
			},
		})
	}))
	result := executeWithSearchConsoleTestService(t, []string{
		"--json", "--account", "a@b.com",
		"searchconsole", "diagnostics", "index-audit", "sc-domain:example.com",
		"--mode", "inspect", "--max-inspections", "2",
		"--urls", "https://example.com/1,https://example.com/2,https://example.com/3",
		"--from", "2026-11-01", "--to", "2026-11-28",
	}, svc)
	if result.err != nil {
		t.Fatalf("Execute: %v", result.err)
	}
	parsed := decodeDiagnosticsEnvelope(t, result.stdout)
	if parsed.Summary.Inspected != 1 {
		t.Fatalf("expected 1 partial inspection preserved, got: %+v", parsed.Summary)
	}
	notesText := strings.Join(parsed.Summary.Notes, " | ")
	if !strings.Contains(notesText, "omitted 1 additional URLs") || !strings.Contains(notesText, "partial results") {
		t.Fatalf("expected omitted + partial notes, got: %s", notesText)
	}
}

func TestExecute_SearchConsoleDiagnosticsIndexAuditInspect_JSON(t *testing.T) {
	svc := newSearchConsoleTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !(r.Method == http.MethodPost && strings.Contains(r.URL.Path, "/urlInspection/index:inspect")) {
			http.NotFound(w, r)
			return
		}
		var req map[string]any
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Fatalf("decode request: %v", err)
		}
		verdict := "PASS"
		if strings.Contains(req["inspectionUrl"].(string), "missing") {
			verdict = "NEUTRAL"
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"inspectionResult": map[string]any{
				"indexStatusResult": map[string]any{
					"verdict":       verdict,
					"coverageState": "Submitted and indexed",
					"indexingState": "INDEXING_ALLOWED",
					"lastCrawlTime": "2026-11-28T00:00:00Z",
				},
			},
		})
	}))
	result := executeWithSearchConsoleTestService(t, []string{
		"--json", "--account", "a@b.com",
		"searchconsole", "diagnostics", "index-audit", "sc-domain:example.com",
		"--mode", "inspect",
		"--urls", "https://example.com/ok,https://example.com/missing",
		"--from", "2026-11-01", "--to", "2026-11-28",
	}, svc)
	if result.err != nil {
		t.Fatalf("Execute: %v", result.err)
	}
	parsed := decodeDiagnosticsEnvelope(t, result.stdout)
	if parsed.Summary.Inspected != 2 || parsed.Summary.Candidates != 2 {
		t.Fatalf("unexpected summary: %+v", parsed.Summary)
	}
	var rows []searchConsoleIndexAuditRow
	if err := json.Unmarshal(parsed.Rows, &rows); err != nil {
		t.Fatalf("rows: %v", err)
	}
	if len(rows) != 2 || rows[0].Verdict != "PASS" || rows[1].Verdict != "NEUTRAL" {
		t.Fatalf("unexpected inspection rows: %+v", rows)
	}
}

func TestExecute_SearchConsoleDiagnosticsQuestionClusters_JSON(t *testing.T) {
	svc := newSearchConsoleTestService(t, searchConsoleDiagnosticsQueryHandler(t, []map[string]any{
		{"keys": []string{"how to clean aircon", "https://example.com/a"}, "clicks": 2, "impressions": 60, "ctr": 0.033, "position": 8},
		{"keys": []string{"what is aircon", "https://example.com/a"}, "clicks": 1, "impressions": 50, "ctr": 0.02, "position": 9},
		{"keys": []string{"why aircon leaks", "https://example.com/a"}, "clicks": 0, "impressions": 50, "ctr": 0, "position": 7},
	}))
	result := executeWithSearchConsoleTestService(t, []string{
		"--json", "--account", "a@b.com",
		"searchconsole", "diagnostics", "question-clusters", "sc-domain:example.com",
		"--aeo", "--from", "2026-11-01", "--to", "2026-11-28",
	}, svc)
	if result.err != nil {
		t.Fatalf("Execute: %v", result.err)
	}
	parsed := decodeDiagnosticsEnvelope(t, result.stdout)
	var rows []searchConsoleQuestionClusterRow
	if err := json.Unmarshal(parsed.Rows, &rows); err != nil {
		t.Fatalf("rows: %v", err)
	}
	if len(rows) != 1 || rows[0].Intent != "question" || !rows[0].AEOLikely {
		t.Fatalf("unexpected clusters: %+v", rows)
	}
}

func TestExecute_SearchConsoleDiagnosticsResolvesSingleSite(t *testing.T) {
	svc := newSearchConsoleTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && strings.HasSuffix(r.URL.Path, "/webmasters/v3/sites"):
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"siteEntry": []map[string]any{
				{"siteUrl": "sc-domain:example.com", "permissionLevel": "SITE_OWNER"},
			}})
		case r.Method == http.MethodPost && strings.Contains(r.URL.Path, "/searchAnalytics/query"):
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"rows": []map[string]any{}})
		default:
			http.NotFound(w, r)
		}
	}))
	result := executeWithSearchConsoleTestService(t, []string{
		"--json", "--account", "a@b.com",
		"searchconsole", "diagnostics", "striking-distance",
		"--from", "2026-11-01", "--to", "2026-11-28",
	}, svc)
	if result.err != nil {
		t.Fatalf("Execute: %v", result.err)
	}
	if parsed := decodeDiagnosticsEnvelope(t, result.stdout); parsed.SiteURL != "sc-domain:example.com" {
		t.Fatalf("site not resolved: %+v", parsed)
	}
}

func TestExecute_SearchConsoleDiagnosticsAmbiguousSiteIsUsageError(t *testing.T) {
	svc := newSearchConsoleTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && strings.HasSuffix(r.URL.Path, "/webmasters/v3/sites") {
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"siteEntry": []map[string]any{
				{"siteUrl": "sc-domain:a.com", "permissionLevel": "SITE_OWNER"},
				{"siteUrl": "sc-domain:b.com", "permissionLevel": "SITE_OWNER"},
			}})
			return
		}
		http.NotFound(w, r)
	}))
	result := executeWithSearchConsoleTestService(t, []string{
		"--json", "--account", "a@b.com",
		"searchconsole", "diagnostics", "striking-distance",
		"--from", "2026-11-01", "--to", "2026-11-28",
	}, svc)
	var exitErr *ExitError
	if !errors.As(result.err, &exitErr) || exitErr.Code != 2 || !strings.Contains(result.err.Error(), "multiple Search Console properties") {
		t.Fatalf("unexpected err: %v", result.err)
	}
}

func TestExecute_SearchConsoleDiagnosticsValidationErrors(t *testing.T) {
	svc := newSearchConsoleTestService(t, searchConsoleDiagnosticsQueryHandler(t, nil))
	for _, test := range []struct {
		name string
		args []string
		want string
	}{
		{
			name: "dimensions missing page",
			args: []string{"searchconsole", "diagnostics", "striking-distance", "sc-domain:example.com", "--dimensions", "QUERY"},
			want: "must include QUERY and PAGE",
		},
		{
			name: "bad fetch",
			args: []string{"searchconsole", "diagnostics", "striking-distance", "sc-domain:example.com", "--max-fetch", "0"},
			want: "--max-fetch",
		},
		{
			name: "inspect without urls",
			args: []string{"searchconsole", "diagnostics", "index-audit", "sc-domain:example.com", "--mode", "inspect"},
			want: "--urls is required",
		},
		{
			name: "bad max inspections",
			args: []string{"searchconsole", "diagnostics", "index-audit", "sc-domain:example.com", "--max-inspections", "0"},
			want: "--max-inspections",
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			args := append([]string{"--json", "--account", "a@b.com"}, test.args...)
			args = append(args, "--from", "2026-11-01", "--to", "2026-11-28")
			result := executeWithSearchConsoleTestService(t, args, svc)
			var exitErr *ExitError
			if !errors.As(result.err, &exitErr) || exitErr.Code != 2 || !strings.Contains(result.err.Error(), test.want) {
				t.Fatalf("unexpected err: %v", result.err)
			}
		})
	}
}
