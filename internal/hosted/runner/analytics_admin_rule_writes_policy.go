package runner

import "net/http"

// GA4 Admin nested-rule writes. All paths are rebuilt from the granted
// property/stream and a validated child ID; bodies are typed by the native
// handlers and approved by exact arguments.
func nativeAnalyticsRuleWriteBindings() []NativeToolBinding {
	return []NativeToolBinding{
		analyticsRulePropertyBinding("analytics_channel-groups_create", "channelGroups", http.MethodPost, false),
		analyticsRulePropertyBinding("analytics_channel-groups_update", "channelGroups", http.MethodPatch, true),
		analyticsRulePropertyBinding("analytics_annotations_create", "reportingDataAnnotations", http.MethodPost, false),
		analyticsRulePropertyBinding("analytics_annotations_update", "reportingDataAnnotations", http.MethodPatch, true),
		analyticsRuleStreamBinding("analytics_event-rules_create", "eventCreateRules", http.MethodPost, false),
		analyticsRuleStreamBinding("analytics_event-rules_update", "eventCreateRules", http.MethodPatch, true),
		analyticsRuleStreamBinding("analytics_event-edit-rules_create", "eventEditRules", http.MethodPost, false),
		analyticsRuleStreamBinding("analytics_event-edit-rules_update", "eventEditRules", http.MethodPatch, true),
		{
			Name: "analytics_event-edit-rules_reorder", Service: ServiceAnalytics,
			ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty, Write: true,
			hosts: []string{analyticsAlphaAdminHost}, scopes: []string{analyticsExtensionEditScope},
			methods: []string{http.MethodPost}, paths: exactPaths("", ""),
			argumentPaths: func(args map[string]any) ([]string, error) {
				stream, err := analyticsRuleStreamPath(args)
				if err != nil {
					return nil, err
				}

				return []string{"/v1alpha/" + stream + "/eventEditRules:reorder"}, nil
			},
		},
		analyticsRuleStreamItemBinding("analytics_measurement-protocol-secrets_create", "measurementProtocolSecrets", http.MethodPost, false),
		analyticsRuleStreamItemBinding("analytics_measurement-protocol-secrets_update", "measurementProtocolSecrets", http.MethodPatch, true),
		analyticsRuleStreamItemBinding("analytics_skadnetwork-schema_create", "sKAdNetworkConversionValueSchema", http.MethodPost, false),
		analyticsRuleStreamItemBinding("analytics_skadnetwork-schema_update", "sKAdNetworkConversionValueSchema", http.MethodPatch, true),
	}
}

func analyticsRulePropertyBinding(name, collection, method string, item bool) NativeToolBinding {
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

func analyticsRuleStreamPath(args map[string]any) (string, error) {
	property, _ := args["property"].(string)
	if !canonicalPropertyID.MatchString(property) {
		return "", invalidf("invalid property selector")
	}

	id, _ := args["resource_id"].(string)
	if !analyticsConfigChildID.MatchString(id) {
		return "", invalidf("invalid data stream selector")
	}

	return property + "/dataStreams/" + id, nil
}

func analyticsRuleStreamBinding(name, collection, method string, item bool) NativeToolBinding {
	return NativeToolBinding{
		Name: name, Service: ServiceAnalytics,
		ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty, Write: true,
		hosts: []string{analyticsAlphaAdminHost}, scopes: []string{analyticsExtensionEditScope},
		methods: []string{method}, paths: exactPaths("", ""),
		argumentPaths: func(args map[string]any) ([]string, error) {
			stream, err := analyticsRuleStreamPath(args)
			if err != nil {
				return nil, err
			}

			path := "/v1alpha/" + stream + "/" + collection

			if item {
				id, _ := args["rule_id"].(string)
				if !analyticsConfigChildID.MatchString(id) {
					return nil, invalidf("invalid rule selector")
				}

				path += "/" + id
			}

			return []string{path}, nil
		},
	}
}

func analyticsRuleStreamItemBinding(name, collection, method string, item bool) NativeToolBinding {
	return NativeToolBinding{
		Name: name, Service: ServiceAnalytics,
		ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty, Write: true,
		hosts: []string{analyticsAlphaAdminHost}, scopes: []string{analyticsExtensionEditScope},
		methods: []string{method}, paths: exactPaths("", ""),
		argumentPaths: func(args map[string]any) ([]string, error) {
			stream, err := analyticsRuleStreamPath(args)
			if err != nil {
				return nil, err
			}

			path := "/v1alpha/" + stream + "/" + collection

			if item {
				key := "item_id"
				if collection == "sKAdNetworkConversionValueSchema" {
					key = "schema_id"
				}

				id, _ := args[key].(string)
				if !analyticsConfigChildID.MatchString(id) {
					return nil, invalidf("invalid child selector")
				}

				path += "/" + id
			}

			return []string{path}, nil
		},
	}
}
