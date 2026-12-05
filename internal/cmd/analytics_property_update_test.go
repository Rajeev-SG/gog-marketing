package cmd

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestAnalyticsPropertyUpdateSendsOnlySuppliedFields(t *testing.T) {
	var wire map[string]any
	var mask string
	svc := newAnalyticsAdminTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPatch || r.URL.Path != "/v1beta/properties/123" {
			t.Fatalf("unexpected request %s %s", r.Method, r.URL)
		}
		mask = r.URL.Query().Get("updateMask")
		if err := json.NewDecoder(r.Body).Decode(&wire); err != nil {
			t.Fatal(err)
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"name": "properties/123", "displayName": "Renamed", "timeZone": "Europe/London"})
	}))

	result := executeWithAnalyticsAdminTestService(t, []string{
		"--account=a@b.com", "--json", "analytics", "properties", "update", "123",
		"--display-name=Renamed", "--time-zone=Europe/London",
	}, svc)
	if result.err != nil {
		t.Fatalf("update: %v (%s)", result.err, result.stderr)
	}
	if mask != "display_name,time_zone" {
		t.Fatalf("mask = %q", mask)
	}
	if len(wire) != 3 || wire["name"] != "properties/123" || wire["displayName"] != "Renamed" || wire["timeZone"] != "Europe/London" {
		t.Fatalf("wire = %v", wire)
	}
	if !strings.Contains(result.stdout, "Renamed") {
		t.Fatalf("stdout = %s", result.stdout)
	}
}

func TestAnalyticsPropertyUpdateValidation(t *testing.T) {
	svc := newAnalyticsAdminTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Fatalf("invalid update reached Google: %s %s", r.Method, r.URL)
	}))
	for _, args := range [][]string{
		{"analytics", "properties", "update", "123"},
		{"analytics", "properties", "update", "123", "--display-name="},
		{"analytics", "properties", "update", "123", "--time-zone=Not/A Zone"},
		{"analytics", "properties", "update", "123", "--currency=gb"},
		{"analytics", "properties", "update", "123", "--industry-category=not valid"},
		{"analytics", "properties", "update", "accounts/1", "--display-name=Renamed"},
		{"--read-only", "analytics", "properties", "update", "123", "--display-name=Renamed"},
	} {
		result := executeWithAnalyticsAdminTestService(t, append([]string{"--account=a@b.com", "--json"}, args...), svc)
		if result.err == nil {
			t.Fatalf("invalid update accepted: %v", args)
		}
	}
}
