package runner

import (
	"net/http"
	"strings"
)

// nativeAnalyticsReportingBindings covers the Analytics Data reporting methods
// added for the typed CLI. Every tool is read-only, bound to analytics.readonly
// and to the selected property path; payloads are validated by the typed CLI.
func nativeAnalyticsReportingBindings() []NativeToolBinding {
	operations := []struct {
		name, version, action string
	}{
		{"analytics_pivot", "v1beta", ":runPivotReport"},
		{"analytics_batch", "v1beta", ":batchRunReports"},
		{"analytics_batch_pivot", "v1beta", ":batchRunPivotReports"},
		{"analytics_funnel", "v1alpha", ":runFunnelReport"},
		{"analytics_compatibility", "v1beta", ":checkCompatibility"},
	}

	bindings := make([]NativeToolBinding, 0, len(operations))
	for _, operation := range operations {
		operation := operation
		bindings = append(bindings, NativeToolBinding{
			Name: operation.name, Service: ServiceAnalytics,
			ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty,
			hosts: []string{"analyticsdata.googleapis.com"}, scopes: []string{"analytics.readonly"},
			methods: []string{http.MethodPost}, paths: exactPaths("", ""),
			argumentPaths: func(args map[string]any) ([]string, error) {
				property, _ := args["property"].(string)
				if !canonicalPropertyID.MatchString(property) ||
					!positiveAnalyticsPropertyID.MatchString(strings.TrimPrefix(property, "properties/")) {
					return nil, invalidf("invalid property selector")
				}

				return []string{"/" + operation.version + "/" + property + operation.action}, nil
			},
		})
	}

	return bindings
}
