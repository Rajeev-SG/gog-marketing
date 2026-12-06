package cmd

import (
	"encoding/json"
	"net/http"
	"testing"
)

func TestAnalyticsSettingsWritesUseFixedMasks(t *testing.T) {
	type captured struct {
		method, path, mask string
		body               map[string]any
	}
	var calls []captured
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		calls = append(calls, captured{method: r.Method, path: r.URL.Path, mask: r.URL.Query().Get("updateMask"), body: body})
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(body)
	}))

	cases := []struct {
		args []string
		path string
		mask string
		body map[string]any
	}{
		{
			[]string{"analytics", "attribution", "update", "123", "--acquisition-lookback=ACQUISITION_CONVERSION_EVENT_LOOKBACK_WINDOW_7_DAYS", "--ads-scope=GOOGLE_PAID_CHANNELS"},
			"/v1alpha/properties/123/attributionSettings",
			"acquisition_conversion_event_lookback_window,ads_web_conversion_data_export_scope",
			map[string]any{"acquisitionConversionEventLookbackWindow": "ACQUISITION_CONVERSION_EVENT_LOOKBACK_WINDOW_7_DAYS", "adsWebConversionDataExportScope": "GOOGLE_PAID_CHANNELS"},
		},
		{
			[]string{"analytics", "google-signals", "update", "123", "--state=GOOGLE_SIGNALS_DISABLED"},
			"/v1alpha/properties/123/googleSignalsSettings",
			"state",
			map[string]any{"state": "GOOGLE_SIGNALS_DISABLED"},
		},
		{
			[]string{"analytics", "reporting-identity", "update", "123", "--identity=OBSERVED"},
			"/v1alpha/properties/123/reportingIdentitySettings",
			"reporting_identity",
			map[string]any{"reportingIdentity": "OBSERVED"},
		},
	}

	for _, testCase := range cases {
		result := executeWithAnalyticsAdminAlphaTestService(t, append([]string{"--account=a@b.com", "--json"}, testCase.args...), svc)
		if result.err != nil {
			t.Fatalf("%v: %v (%s)", testCase.args, result.err, result.stderr)
		}
		last := calls[len(calls)-1]
		if last.method != http.MethodPatch || last.path != testCase.path || last.mask != testCase.mask {
			t.Fatalf("%v: %+v", testCase.args, last)
		}
		for key, want := range testCase.body {
			if last.body[key] != want {
				t.Fatalf("%v: body[%s] = %v, want %v", testCase.args, key, last.body[key], want)
			}
		}
	}
}

func TestAnalyticsSettingsWritesRejectUnsafeInputs(t *testing.T) {
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Fatalf("unsafe settings write reached Google: %s %s", r.Method, r.URL)
	}))

	for _, args := range [][]string{
		{"--read-only", "analytics", "attribution", "update", "123", "--model=GOOGLE_PAID_CHANNELS_LAST_CLICK"},
		{"analytics", "attribution", "update", "123"},
		{"analytics", "attribution", "update", "123", "--model=MADE_UP"},
		{"analytics", "attribution", "update", "properties/abc", "--model=GOOGLE_PAID_CHANNELS_LAST_CLICK"},
		{"analytics", "google-signals", "update", "123", "--state=ON"},
		{"analytics", "reporting-identity", "update", "123", "--identity=MADE_UP"},
	} {
		result := executeWithAnalyticsAdminAlphaTestService(t, append([]string{"--account=a@b.com", "--json"}, args...), svc)
		if result.err == nil {
			t.Fatalf("unsafe settings write accepted: %v", args)
		}
	}

	dry := executeWithAnalyticsAdminAlphaTestService(t, []string{"--account=a@b.com", "--json", "--dry-run", "analytics", "google-signals", "update", "123", "--state=GOOGLE_SIGNALS_ENABLED"}, svc)
	if dry.err != nil {
		t.Fatalf("dry run failed: %v (%s)", dry.err, dry.stderr)
	}
}
