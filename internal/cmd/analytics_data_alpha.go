package cmd

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	apierror "google.golang.org/api/googleapi"

	"github.com/openclaw/gogcli/internal/googleapi"
	"github.com/openclaw/gogcli/internal/googleauth"
	"github.com/openclaw/gogcli/internal/outfmt"
	"github.com/openclaw/gogcli/internal/ui"
)

// GA4 Data API v1alpha property quotas, report tasks, audience lists and
// recurring audience lists are still absent from the generated Go client
// (google.golang.org/api v0.317.0). This adapter keeps the typed public request
// contract local, like analytics_funnel.go, and never accepts a caller path.
const analyticsDataAlphaEndpoint = "https://analyticsdata.googleapis.com"

type analyticsDataAlphaClient struct {
	client   *http.Client
	endpoint string
}

func newAnalyticsDataAlphaClient(ctx context.Context, account, endpoint string) (*analyticsDataAlphaClient, error) {
	client, err := googleapi.NewHTTPClient(ctx, googleauth.ServiceAnalytics, account)
	if err != nil {
		return nil, err
	}
	if endpoint == "" {
		endpoint = analyticsDataAlphaEndpoint
	}
	return &analyticsDataAlphaClient{client: client, endpoint: endpoint}, nil
}

func (c *analyticsDataAlphaClient) do(ctx context.Context, method, path string, body any) (map[string]any, error) {
	var reader io.Reader
	if body != nil {
		payload, err := json.Marshal(body)
		if err != nil {
			return nil, fmt.Errorf("encode analytics data alpha request: %w", err)
		}
		reader = bytes.NewReader(payload)
	}
	request, err := http.NewRequestWithContext(ctx, method, c.endpoint+"/v1alpha/"+path, reader)
	if err != nil {
		return nil, fmt.Errorf("build analytics data alpha request: %w", err)
	}
	if body != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	response, err := c.client.Do(request)
	if err != nil {
		return nil, fmt.Errorf("send analytics data alpha request: %w", err)
	}
	defer func() { _ = response.Body.Close() }()
	payload, err := io.ReadAll(io.LimitReader(response.Body, 4<<20))
	if err != nil {
		return nil, fmt.Errorf("read analytics data alpha response: %w", err)
	}
	if err := apierror.CheckResponse(response); err != nil {
		return nil, fmt.Errorf("analytics data alpha: %w", err)
	}
	result := map[string]any{}
	if len(bytes.TrimSpace(payload)) > 0 {
		if err := json.Unmarshal(payload, &result); err != nil {
			return nil, fmt.Errorf("decode analytics data alpha response: %w", err)
		}
	}
	return result, nil
}

var (
	analyticsDataAlphaPropertyPattern = regexp.MustCompile(`^properties/[0-9]+$`)
	analyticsDataAlphaChildPattern    = regexp.MustCompile(`^properties/[0-9]+/(reportTasks|audienceLists|recurringAudienceLists)/[A-Za-z0-9][A-Za-z0-9_-]{0,255}$`)
)

// AnalyticsReportTaskRequest is the public v1alpha ReportTask create body.
type AnalyticsReportTaskRequest struct {
	ReportDefinition *AnalyticsReportDefinition `json:"reportDefinition,omitempty"`
}

type AnalyticsReportDefinition struct {
	Dimensions []AnalyticsReportDimension `json:"dimensions,omitempty"`
	Metrics    []AnalyticsReportMetric    `json:"metrics,omitempty"`
	DateRanges []AnalyticsReportDateRange `json:"dateRanges,omitempty"`
	Limit      int64                      `json:"limit,omitempty,string"`
}

type AnalyticsReportDimension struct {
	Name string `json:"name"`
}

type AnalyticsReportMetric struct {
	Name string `json:"name"`
}

type AnalyticsReportDateRange struct {
	StartDate string `json:"startDate,omitempty"`
	EndDate   string `json:"endDate,omitempty"`
}

type AnalyticsAudienceListRequest struct {
	Audience   string                       `json:"audience"`
	Dimensions []AnalyticsAudienceDimension `json:"dimensions"`
}

type AnalyticsRecurringAudienceListRequest struct {
	Audience   string                       `json:"audience"`
	Dimensions []AnalyticsAudienceDimension `json:"dimensions"`
}

type AnalyticsAudienceDimension struct {
	DimensionName string `json:"dimensionName"`
}

type AnalyticsQuotasCmd struct {
	Get AnalyticsQuotasGetCmd `cmd:"" default:"withargs" name:"get" aliases:"info,show"`
}

type AnalyticsQuotasGetCmd struct {
	Property string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
}

func (c *AnalyticsQuotasGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	client, err := analyticsDataAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := client.do(ctx, http.MethodGet, property+"/propertyQuotasSnapshot", nil)
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "property_quotas", item)
}

type AnalyticsReportTasksCmd struct {
	List   AnalyticsReportTasksListCmd   `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsReportTasksGetCmd    `cmd:"" name:"get" aliases:"info,show"`
	Query  AnalyticsReportTasksQueryCmd  `cmd:"" name:"query"`
	Create AnalyticsReportTasksCreateCmd `cmd:"" name:"create"`
}

type AnalyticsReportTasksListCmd struct {
	Property  string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	Max       int64  `name:"max" aliases:"limit" help:"Page size (1-200)" default:"50"`
	Page      string `name:"page" aliases:"cursor" help:"Page token"`
	All       bool   `name:"all" aliases:"all-pages,allpages"`
	FailEmpty bool   `name:"fail-empty" aliases:"non-empty,require-results"`
}

func (c *AnalyticsReportTasksListCmd) Run(ctx context.Context, flags *RootFlags) error {
	property, err := analyticsDataAlphaProperty(c.Property)
	if err != nil {
		return err
	}
	if c.Max <= 0 || c.Max > 200 {
		return usage("--max must be 1-200")
	}
	client, err := analyticsDataAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	return analyticsDataAlphaList(ctx, client, property, "reportTasks", "reportTasks", c.Max, c.Page, c.All, c.FailEmpty)
}

type AnalyticsReportTasksGetCmd struct {
	ReportTask string `arg:"" name:"report-task" help:"properties/ID/reportTasks/ID"`
}

func (c *AnalyticsReportTasksGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	name, err := analyticsDataAlphaChild(c.ReportTask, "reportTasks")
	if err != nil {
		return err
	}
	client, err := analyticsDataAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := client.do(ctx, http.MethodGet, name, nil)
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "report_task", item)
}

type AnalyticsReportTasksQueryCmd struct {
	ReportTask string `arg:"" name:"report-task" help:"properties/ID/reportTasks/ID"`
	Limit      int64  `name:"limit" aliases:"max" help:"Rows to return (1-100000)" default:"1000"`
	Offset     int64  `name:"offset" help:"Row offset" default:"0"`
	FailEmpty  bool   `name:"fail-empty" aliases:"non-empty,require-results"`
}

func (c *AnalyticsReportTasksQueryCmd) Run(ctx context.Context, flags *RootFlags) error {
	name, err := analyticsDataAlphaChild(c.ReportTask, "reportTasks")
	if err != nil {
		return err
	}
	if c.Limit <= 0 || c.Limit > 100000 {
		return usage("--limit must be 1-100000")
	}
	client, err := analyticsDataAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	return analyticsDataAlphaQuery(ctx, client, name, "report_task", c.Limit, c.Offset, c.FailEmpty)
}

type AnalyticsReportTasksCreateCmd struct {
	Property   string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	Dimensions string `name:"dimensions" required:"" help:"Comma-separated dimensions"`
	Metrics    string `name:"metrics" required:"" help:"Comma-separated metrics"`
	From       string `name:"from" default:"28daysAgo"`
	To         string `name:"to" default:"today"`
	Limit      int64  `name:"limit" help:"Report row limit (1-250000)" default:"10000"`
}

func (c *AnalyticsReportTasksCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	property, err := analyticsDataAlphaProperty(c.Property)
	if err != nil {
		return err
	}
	if c.Limit <= 0 || c.Limit > 250000 {
		return usage("--limit must be 1-250000")
	}
	dimensions, err := analyticsNamedList(c.Dimensions, "dimension", true)
	if err != nil {
		return err
	}
	metrics, err := analyticsNamedList(c.Metrics, "metric", true)
	if err != nil {
		return err
	}
	body := AnalyticsReportTaskRequest{ReportDefinition: &AnalyticsReportDefinition{
		Dimensions: analyticsReportDimensions(dimensions),
		Metrics:    analyticsReportMetrics(metrics),
		DateRanges: []AnalyticsReportDateRange{{StartDate: c.From, EndDate: c.To}},
		Limit:      c.Limit,
	}}
	return runAnalyticsDataAlphaCreate(ctx, flags, "analytics.reportTasks.create", property+"/reportTasks", body, "operation")
}

func runAnalyticsDataAlphaCreate(ctx context.Context, flags *RootFlags, op, path string, body any, outputKey string) error {
	if guardErr := marketingDryRunExit(ctx, flags, op, map[string]any{"path": path, "request": body}); guardErr != nil {
		return guardErr
	}
	client, err := analyticsDataAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := client.do(ctx, http.MethodPost, path, body)
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, outputKey, item)
}

type AnalyticsAudienceListsCmd struct {
	List   AnalyticsAudienceListsListCmd   `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsAudienceListsGetCmd    `cmd:"" name:"get" aliases:"info,show"`
	Query  AnalyticsAudienceListsQueryCmd  `cmd:"" name:"query"`
	Create AnalyticsAudienceListsCreateCmd `cmd:"" name:"create"`
}

type AnalyticsAudienceListsListCmd struct {
	Property  string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	Max       int64  `name:"max" aliases:"limit" help:"Page size (1-200)" default:"50"`
	Page      string `name:"page" aliases:"cursor" help:"Page token"`
	All       bool   `name:"all" aliases:"all-pages,allpages"`
	FailEmpty bool   `name:"fail-empty" aliases:"non-empty,require-results"`
}

func (c *AnalyticsAudienceListsListCmd) Run(ctx context.Context, flags *RootFlags) error {
	property, err := analyticsDataAlphaProperty(c.Property)
	if err != nil {
		return err
	}
	if c.Max <= 0 || c.Max > 200 {
		return usage("--max must be 1-200")
	}
	client, err := analyticsDataAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	return analyticsDataAlphaList(ctx, client, property, "audienceLists", "audience_lists", c.Max, c.Page, c.All, c.FailEmpty)
}

type AnalyticsAudienceListsGetCmd struct {
	AudienceList string `arg:"" name:"audience-list" help:"properties/ID/audienceLists/ID"`
}

func (c *AnalyticsAudienceListsGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	name, err := analyticsDataAlphaChild(c.AudienceList, "audienceLists")
	if err != nil {
		return err
	}
	client, err := analyticsDataAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := client.do(ctx, http.MethodGet, name, nil)
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "audience_list", item)
}

type AnalyticsAudienceListsQueryCmd struct {
	AudienceList string `arg:"" name:"audience-list" help:"properties/ID/audienceLists/ID"`
	Limit        int64  `name:"limit" aliases:"max" help:"Rows to return (1-1000); paginate with --offset" default:"100"`
	Offset       int64  `name:"offset" help:"Row offset" default:"0"`
	UserLevel    bool   `name:"user-level" required:"" help:"Acknowledge that this returns pseudonymous user identifiers"`
	FailEmpty    bool   `name:"fail-empty" aliases:"non-empty,require-results"`
}

func (c *AnalyticsAudienceListsQueryCmd) Run(ctx context.Context, flags *RootFlags) error {
	name, err := analyticsDataAlphaChild(c.AudienceList, "audienceLists")
	if err != nil {
		return err
	}
	if !c.UserLevel {
		return usage("--user-level is required: audience list rows contain pseudonymous user identifiers")
	}
	if c.Limit <= 0 || c.Limit > 1000 {
		return usage("--limit must be 1-1000")
	}
	client, err := analyticsDataAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	return analyticsDataAlphaQuery(ctx, client, name, "audience_list", c.Limit, c.Offset, c.FailEmpty)
}

type AnalyticsAudienceListsCreateCmd struct {
	Property   string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	Audience   string `name:"audience" required:"" help:"properties/ID/audiences/ID for the same property"`
	Dimensions string `name:"dimensions" required:"" help:"Comma-separated audience dimension names"`
}

func (c *AnalyticsAudienceListsCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	property, err := analyticsDataAlphaProperty(c.Property)
	if err != nil {
		return err
	}
	audience, err := analyticsAudiencePath(c.Audience)
	if err != nil || !strings.HasPrefix(audience, property+"/") {
		return usage("audience must belong to the selected property")
	}
	dimensions, err := analyticsAudienceDimensions(c.Dimensions)
	if err != nil {
		return err
	}
	body := AnalyticsAudienceListRequest{Audience: audience, Dimensions: dimensions}
	return runAnalyticsDataAlphaCreate(ctx, flags, "analytics.audienceLists.create", property+"/audienceLists", body, "operation")
}

type AnalyticsRecurringAudienceListsCmd struct {
	List   AnalyticsRecurringAudienceListsListCmd   `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsRecurringAudienceListsGetCmd    `cmd:"" name:"get" aliases:"info,show"`
	Create AnalyticsRecurringAudienceListsCreateCmd `cmd:"" name:"create"`
}

type AnalyticsRecurringAudienceListsListCmd struct {
	Property  string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	Max       int64  `name:"max" aliases:"limit" help:"Page size (1-200)" default:"50"`
	Page      string `name:"page" aliases:"cursor" help:"Page token"`
	All       bool   `name:"all" aliases:"all-pages,allpages"`
	FailEmpty bool   `name:"fail-empty" aliases:"non-empty,require-results"`
}

func (c *AnalyticsRecurringAudienceListsListCmd) Run(ctx context.Context, flags *RootFlags) error {
	property, err := analyticsDataAlphaProperty(c.Property)
	if err != nil {
		return err
	}
	if c.Max <= 0 || c.Max > 200 {
		return usage("--max must be 1-200")
	}
	client, err := analyticsDataAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	return analyticsDataAlphaList(ctx, client, property, "recurringAudienceLists", "recurring_audience_lists", c.Max, c.Page, c.All, c.FailEmpty)
}

type AnalyticsRecurringAudienceListsGetCmd struct {
	RecurringAudienceList string `arg:"" name:"recurring-audience-list" help:"properties/ID/recurringAudienceLists/ID"`
}

func (c *AnalyticsRecurringAudienceListsGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	name, err := analyticsDataAlphaChild(c.RecurringAudienceList, "recurringAudienceLists")
	if err != nil {
		return err
	}
	client, err := analyticsDataAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := client.do(ctx, http.MethodGet, name, nil)
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "recurring_audience_list", item)
}

type AnalyticsRecurringAudienceListsCreateCmd struct {
	Property   string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	Audience   string `name:"audience" required:"" help:"properties/ID/audiences/ID for the same property"`
	Dimensions string `name:"dimensions" required:"" help:"Comma-separated audience dimension names"`
}

func (c *AnalyticsRecurringAudienceListsCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	property, err := analyticsDataAlphaProperty(c.Property)
	if err != nil {
		return err
	}
	audience, err := analyticsAudiencePath(c.Audience)
	if err != nil || !strings.HasPrefix(audience, property+"/") {
		return usage("audience must belong to the selected property")
	}
	dimensions, err := analyticsAudienceDimensions(c.Dimensions)
	if err != nil {
		return err
	}
	body := AnalyticsRecurringAudienceListRequest{Audience: audience, Dimensions: dimensions}
	return runAnalyticsDataAlphaCreate(ctx, flags, "analytics.recurringAudienceLists.create", property+"/recurringAudienceLists", body, "recurring_audience_list")
}

func analyticsDataAlphaFor(ctx context.Context, flags *RootFlags) (*analyticsDataAlphaClient, error) {
	account, err := requireAccount(flags)
	if err != nil {
		return nil, err
	}
	return newAnalyticsDataAlphaClient(ctx, account, "")
}

func analyticsDataAlphaProperty(raw string) (string, error) {
	property, err := analyticsNumericProperty(raw)
	if err != nil {
		return "", err
	}
	if !analyticsDataAlphaPropertyPattern.MatchString(property) {
		return "", usagef("invalid property %q", raw)
	}
	return property, nil
}

func analyticsDataAlphaChild(raw, collection string) (string, error) {
	path := analyticsResourcePath(raw)
	if !analyticsDataAlphaChildPattern.MatchString(path) || !strings.Contains(path, "/"+collection+"/") {
		return "", usagef("invalid %s %q", collection, raw)
	}
	return path, nil
}

func analyticsDataAlphaList(ctx context.Context, client *analyticsDataAlphaClient, property, collection, outputKey string, pageSize int64, pageToken string, all, failEmpty bool) error {
	items := []any{}
	next := pageToken
	for {
		path := property + "/" + collection + "?pageSize=" + strconv.FormatInt(pageSize, 10)
		if next != "" {
			path += "&pageToken=" + next
		}
		page, err := client.do(ctx, http.MethodGet, path, nil)
		if err != nil {
			return err
		}
		if pageItems, ok := page[collection].([]any); ok {
			items = append(items, pageItems...)
		}
		next, _ = page["nextPageToken"].(string)
		if !all || next == "" {
			break
		}
	}
	rows := make([]map[string]any, 0, len(items))
	for _, item := range items {
		rows = append(rows, analyticsAlphaRow(item))
	}
	if outfmt.IsJSON(ctx) {
		if err := outfmt.WriteJSON(ctx, stdoutWriter(ctx), map[string]any{outputKey: items, "nextPageToken": next}); err != nil {
			return err
		}
		return failEmptyExitIf(failEmpty, len(items) == 0)
	}
	if len(items) == 0 {
		return failEmptyExitIf(failEmpty, true)
	}
	return writeTagManagerMaps(ctx, rows)
}

func analyticsDataAlphaQuery(ctx context.Context, client *analyticsDataAlphaClient, name, outputKey string, limit, offset int64, failEmpty bool) error {
	page, err := client.do(ctx, http.MethodPost, name+":query", map[string]any{"limit": strconv.FormatInt(limit, 10), "offset": strconv.FormatInt(offset, 10)})
	if err != nil {
		return err
	}
	rows, _ := page["audienceRows"].([]any)
	if len(rows) == 0 {
		rows, _ = page["rows"].([]any)
	}
	if outfmt.IsJSON(ctx) {
		if err := outfmt.WriteJSON(ctx, stdoutWriter(ctx), map[string]any{
			outputKey:   page[outputKey],
			"row_count": page["rowCount"],
			"rows":      rows,
		}); err != nil {
			return err
		}
		return failEmptyExitIf(failEmpty, len(rows) == 0)
	}
	if len(rows) == 0 {
		ui.FromContext(ctx).Err().Println("No rows")
		return failEmptyExitIf(failEmpty, true)
	}
	return writeTagManagerMaps(ctx, analyticsDataAlphaRows(rows))
}

func analyticsDataAlphaRows(rows []any) []map[string]any {
	out := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		values := []string{}
		if mapped, ok := row.(map[string]any); ok {
			for _, key := range []string{"dimensionValues", "metricValues"} {
				list, _ := mapped[key].([]any)
				for _, value := range list {
					if item, ok := value.(map[string]any); ok {
						if text, ok := item["value"].(string); ok {
							values = append(values, text)
						}
					}
				}
			}
		}
		out = append(out, map[string]any{"values": strings.Join(values, "\t")})
	}
	return out
}

func analyticsReportDimensions(names []string) []AnalyticsReportDimension {
	out := make([]AnalyticsReportDimension, 0, len(names))
	for _, name := range names {
		out = append(out, AnalyticsReportDimension{Name: name})
	}
	return out
}

func analyticsReportMetrics(names []string) []AnalyticsReportMetric {
	out := make([]AnalyticsReportMetric, 0, len(names))
	for _, name := range names {
		out = append(out, AnalyticsReportMetric{Name: name})
	}
	return out
}

func analyticsAudienceDimensions(raw string) ([]AnalyticsAudienceDimension, error) {
	names, err := analyticsNamedList(raw, "audience dimension", true)
	if err != nil {
		return nil, err
	}
	if len(names) > 10 {
		return nil, usage("at most 10 audience dimensions are supported")
	}
	out := make([]AnalyticsAudienceDimension, 0, len(names))
	for _, name := range names {
		out = append(out, AnalyticsAudienceDimension{DimensionName: name})
	}
	return out, nil
}
