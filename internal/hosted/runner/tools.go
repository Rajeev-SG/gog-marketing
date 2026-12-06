package runner

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"strings"

	"github.com/openclaw/gogcli/internal/hosted/native"
	"github.com/openclaw/gogcli/internal/hosted/policy"
)

const OperationToolCall = "tool_call"

const resourceTypeFile = "file"

// ToolInvocation carries an exact-body-signed authorization snapshot. No
// authority is read from model arguments, local config or another account.
type ToolInvocation struct {
	Name          string            `json:"name"`
	Arguments     map[string]any    `json:"arguments"`
	Authorization ToolAuthorization `json:"authorization"`
}

type ToolAuthorization struct {
	Service          string              `json:"service"`
	AllowedTools     []string            `json:"allowed_tools"`
	Scopes           []string            `json:"scopes"`
	Resource         *ResourceGrantInput `json:"resource"`
	AllowWrite       bool                `json:"allow_write"`
	AllowDestructive bool                `json:"allow_destructive"`
	AllowBillable    bool                `json:"allow_billable"`
}

type NativeToolBinding struct {
	Name                   string `json:"name"`
	Service                string `json:"service"`
	ResourceType           string `json:"resource_type"`
	ResourceArgument       string `json:"resource_argument"`
	Write                  bool   `json:"write"`
	hosts                  []string
	paths                  func(string) []string
	scopes                 []string
	methods                []string
	escapedPaths           bool
	calendarEventOperation string
	destructive            bool
	argumentPaths          func(map[string]any) ([]string, error)
}

// NativeToolDescription exposes only existing executable schemas and their
// resource mapping. The Worker consumes a generated copy, not a second schema.
type NativeToolDescription struct {
	Name             string `json:"name"`
	Service          string `json:"service"`
	ResourceType     string `json:"resource_type"`
	ResourceArgument string `json:"resource_argument"`
	Write            bool   `json:"write"`
	// Destructive is the shared runner policy classification used for
	// destructive permission and approval. It is not inferred from the tool
	// name or MCP annotations.
	Destructive bool `json:"destructive"`
	Tool        any  `json:"tool"`
}

func NativeToolCatalog(tools []native.Tool) []NativeToolDescription {
	catalog := make([]NativeToolDescription, 0, len(nativeToolBindings))

	for _, tool := range tools {
		binding, ok := nativeBinding(tool.Tool.Name)
		if !ok {
			continue
		}
		// Hosted resource admission always requires an explicit selector,
		// even when the local tool offers an account-dependent default.
		if binding.ResourceArgument != "" && !slices.Contains(tool.Tool.InputSchema.Required, binding.ResourceArgument) {
			tool.Tool.InputSchema.Required = append(tool.Tool.InputSchema.Required, binding.ResourceArgument)
		}
		destructive := potentialDestructive(binding)
		tool.Tool.Annotations.DestructiveHint = &destructive
		catalog = append(catalog, NativeToolDescription{
			Name: binding.Name, Service: binding.Service, ResourceType: binding.ResourceType,
			ResourceArgument: binding.ResourceArgument, Write: binding.Write,
			Destructive: destructive, Tool: tool.Tool,
		})
	}

	return catalog
}

// potentialDestructive reports whether any supported invocation of a tool can
// require destructive authority. Catalogue hints and direct-mode defaults use
// this potential; execution still checks the exact arguments below.
//
// Keep this in sync with every name- or argument-sensitive branch in
// validateToolInvocation and its supplemental validators. A tool listed here
// is not automatically destructive for every call.
func potentialDestructive(binding NativeToolBinding) bool {
	if binding.destructive {
		return true
	}

	switch binding.Name {
	case "slides_delete_slide", "slides_update_notes", "docs_write",
		"slides_replace_text", "forms_publish", "sheets_update_note",
		"docs_cell_update", "docs_named_range_replace", "docs_find_replace",
		"slides_insert_text":
		return true
	}

	// Analytics Admin updates can name a wildcard mask, which is a full
	// replacement.
	if binding.Service == ServiceAnalytics && strings.HasSuffix(binding.Name, "_update") {
		return true
	}

	return false
}

func exactPaths(prefix, suffix string) func(string) []string {
	return func(id string) []string { return []string{prefix + id + suffix} }
}

// Bind only tools for which request paths and resource admission are explicit.
// Native schemas/handlers are reused; this is policy, not new API integration.
var nativeToolBindings = append([]NativeToolBinding{
	{Name: "people_me", Service: "people", hosts: []string{"people.googleapis.com"}, methods: []string{http.MethodGet}, scopes: []string{"profile", "userinfo.profile"}, paths: exactPaths("/v1/people/me", "")},
	{Name: "sites_get", Service: "sites", ResourceType: resourceTypeFile, ResourceArgument: "site_id", hosts: []string{"www.googleapis.com"}, methods: []string{http.MethodGet}, scopes: []string{"drive.file"}, paths: exactPaths("/drive/v3/files/", "")},
	{Name: "sites_url", Service: "sites", ResourceType: resourceTypeFile, ResourceArgument: "site_id", hosts: []string{"www.googleapis.com"}, methods: []string{http.MethodGet}, scopes: []string{"drive.file"}, paths: exactPaths("/drive/v3/files/", "")},
	{Name: "groups_members", Service: "groups", hosts: []string{"cloudidentity.googleapis.com"}, scopes: []string{"cloud-identity.groups.readonly"}, paths: exactPaths("", ""), argumentPaths: validateGroupEmail},
	{Name: "groups_list", Service: "groups", hosts: []string{"cloudidentity.googleapis.com"}, methods: []string{http.MethodGet}, scopes: []string{"cloud-identity.groups.readonly"}, paths: exactPaths("/v1/groups/-/memberships:searchTransitiveGroups", "")},
	{Name: "tagmanager_versions_publish", Service: "tagmanager", ResourceType: "container", ResourceArgument: "container_path", Write: true, hosts: []string{"tagmanager.googleapis.com"}, scopes: []string{"tagmanager.publish"}, methods: []string{http.MethodPost}, destructive: true, paths: exactPaths("", ""), argumentPaths: func(args map[string]any) ([]string, error) {
		container, _ := args["container_path"].(string)

		version, _ := args["version"].(string)
		if !canonicalContainerID.MatchString(container) || !numericVersionID.MatchString(version) {
			return nil, invalidf("invalid container or version selector")
		}

		return []string{"/tagmanager/v2/" + container + "/versions/" + version + ":publish"}, nil
	}},
	{Name: "tasks_lists", Service: "tasks", hosts: []string{"tasks.googleapis.com"}, paths: exactPaths("/tasks/v1/users/@me/lists", ""), scopes: []string{"tasks.readonly", "tasks"}},
	{Name: "tasks_lists_create", Service: "tasks", Write: true, hosts: []string{"tasks.googleapis.com"}, paths: exactPaths("/tasks/v1/users/@me/lists", ""), scopes: []string{"tasks"}},
	{Name: "slides_list_slides", Service: "slides", ResourceType: "file", ResourceArgument: "presentation_id", hosts: []string{"slides.googleapis.com"}, paths: exactPaths("/v1/presentations/", ""), scopes: []string{"presentations.readonly", "presentations", "drive.file"}},
	{Name: "slides_update_notes", Service: "slides", ResourceType: "file", ResourceArgument: "presentation_id", Write: true, hosts: []string{"slides.googleapis.com"}, paths: func(id string) []string {
		return []string{"/v1/presentations/" + id, "/v1/presentations/" + id + ":batchUpdate"}
	}, scopes: []string{"presentations", "drive.file"}},
	{Name: "analytics_properties_get", Service: "analytics", ResourceType: "property", ResourceArgument: "property", hosts: []string{"analyticsadmin.googleapis.com"}, paths: exactPaths("/v1beta/", ""), scopes: []string{"analytics.readonly", "analytics.edit"}},
	{Name: "analytics_report", Service: "analytics", ResourceType: "property", ResourceArgument: "property", hosts: []string{"analyticsdata.googleapis.com"}, paths: exactPaths("/v1beta/", ":runReport"), scopes: []string{"analytics.readonly"}},
	{Name: "analytics_realtime", Service: "analytics", ResourceType: "property", ResourceArgument: "property", hosts: []string{"analyticsdata.googleapis.com"}, methods: []string{http.MethodPost}, paths: exactPaths("/v1beta/", ":runRealtimeReport"), scopes: []string{"analytics.readonly"}},
	{Name: "drive_get", Service: "drive", ResourceType: "file", ResourceArgument: "file_id", hosts: []string{"www.googleapis.com"}, paths: exactPaths("/drive/v3/files/", ""), scopes: []string{"drive.file"}},
	{Name: "docs_get", Service: "docs", ResourceType: "file", ResourceArgument: "document_id", hosts: []string{"docs.googleapis.com"}, paths: exactPaths("/v1/documents/", ""), scopes: []string{"documents.readonly", "documents", "drive.file"}},
	{Name: "docs_write", Service: "docs", ResourceType: "file", ResourceArgument: "document_id", Write: true, hosts: []string{"docs.googleapis.com"}, paths: func(id string) []string {
		return []string{"/v1/documents/" + id, "/v1/documents/" + id + ":batchUpdate"}
	}, scopes: []string{"documents", "drive.file"}},
	{Name: "sheets_read_range", Service: nativeSheetsService, ResourceType: "file", ResourceArgument: nativeSheetsResourceArgument, hosts: []string{nativeSheetsHost}, paths: exactPaths("/v4/spreadsheets/", "/values/"), scopes: []string{"spreadsheets.readonly", "spreadsheets", "drive.file"}},
	{Name: "sheets_update_range", Service: nativeSheetsService, ResourceType: "file", ResourceArgument: nativeSheetsResourceArgument, Write: true, hosts: []string{nativeSheetsHost}, paths: exactPaths("/v4/spreadsheets/", "/values/"), scopes: []string{"spreadsheets", "drive.file"}},
	{Name: "calendar_events", Service: "calendar", ResourceType: "calendar", ResourceArgument: "calendar_id", hosts: []string{"www.googleapis.com"}, paths: func(id string) []string {
		return []string{"/calendar/v3/calendars/" + id, "/calendar/v3/calendars/" + id + "/events", "/calendar/v3/users/me/settings/timezone"}
	}, scopes: []string{"calendar.readonly", "calendar"}},
}, slices.Concat(
	nativeTasksItemBindings(), nativeAnalyticsAdminBindings(), nativeAnalyticsInventoryBindings(), nativeAnalyticsMetadataBindings(),
	nativeAnalyticsReportingBindings(), nativeAnalyticsAdminExtensionsBindings(), nativeAnalyticsAlphaReadBindings(),
	nativeAnalyticsRemainingReadBindings(), nativeAnalyticsAudienceExportBindings(), nativeAnalyticsDataAlphaBindings(),
	nativeAnalyticsSettingsWriteBindings(), nativeAnalyticsConfigWriteBindings(), nativeAnalyticsRuleWriteBindings(),
	nativeSearchConsoleBindings(), nativeContactsBindings(), nativeCalendarEventBindings(), nativeDriveLabelsBindings(),
	nativeMeetSpaceBindings(), nativeAdSenseAccountBindings(), nativeFormsBindings(), nativeFormsCreateBindings(),
	nativeAppScriptProjectBindings(), nativeChatBindings(), nativeClassroomCourseBindings(), nativeYouTubePlaylistBindings(),
	nativePhotosLibraryBindings(), nativeBigQueryReadBindings(), nativeBigQueryReportBindings(), nativeTagManagerBindings(), nativeSheetsBindings(),
	[]NativeToolBinding{nativeDriveRenameBinding(), nativeDriveCopyBinding(), nativeDriveTrashBinding()},
	nativeSheetsCreateBindings(), nativeDocsSlidesCreateBindings(), nativeDocsInventoryBindings(), nativeCommentsWatchReadBindings(), nativeCommentLifecycleBindings(),
	nativeSheetsInventoryBindings(), nativeSheetsLayoutBindings(), nativeSlidesReadBindings(), nativeSlidesEditBindings(),
	nativeSlidesLifecycleBindings(), nativeFormsQuestionBindings(), nativeDocsTabBindings(), nativeDriveRevisionBindings(),
	nativeSheetsGeometryBindings(), nativeSheetsRangeNoteBindings(), nativeDrivePermissionReadBindings(),
	nativeDocsDriveRemainingBindings(), nativeSlidesRemainingBindings(), nativeSlidesTableRemainingBindings(), nativeSheetsRemainingBindings(),
)...)

var (
	fileResourceID           = regexp.MustCompile(`^[A-Za-z0-9_-]{1,256}$`)
	canonicalGoogleAccountID = regexp.MustCompile(`^accounts/[0-9]+$`)
	canonicalContainerID     = regexp.MustCompile(`^accounts/[0-9]+/containers/[0-9]+$`)
	numericVersionID         = regexp.MustCompile(`^[0-9]+$`)
	calendarResourceID       = regexp.MustCompile(`^[A-Za-z0-9._@#+-]{1,256}$`)
	crossFileFormula         = regexp.MustCompile(`(?i)\bIMPORTRANGE\s*\(`)
)

func isCrossFileFormulaValue(text string) bool {
	trimmed := strings.TrimSpace(text)
	return (strings.HasPrefix(trimmed, "=") || strings.HasPrefix(trimmed, "+")) && crossFileFormula.MatchString(trimmed)
}

func nativeBinding(name string) (NativeToolBinding, bool) {
	for _, binding := range nativeToolBindings {
		if binding.Name == name {
			return binding, true
		}
	}

	return NativeToolBinding{}, false
}

func validateToolInvocation(invocation *ToolInvocation) error {
	if invocation == nil {
		return invalidf("missing tool invocation")
	}

	binding, ok := nativeBinding(invocation.Name)
	if !ok {
		return invalidf("unsupported typed tool")
	}

	auth := invocation.Authorization
	if _, known := policy.LookupService(auth.Service); !known || binding.Service != auth.Service {
		return invalidf("unsupported tool service")
	}

	if len(auth.AllowedTools) > 128 || !slices.Contains(auth.AllowedTools, invocation.Name) {
		return invalidf("tool grant is disabled")
	}

	if len(auth.Scopes) > 128 || policy.ValidateScopes(auth.Scopes) != nil {
		return invalidf("scope is blocked")
	}

	matchedScope := false
	for _, scope := range binding.scopes {
		matchedScope = matchedScope || slices.Contains(auth.Scopes, "https://www.googleapis.com/auth/"+scope) || slices.Contains(auth.Scopes, scope)
	}

	if !matchedScope {
		return invalidf("required scope is missing")
	}

	if binding.Write && !auth.AllowWrite {
		return invalidf("write grant is disabled")
	}

	if binding.destructive && !auth.AllowDestructive {
		return invalidf("destructive grant is disabled")
	}

	if err := validateBillableToolAuthorization(invocation); err != nil {
		return err
	}

	if err := validateSupplementalToolAuthorization(invocation); err != nil {
		return err
	}

	if invocation.Name == "slides_replace_text" && invocation.Arguments["replacement"] == "" && !auth.AllowDestructive {
		return invalidf("empty replacement requires destructive permission")
	}

	if invocation.Name == "forms_publish" && invocation.Arguments["unpublish"] == true && !auth.AllowDestructive {
		return invalidf("unpublishing requires destructive permission")
	}

	if binding.argumentPaths != nil {
		if _, err := binding.argumentPaths(invocation.Arguments); err != nil {
			return err
		}
	}

	if invocation.Name == "slides_update_notes" && !auth.AllowDestructive {
		return invalidf("destructive grant is disabled")
	}

	if invocation.Name == "slides_delete_slide" && !auth.AllowDestructive {
		return invalidf("destructive grant is disabled")
	}

	if invocation.Name == "docs_write" && invocation.Arguments["replace"] == true && !auth.AllowDestructive {
		return invalidf("destructive grant is disabled")
	}

	// USER_ENTERED formulas must not import data from an unselected file. The
	// current snapshot authorizes one file; secondary-file admission is not
	// implied by write permission on the destination spreadsheet.
	if (invocation.Name == "sheets_update_range" || invocation.Name == "sheets_append_range") && invocation.Arguments["input"] != "RAW" {
		// USER_ENTERED formulas must not import data from an unselected file.
		// The current snapshot authorizes one file; secondary-file admission is
		// not implied by write permission on the destination spreadsheet.
		values, _ := invocation.Arguments["values_json"].(string)

		var rows [][]any
		if json.Unmarshal([]byte(values), &rows) == nil {
			for _, row := range rows {
				for _, value := range row {
					text, isText := value.(string)
					if isText && isCrossFileFormulaValue(text) {
						return invalidf("secondary file grant is required")
					}
				}
			}
		}
	}

	grant := auth.Resource
	if binding.ResourceType == "" {
		if grant != nil {
			return invalidf("account tool cannot carry a resource grant")
		}

		return nil
	}

	if grant == nil || !grant.Enabled || grant.Service != binding.Service || grant.ResourceType != binding.ResourceType {
		return invalidf("resource grant is disabled")
	}

	argument, ok := invocation.Arguments[binding.ResourceArgument].(string)
	if !ok || argument != grant.ResourceID {
		return invalidf("resource does not match grant")
	}

	return validateNativeResourceArgument(binding.ResourceType, argument)
}

func validateBillableToolAuthorization(invocation *ToolInvocation) error {
	if invocation.Name == bigQueryReportTool && !invocation.Authorization.AllowBillable {
		return invalidf("billable grant is disabled")
	}

	return nil
}

func validateNativeNoteClear(invocation *ToolInvocation) error {
	if invocation.Name == "sheets_update_note" && invocation.Arguments["note"] == "" && !invocation.Authorization.AllowDestructive {
		return invalidf("clearing notes requires destructive permission")
	}

	return nil
}

func validateNativeResourceArgument(resourceType, argument string) error {
	switch resourceType {
	case "account":
		if !canonicalGoogleAccountID.MatchString(argument) {
			return invalidf("invalid account resource")
		}

	case "project":
		if !bigQueryProjectID.MatchString(argument) || argument == "gog-marketing-prod" {
			return invalidf("invalid or platform-owned BigQuery project")
		}
	case "site":
		if !validSearchSite(argument) {
			return invalidf("invalid site resource")
		}
	case "container":
		if !canonicalContainerID.MatchString(argument) {
			return invalidf("invalid container resource")
		}
	case "file":
		if !fileResourceID.MatchString(argument) {
			return invalidf("invalid file resource")
		}
	case "property":
		if !canonicalPropertyID.MatchString(argument) {
			return invalidf("invalid property resource")
		}
	case "calendar":
		if !calendarResourceID.MatchString(argument) {
			return invalidf("invalid calendar resource")
		}
	default:
		return invalidf("unsupported resource model")
	}

	return nil
}

func validateAdminReplacement(invocation *ToolInvocation) error {
	if invocation.Authorization.Service != "analytics" || !strings.HasSuffix(invocation.Name, "_update") {
		return nil
	}

	mask, _ := invocation.Arguments["update_mask"].(string)
	if strings.Contains(mask, "*") && !invocation.Authorization.AllowDestructive {
		return invalidf("full replacement requires destructive permission")
	}

	return nil
}

func nativeRequestGuard(invocation *ToolInvocation) func(*http.Request) error {
	binding, _ := nativeBinding(invocation.Name)

	resourceID := ""
	if invocation.Authorization.Resource != nil {
		resourceID = invocation.Authorization.Resource.ResourceID
	}

	paths := binding.paths(resourceID)
	if binding.argumentPaths != nil {
		var err error

		paths, err = binding.argumentPaths(invocation.Arguments)
		if err != nil {
			return func(*http.Request) error { return native.ErrDenied }
		}
	}

	return func(request *http.Request) error {
		if request == nil || request.URL == nil || request.URL.Scheme != "https" || request.URL.User != nil || request.URL.Port() != "" || !slices.Contains(binding.hosts, request.URL.Hostname()) {
			return native.ErrDenied
		}

		if request.Header.Get("X-HTTP-Method-Override") != "" || request.Header.Get("X-Goog-User-Project") != "" || request.URL.RawQuery != "" && request.URL.Query().Has("access_token") {
			return native.ErrDenied
		}

		switch invocation.Name {
		case "drive_revisions_list", "drive_revisions_get", "drive_permissions", "drive_audit_sharing", "drive_audit_user", "slides_raw", "sheets_raw":
			if alt, present := request.URL.Query()["alt"]; present && (len(alt) != 1 || alt[0] != "json") {
				return native.ErrDenied
			}
		}

		path := request.URL.Path
		if !admitCommentLocateHost(invocation.Name, request.URL.Hostname(), path) {
			return native.ErrDenied
		}

		if binding.escapedPaths {
			path = request.URL.EscapedPath()
		}

		if strings.Contains(path, "/../") || strings.Contains(path, "/./") || strings.Contains(path, "\\") {
			return native.ErrDenied
		}

		if invocation.Name == "groups_members" {
			return admitGroupMembershipRequest(invocation, request)
		}

		if binding.calendarEventOperation != "" {
			return admitCalendarEventRequest(invocation, request)
		}

		if err := admitInvocationSpecificRequest(invocation, request); err != nil {
			return native.ErrDenied
		}

		// slides_info uses paired Drive/Slides endpoints. Keep the host/path
		// pairs strict: Drive host cannot read presentation endpoints and
		// Slides host cannot read Drive metadata.
		if invocation.Name == "slides_info" {
			host := request.URL.Hostname()
			switch {
			case host == nativeSlidesDriveHost && path != paths[0]:
				return native.ErrDenied
			case host == nativeSlidesHost && path != paths[1]:
				return native.ErrDenied
			}
		}

		allowed := nativeRemainingToolPathAllowed(invocation, request, paths, path)
		// Legacy Sheets value reads/updates span any A1 suffix under the exact
		// selected spreadsheet. Newer Sheets operations admit a precise path
		// instead, so their endpoints cannot be reconstructed this loosely.
		if binding.Service == nativeSheetsService && (invocation.Name == "sheets_read_range" || invocation.Name == "sheets_update_range") {
			// The ID is exact and the remaining suffix is an A1 range, not an
			// additional spreadsheet. Other Sheets endpoints remain unavailable.
			allowed = strings.HasPrefix(path, paths[0]) && len(path) > len(paths[0])
		}

		if !allowed {
			return native.ErrDenied
		}

		if len(binding.methods) != 0 && !slices.Contains(binding.methods, request.Method) {
			return native.ErrDenied
		}

		if err := admitNamedActionMethod(invocation.Name, path, request.Method); err != nil {
			return err
		}

		if err := admitScopedToolQuery(binding, invocation, request); err != nil {
			return err
		}

		if !binding.Write && len(binding.methods) == 0 && request.Method != http.MethodGet && request.Method != http.MethodHead {
			if invocation.Name != "analytics_report" || request.Method != http.MethodPost {
				return native.ErrDenied
			}
		}

		if binding.Write {
			if err := admitWriteRequestMethod(invocation.Name, path, request.Method); err != nil {
				return err
			}
		}

		return nil
	}
}

// admitWriteRequestMethod narrows each write tool to the declared mutating HTTP
// method and, for Sheets values actions, an exact native action suffix.
func admitWriteRequestMethod(name, path, method string) error {
	if err := admitSheetsRemainingRequestMethod(name, path, method); err != nil {
		return err
	}

	if err := admitSlidesRemainingMethod(name, path, method); err != nil {
		return err
	}

	switch name {
	case "drive_copy":
		copyPath := strings.HasSuffix(path, "/copy")
		if (copyPath && method != http.MethodPost) || (!copyPath && method != http.MethodGet) {
			return native.ErrDenied
		}
	case "contacts_update":
		updatePath := strings.HasSuffix(path, ":updateContact")
		if (method == http.MethodGet && updatePath) || (method == http.MethodPatch && !updatePath) {
			return native.ErrDenied
		}
	case "tasks_lists_create":
		if method != http.MethodPost {
			return native.ErrDenied
		}
	case "docs_write", "slides_update_notes":
		if method != http.MethodGet && !(method == http.MethodPost && strings.HasSuffix(path, ":batchUpdate")) {
			return native.ErrDenied
		}
	case "sheets_update_range":
		if method != http.MethodPut {
			return native.ErrDenied
		}
	case "sheets_append_range":
		if method != http.MethodPost || !strings.HasSuffix(path, ":append") {
			return native.ErrDenied
		}
	case "sheets_clear_range":
		if method != http.MethodPost || !strings.HasSuffix(path, ":clear") {
			return native.ErrDenied
		}
	case "sheets_add_tab":
		if method != http.MethodPost || !strings.HasSuffix(path, ":batchUpdate") {
			return native.ErrDenied
		}
	case "docs_table_row_insert", "docs_table_row_delete", "docs_table_column_insert", "docs_table_column_delete", "docs_table_merge", "docs_table_unmerge", "docs_table_row_pin_header", "docs_insert_footnote", "docs_insert_horizontal_rule", "docs_insert_page_break", "docs_insert_section_break", "docs_insert_table", "docs_insert_person", "docs_insert_date_chip", "docs_header_create", "docs_footer_create", "docs_header_delete", "docs_footer_delete", "sheets_named_ranges_add", "sheets_named_ranges_update", "sheets_named_ranges_delete", "sheets_update_note", "sheets_merge", "sheets_unmerge", "sheets_resize_columns", "sheets_resize_rows", "sheets_rename_tab", "sheets_delete_tab", "sheets_number_format_range", "sheets_freeze", "sheets_reorder_tab", "slides_replace_text", "slides_table_border_style", "slides_table_cell_style", "slides_table_column_delete", "slides_table_column_insert", "slides_table_column_size", "slides_table_create", "slides_table_merge", "slides_table_row_delete", "slides_table_row_insert", "slides_table_row_size", "slides_table_unmerge", "forms_add_question", "forms_delete_question", "docs_add_tab", "docs_rename_tab", "docs_delete_tab", "docs_named_range_create", "docs_named_range_delete", "docs_named_range_replace", "docs_insert", "docs_delete", "docs_clear", "docs_find_replace", "docs_format", "docs_page_layout", "docs_section_columns":
		batch := strings.HasSuffix(path, ":batchUpdate")
		if (batch && method != http.MethodPost) || (!batch && method != http.MethodGet) {
			return native.ErrDenied
		}
	}

	return nil
}

func admitNamedActionMethod(name, path, method string) error {
	var suffix string

	switch name {
	case "meet_space_end":
		suffix = ":endActiveConference"
	case "forms_publish":
		suffix = ":setPublishSettings"
	default:
		return nil
	}

	action := strings.HasSuffix(path, suffix)
	if (action && method != http.MethodPost) || (!action && method != http.MethodGet) {
		return native.ErrDenied
	}

	return nil
}

// responseBudget raises the bounded output for the fixed saved report so one
// full 1000-row page fits; every other tool keeps the engine default.
func (s *Server) responseBudget(req *Request) int {
	if req != nil && req.Tool != nil && req.Tool.Name == bigQueryReportTool {
		return bigQueryReportMaxResponseBytes
	}

	return s.Engine.MaxResponseBytes
}

func (s *Server) executeNativeTool(ctx context.Context, req *Request) outcome {
	if s.Engine.ExecuteNative == nil {
		return engineOutcome("native tool execution unavailable")
	}

	// Drive trash is destructive and native DriveDeleteCmd currently PATCHes any
	// selected resource.  A shortcut or folder can recursively affect children,
	// so hosted calls require an authoritative preflight even with a grant.
	if req.Tool.Name == "drive_trash" {
		if out := s.verifyNativeDriveTrash(ctx, req); out.err != nil {
			return out
		}
	}

	result, err := s.Engine.ExecuteNative(ctx, req.Tool.Name, req.Tool.Arguments, native.Options{
		Account: req.GoogleEmail, AccessToken: req.AccessToken,
		AllowWrite:     req.Tool.Authorization.AllowWrite,
		AllowBillable:  req.Tool.Authorization.AllowBillable,
		Force:          req.Tool.Authorization.AllowDestructive,
		MaxOutputBytes: s.responseBudget(req), Services: s.Engine.NativeServices,
		RequestGuard: nativeRequestGuard(req.Tool),
	})
	if err != nil {
		switch {
		case ctx.Err() != nil:
			return timeoutOutcome()
		case errors.Is(err, native.ErrDenied):
			return outcome{status: 403, err: &apiError{Code: "permission_denied", Message: "tool request is not permitted"}}
		case errors.Is(err, native.ErrInput):
			return invalidOutcome("invalid typed tool input")
		case errors.Is(err, native.ErrOutputLimit):
			return outcome{status: 422, err: &apiError{Code: "output_limit", Message: "result exceeded output limit"}}
		case errors.Is(err, native.ErrReportTooLarge):
			return outcome{status: 422, err: &apiError{Code: "report_too_large", Message: "report returned more than 1000 rows; narrow the date range"}}
		case errors.Is(err, native.ErrWorkspaceRequired):
			return outcome{status: 422, err: &apiError{Code: "workspace_required", Message: "This Drive Labels tool requires a Google Workspace customer. Reconnect with a Workspace account that can access Drive labels."}}
		default:
			return engineOutcome("typed tool execution failed")
		}
	}

	gtmResultKey := map[string]string{
		"tagmanager_versions_publish":          "publish",
		"tagmanager_workspaces_create-version": "container_version",
		"tagmanager_workspaces_sync":           "workspace_sync",
	}[req.Tool.Name]
	if gtmResultKey != "" {
		if envelope, ok := result.(map[string]any); ok {
			if value, ok := envelope[gtmResultKey].(map[string]any); ok {
				if value["compilerError"] == true {
					return engineOutcome("GTM version compilation failed")
				}

				if syncStatus, ok := value["syncStatus"].(map[string]any); ok && (syncStatus["syncError"] == true || syncStatus["mergeConflict"] == true) {
					return engineOutcome("GTM workspace synchronization failed")
				}
			}
		}
	}

	return outcome{result: result}
}

// verifyNativeDriveTrash uses the existing typed selected-file verifier. The
// copied request retains the original verified identity and credential context.
func (s *Server) verifyNativeDriveTrash(ctx context.Context, req *Request) outcome {
	if req == nil || req.Tool == nil || req.Tool.Authorization.Resource == nil || len(req.Tool.Arguments) != 1 {
		return invalidOutcome("missing selected file")
	}
	id := req.Tool.Authorization.Resource.ResourceID

	argument, ok := req.Tool.Arguments["file_id"].(string)
	if !ok || id == "" || argument != id {
		return invalidOutcome("invalid selected file")
	}
	checkedRequest := *req
	checkedRequest.FileSelection = &FileSelection{IDs: []string{id}, Scopes: append([]string(nil), req.Tool.Authorization.Scopes...)}

	checked := s.executeFileVerification(ctx, &checkedRequest)
	if checked.err != nil {
		return checked
	}

	files, ok := checked.result.(FileVerificationResult)
	if ok && len(files.Rejected) != 0 {
		return outcome{status: http.StatusForbidden, err: &apiError{Code: "permission_denied", Message: "file is not permitted for trash"}}
	}

	if !ok || len(files.Files) != 1 || files.Files[0].ID != id || files.Files[0].MimeType == "" {
		return invalidOutcome("file kind could not be verified")
	}

	if files.Files[0].MimeType == "application/vnd.google-apps.folder" || files.Files[0].MimeType == "application/vnd.google-apps.shortcut" {
		return outcome{status: http.StatusForbidden, err: &apiError{Code: "permission_denied", Message: "folder or shortcut trash is not supported"}}
	}

	return outcome{}
}

func validateSupplementalToolAuthorization(invocation *ToolInvocation) error {
	for _, check := range []func(*ToolInvocation) error{validateAdminReplacement, validateNativeNoteClear, validateAppScriptExecution, validateNativeDocsRangeClear, validateRemainingDocsClear, validateSlidesRemainingClear} {
		if err := check(invocation); err != nil {
			return err
		}
	}

	return nil
}
