package runner

import (
	"net/http"
	"testing"
)

func TestAnalyticsReportingBindings(t *testing.T) {
	bindings := nativeAnalyticsReportingBindings()
	if len(bindings) != 5 {
		t.Fatalf("bindings = %d", len(bindings))
	}

	want := map[string]string{
		"analytics_pivot":         "/v1beta/properties/123:runPivotReport",
		"analytics_batch":         "/v1beta/properties/123:batchRunReports",
		"analytics_batch_pivot":   "/v1beta/properties/123:batchRunPivotReports",
		"analytics_funnel":        "/v1alpha/properties/123:runFunnelReport",
		"analytics_compatibility": "/v1beta/properties/123:checkCompatibility",
	}
	for _, binding := range bindings {
		path, ok := want[binding.Name]
		if !ok {
			t.Fatalf("unexpected binding %q", binding.Name)
		}

		if binding.Service != ServiceAnalytics || binding.ResourceType != ResourceTypeProperty ||
			binding.ResourceArgument != "property" || binding.Write || binding.destructive {
			t.Fatalf("binding = %+v", binding)
		}

		if fmtSprintStrings(binding.hosts) != "analyticsdata.googleapis.com" {
			t.Fatalf("hosts = %#v", binding.hosts)
		}

		if fmtSprintStrings(binding.methods) != http.MethodPost {
			t.Fatalf("methods = %#v", binding.methods)
		}

		if fmtSprintStrings(binding.scopes) != "analytics.readonly" {
			t.Fatalf("scopes = %#v", binding.scopes)
		}

		paths, err := binding.argumentPaths(map[string]any{"property": "properties/123"})
		if err != nil || len(paths) != 1 || paths[0] != path {
			t.Fatalf("%s paths = %#v/%v", binding.Name, paths, err)
		}

		for _, bad := range []string{"123", "properties/0", "properties/abc", "Properties/123", "properties/123/"} {
			if _, err := binding.argumentPaths(map[string]any{"property": bad}); err == nil {
				t.Fatalf("%s accepted foreign selector %q", binding.Name, bad)
			}
		}
	}
}
