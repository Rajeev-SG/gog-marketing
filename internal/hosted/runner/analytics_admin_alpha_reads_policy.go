package runner

import (
	"net/http"
	"regexp"
	"strings"
)

// GA4 Admin v1alpha reads whose official methods accept only the already
// consented analytics.readonly/analytics.edit scopes. Paths are rebuilt from
// the granted property, stream or account; no Admin path comes from a model.
// Access-binding reads need analytics.manage.users.readonly and are therefore
// not bound here.

const (
	analyticsAlphaAdminHost     = "analyticsadmin.googleapis.com"
	analyticsAlphaParentAccount = "account"
	analyticsAlphaParentStream  = "stream"
	analyticsAlphaOperationGet  = "get"
	analyticsAlphaOperationList = "list"
)

type analyticsAlphaReadBindingSpec struct {
	Command string
	API     string
	Parent  string // property | account | stream
	List    bool
	Get     bool
}

var analyticsAlphaReadBindingSpecs = []analyticsAlphaReadBindingSpec{
	{Command: "adsense-links", API: "adSenseLinks", Parent: ResourceTypeProperty, List: true, Get: true},
	{Command: "calculated-metrics", API: "calculatedMetrics", Parent: ResourceTypeProperty, List: true, Get: true},
	{Command: "conversion-events", API: "conversionEvents", Parent: ResourceTypeProperty, List: true, Get: true},
	{Command: "dv360-links", API: "displayVideo360AdvertiserLinks", Parent: ResourceTypeProperty, List: true, Get: true},
	{Command: "dv360-link-proposals", API: "displayVideo360AdvertiserLinkProposals", Parent: ResourceTypeProperty, List: true, Get: true},
	{Command: "expanded-datasets", API: "expandedDataSets", Parent: ResourceTypeProperty, List: true, Get: true},
	{Command: "annotations", API: "reportingDataAnnotations", Parent: ResourceTypeProperty, List: true, Get: true},
	{Command: "rollup-source-links", API: "rollupPropertySourceLinks", Parent: ResourceTypeProperty, List: true, Get: true},
	{Command: "searchads-links", API: "searchAds360Links", Parent: ResourceTypeProperty, List: true, Get: true},
	{Command: "subproperty-filters", API: "subpropertyEventFilters", Parent: ResourceTypeProperty, List: true, Get: true},
	{Command: "subproperty-sync", API: "subpropertySyncConfigs", Parent: ResourceTypeProperty, List: true, Get: true},
	{Command: "firebase-links", API: "firebaseLinks", Parent: ResourceTypeProperty, List: true},
	{Command: "event-edit-rules", API: "eventEditRules", Parent: analyticsAlphaParentStream, List: true, Get: true},
	{Command: "measurement-protocol-secrets", API: "measurementProtocolSecrets", Parent: analyticsAlphaParentStream, List: true, Get: true},
	{Command: "skadnetwork-schema", API: "sKAdNetworkConversionValueSchema", Parent: analyticsAlphaParentStream, List: true, Get: true},
	{Command: "attribution", API: "attributionSettings", Parent: ResourceTypeProperty, Get: true},
	{Command: "google-signals", API: "googleSignalsSettings", Parent: ResourceTypeProperty, Get: true},
	{Command: "reporting-identity", API: "reportingIdentitySettings", Parent: ResourceTypeProperty, Get: true},
	{Command: "user-data-settings", API: "userProvidedDataSettings", Parent: ResourceTypeProperty, Get: true},
	{Command: "data-sharing", API: "dataSharingSettings", Parent: analyticsAlphaParentAccount, Get: true},
	{Command: "datastreams global-site-tag", API: "globalSiteTag", Parent: analyticsAlphaParentStream, Get: true},
	{Command: "datastreams enhanced-measurement", API: "enhancedMeasurementSettings", Parent: analyticsAlphaParentStream, Get: true},
	{Command: "datastreams data-redaction", API: "dataRedactionSettings", Parent: analyticsAlphaParentStream, Get: true},
}

var analyticsAlphaChildID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$`)

func nativeAnalyticsAlphaReadBindings() []NativeToolBinding {
	bindings := make([]NativeToolBinding, 0, len(analyticsAlphaReadBindingSpecs)*2)
	for _, spec := range analyticsAlphaReadBindingSpecs {
		if spec.List {
			bindings = append(bindings, analyticsAlphaReadBinding(spec, false))
		}

		if spec.Get {
			bindings = append(bindings, analyticsAlphaReadBinding(spec, true))
		}
	}

	return bindings
}

func analyticsAlphaReadBinding(spec analyticsAlphaReadBindingSpec, item bool) NativeToolBinding {
	name := analyticsAlphaToolNameForBinding(spec.Command)

	operation := analyticsAlphaOperationList
	if item {
		operation = analyticsAlphaOperationGet
	}

	resourceType, resourceArg := ResourceTypeProperty, ResourceTypeProperty
	if spec.Parent == analyticsAlphaParentAccount {
		resourceType, resourceArg = analyticsAlphaParentAccount, analyticsAlphaParentAccount
	}

	return NativeToolBinding{
		Name: name + "_" + operation, Service: ServiceAnalytics,
		ResourceType: resourceType, ResourceArgument: resourceArg,
		hosts: []string{analyticsAlphaAdminHost}, scopes: []string{analyticsExtensionEditScope, analyticsExtensionReadScope},
		methods: []string{http.MethodGet}, paths: exactPaths("", ""),
		argumentPaths: func(args map[string]any) ([]string, error) {
			parent, err := analyticsAlphaBindingParent(spec, args)
			if err != nil {
				return nil, err
			}
			path := "/v1alpha/" + parent

			if !item {
				if spec.Get && !spec.List && spec.API != "" {
					// settings resources have no collection endpoint
					path += "/" + spec.API
				}

				if spec.List {
					path += "/" + spec.API
				}

				return []string{path}, nil
			}

			if !spec.List {
				return []string{path + "/" + spec.API}, nil
			}

			id, _ := args["resource_id"].(string)
			if !analyticsAlphaChildID.MatchString(id) {
				return nil, invalidf("invalid Admin child selector")
			}

			return []string{path + "/" + spec.API + "/" + id}, nil
		},
	}
}

func analyticsAlphaToolNameForBinding(command string) string {
	return "analytics_" + strings.ReplaceAll(command, " ", "_")
}

func analyticsAlphaBindingParent(spec analyticsAlphaReadBindingSpec, args map[string]any) (string, error) {
	switch spec.Parent {
	case analyticsAlphaParentAccount:
		account, _ := args["account"].(string)
		if !analyticsAccountResourcePattern.MatchString(account) {
			return "", invalidf("invalid analytics account selector")
		}

		return account, nil
	case analyticsAlphaParentStream:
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
	default:
		property, _ := args["property"].(string)
		if !canonicalPropertyID.MatchString(property) {
			return "", invalidf("invalid property selector")
		}

		return property, nil
	}
}

// nativeAnalyticsAudienceExportBindings covers the remaining public Analytics
// Data API v1beta methods. The official discovery snapshot lists only
// analytics.readonly and the full analytics scope. Only the read methods are
// bound; audience export creation is a write/export job and is not exposed.
func nativeAnalyticsAudienceExportBindings() []NativeToolBinding {
	const host = "analyticsdata.googleapis.com"

	read := func(name string, item bool, query bool) NativeToolBinding {
		return NativeToolBinding{
			Name: name, Service: ServiceAnalytics,
			ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty,
			hosts: []string{host}, scopes: []string{analyticsExtensionReadScope},
			methods: []string{http.MethodGet}, paths: exactPaths("", ""),
			argumentPaths: func(args map[string]any) ([]string, error) {
				property, _ := args["property"].(string)
				if !canonicalPropertyID.MatchString(property) {
					return nil, invalidf("invalid property selector")
				}

				if !item {
					return []string{"/v1beta/" + property + "/audienceExports"}, nil
				}

				name, _ := args["audience_export"].(string)
				if !strings.HasPrefix(name, property+"/audienceExports/") || !analyticsAlphaChildID.MatchString(strings.TrimPrefix(name, property+"/audienceExports/")) {
					return nil, invalidf("audience export must belong to the granted property")
				}

				path := "/v1beta/" + name
				if query {
					path += ":query"
				}

				return []string{path}, nil
			},
		}
	}

	create := NativeToolBinding{
		Name: "analytics_audience-exports_create", Service: ServiceAnalytics,
		ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty, Write: true,
		hosts: []string{host}, scopes: []string{analyticsExtensionReadScope},
		methods: []string{http.MethodPost}, paths: exactPaths("", ""),
		argumentPaths: func(args map[string]any) ([]string, error) {
			property, _ := args["property"].(string)
			if !canonicalPropertyID.MatchString(property) {
				return nil, invalidf("invalid property selector")
			}

			audience, _ := args["audience"].(string)
			if !strings.HasPrefix(audience, property+"/audiences/") || !analyticsAlphaChildID.MatchString(strings.TrimPrefix(audience, property+"/audiences/")) {
				return nil, invalidf("audience must belong to the granted property")
			}

			return []string{"/v1beta/" + property + "/audienceExports"}, nil
		},
	}

	return []NativeToolBinding{
		read("analytics_audience-exports_list", false, false),
		read("analytics_audience-exports_get", true, false),
		create,
	}
}
