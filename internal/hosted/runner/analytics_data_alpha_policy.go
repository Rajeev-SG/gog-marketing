package runner

import (
	"net/http"
	"regexp"
	"strconv"
	"strings"
)

// GA4 Data API v1alpha quota, report-task and audience-list tools. The
// generated Go client omits these methods, so the native adapter uses fixed
// typed REST calls; the runner still binds exact paths and property grants.
const analyticsDataAlphaHost = "analyticsdata.googleapis.com"

var analyticsDataAlphaResourceID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$`)

func nativeAnalyticsDataAlphaBindings() []NativeToolBinding {
	bindings := []NativeToolBinding{
		{
			Name: "analytics_quotas_get", Service: ServiceAnalytics,
			ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty,
			hosts: []string{analyticsDataAlphaHost}, scopes: []string{analyticsExtensionReadScope},
			methods: []string{http.MethodGet}, paths: exactPaths("", ""),
			argumentPaths: func(args map[string]any) ([]string, error) {
				property, err := analyticsDataAlphaPropertyArg(args)
				if err != nil {
					return nil, err
				}

				return []string{"/v1alpha/" + property + "/propertyQuotasSnapshot"}, nil
			},
		},
		analyticsDataAlphaListBinding("analytics_report-tasks_list", "reportTasks", http.MethodGet),
		analyticsDataAlphaItemBinding("analytics_report-tasks_get", "reportTasks", http.MethodGet),
		analyticsDataAlphaItemBinding("analytics_report-tasks_query", "reportTasks", http.MethodPost),
		analyticsDataAlphaCreateBinding("analytics_report-tasks_create", "reportTasks", http.MethodPost),
		analyticsDataAlphaListBinding("analytics_audience-lists_list", "audienceLists", http.MethodGet),
		analyticsDataAlphaItemBinding("analytics_audience-lists_get", "audienceLists", http.MethodGet),
		analyticsDataAlphaCreateBinding("analytics_audience-lists_create", "audienceLists", http.MethodPost),
		analyticsDataAlphaListBinding("analytics_recurring-audience-lists_list", "recurringAudienceLists", http.MethodGet),
		analyticsDataAlphaItemBinding("analytics_recurring-audience-lists_get", "recurringAudienceLists", http.MethodGet),
		analyticsDataAlphaCreateBinding("analytics_recurring-audience-lists_create", "recurringAudienceLists", http.MethodPost),
	}

	return bindings
}

func analyticsDataAlphaPropertyArg(args map[string]any) (string, error) {
	property, _ := args["property"].(string)
	if !canonicalPropertyID.MatchString(property) {
		return "", invalidf("invalid property selector")
	}

	return property, nil
}

func analyticsDataAlphaResourceArg(args map[string]any) (string, string, error) {
	property, err := analyticsDataAlphaPropertyArg(args)
	if err != nil {
		return "", "", err
	}

	id, _ := args["resource_id"].(string)
	if !analyticsDataAlphaResourceID.MatchString(id) {
		return "", "", invalidf("invalid analytics data child selector")
	}

	return property, id, nil
}

func analyticsDataAlphaListBinding(name, collection, method string) NativeToolBinding {
	return NativeToolBinding{
		Name: name, Service: ServiceAnalytics,
		ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty,
		hosts: []string{analyticsDataAlphaHost}, scopes: []string{analyticsExtensionReadScope},
		methods: []string{method}, paths: exactPaths("", ""),
		argumentPaths: func(args map[string]any) ([]string, error) {
			property, err := analyticsDataAlphaPropertyArg(args)
			if err != nil {
				return nil, err
			}

			return []string{"/v1alpha/" + property + "/" + collection}, nil
		},
	}
}

func analyticsDataAlphaItemBinding(name, collection, method string) NativeToolBinding {
	return NativeToolBinding{
		Name: name, Service: ServiceAnalytics,
		ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty,
		hosts: []string{analyticsDataAlphaHost}, scopes: []string{analyticsExtensionReadScope},
		methods: []string{method}, paths: exactPaths("", ""), destructive: collection == "audienceLists" && method == http.MethodPost,
		argumentPaths: func(args map[string]any) ([]string, error) {
			property, id, err := analyticsDataAlphaResourceArg(args)
			if err != nil {
				return nil, err
			}

			path := "/v1alpha/" + property + "/" + collection + "/" + id
			if method == http.MethodPost {
				path += ":query"
			}

			return []string{path}, nil
		},
	}
}

func analyticsDataAlphaCreateBinding(name, collection, method string) NativeToolBinding {
	return NativeToolBinding{
		Name: name, Service: ServiceAnalytics,
		ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty, Write: true,
		hosts: []string{analyticsDataAlphaHost}, scopes: []string{analyticsExtensionReadScope},
		methods: []string{method}, paths: exactPaths("", ""),
		argumentPaths: func(args map[string]any) ([]string, error) {
			property, err := analyticsDataAlphaPropertyArg(args)
			if err != nil {
				return nil, err
			}

			return []string{"/v1alpha/" + property + "/" + collection}, nil
		},
	}
}

func analyticsDataAlphaNamesMatch(values []any, raw any) bool {
	approved := strings.Split(analyticsDataAlphaStringArg(raw, ""), ",")
	if len(approved) != len(values) {
		return false
	}

	for i, value := range values {
		entry, _ := value.(map[string]any)

		name, _ := entry["name"].(string)
		if name == "" {
			name, _ = entry["dimensionName"].(string)
		}

		if name != strings.TrimSpace(approved[i]) || len(entry) != 1 {
			return false
		}
	}

	return true
}

func analyticsDataAlphaStringArg(value any, fallback string) string {
	text, _ := value.(string)
	if text = strings.TrimSpace(text); text == "" {
		return fallback
	}

	return text
}

func analyticsDataAlphaIntArg(value any, fallback int64) (int64, bool) {
	switch typed := value.(type) {
	case nil:
		return fallback, true
	case int:
		return int64(typed), true
	case int64:
		return typed, true
	case float64:
		return int64(typed), typed == float64(int64(typed))
	case string:
		parsed, err := strconv.ParseInt(strings.TrimSpace(typed), 10, 64)
		if err != nil {
			return 0, false
		}

		return parsed, true
	default:
		return 0, false
	}
}

func dateRangeLimit(value any) int64 {
	text, _ := value.(string)

	parsed, err := strconv.ParseInt(strings.TrimSpace(text), 10, 64)
	if err != nil {
		return 0
	}

	return parsed
}

// admitAnalyticsDataAlphaRequest pins write bodies to the approved fields. The
// model cannot add a webhook, change the property or inject unknown fields.
func admitAnalyticsDataAlphaRequest(invocation *ToolInvocation, request *http.Request) error {
	if invocation == nil || request == nil || request.URL == nil {
		return invalidf("missing analytics data request")
	}

	body, err := readRequestJSONBody(request)
	if err != nil {
		return err
	}

	switch invocation.Name {
	case "analytics_report-tasks_create":
		if len(body) != 1 {
			return invalidf("unexpected report task body field")
		}

		definition, ok := body["reportDefinition"].(map[string]any)
		if !ok {
			return invalidf("report task requires a report definition")
		}

		for key := range definition {
			if key != "dimensions" && key != "metrics" && key != "dateRanges" && key != "limit" {
				return invalidf("unexpected report definition field")
			}
		}

		dimensions, _ := definition["dimensions"].([]any)

		metrics, _ := definition["metrics"].([]any)
		if len(dimensions) == 0 || len(metrics) == 0 {
			return invalidf("report task requires dimensions and metrics")
		}

		if !analyticsDataAlphaNamesMatch(dimensions, invocation.Arguments["dimensions"]) ||
			!analyticsDataAlphaNamesMatch(metrics, invocation.Arguments["metrics"]) {
			return invalidf("report task fields do not match the approved arguments")
		}

		dateRanges, _ := definition["dateRanges"].([]any)
		if len(dateRanges) != 1 {
			return invalidf("report task requires one date range")
		}

		dateRange, _ := dateRanges[0].(map[string]any)
		if dateRange["startDate"] != analyticsDataAlphaStringArg(invocation.Arguments["from"], "28daysAgo") ||
			dateRange["endDate"] != analyticsDataAlphaStringArg(invocation.Arguments["to"], "today") {
			return invalidf("report task date range does not match the approved arguments")
		}

		limit, ok := analyticsDataAlphaIntArg(invocation.Arguments["limit"], 10000)
		if !ok || dateRangeLimit(definition["limit"]) != limit {
			return invalidf("report task limit does not match the approved arguments")
		}
	case "analytics_audience-lists_create", "analytics_recurring-audience-lists_create":
		for key := range body {
			if key != "audience" && key != "dimensions" {
				return invalidf("unexpected audience list body field")
			}
		}

		audience, _ := body["audience"].(string)

		approved, _ := invocation.Arguments["audience"].(string)
		if audience != approved || !strings.Contains(audience, "/audiences/") {
			return invalidf("audience list body does not match the approved audience")
		}

		dimensions, _ := body["dimensions"].([]any)
		if !analyticsDataAlphaNamesMatch(dimensions, invocation.Arguments["dimensions"]) {
			return invalidf("audience list dimensions do not match the approved arguments")
		}
	}

	return nil
}
