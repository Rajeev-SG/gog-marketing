package runner

import (
	"testing"
)

func TestAnalyticsCrossPartyBindingsStayDormant(t *testing.T) {
	for _, name := range []string{
		"analytics_dv360-links_create", "analytics_dv360-links_update",
		"analytics_dv360-link-proposals_create", "analytics_dv360-link-proposals_approve",
		"analytics_dv360-link-proposals_cancel", "analytics_searchads-links_create",
		"analytics_searchads-links_update", "analytics_adsense-links_create",
		"analytics_firebase-links_create", "analytics_bigquery-links_create",
		"analytics_bigquery-links_update",
	} {
		if _, ok := nativeBinding(name); ok {
			t.Fatalf("%s must not have an agent binding until a verified partner grant exists", name)
		}
	}
}
