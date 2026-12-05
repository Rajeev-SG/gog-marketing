package runner

import (
	"context"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync/atomic"
	"testing"

	"google.golang.org/api/option"
	"google.golang.org/api/searchconsole/v1"

	gapi "google.golang.org/api/googleapi"

	"github.com/openclaw/gogcli/internal/googleapi"
)

func TestNativeSearchConsoleSitesRemovePolicy(t *testing.T) {
	binding, ok := nativeBinding("searchconsole_sites_remove")
	if !ok {
		t.Fatal("searchconsole_sites_remove binding is missing")
	}

	if !binding.Write || !binding.destructive {
		t.Fatalf("binding must be write+destructive: %+v", binding)
	}

	if binding.ResourceType != "site" || binding.ResourceArgument != "site_url" {
		t.Fatalf("binding must be scoped by site_url: %+v", binding)
	}

	if !slices.Equal(binding.methods, []string{http.MethodDelete}) {
		t.Fatalf("methods = %v, want DELETE", binding.methods)
	}

	if slices.Contains(binding.scopes, "webmasters.readonly") || !slices.Contains(binding.scopes, "webmasters") {
		t.Fatalf("scopes = %v, want webmasters only", binding.scopes)
	}

	for _, site := range []string{"https://example.test/", "sc-domain:example.test"} {
		newInvocation := func(auth ToolAuthorization) *ToolInvocation {
			return &ToolInvocation{Name: binding.Name, Arguments: map[string]any{"site_url": site}, Authorization: auth}
		}
		validAuth := func() ToolAuthorization {
			return ToolAuthorization{
				Service: "searchconsole", AllowedTools: []string{binding.Name},
				Scopes: []string{"https://www.googleapis.com/auth/webmasters"}, AllowWrite: true, AllowDestructive: true,
				Resource: &ResourceGrantInput{Service: "searchconsole", ResourceType: "site", ResourceID: site, Enabled: true},
			}
		}

		if err := validateToolInvocation(newInvocation(validAuth())); err != nil {
			t.Fatalf("%s valid invocation rejected: %v", site, err)
		}

		denials := map[string]func(*ToolAuthorization){
			"read scope":          func(a *ToolAuthorization) { a.Scopes = []string{"https://www.googleapis.com/auth/webmasters.readonly"} },
			"missing write grant": func(a *ToolAuthorization) { a.AllowWrite = false },
			"missing destructive": func(a *ToolAuthorization) { a.AllowDestructive = false },
			"missing site grant":  func(a *ToolAuthorization) { a.Resource = nil },
			"disabled site grant": func(a *ToolAuthorization) { a.Resource.Enabled = false },
			"foreign site grant":  func(a *ToolAuthorization) { a.Resource.ResourceID = "sc-domain:foreign.test" },
			"wrong tool grant":    func(a *ToolAuthorization) { a.AllowedTools = []string{"searchconsole_sites_get"} },
		}
		for name, mutate := range denials {
			auth := validAuth()
			mutate(&auth)

			if err := validateToolInvocation(newInvocation(auth)); err == nil {
				t.Fatalf("%s: %s was accepted", site, name)
			}
		}

		guard := nativeRequestGuard(newInvocation(validAuth()))
		request := func(method, host, site string) *http.Request {
			target := gapi.ResolveRelative("https://"+host+"/", "webmasters/v3/sites/{siteUrl}")

			req, err := http.NewRequestWithContext(t.Context(), method, target+"?alt=json&prettyPrint=false", nil)
			if err != nil {
				t.Fatal(err)
			}

			gapi.Expand(req.URL, map[string]string{"siteUrl": site})

			return req
		}

		if err := guard(request(http.MethodDelete, "searchconsole.googleapis.com", site)); err != nil {
			t.Fatalf("%s: valid DELETE denied: %v", site, err)
		}

		if err := guard(request(http.MethodPut, "searchconsole.googleapis.com", site)); err == nil {
			t.Fatalf("%s: PUT was admitted", site)
		}

		if err := guard(request(http.MethodDelete, "www.googleapis.com", site)); err == nil {
			t.Fatalf("%s: foreign host was admitted", site)
		}

		if err := guard(request(http.MethodDelete, "searchconsole.googleapis.com", "sc-domain:foreign.test")); err == nil {
			t.Fatalf("%s: foreign site path was admitted", site)
		}
	}
}

func TestNativeSearchConsoleSitesRemoveFixture(t *testing.T) {
	var requests atomic.Int64
	harness := newHarness(t, func(engine *Engine, _ *recordedDiscoverer) {
		engine.NativeServices.SearchConsole = func(ctx context.Context, _ string) (*searchconsole.Service, error) {
			transport := nativeFixtureTransport(func(r *http.Request) (*http.Response, error) {
				requests.Add(1)

				if r.Method != http.MethodDelete || !strings.HasPrefix(r.URL.Path, "/webmasters/v3/sites/") || r.ContentLength > 0 {
					t.Errorf("unexpected request: %s %s body=%d", r.Method, r.URL, r.ContentLength)
				}

				return &http.Response{StatusCode: 204, Header: http.Header{}, Body: io.NopCloser(strings.NewReader("")), Request: r}, nil
			})

			return searchconsole.NewService(ctx, option.WithHTTPClient(&http.Client{Transport: googleapi.GuardedTransport(ctx, transport)}))
		}
	})

	call := func(scope string, allowWrite, destructive bool, resource *ResourceGrantInput, site string) capturedResponse {
		name := "searchconsole_sites_remove"
		body := nativeToolBody(t, func(req *Request) {
			req.Tool = &ToolInvocation{Name: name, Arguments: map[string]any{"site_url": site}, Authorization: ToolAuthorization{
				Service: "searchconsole", AllowedTools: []string{name}, Scopes: []string{"https://www.googleapis.com/auth/" + scope}, AllowWrite: allowWrite, AllowDestructive: destructive,
				Resource: resource,
			}}
		})

		return postExecute(t, harness.server, signInvocation(t, body, func(claims map[string]any) { claims["operation"] = OperationToolCall }), body)
	}

	resource := &ResourceGrantInput{Service: "searchconsole", ResourceType: "site", ResourceID: "sc-domain:example.test", Enabled: true}
	if denied := call("webmasters.readonly", true, true, resource, "sc-domain:example.test"); denied.OK || requests.Load() != 0 {
		t.Fatal("read scope authorized sites.remove")
	}

	if denied := call("webmasters", true, false, resource, "sc-domain:example.test"); denied.OK || requests.Load() != 0 {
		t.Fatal("missing destructive grant authorized sites.remove")
	}

	if response := call("webmasters", true, true, resource, "sc-domain:example.test"); !response.OK {
		t.Fatalf("native searchconsole_sites_remove failed: %s", response.Body)
	}

	if requests.Load() != 1 {
		t.Fatalf("requests = %d, want 1", requests.Load())
	}
}
