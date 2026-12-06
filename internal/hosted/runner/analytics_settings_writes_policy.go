package runner

import "net/http"

// GA4 Admin property-settings writes. Fixed singleton paths, analytics.edit
// only, and exact property write grants; payloads are built by typed handlers.
func nativeAnalyticsSettingsWriteBindings() []NativeToolBinding {
	bindings := make([]NativeToolBinding, 0, 3)

	for _, settings := range []struct{ name, path string }{
		{"analytics_attribution_update", "attributionSettings"},
		{"analytics_google-signals_update", "googleSignalsSettings"},
		{"analytics_reporting-identity_update", "reportingIdentitySettings"},
	} {
		settings := settings
		bindings = append(bindings, NativeToolBinding{
			Name: settings.name, Service: ServiceAnalytics,
			ResourceType: ResourceTypeProperty, ResourceArgument: ResourceTypeProperty, Write: true,
			hosts: []string{analyticsAlphaAdminHost}, scopes: []string{analyticsExtensionEditScope},
			methods: []string{http.MethodPatch}, paths: exactPaths("", ""),
			argumentPaths: func(args map[string]any) ([]string, error) {
				property, _ := args["property"].(string)
				if !canonicalPropertyID.MatchString(property) {
					return nil, invalidf("invalid property selector")
				}

				return []string{"/v1alpha/" + property + "/" + settings.path}, nil
			},
		})
	}

	return bindings
}
