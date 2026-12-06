package cmd

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/alecthomas/kong"
	"github.com/mark3labs/mcp-go/mcp"

	"github.com/openclaw/gogcli/internal/app"
	"github.com/openclaw/gogcli/internal/authclient"
	"github.com/openclaw/gogcli/internal/bigqueryreport"
	"github.com/openclaw/gogcli/internal/config"
	"github.com/openclaw/gogcli/internal/errfmt"
	"github.com/openclaw/gogcli/internal/googleapi"
	"github.com/openclaw/gogcli/internal/hosted/native"
	"github.com/openclaw/gogcli/internal/outfmt"
	"github.com/openclaw/gogcli/internal/ui"
)

var (
	ErrHostedToolDenied      = native.ErrDenied
	ErrHostedToolInput       = native.ErrInput
	ErrHostedToolExecution   = native.ErrExecution
	ErrHostedReportTooLarge  = native.ErrReportTooLarge
	ErrHostedToolOutputLimit = native.ErrOutputLimit
)

// HostedTool describes an existing fixed-schema tool, not a generic CLI entry.
// Resource authorization and scope checks belong to the private runner before
// it invokes this bridge. The bridge never exposes a shell or accepts argv.
type HostedTool = native.Tool

func hostedExistingTools() []mcpToolSpec {
	var tools []mcpToolSpec
	for _, spec := range mcpAllTools() {
		if spec.Service == "tagmanager" || spec.Service == "gmail" || spec.Service == "googleads" || spec.Name == "drive_search" || spec.Name == "analytics_datastreams_list" || spec.Name == "analytics_accounts" || spec.Name == "analytics_properties_list" {
			continue
		}
		tools = append(tools, spec)
	}
	tools = append(tools, hostedTagManagerTools()...)
	tools = append(tools, hostedBigQueryDatasetGetTool())
	tools = append(tools, hostedBigQuerySavedReportTool())
	tools = append(tools, hostedSlidesTools()...)
	tools = append(tools, hostedTasksTools()...)
	tools = append(tools, hostedTasksLifecycleTools()...)
	tools = append(tools, hostedAnalyticsAdminTools()...)
	tools = append(tools, hostedAnalyticsRetentionTools()...)
	tools = append(tools, hostedAnalyticsMetadataTools()...)
	tools = append(tools, hostedContactsTools()...)
	tools = append(tools, hostedCalendarEventTools()...)
	tools = append(tools, hostedDriveLabelsTools()...)
	tools = append(tools, hostedDriveRenameTool())
	tools = append(tools, hostedDriveCopyTool())
	tools = append(tools, hostedDriveTrashTool())
	tools = append(tools, hostedGroupsListTool(), hostedGroupsMembersTool())
	tools = append(tools, hostedMeetSpaceTools()...)
	tools = append(tools, hostedAdSenseAccountTools()...)
	tools = append(tools, hostedSitesTools()...)
	tools = append(tools, hostedFormsTools()...)
	tools = append(tools, hostedFormsQuestionTools()...)
	tools = append(tools, hostedFormsCreateTools()...)
	tools = append(tools, hostedAppScriptProjectTools()...)
	tools = append(tools, hostedAnalyticsInventoryTools()...)
	tools = append(tools, hostedChatTools()...)
	tools = append(tools, hostedClassroomCourseTools()...)
	tools = append(tools, hostedYouTubePlaylistTools()...)
	tools = append(tools, hostedPeopleMeTool())
	tools = append(tools, hostedSheetsTools()...)
	tools = append(tools, hostedSheetsCreateTools()...)
	tools = append(tools, hostedDocsSlidesCreateTools()...)
	tools = append(tools, hostedDocsInventoryTools()...)
	tools = append(tools, hostedDocsTabTools()...)
	tools = append(tools, hostedDocsSegmentReadTools()...)
	tools = append(tools, hostedDocsNamedEditTools()...)
	tools = append(tools, hostedDocsTextEditTools()...)
	tools = append(tools, hostedDocsStructuralTools()...)
	tools = append(tools, hostedDocsTableTools()...)
	tools = append(tools, hostedDocsFormatLayoutTools()...)
	tools = append(tools, hostedDriveRevisionTools()...)
	tools = append(tools, hostedDrivePermissionReadTools()...)
	tools = append(tools, hostedCommentsWatchReadTools()...)
	tools = append(tools, hostedCommentLifecycleTools()...)
	tools = append(tools, hostedSheetsInventoryTools()...)
	tools = append(tools, hostedSheetsDetailReadTools()...)
	tools = append(tools, hostedSheetsCellReadTools()...)
	tools = append(tools, hostedSheetsGeometryTools()...)
	tools = append(tools, hostedSheetsRangeNoteTools()...)
	tools = append(tools, hostedSheetsLayoutTools()...)
	tools = append(tools, hostedSlidesReadTools()...)
	tools = append(tools, hostedSlidesEditTools()...)
	tools = append(tools, hostedSlidesLifecycleTools()...)
	tools = append(tools, hostedDocsDriveRemainingTools()...)
	tools = append(tools, hostedSlidesRemainingTools()...)
	tools = append(tools, hostedSlidesTableRemainingTools()...)
	tools = append(tools, hostedSheetsRemainingTools()...)
	return append(tools, hostedPhotosLibraryTools()...)
}

// HostedExistingToolCatalog reuses the same schemas and typed argument builders
// as local MCP. It does not claim parity with every CLI command or live proof.
func HostedExistingToolCatalog() []HostedTool {
	specs := hostedExistingTools()
	tools := make([]HostedTool, 0, len(specs))
	for _, spec := range specs {
		tools = append(tools, HostedTool{Service: spec.Service, Risk: string(spec.Risk), Tool: newMCPTool(spec)})
	}
	return tools
}

// HostedToolOptions is trusted, code-only execution context, never client JSON.
// AllowWrite and Force must come from the signed server authorization snapshot.
type HostedToolOptions = native.Options

// ExecuteHostedExistingTool validates the existing MCP schema, builds only its
// fixed command fields and invokes the native Go handler in-process. It bypasses
// the CLI's root execution lifecycle: no global logger, config, ADC, token store,
// keyring, browser reauthorization or subprocess is initialized.
func ExecuteHostedExistingTool(parent context.Context, name string, arguments map[string]any, options HostedToolOptions) (any, error) {
	var selected *mcpToolSpec
	for _, spec := range hostedExistingTools() {
		if spec.Name == name {
			candidate := spec
			selected = &candidate
			break
		}
	}
	if selected == nil || (selected.Risk == mcpRiskWrite && !options.AllowWrite) {
		return nil, ErrHostedToolDenied
	}
	if !strings.Contains(options.Account, "@") || strings.TrimSpace(options.AccessToken) == "" {
		return nil, ErrHostedToolDenied
	}
	if selected.Name == "bigquery_query" {
		project, _ := arguments["project"].(string)
		if !options.AllowBillable || options.QuotaProject == "" || options.QuotaProject == "gog-marketing-prod" || project != options.QuotaProject {
			return nil, ErrHostedToolDenied
		}
	}
	ctx, cancel := context.WithTimeout(parent, 20*time.Second)
	defer cancel()
	var result any
	var callErr error
	invoked := false
	validator := newMCPServer()
	validator.AddTool(newMCPTool(*selected), func(callCtx context.Context, request mcp.CallToolRequest) (*mcp.CallToolResult, error) {
		invoked = true
		args, err := selected.BuildArgs(request)
		if err != nil {
			callErr = ErrHostedToolInput
			return nil, callErr
		}
		result, callErr = executeHostedCommand(callCtx, args, *selected, options)
		return mcp.NewToolResultText("completed"), nil
	})
	payload, err := json.Marshal(map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "tools/call",
		"params": map[string]any{"name": name, "arguments": arguments},
	})
	if err != nil {
		return nil, ErrHostedToolInput
	}
	validator.HandleMessage(ctx, payload)
	if !invoked {
		return nil, ErrHostedToolInput
	}
	return result, callErr
}

func executeHostedCommand(ctx context.Context, args []string, spec mcpToolSpec, options HostedToolOptions) (any, error) {
	limit := options.MaxOutputBytes
	if limit <= 0 {
		limit = 262144
	}
	output := newMCPLimitedBuffer(limit)
	parser, cli, err := newParserWithWriters("Hosted typed execution", &output, io.Discard)
	if err != nil {
		return nil, ErrHostedToolExecution
	}
	if spec.Name == "forms_add_question" {
		if configureErr := configureHostedFormsQuestionSlices(parser); configureErr != nil {
			return nil, configureErr
		}
	}

	if spec.Name == "docs_sed" {
		if configureErr := configureHostedLiteralSlice(parser, []string{"docs", "sed"}, "expressions"); configureErr != nil {
			return nil, configureErr
		}
	}
	if spec.Name == "sheets_validation_set" {
		if configureErr := configureHostedLiteralSlice(parser, []string{"sheets", "validation", "set"}, "value"); configureErr != nil {
			return nil, configureErr
		}
	}

	command, err := parser.Parse(args)
	if err != nil {
		return nil, ErrHostedToolInput
	}
	// Discard ambient root flags after parsing: account, credentials and write
	// authority can only come from the trusted runner, never env or tool arguments.
	cli.RootFlags = RootFlags{
		Account: options.Account, AccessToken: options.AccessToken,
		QuotaProject: options.QuotaProject, JSON: true, NoInput: true,
		ReadOnly: spec.Risk == mcpRiskRead, Force: options.Force,
		authMode:            googleapi.AuthModeStored,
		configStoreResolver: func() (*config.ConfigStore, error) { return nil, ErrHostedToolDenied },
		hostedExecution:     true,
	}
	runtime := &app.Runtime{
		IO:       app.IO{In: strings.NewReader(""), Out: &output, Err: io.Discard},
		Services: options.Services, ServicesManaged: true,
		// Explicitly fail closed if a native handler unexpectedly asks for local
		// config. No system/home resolver and no credential fallback are installed.
		LayoutResolver: config.NewResolver(config.Env{}, config.UserDirs{
			HomeDir:   func() (string, error) { return "", ErrHostedToolDenied },
			ConfigDir: func() (string, error) { return "", ErrHostedToolDenied },
			CacheDir:  func() (string, error) { return "", ErrHostedToolDenied },
		}),
	}
	auth := googleapi.AuthDependencies{Mode: googleapi.AuthModeStored}
	composeRuntimeGoogleServices(runtime, googleapi.NewFactory(auth, googleapi.FactoryOptions{}))
	ctx = app.WithRuntime(ctx, runtime)
	ctx = googleapi.WithAuthDependencies(ctx, auth)
	ctx = googleapi.WithNoInput(ctx)
	ctx = googleapi.WithReadOnly(ctx, spec.Risk == mcpRiskRead)
	ctx = authclient.WithAccessToken(ctx, options.AccessToken)
	ctx = authclient.WithQuotaProject(ctx, options.QuotaProject)
	ctx = googleapi.WithRequestGuard(ctx, options.RequestGuard)
	for _, candidate := range append(append(append(hostedDocsDriveRemainingTools(), hostedSlidesRemainingTools()...), hostedSlidesTableRemainingTools()...), hostedSheetsRemainingTools()...) {
		if candidate.Name == spec.Name && spec.Risk == mcpRiskWrite {
			ctx = googleapi.WithoutRetries(ctx)
			break
		}
	}
	if spec.Risk == mcpRiskWrite && (strings.HasPrefix(spec.Name, "docs_comments_") || strings.HasPrefix(spec.Name, "drive_comments_")) {
		ctx = googleapi.WithoutRetries(ctx)
	}
	// New structural adapters must not replay uncertain multi-step mutations.
	switch spec.Name {
	case "analytics_properties_update", "analytics_audiences_create", "analytics_audiences_update", "analytics_audiences_archive", "searchconsole_sites_add", "searchconsole_sites_remove":
		ctx = googleapi.WithoutRetries(ctx)
	case "docs_insert_footnote", "docs_insert_horizontal_rule", "docs_insert_page_break", "docs_insert_section_break", "docs_insert_table", "docs_insert_person", "docs_insert_date_chip", "docs_header_create", "docs_footer_create", "docs_header_delete", "docs_footer_delete", "docs_table_row_insert", "docs_table_row_delete", "docs_table_column_insert", "docs_table_column_delete", "docs_table_merge", "docs_table_unmerge", "docs_table_row_pin_header":
		ctx = googleapi.WithoutRetries(ctx)
	}

	ctx = outfmt.WithMode(ctx, outfmt.Mode{JSON: true})
	u, err := ui.New(ui.Options{Stdout: &output, Stderr: io.Discard, Color: "never"})
	if err != nil {
		return nil, ErrHostedToolExecution
	}
	ctx = ui.WithUI(ctx, u)
	command.BindTo(ctx, (*context.Context)(nil))
	command.Bind(&cli.RootFlags)
	if err := command.Run(); err != nil {
		if errors.Is(err, ErrHostedToolDenied) {
			return nil, ErrHostedToolDenied
		}
		if errors.Is(err, bigqueryreport.ErrTooManyRows) {
			return nil, ErrHostedReportTooLarge
		}
		if ctx.Err() != nil {
			return nil, fmt.Errorf("%w: %w", ErrHostedToolExecution, ctx.Err())
		}
		// Drive Labels is Workspace-only; a stable provider error is re-raised
		// as a sanitizer sentinel so runners can emit a fixed instruction.
		if spec.Service == "drivelabels" {
			var ufe *errfmt.UserFacingError
			if errors.As(err, &ufe) && ufe.Message == "Drive Labels API requires a Google Workspace customer; consumer Google accounts may not have a valid customer." {
				return nil, fmt.Errorf("%w: %w", ErrHostedToolExecution, native.ErrWorkspaceRequired)
			}
		}
		// Provider text may contain account/credential data. Only stable errors
		// leave this bridge; the private runner supplies sanitized diagnostics.
		return nil, ErrHostedToolExecution
	}
	if output.truncated {
		return nil, ErrHostedToolOutputLimit
	}
	var result any
	if json.Unmarshal(output.buf.Bytes(), &result) == nil {
		return result, nil
	}
	return output.String(), nil
}

// Preserve each already-validated JSON value rather than applying CLI CSV rules.
func configureHostedLiteralSlice(parser *kong.Kong, path []string, flagName string) error {
	node := parser.Model.Node
	for _, name := range path {
		var found *kong.Node
		for _, child := range node.Children {
			if child.Name == name {
				found = child
				break
			}
		}
		if found == nil {
			return ErrHostedToolExecution
		}
		node = found
	}
	for _, flag := range node.Flags {
		if flag.Name == flagName {
			tag := *flag.Tag
			tag.Sep = -1
			flag.Tag = &tag
			return nil
		}
	}
	return ErrHostedToolExecution
}
