package runner

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"reflect"
	"strings"
)

// admitInvocationSpecificRequest runs the extra body/query admissions that
// nativeRequestGuard applies after its common host, scope, method and grant
// checks. Keeping the dispatch here keeps the shared request guard under its
// complexity limit without weakening any admission.
func admitInvocationSpecificRequest(invocation *ToolInvocation, request *http.Request) error {
	switch invocation.Name {
	case "analytics_properties_list":
		return admitAnalyticsPropertyInventory(invocation, request)
	case "analytics_properties_create":
		return admitAnalyticsPropertyCreate(invocation, request)
	case "analytics_audience-exports_create":
		return admitAnalyticsAudienceExportCreate(invocation, request)
	case "analytics_report-tasks_create", "analytics_audience-lists_create", "analytics_recurring-audience-lists_create":
		return admitAnalyticsDataAlphaRequest(invocation, request)
	case "analytics_calculated-metrics_create":
		return admitAnalyticsCalculatedMetricCreate(invocation, request)
	case "analytics_skadnetwork-schema_create":
		return admitAnalyticsSKAdCreate(invocation, request)
	case "analytics_skadnetwork-schema_update":
		return admitAnalyticsSKAdUpdate(invocation, request)
	case "bigquery_saved_report":
		return admitBigQuerySavedReport(invocation, request)
	case "searchconsole_verification_token":
		return admitSiteVerificationRequest(invocation, request, false)
	case "searchconsole_verification_verify":
		return admitSiteVerificationRequest(invocation, request, true)
	default:
		return nil
	}
}

// readRequestJSONBody decodes a bounded request body and restores it so the
// Google client can send the exact bytes that were inspected.
func readRequestJSONBody(request *http.Request) (map[string]any, error) {
	if request == nil || request.Body == nil {
		return nil, invalidf("missing request body")
	}

	payload, err := io.ReadAll(io.LimitReader(request.Body, 1<<20))
	_ = request.Body.Close()

	request.Body = io.NopCloser(bytes.NewReader(payload))

	if err != nil {
		return nil, invalidf("unreadable request body")
	}

	var body map[string]any
	if json.Unmarshal(payload, &body) != nil || body == nil {
		return nil, invalidf("invalid request body")
	}

	return body, nil
}

// admitSiteVerificationRequest pins the Site Verification wire body to the
// fixed DNS TXT flow for the selected domain. The least-privilege verify_only
// grant must never be able to record or delegate another owner, so an `owners`
// field is rejected rather than forwarded.
// admitAnalyticsAudienceExportCreate pins the export wire body to the exact
// audience and dimension list approved in the invocation. Google assigns the
// export name, so a body name is rejected rather than forwarded.
func admitAnalyticsAudienceExportCreate(invocation *ToolInvocation, request *http.Request) error {
	body, err := readRequestJSONBody(request)
	if err != nil {
		return err
	}

	audience, _ := invocation.Arguments["audience"].(string)
	if body["audience"] != audience {
		return invalidf("audience export body does not match the approved audience")
	}

	for key := range body {
		if key != "audience" && key != "dimensions" {
			return invalidf("unexpected audience export body field")
		}
	}

	raw, _ := invocation.Arguments["dimensions"].(string)
	approved := strings.Split(raw, ",")

	values, _ := body["dimensions"].([]any)
	if len(approved) != len(values) {
		return invalidf("audience export dimensions do not match the approved list")
	}

	for i, value := range values {
		dimension, _ := value.(map[string]any)
		if dimension["dimensionName"] != strings.TrimSpace(approved[i]) || len(dimension) != 1 {
			return invalidf("audience export dimensions do not match the approved list")
		}
	}

	return nil
}

// admitAnalyticsCalculatedMetricCreate pins the write body to the exact
// calculatedMetricId, displayName, formula and metricUnit approved in the
// invocation.
func admitAnalyticsCalculatedMetricCreate(invocation *ToolInvocation, request *http.Request) error {
	body, err := readRequestJSONBody(request)
	if err != nil {
		return err
	}

	for key := range body {
		switch key {
		case "calculatedMetricId", "displayName", "description", "formula", "metricUnit":
		default:
			return invalidf("unexpected calculated metric body field")
		}
	}

	for arg, field := range map[string]string{
		"calculated_metric_id": "calculatedMetricId",
		"display_name":         "displayName",
		"formula":              "formula",
		"metric_unit":          "metricUnit",
	} {
		approved, _ := invocation.Arguments[arg].(string)
		if body[field] != approved {
			return invalidf("calculated metric body does not match the approved arguments")
		}
	}

	return nil
}

// admitAnalyticsSKAdCreate requires an enabled postbackWindowOne with its
// bounded conversion values and pins the full window/apply set to the
// approved invocation arguments.
func admitAnalyticsSKAdCreate(invocation *ToolInvocation, request *http.Request) error {
	body, err := readRequestJSONBody(request)
	if err != nil {
		return err
	}

	for key := range body {
		switch key {
		case "postbackWindowOne", "postbackWindowTwo", "postbackWindowThree", "applyConversionValues":
		default:
			return invalidf("unexpected SKAdNetwork schema body field")
		}
	}

	approvedWindows := map[string]any{}
	if raw := analyticsDataAlphaStringArg(invocation.Arguments["postback_windows_json"], ""); raw != "" {
		if json.Unmarshal([]byte(raw), &approvedWindows) != nil || approvedWindows == nil {
			return invalidf("invalid approved postback windows")
		}
	}

	bodyWindows := map[string]any{}

	for _, key := range []string{"postbackWindowOne", "postbackWindowTwo", "postbackWindowThree"} {
		if value, present := body[key]; present {
			bodyWindows[key] = value
		}
	}

	if _, present := bodyWindows["postbackWindowOne"]; !present {
		return invalidf("postbackWindowOne is required on create")
	}

	if len(bodyWindows) != len(approvedWindows) {
		return invalidf("SKAdNetwork window presence does not match the approved arguments")
	}

	for key, value := range bodyWindows {
		approved, exists := approvedWindows[key]
		if !exists || !reflect.DeepEqual(value, approved) {
			return invalidf("SKAdNetwork window does not match the approved arguments")
		}

		if err := validateSKAdWindow(value, key); err != nil {
			return err
		}
	}

	approvedApply := analyticsDataAlphaStringArg(invocation.Arguments["apply_conversion_values"], "")

	bodyApply, applyPresent := body["applyConversionValues"]
	if (approvedApply == "") != !applyPresent {
		return invalidf("SKAdNetwork apply presence does not match the approved arguments")
	}

	if applyPresent {
		expected := approvedApply == "true"
		if approvedApply != "true" && approvedApply != "false" || bodyApply != expected {
			return invalidf("SKAdNetwork apply flag does not match the approved arguments")
		}
	}

	return nil
}

func admitAnalyticsSKAdUpdate(invocation *ToolInvocation, request *http.Request) error {
	body, err := readRequestJSONBody(request)
	if err != nil {
		return err
	}

	for key := range body {
		switch key {
		case "name":
		case "postbackWindowOne", "postbackWindowTwo", "postbackWindowThree", "applyConversionValues":
		default:
			return invalidf("unexpected SKAdNetwork schema body field")
		}
	}

	approvedWindows := map[string]any{}
	if raw := analyticsDataAlphaStringArg(invocation.Arguments["postback_windows_json"], ""); raw != "" {
		if json.Unmarshal([]byte(raw), &approvedWindows) != nil || approvedWindows == nil {
			return invalidf("invalid approved postback windows")
		}
	}

	bodyWindows := map[string]any{}

	for _, key := range []string{"postbackWindowOne", "postbackWindowTwo", "postbackWindowThree"} {
		if value, present := body[key]; present {
			bodyWindows[key] = value
		}
	}

	if len(bodyWindows) != len(approvedWindows) {
		return invalidf("SKAdNetwork window presence does not match the approved arguments")
	}

	for key, value := range bodyWindows {
		approved, exists := approvedWindows[key]
		if !exists || !reflect.DeepEqual(value, approved) {
			return invalidf("SKAdNetwork window does not match the approved arguments")
		}

		if err := validateSKAdWindow(value, key); err != nil {
			return err
		}
	}

	approvedApply := analyticsDataAlphaStringArg(invocation.Arguments["apply_conversion_values"], "")

	bodyApply, applyPresent := body["applyConversionValues"]
	if (approvedApply == "") != !applyPresent {
		return invalidf("SKAdNetwork apply presence does not match the approved arguments")
	}

	if applyPresent {
		expected := approvedApply == "true"
		if approvedApply != "true" && approvedApply != "false" || bodyApply != expected {
			return invalidf("SKAdNetwork apply flag does not match the approved arguments")
		}
	}

	if len(bodyWindows) == 0 && !applyPresent {
		return invalidf("at least one SKAdNetwork schema field must change")
	}

	return nil
}

func validateSKAdWindow(value any, key string) error {
	window, ok := value.(map[string]any)
	if !ok {
		return invalidf("invalid SKAdNetwork window body")
	}

	enabled := false

	if raw, present := window["postbackWindowSettingsEnabled"]; present {
		flag, flagOK := raw.(bool)
		if !flagOK {
			return invalidf("invalid postback window enabled flag")
		}
		enabled = flag
	}

	if key == "postbackWindowOne" && !enabled {
		return invalidf("postbackWindowOne must be enabled")
	}

	conversions, present := window["conversionValues"]

	values, ok := conversions.([]any)
	if present && !ok {
		return invalidf("invalid conversion values")
	}

	if enabled && len(values) == 0 {
		return invalidf("enabled postback windows require conversionValues")
	}

	if present && len(values) > 128 {
		return invalidf("conversionValues accepts at most 128 entries")
	}

	for _, item := range values {
		conversion, ok := item.(map[string]any)
		if !ok {
			return invalidf("invalid conversion value entry")
		}

		coarse, _ := conversion["coarseValue"].(string)
		if !validSKAdCoarseValue(coarse) {
			return invalidf("conversion values require a valid coarseValue")
		}

		fine, hasFine := conversion["fineValue"]
		if key == "postbackWindowOne" {
			if !hasFine {
				return invalidf("postbackWindowOne conversion values require fineValue")
			}

			number, ok := fine.(float64)
			if !ok || number < 0 || number > 63 || number != float64(int64(number)) {
				return invalidf("fineValue must be an integer 0-63")
			}
		} else if hasFine {
			return invalidf("fineValue is only valid for postbackWindowOne")
		}

		if _, present := conversion["lockEnabled"]; present {
			if _, ok := conversion["lockEnabled"].(bool); !ok {
				return invalidf("invalid lockEnabled")
			}
		}

		if enabled {
			mappings, _ := conversion["eventMappings"].([]any)
			if len(mappings) < 1 || len(mappings) > 3 {
				return invalidf("enabled conversion values require 1-3 eventMappings")
			}

			for _, mapping := range mappings {
				mapped, ok := mapping.(map[string]any)
				if !ok {
					return invalidf("invalid event mapping")
				}

				if name, _ := mapped["eventName"].(string); strings.TrimSpace(name) == "" {
					return invalidf("event mappings require eventName")
				}
				_, minCount := mapped["minEventCount"]
				_, maxCount := mapped["maxEventCount"]
				_, minValue := mapped["minEventValue"]
				_, maxValue := mapped["maxEventValue"]

				if !minCount && !maxCount && !minValue && !maxValue {
					return invalidf("event mappings require at least one min/max value")
				}
			}
		}
	}

	return nil
}

func validSKAdCoarseValue(value string) bool {
	switch value {
	case "COARSE_VALUE_LOW", "COARSE_VALUE_MEDIUM", "COARSE_VALUE_HIGH":
		return true
	default:
		return false
	}
}

func admitSiteVerificationRequest(invocation *ToolInvocation, request *http.Request, verify bool) error {
	domain, _ := invocation.Arguments["domain"].(string)
	if !validVerificationDomain(domain) {
		return invalidf("invalid verification domain")
	}

	body, err := readRequestJSONBody(request)
	if err != nil {
		return err
	}

	if _, present := body["owners"]; present {
		return invalidf("owner delegation is not permitted")
	}

	site, _ := body["site"].(map[string]any)
	if site["type"] != "INET_DOMAIN" || site["identifier"] != domain {
		return invalidf("verification body does not match the selected domain")
	}

	if verify {
		if len(body) != 1 {
			return invalidf("unexpected verification body fields")
		}

		methods := request.URL.Query()["verificationMethod"]
		if len(methods) != 1 || methods[0] != "DNS_TXT" {
			return invalidf("verification requires DNS_TXT only")
		}

		return nil
	}

	if body["verificationMethod"] != "DNS_TXT" || len(body) != 2 {
		return invalidf("verification token requires DNS_TXT only")
	}

	return nil
}
