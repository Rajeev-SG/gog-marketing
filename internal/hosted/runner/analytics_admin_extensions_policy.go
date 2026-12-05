package runner

import (
	"net/http"
	"regexp"
)

// GA4 Admin v1alpha extension bindings: audience, channel group, BigQuery link
// and event create rule reads plus the audience/property writes. Every path is
// rebuilt from the signed selectors; the model never supplies an Admin path.

const (
	analyticsExtensionAdminHost = "analyticsadmin.googleapis.com"
	analyticsExtensionEditScope = "analytics.edit"
	analyticsExtensionReadScope = "analytics.readonly"
)

var (
	analyticsExtensionAudienceID = regexp.MustCompile(`^[0-9]+$`)
	analyticsExtensionBigQueryID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$`)
	analyticsExtensionStreamPath = regexp.MustCompile(`^properties/([0-9]+)/dataStreams/[0-9]+$`)
)

func nativeAnalyticsAdminExtensionsBindings() []NativeToolBinding {
	audiencePath := func(property string) string { return "/v1alpha/" + property + "/audiences" }
	bindings := []NativeToolBinding{
		analyticsExtensionReadBinding("analytics_audiences_list", audiencePath, nil),
		analyticsExtensionReadBinding("analytics_audiences_get", audiencePath, analyticsExtensionAudienceID),
		analyticsExtensionWriteBinding("analytics_audiences_create", http.MethodPost, audiencePath),
		{
			Name: "analytics_audiences_update", Service: ServiceAnalytics, ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty, Write: true,
			hosts: []string{analyticsExtensionAdminHost}, scopes: []string{analyticsExtensionEditScope}, methods: []string{http.MethodPatch}, paths: exactPaths("", ""),
			argumentPaths: func(args map[string]any) ([]string, error) {
				path, err := analyticsExtensionAudiencePath(args, audiencePath)
				if err != nil {
					return nil, err
				}

				return []string{path}, nil
			},
		},
		{
			Name: "analytics_audiences_archive", Service: ServiceAnalytics, ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty, Write: true, destructive: true,
			hosts: []string{analyticsExtensionAdminHost}, scopes: []string{analyticsExtensionEditScope}, methods: []string{http.MethodPost}, paths: exactPaths("", ""),
			argumentPaths: func(args map[string]any) ([]string, error) {
				path, err := analyticsExtensionAudiencePath(args, audiencePath)
				if err != nil {
					return nil, err
				}

				return []string{path + ":archive"}, nil
			},
		},
	}

	for _, family := range []struct {
		command, api string
		id           *regexp.Regexp
	}{
		{"channel-groups", "channelGroups", analyticsExtensionAudienceID},
		{"bigquery-links", "bigQueryLinks", analyticsExtensionBigQueryID},
	} {
		path := func(property string) string { return "/v1alpha/" + property + "/" + family.api }
		bindings = append(bindings,
			analyticsExtensionReadBinding("analytics_"+family.command+"_list", path, nil),
			analyticsExtensionReadBinding("analytics_"+family.command+"_get", path, family.id),
		)
	}

	bindings = append(bindings, analyticsExtensionEventRuleBindings()...)

	return append(bindings, NativeToolBinding{
		Name: "analytics_properties_update", Service: ServiceAnalytics, ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty, Write: true,
		hosts: []string{analyticsExtensionAdminHost}, scopes: []string{analyticsExtensionEditScope}, methods: []string{http.MethodPatch}, paths: exactPaths("", ""),
		argumentPaths: func(args map[string]any) ([]string, error) {
			property, _ := args["property"].(string)
			if !canonicalPropertyID.MatchString(property) {
				return nil, invalidf("invalid property selector")
			}

			return []string{"/v1beta/" + property}, nil
		},
	})
}

func analyticsExtensionEventRuleBindings() []NativeToolBinding {
	streamParent := func(args map[string]any) (string, error) {
		property, _ := args["property"].(string)
		if !canonicalPropertyID.MatchString(property) {
			return "", invalidf("invalid property selector")
		}

		stream, _ := args["data_stream"].(string)

		match := analyticsExtensionStreamPath.FindStringSubmatch(stream)
		if match == nil || "properties/"+match[1] != property {
			return "", invalidf("data stream must belong to the granted property")
		}

		return stream, nil
	}

	return []NativeToolBinding{
		{
			Name: "analytics_event-rules_list", Service: ServiceAnalytics, ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty,
			hosts: []string{analyticsExtensionAdminHost}, scopes: []string{analyticsExtensionEditScope, analyticsExtensionReadScope}, methods: []string{http.MethodGet}, paths: exactPaths("", ""),
			argumentPaths: func(args map[string]any) ([]string, error) {
				stream, err := streamParent(args)
				if err != nil {
					return nil, err
				}

				return []string{"/v1alpha/" + stream + "/eventCreateRules"}, nil
			},
		},
		{
			Name: "analytics_event-rules_get", Service: ServiceAnalytics, ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty,
			hosts: []string{analyticsExtensionAdminHost}, scopes: []string{analyticsExtensionEditScope, analyticsExtensionReadScope}, methods: []string{http.MethodGet}, paths: exactPaths("", ""),
			argumentPaths: func(args map[string]any) ([]string, error) {
				stream, err := streamParent(args)
				if err != nil {
					return nil, err
				}

				id, _ := args["resource_id"].(string)
				if !analyticsExtensionAudienceID.MatchString(id) {
					return nil, invalidf("invalid event rule selector")
				}

				return []string{"/v1alpha/" + stream + "/eventCreateRules/" + id}, nil
			},
		},
	}
}

// analyticsExtensionReadBinding builds a read binding whose only path inputs are
// the granted canonical property and an optional numeric/alphanumeric child ID.
func analyticsExtensionReadBinding(name string, parentPath func(string) string, child *regexp.Regexp) NativeToolBinding {
	return NativeToolBinding{
		Name: name, Service: ServiceAnalytics, ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty,
		hosts: []string{analyticsExtensionAdminHost}, scopes: []string{analyticsExtensionEditScope, analyticsExtensionReadScope}, methods: []string{http.MethodGet}, paths: exactPaths("", ""),
		argumentPaths: func(args map[string]any) ([]string, error) {
			property, _ := args["property"].(string)
			if !canonicalPropertyID.MatchString(property) {
				return nil, invalidf("invalid property selector")
			}

			if child == nil {
				return []string{parentPath(property)}, nil
			}

			id, _ := args["resource_id"].(string)
			if !child.MatchString(id) {
				return nil, invalidf("invalid Admin child selector")
			}

			return []string{parentPath(property) + "/" + id}, nil
		},
	}
}

// analyticsExtensionWriteBinding builds a create binding whose parent path is
// rebuilt from the granted canonical property; the body is decoded by the typed
// CLI handler and cannot select another property.
func analyticsExtensionWriteBinding(name, method string, parentPath func(string) string) NativeToolBinding {
	return NativeToolBinding{
		Name: name, Service: ServiceAnalytics, ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty, Write: true,
		hosts: []string{analyticsExtensionAdminHost}, scopes: []string{analyticsExtensionEditScope}, methods: []string{method}, paths: exactPaths("", ""),
		argumentPaths: func(args map[string]any) ([]string, error) {
			property, _ := args["property"].(string)
			if !canonicalPropertyID.MatchString(property) {
				return nil, invalidf("invalid property selector")
			}

			return []string{parentPath(property)}, nil
		},
	}
}

func analyticsExtensionAudiencePath(args map[string]any, parentPath func(string) string) (string, error) {
	property, _ := args["property"].(string)
	if !canonicalPropertyID.MatchString(property) {
		return "", invalidf("invalid property selector")
	}

	id, _ := args["resource_id"].(string)
	if !analyticsExtensionAudienceID.MatchString(id) {
		return "", invalidf("invalid audience selector")
	}

	return parentPath(property) + "/" + id, nil
}
