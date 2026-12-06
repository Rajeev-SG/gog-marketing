package runner

import (
	"net/http"
)

// Remaining consented Admin reads. Account inventory has no asset grant, like
// the existing account-summary tool; user-identifying reports still bind to an
// exact account or property grant and are read-only POSTs.
func nativeAnalyticsRemainingReadBindings() []NativeToolBinding {
	return []NativeToolBinding{
		{
			Name: "analytics_account-resources_list", Service: ServiceAnalytics,
			hosts: []string{analyticsAlphaAdminHost}, scopes: []string{analyticsExtensionEditScope, analyticsExtensionReadScope},
			methods: []string{http.MethodGet}, paths: exactPaths("", ""),
			argumentPaths: func(map[string]any) ([]string, error) {
				return []string{"/v1alpha/accounts"}, nil
			},
		},
		{
			Name: "analytics_account-resources_get", Service: ServiceAnalytics,
			ResourceType: analyticsAlphaParentAccount, ResourceArgument: analyticsAlphaParentAccount,
			hosts: []string{analyticsAlphaAdminHost}, scopes: []string{analyticsExtensionEditScope, analyticsExtensionReadScope},
			methods: []string{http.MethodGet}, paths: exactPaths("", ""),
			argumentPaths: func(args map[string]any) ([]string, error) {
				account, _ := args["account"].(string)
				if !analyticsAccountResourcePattern.MatchString(account) {
					return nil, invalidf("invalid analytics account selector")
				}

				return []string{"/v1alpha/" + account}, nil
			},
		},
	}
}
