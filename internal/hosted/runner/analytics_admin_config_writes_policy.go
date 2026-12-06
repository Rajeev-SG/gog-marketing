package runner

import (
	"net/http"
	"regexp"
)

// GA4 Admin configuration writes. Each tool has a fixed path, analytics.edit,
// an exact account/property/stream grant and typed bodies from the native
// handlers. None deletes or changes access for another party.
var analyticsConfigChildID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$`)

func nativeAnalyticsConfigWriteBindings() []NativeToolBinding {
	return []NativeToolBinding{
		{
			Name: "analytics_account-resources_update", Service: ServiceAnalytics,
			ResourceType: analyticsAlphaParentAccount, ResourceArgument: analyticsAlphaParentAccount, Write: true,
			hosts: []string{analyticsAlphaAdminHost}, scopes: []string{analyticsExtensionEditScope},
			methods: []string{http.MethodPatch}, paths: exactPaths("", ""),
			argumentPaths: func(args map[string]any) ([]string, error) {
				account, _ := args["account"].(string)
				if !analyticsAccountResourcePattern.MatchString(account) {
					return nil, invalidf("invalid analytics account selector")
				}

				return []string{"/v1alpha/" + account}, nil
			},
		},
		analyticsConfigPropertyBinding("analytics_expanded-datasets_create", "expandedDataSets", http.MethodPost, false),
		analyticsConfigPropertyBinding("analytics_expanded-datasets_update", "expandedDataSets", http.MethodPatch, true),
		analyticsConfigPropertyBinding("analytics_calculated-metrics_create", "calculatedMetrics", http.MethodPost, false),
		analyticsConfigPropertyBinding("analytics_calculated-metrics_update", "calculatedMetrics", http.MethodPatch, true),
		analyticsConfigPropertyBinding("analytics_conversion-events_create", "conversionEvents", http.MethodPost, false),
		analyticsConfigPropertyBinding("analytics_conversion-events_update", "conversionEvents", http.MethodPatch, true),
		analyticsConfigPropertyBinding("analytics_subproperty-sync_update", "subpropertySyncConfigs", http.MethodPatch, true),
		analyticsConfigStreamBinding("analytics_datastreams_enhanced-measurement_update", "enhancedMeasurementSettings"),
		analyticsConfigStreamBinding("analytics_datastreams_data-redaction_update", "dataRedactionSettings"),
	}
}

func analyticsConfigPropertyBinding(name, collection, method string, item bool) NativeToolBinding {
	return NativeToolBinding{
		Name: name, Service: ServiceAnalytics,
		ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty, Write: true,
		hosts: []string{analyticsAlphaAdminHost}, scopes: []string{analyticsExtensionEditScope},
		methods: []string{method}, paths: exactPaths("", ""),
		argumentPaths: func(args map[string]any) ([]string, error) {
			property, _ := args["property"].(string)
			if !canonicalPropertyID.MatchString(property) {
				return nil, invalidf("invalid property selector")
			}

			path := "/v1alpha/" + property + "/" + collection

			if item {
				id, _ := args["resource_id"].(string)
				if !analyticsConfigChildID.MatchString(id) {
					return nil, invalidf("invalid Admin child selector")
				}

				path += "/" + id
			}

			return []string{path}, nil
		},
	}
}

func analyticsConfigStreamBinding(name, settings string) NativeToolBinding {
	return NativeToolBinding{
		Name: name, Service: ServiceAnalytics,
		ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty, Write: true,
		hosts: []string{analyticsAlphaAdminHost}, scopes: []string{analyticsExtensionEditScope},
		methods: []string{http.MethodPatch}, paths: exactPaths("", ""),
		argumentPaths: func(args map[string]any) ([]string, error) {
			property, _ := args["property"].(string)
			if !canonicalPropertyID.MatchString(property) {
				return nil, invalidf("invalid property selector")
			}

			id, _ := args["resource_id"].(string)
			if !analyticsConfigChildID.MatchString(id) {
				return nil, invalidf("invalid data stream selector")
			}

			return []string{"/v1alpha/" + property + "/dataStreams/" + id + "/" + settings}, nil
		},
	}
}
