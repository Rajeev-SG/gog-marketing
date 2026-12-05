package cmd

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"

	"github.com/openclaw/gogcli/internal/googleapi"
)

func TestExecute_SearchConsoleSitesRemove(t *testing.T) {
	for _, site := range []string{"https://example.com/", "sc-domain:example.com"} {
		t.Run(site, func(t *testing.T) {
			var calls int
			svc := newSearchConsoleTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls++
				if r.Method != http.MethodDelete {
					t.Errorf("method = %s, want DELETE", r.Method)
				}
				if !strings.HasPrefix(r.URL.Path, "/webmasters/v3/sites/") {
					t.Errorf("path = %q", r.URL.Path)
				}
				if r.ContentLength > 0 {
					t.Errorf("sites.remove must not send a body")
				}
				w.WriteHeader(http.StatusNoContent)
			}))
			result := executeWithSearchConsoleTestService(t, []string{
				"--json",
				"--force",
				"--account", "a@b.com",
				"searchconsole", "sites", "remove", "--", site,
			}, svc)
			if result.err != nil {
				t.Fatalf("Execute: %v", result.err)
			}
			if calls != 1 {
				t.Fatalf("calls = %d, want 1", calls)
			}

			var parsed struct {
				Removed bool   `json:"removed"`
				SiteURL string `json:"site_url"`
			}
			if err := json.Unmarshal([]byte(result.stdout), &parsed); err != nil {
				t.Fatalf("unmarshal: %v", err)
			}
			if !parsed.Removed || parsed.SiteURL != site {
				t.Fatalf("unexpected payload: %#v", parsed)
			}
		})
	}
}

func TestExecute_SearchConsoleSitesRemove_RequiresForce(t *testing.T) {
	svc := newSearchConsoleTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Fatalf("unconfirmed removal reached Google: %s %s", r.Method, r.URL)
	}))
	result := executeWithSearchConsoleTestService(t, []string{
		"--json",
		"--account", "a@b.com",
		"searchconsole", "sites", "remove", "sc-domain:example.com",
	}, svc)
	if result.err == nil || !strings.Contains(result.err.Error(), "without --force") {
		t.Fatalf("err = %v, want destructive confirmation refusal", result.err)
	}
}

func TestExecute_SearchConsoleSitesRemove_DryRun(t *testing.T) {
	for _, test := range []struct {
		args []string
		op   string
	}{
		{[]string{"searchconsole", "sites", "add", "sc-domain:example.com"}, "searchconsole.sites.add"},
		{[]string{"searchconsole", "sites", "remove", "sc-domain:Example.COM"}, "searchconsole.sites.remove"},
	} {
		svc := newSearchConsoleTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			t.Fatalf("dry run reached Google: %s %s", r.Method, r.URL)
		}))
		result := executeWithSearchConsoleTestService(t, append([]string{"--json", "--dry-run", "--account", "a@b.com"}, test.args...), svc)
		if result.err != nil {
			t.Fatalf("Execute: %v", result.err)
		}

		var parsed struct {
			DryRun  bool   `json:"dry_run"`
			Op      string `json:"op"`
			Request struct {
				SiteURL string `json:"site_url"`
			} `json:"request"`
		}
		if err := json.Unmarshal([]byte(result.stdout), &parsed); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if !parsed.DryRun || parsed.Op != test.op || parsed.Request.SiteURL != "sc-domain:example.com" {
			t.Fatalf("unexpected dry-run payload: %#v", parsed)
		}
	}
}

func TestExecute_SearchConsoleSitesRemove_ReadOnlyBlocked(t *testing.T) {
	svc := newSearchConsoleTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Fatalf("read-only request reached Google: %s %s", r.Method, r.URL)
	}))
	result := executeWithSearchConsoleTestService(t, []string{
		"--json",
		"--readonly",
		"--force",
		"--account", "a@b.com",
		"searchconsole", "sites", "remove", "sc-domain:example.com",
	}, svc)
	if !errors.Is(result.err, googleapi.ErrReadOnly) {
		t.Fatalf("err = %v, want ErrReadOnly", result.err)
	}
}

func TestExecute_SearchConsoleSitesRemove_InvalidSiteIsUsage(t *testing.T) {
	result := executeWithSearchConsoleTestService(t, []string{
		"--json",
		"--force",
		"--account", "a@b.com",
		"searchconsole", "sites", "remove", "--", "https://example.com/?q=1",
	}, nil)
	if result.err == nil || !strings.Contains(result.err.Error(), "invalid siteUrl") {
		t.Fatalf("err = %v, want invalid siteUrl", result.err)
	}
}
