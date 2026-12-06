package cmd

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestAnalyticsAdminRuleWritesUseFixedPathsAndMasks(t *testing.T) {
	var requests []string
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests = append(requests, r.Method+" "+r.URL.Path+"?"+r.URL.Query().Get("updateMask"))
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"name": "ok"})
	}))

	cases := []struct {
		args []string
		want string
	}{
		{[]string{"analytics", "channel-groups", "create", "123", "--display-name=Paid", "--grouping-rule-json=[{}]"}, "POST /v1alpha/properties/123/channelGroups?"},
		{[]string{"analytics", "channel-groups", "update", "123/channelGroups/7", "--display-name=Paid2"}, "PATCH /v1alpha/properties/123/channelGroups/7?display_name"},
		{[]string{"analytics", "event-rules", "create", "123/dataStreams/456", "--destination-event=purchase_alt", "--event-conditions-json=[{}]"}, "POST /v1alpha/properties/123/dataStreams/456/eventCreateRules?"},
		{[]string{"analytics", "event-rules", "update", "123/dataStreams/456", "7", "--destination-event=purchase_alt"}, "PATCH /v1alpha/properties/123/dataStreams/456/eventCreateRules/7?destination_event"},
		{[]string{"analytics", "event-edit-rules", "create", "123/dataStreams/456", "--display-name=Clean", "--event-conditions-json=[{}]", "--parameter-mutations-json=[{}]"}, "POST /v1alpha/properties/123/dataStreams/456/eventEditRules?"},
		{[]string{"analytics", "event-edit-rules", "update", "123/dataStreams/456", "7", "--display-name=Clean2"}, "PATCH /v1alpha/properties/123/dataStreams/456/eventEditRules/7?display_name"},
		{[]string{"analytics", "event-edit-rules", "reorder", "123/dataStreams/456", "--rule-ids=7,8"}, "POST /v1alpha/properties/123/dataStreams/456/eventEditRules:reorder?"},
		{[]string{"analytics", "measurement-protocol-secrets", "create", "123/dataStreams/456", "--display-name=Server"}, "POST /v1alpha/properties/123/dataStreams/456/measurementProtocolSecrets?"},
		{[]string{"analytics", "measurement-protocol-secrets", "update", "123/dataStreams/456/measurementProtocolSecrets/7", "--display-name=Server2"}, "PATCH /v1alpha/properties/123/dataStreams/456/measurementProtocolSecrets/7?display_name"},
		{[]string{"analytics", "subproperty-filters", "create", "123", "--apply-to-property=123", "--filter-clauses-json=[{}]"}, "POST /v1alpha/properties/123/subpropertyEventFilters?"},
		{[]string{"analytics", "subproperty-filters", "update", "123/subpropertyEventFilters/7", "--filter-clauses-json=[{}]"}, "PATCH /v1alpha/properties/123/subpropertyEventFilters/7?filter_clauses"},
		{[]string{"analytics", "annotations", "create", "123", "--title=Launch", "--annotation-color=BLUE", "--date=2026-12-01"}, "POST /v1alpha/properties/123/reportingDataAnnotations?"},
		{[]string{"analytics", "annotations", "update", "123/reportingDataAnnotations/7", "--title=Launch2"}, "PATCH /v1alpha/properties/123/reportingDataAnnotations/7?title"},
		{[]string{"analytics", "skadnetwork-schema", "create", "123/dataStreams/456", `--postback-windows-json={"postbackWindowOne":{"postbackWindowSettingsEnabled":true,"conversionValues":[{"coarseValue":"COARSE_VALUE_LOW","fineValue":0,"lockEnabled":false,"eventMappings":[{"eventName":"purchase","minEventCount":"1"}]}]}}`}, "POST /v1alpha/properties/123/dataStreams/456/sKAdNetworkConversionValueSchema?"},
		{[]string{"analytics", "skadnetwork-schema", "update", "123/dataStreams/456/sKAdNetworkConversionValueSchema/7", "--apply-conversion-values=true"}, "PATCH /v1alpha/properties/123/dataStreams/456/sKAdNetworkConversionValueSchema/7?apply_conversion_values"},
	}

	for _, testCase := range cases {
		result := executeWithAnalyticsAdminAlphaTestService(t, append([]string{"--account=a@b.com", "--json"}, testCase.args...), svc)
		if result.err != nil {
			t.Fatalf("%v: %v (%s)", testCase.args, result.err, result.stderr)
		}
		if requests[len(requests)-1] != testCase.want {
			t.Fatalf("%v: request = %q, want %q", testCase.args, requests[len(requests)-1], testCase.want)
		}
	}
}

func TestAnalyticsMeasurementProtocolSecretCreateHidesValue(t *testing.T) {
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"name":        "properties/123/dataStreams/456/measurementProtocolSecrets/7",
			"displayName": "Server", "secretValue": "super-secret-value",
		})
	}))
	for _, args := range [][]string{
		{"analytics", "measurement-protocol-secrets", "create", "123/dataStreams/456", "--display-name=Server"},
		{"analytics", "measurement-protocol-secrets", "update", "123/dataStreams/456/measurementProtocolSecrets/7", "--display-name=Server2"},
	} {
		result := executeWithAnalyticsAdminAlphaTestService(t, append([]string{"--account=a@b.com", "--json"}, args...), svc)
		if result.err != nil {
			t.Fatalf("%v: %v", args, result.err)
		}
		if strings.Contains(result.stdout, "super-secret-value") || strings.Contains(result.stderr, "super-secret-value") {
			t.Fatalf("%v leaked the secret: %s %s", args, result.stdout, result.stderr)
		}
		if !strings.Contains(result.stdout, "secret_value_present") {
			t.Fatalf("%v missing presence marker: %s", args, result.stdout)
		}
	}
}

func TestAnalyticsAdminRuleWritesRejectUnsafeInputs(t *testing.T) {
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Fatalf("unsafe rule write reached Google: %s %s", r.Method, r.URL)
	}))
	for _, args := range [][]string{
		{"--read-only", "analytics", "channel-groups", "create", "123", "--display-name=Paid", "--grouping-rule-json=[{}]"},
		{"--read-only", "analytics", "event-edit-rules", "reorder", "123/dataStreams/456", "--rule-ids=7"},
		{"analytics", "channel-groups", "create", "properties/abc", "--display-name=Paid", "--grouping-rule-json=[{}]"},
		{"analytics", "event-rules", "create", "123/dataStreams/456", "--destination-event=x"},
		{"analytics", "event-edit-rules", "reorder", "123/dataStreams/456", "--rule-ids=../7"},
		{"analytics", "measurement-protocol-secrets", "update", "123/dataStreams/456", "--display-name=X"},
		{"analytics", "annotations", "update", "123/reportingDataAnnotations/7"},
		{"analytics", "annotations", "create", "123", "--title=X", "--date=not-a-date", "--annotation-color=BLUE"},
		{"analytics", "annotations", "create", "123", "--title=X", "--annotation-color=BLUE"},
		{"analytics", "annotations", "create", "123", "--title=X", "--annotation-color=BLUE", "--date=2026-12-01", "--date-range-json={}"},
		{"analytics", "annotations", "create", "123", "--title=X", "--annotation-color=#fff", "--date=2026-12-01"},
		{"analytics", "skadnetwork-schema", "create", "123/dataStreams/456", "--postback-windows-json={}"},
		{"analytics", "annotations", "create", "123", "--title=X", "--annotation-color=ORANGE", "--date=2026-12-01"},
	} {
		result := executeWithAnalyticsAdminAlphaTestService(t, append([]string{"--account=a@b.com", "--json"}, args...), svc)
		if result.err == nil {
			t.Fatalf("unsafe rule write accepted: %v", args)
		}
	}

	dry := executeWithAnalyticsAdminAlphaTestService(t, []string{"--account=a@b.com", "--json", "--dry-run", "analytics", "channel-groups", "create", "123", "--display-name=Paid", "--grouping-rule-json=[{}]"}, svc)
	if dry.err != nil {
		t.Fatalf("dry run failed: %v (%s)", dry.err, dry.stderr)
	}
}

func TestAnalyticsSKAdCreateBodyIsExact(t *testing.T) {
	var body map[string]any
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Query().Get("updateMask") != "" {
			t.Fatalf("unexpected create request %s %s", r.Method, r.URL)
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(body)
	}))
	windows := `{"postbackWindowOne":{"postbackWindowSettingsEnabled":true,"conversionValues":[{"coarseValue":"COARSE_VALUE_LOW","fineValue":0,"lockEnabled":false,"eventMappings":[{"eventName":"purchase","minEventCount":"1"}]}]}}`
	result := executeWithAnalyticsAdminAlphaTestService(t, []string{"--account=a@b.com", "--json", "analytics", "skadnetwork-schema", "create", "123/dataStreams/456", "--postback-windows-json=" + windows}, svc)
	if result.err != nil {
		t.Fatalf("create failed: %v (%s)", result.err, result.stderr)
	}
	window, _ := body["postbackWindowOne"].(map[string]any)
	conversions, _ := window["conversionValues"].([]any)
	if len(conversions) != 1 {
		t.Fatalf("create body = %v", body)
	}
	conversion, _ := conversions[0].(map[string]any)
	if conversion["fineValue"] != float64(0) || conversion["lockEnabled"] != false {
		t.Fatalf("create lost nested values: %v", conversion)
	}
	if _, present := body["name"]; present {
		t.Fatalf("create body must not carry name: %v", body)
	}
}

func TestAnalyticsSKAdExplicitFalseAndWindowsReachWire(t *testing.T) {
	var bodies []map[string]any
	var masks []string
	svc := newAnalyticsAdminAlphaTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		bodies = append(bodies, body)
		masks = append(masks, r.URL.Query().Get("updateMask"))
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(body)
	}))

	for _, args := range [][]string{
		{"analytics", "skadnetwork-schema", "update", "123/dataStreams/456/sKAdNetworkConversionValueSchema/7", "--apply-conversion-values=false"},
		{"analytics", "skadnetwork-schema", "update", "123/dataStreams/456/sKAdNetworkConversionValueSchema/7", `--postback-windows-json={"postbackWindowOne":{"postbackWindowSettingsEnabled":true,"conversionValues":[{"coarseValue":"COARSE_VALUE_LOW","fineValue":0,"lockEnabled":false,"eventMappings":[{"eventName":"purchase","minEventCount":"1"}]}]},"postbackWindowTwo":{}}`, "--apply-conversion-values=false"},
	} {
		result := executeWithAnalyticsAdminAlphaTestService(t, append([]string{"--account=a@b.com", "--json"}, args...), svc)
		if result.err != nil {
			t.Fatalf("%v: %v (%s)", args, result.err, result.stderr)
		}
	}
	if masks[0] != "apply_conversion_values" || masks[1] != "postback_window_one,postback_window_two,apply_conversion_values" {
		t.Fatalf("update masks = %v", masks)
	}
	if value, present := bodies[0]["applyConversionValues"]; !present || value != false {
		t.Fatalf("explicit false not serialized: %v", bodies[0])
	}
	window, _ := bodies[1]["postbackWindowOne"].(map[string]any)
	if window == nil {
		t.Fatalf("window one missing: %v", bodies[1])
	}
	conversions, _ := window["conversionValues"].([]any)
	if len(conversions) != 1 {
		t.Fatalf("conversion values missing: %v", window)
	}
	conversion, _ := conversions[0].(map[string]any)
	if conversion["fineValue"] != float64(0) || conversion["lockEnabled"] != false {
		t.Fatalf("explicit nested zero/false not serialized: %v", conversion)
	}
	if bodies[1]["applyConversionValues"] != false {
		t.Fatalf("combined apply false missing: %v", bodies[1])
	}
	if _, ok := bodies[1]["postbackWindowTwo"]; !ok {
		t.Fatalf("window two missing: %v", bodies[1])
	}
}
