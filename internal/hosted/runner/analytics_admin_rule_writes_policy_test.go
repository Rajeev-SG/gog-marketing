package runner

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAnalyticsRuleWriteBindings(t *testing.T) {
	streamArgs := map[string]any{"property": "properties/123", "resource_id": "456"}
	cases := []struct {
		name   string
		args   map[string]any
		method string
		path   string
	}{
		{"analytics_channel-groups_create", map[string]any{"property": "properties/123"}, http.MethodPost, "/v1alpha/properties/123/channelGroups"},
		{"analytics_channel-groups_update", map[string]any{"property": "properties/123", "resource_id": "7"}, http.MethodPatch, "/v1alpha/properties/123/channelGroups/7"},
		{"analytics_event-rules_create", streamArgs, http.MethodPost, "/v1alpha/properties/123/dataStreams/456/eventCreateRules"},
		{"analytics_event-rules_update", map[string]any{"property": "properties/123", "resource_id": "456", "rule_id": "7"}, http.MethodPatch, "/v1alpha/properties/123/dataStreams/456/eventCreateRules/7"},
		{"analytics_event-edit-rules_create", streamArgs, http.MethodPost, "/v1alpha/properties/123/dataStreams/456/eventEditRules"},
		{"analytics_event-edit-rules_update", map[string]any{"property": "properties/123", "resource_id": "456", "rule_id": "7"}, http.MethodPatch, "/v1alpha/properties/123/dataStreams/456/eventEditRules/7"},
		{"analytics_event-edit-rules_reorder", streamArgs, http.MethodPost, "/v1alpha/properties/123/dataStreams/456/eventEditRules:reorder"},
		{"analytics_measurement-protocol-secrets_create", streamArgs, http.MethodPost, "/v1alpha/properties/123/dataStreams/456/measurementProtocolSecrets"},
		{"analytics_measurement-protocol-secrets_update", map[string]any{"property": "properties/123", "resource_id": "456", "item_id": "7"}, http.MethodPatch, "/v1alpha/properties/123/dataStreams/456/measurementProtocolSecrets/7"},
		{"analytics_annotations_create", map[string]any{"property": "properties/123"}, http.MethodPost, "/v1alpha/properties/123/reportingDataAnnotations"},
		{"analytics_annotations_update", map[string]any{"property": "properties/123", "resource_id": "7"}, http.MethodPatch, "/v1alpha/properties/123/reportingDataAnnotations/7"},
		{"analytics_skadnetwork-schema_create", streamArgs, http.MethodPost, "/v1alpha/properties/123/dataStreams/456/sKAdNetworkConversionValueSchema"},
		{"analytics_skadnetwork-schema_update", map[string]any{"property": "properties/123", "resource_id": "456", "schema_id": "7"}, http.MethodPatch, "/v1alpha/properties/123/dataStreams/456/sKAdNetworkConversionValueSchema/7"},
	}

	for _, testCase := range cases {
		binding, ok := nativeBinding(testCase.name)
		if !ok || !binding.Write || binding.destructive {
			t.Fatalf("%s binding = %+v", testCase.name, binding)
		}

		if len(binding.methods) != 1 || binding.methods[0] != testCase.method {
			t.Fatalf("%s methods = %v", testCase.name, binding.methods)
		}

		paths, err := binding.argumentPaths(testCase.args)
		if err != nil || paths[0] != testCase.path {
			t.Fatalf("%s path = %v, err = %v", testCase.name, paths, err)
		}
	}
}

func TestAdmitAnalyticsSKAdUpdate(t *testing.T) {
	windowOne := `{"postbackWindowSettingsEnabled":true,"conversionValues":[{"coarseValue":"COARSE_VALUE_LOW","fineValue":0,"lockEnabled":false,"eventMappings":[{"eventName":"purchase","minEventCount":"1"}]}]}`
	invocation := &ToolInvocation{
		Name: "analytics_skadnetwork-schema_update",
		Arguments: map[string]any{
			"property": "properties/123", "resource_id": "456", "schema_id": "7",
			"postback_windows_json":   `{"postbackWindowOne":` + windowOne + `,"postbackWindowTwo":{}}`,
			"apply_conversion_values": "false",
		},
	}

	valid := `{"name":"x","applyConversionValues":false,"postbackWindowOne":` + windowOne + `,"postbackWindowTwo":{}}`
	if err := admitAnalyticsSKAdUpdate(invocation, httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/", strings.NewReader(valid))); err != nil {
		t.Fatalf("valid combined schema update rejected: %v", err)
	}

	for _, body := range []string{
		`{"name":"x","applyConversionValues":false,"postbackWindowOne":` + windowOne + `,"postbackWindowThree":{}}`,
		`{"name":"x","applyConversionValues":true,"postbackWindowOne":` + windowOne + `,"postbackWindowTwo":{}}`,
		`{"name":"x","applyConversionValues":false,"postbackWindowOne":{"postbackWindowSettingsEnabled":true,"conversionValues":[{"coarseValue":"COARSE_VALUE_LOW","fineValue":1,"eventMappings":[{"eventName":"purchase","minEventCount":"1"}]}]},"postbackWindowTwo":{}}`,
		`{"name":"x","postbackWindowOne":` + windowOne + `,"postbackWindowTwo":{}}`,
		`{"name":"x","applyConversionValues":false,"postbackWindowOne":{"postbackWindowSettingsEnabled":true,"conversionValues":[]},"postbackWindowTwo":{}}`,
		`{"name":"x","applyConversionValues":false,"postbackWindowOne":{"postbackWindowSettingsEnabled":false},"postbackWindowTwo":{}}`,
	} {
		if err := admitAnalyticsSKAdUpdate(invocation, httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/", strings.NewReader(body))); err == nil {
			t.Fatalf("unapproved schema update accepted: %s", body)
		}
	}

	applyOff := &ToolInvocation{
		Name: "analytics_skadnetwork-schema_update",
		Arguments: map[string]any{
			"property": "properties/123", "resource_id": "456", "schema_id": "7",
			"apply_conversion_values": "false",
		},
	}
	if err := admitAnalyticsSKAdUpdate(applyOff, httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/", strings.NewReader(`{"name":"x","applyConversionValues":false}`))); err != nil {
		t.Fatalf("explicit false apply rejected: %v", err)
	}
}

func TestAdmitAnalyticsSKAdCreate(t *testing.T) {
	windowOne := `{"postbackWindowSettingsEnabled":true,"conversionValues":[{"coarseValue":"COARSE_VALUE_LOW","fineValue":0,"lockEnabled":false,"eventMappings":[{"eventName":"purchase","minEventCount":"1"}]}]}`
	invocation := &ToolInvocation{
		Name: "analytics_skadnetwork-schema_create",
		Arguments: map[string]any{
			"property": "properties/123", "resource_id": "456",
			"postback_windows_json":   `{"postbackWindowOne":` + windowOne + `}`,
			"apply_conversion_values": "false",
		},
	}

	valid := `{"applyConversionValues":false,"postbackWindowOne":` + windowOne + `}`
	if err := admitAnalyticsSKAdCreate(invocation, httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/", strings.NewReader(valid))); err != nil {
		t.Fatalf("valid schema create rejected: %v", err)
	}

	for _, body := range []string{
		`{"postbackWindowTwo":{}}`,
		`{"postbackWindowOne":{"postbackWindowSettingsEnabled":false}}`,
		`{"postbackWindowOne":{"postbackWindowSettingsEnabled":true,"conversionValues":[]}}`,
		`{"postbackWindowOne":` + windowOne + `,"unexpected":true}`,
		`{"applyConversionValues":true,"postbackWindowOne":` + windowOne + `}`,
		`{"postbackWindowOne":` + windowOne + `}`,
		`{"applyConversionValues":false,"postbackWindowOne":` + strings.Replace(windowOne, `"fineValue":0`, `"fineValue":1`, 1) + `}`,
		`{"applyConversionValues":false,"postbackWindowOne":` + windowOne + `,"postbackWindowTwo":{"conversionValues":{}}}`,
	} {
		if err := admitAnalyticsSKAdCreate(invocation, httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/", strings.NewReader(body))); err == nil {
			t.Fatalf("invalid schema create accepted: %s", body)
		}
	}
}
