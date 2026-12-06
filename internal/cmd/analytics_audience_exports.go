package cmd

import (
	"context"
	"regexp"
	"strings"

	analyticsdata "google.golang.org/api/analyticsdata/v1beta"

	"github.com/openclaw/gogcli/internal/googleapi"
	"github.com/openclaw/gogcli/internal/outfmt"
	"github.com/openclaw/gogcli/internal/ui"
)

// GA4 Data API v1beta audience exports. The public Data API advertises
// analytics.readonly for all four methods, including create, so no new scope or
// consent is required. Creation is still a write: it starts a long-running
// export of audience members and consumes Data API quota.

type AnalyticsAudienceExportsCmd struct {
	List   AnalyticsAudienceExportsListCmd   `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsAudienceExportsGetCmd    `cmd:"" name:"get" aliases:"info,show"`
	Query  AnalyticsAudienceExportsQueryCmd  `cmd:"" name:"query"`
	Create AnalyticsAudienceExportsCreateCmd `cmd:"" name:"create"`
}

type AnalyticsAudienceExportsListCmd struct {
	Property  string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	PageSize  int64  `name:"page-size" aliases:"max" default:"50"`
	PageToken string `name:"page-token" aliases:"page"`
	All       bool   `name:"all" aliases:"all-pages,allpages"`
	FailEmpty bool   `name:"fail-empty" aliases:"non-empty,require-results"`
}

func (c *AnalyticsAudienceExportsListCmd) Run(ctx context.Context, flags *RootFlags) error {
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	if c.PageSize < 1 || c.PageSize > 200 {
		return usage("--page-size must be 1-200")
	}
	account, err := requireAccount(flags)
	if err != nil {
		return err
	}
	svc, err := analyticsDataService(ctx, account)
	if err != nil {
		return err
	}
	fetch := func(pageToken string) ([]*analyticsdata.AudienceExport, string, error) {
		call := svc.Properties.AudienceExports.List(property).PageSize(c.PageSize).Context(ctx)
		if strings.TrimSpace(pageToken) != "" {
			call = call.PageToken(pageToken)
		}
		resp, callErr := call.Do()
		if callErr != nil {
			return nil, "", callErr
		}
		return resp.AudienceExports, resp.NextPageToken, nil
	}
	items, next, err := collectAnalyticsAdminPages(c.PageToken, c.All, fetch)
	if err != nil {
		return err
	}
	return writeAnalyticsAdminList(ctx, "audience_exports", items, next, c.FailEmpty, func(item *analyticsdata.AudienceExport) map[string]any {
		return map[string]any{
			"name":                  item.Name,
			"audience":              item.Audience,
			"audience_display_name": item.AudienceDisplayName,
			"state":                 item.State,
			"percentage_completed":  item.PercentageCompleted,
		}
	})
}

type AnalyticsAudienceExportsGetCmd struct {
	AudienceExport string `arg:"" name:"audience-export" help:"properties/ID/audienceExports/ID"`
}

func (c *AnalyticsAudienceExportsGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	path, err := analyticsAudienceExportPath(c.AudienceExport)
	if err != nil {
		return err
	}
	account, err := requireAccount(flags)
	if err != nil {
		return err
	}
	svc, err := analyticsDataService(ctx, account)
	if err != nil {
		return err
	}
	item, err := svc.Properties.AudienceExports.Get(path).Context(ctx).Do()
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "audience_export", item)
}

type AnalyticsAudienceExportsQueryCmd struct {
	AudienceExport string `arg:"" name:"audience-export" help:"properties/ID/audienceExports/ID"`
	Limit          int64  `name:"limit" aliases:"max" help:"Rows to return (1-1000); paginate with --offset" default:"100"`
	Offset         int64  `name:"offset" help:"Row offset for pagination" default:"0"`
	UserLevel      bool   `name:"user-level" required:"" help:"Acknowledge that this returns pseudonymous user identifiers"`
	FailEmpty      bool   `name:"fail-empty" aliases:"non-empty,require-results" help:"Exit with code 3 if no rows"`
}

func (c *AnalyticsAudienceExportsQueryCmd) Run(ctx context.Context, flags *RootFlags) error {
	u := ui.FromContext(ctx)
	path, err := analyticsAudienceExportPath(c.AudienceExport)
	if err != nil {
		return err
	}
	if c.Limit <= 0 || c.Limit > 1000 {
		return usage("--limit must be 1-1000")
	}
	if c.Offset < 0 {
		return usage("--offset must be >= 0")
	}
	if !c.UserLevel {
		return usage("--user-level is required: audience export rows contain pseudonymous user identifiers")
	}
	account, err := requireAccount(flags)
	if err != nil {
		return err
	}
	svc, err := analyticsDataService(ctx, account)
	if err != nil {
		return err
	}
	resp, err := svc.Properties.AudienceExports.Query(path, &analyticsdata.QueryAudienceExportRequest{
		Limit:  c.Limit,
		Offset: c.Offset,
	}).Context(ctx).Do()
	if err != nil {
		return err
	}
	if outfmt.IsJSON(ctx) {
		if err := outfmt.WriteJSON(ctx, stdoutWriter(ctx), map[string]any{
			"audience_export": resp.AudienceExport,
			"row_count":       resp.RowCount,
			"rows":            resp.AudienceRows,
		}); err != nil {
			return err
		}
		if len(resp.AudienceRows) == 0 {
			return failEmptyExit(c.FailEmpty)
		}
		return nil
	}
	if len(resp.AudienceRows) == 0 {
		u.Err().Println("No audience rows")
		return failEmptyExit(c.FailEmpty)
	}
	rows := make([]map[string]any, 0, len(resp.AudienceRows))
	for _, row := range resp.AudienceRows {
		values := make([]string, 0, len(row.DimensionValues))
		for _, dimension := range row.DimensionValues {
			if dimension != nil {
				values = append(values, dimension.Value)
			}
		}
		rows = append(rows, map[string]any{"values": strings.Join(values, "\t")})
	}
	return writeTagManagerMaps(ctx, rows)
}

type AnalyticsAudienceExportsCreateCmd struct {
	Property   string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	Audience   string `name:"audience" required:"" help:"properties/ID/audiences/ID for the same property"`
	Dimensions string `name:"dimensions" required:"" help:"Comma-separated audience dimension names (e.g. deviceId,userId)"`
}

func (c *AnalyticsAudienceExportsCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	audience, err := analyticsAudiencePath(c.Audience)
	if err != nil || !strings.HasPrefix(audience, property+"/") {
		return usage("audience must belong to the selected property")
	}
	dimensions, err := analyticsAudienceExportDimensions(c.Dimensions)
	if err != nil {
		return err
	}
	body := &analyticsdata.AudienceExport{Audience: audience}
	for _, name := range dimensions {
		body.Dimensions = append(body.Dimensions, &analyticsdata.V1betaAudienceDimension{DimensionName: name})
	}
	if guardErr := marketingDryRunExit(ctx, flags, "analytics.audienceExports.create", map[string]any{"parent": property, "audience": audience, "dimensions": dimensions}); guardErr != nil {
		return guardErr
	}
	account, err := requireAccount(flags)
	if err != nil {
		return err
	}
	svc, err := analyticsDataService(ctx, account)
	if err != nil {
		return err
	}
	item, err := svc.Properties.AudienceExports.Create(property, body).Context(ctx).Do()
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "audience_export", item)
}

var analyticsAudienceExportDimensionPattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,127}$`)

func analyticsAudienceExportDimensions(raw string) ([]string, error) {
	seen := map[string]bool{}
	var dimensions []string
	for _, part := range strings.Split(raw, ",") {
		name := strings.TrimSpace(part)
		if name == "" {
			return nil, usage("--dimensions contains an empty dimension name")
		}
		if !analyticsAudienceExportDimensionPattern.MatchString(name) {
			return nil, usagef("invalid audience dimension %q", name)
		}
		if seen[name] {
			return nil, usagef("duplicate audience dimension %q", name)
		}
		seen[name] = true
		dimensions = append(dimensions, name)
	}
	if len(dimensions) == 0 {
		return nil, usage("--dimensions requires at least one dimension")
	}
	if len(dimensions) > 10 {
		return nil, usage("--dimensions accepts at most 10 dimensions")
	}
	return dimensions, nil
}

var analyticsAudienceExportPattern = regexp.MustCompile(`^properties/[0-9]+/audienceExports/[A-Za-z0-9][A-Za-z0-9_-]{0,255}$`)

func analyticsAudienceExportPath(raw string) (string, error) {
	path := analyticsResourcePath(raw)
	if !analyticsAudienceExportPattern.MatchString(path) {
		return "", usagef("invalid audience export %q (expected properties/<id>/audienceExports/<id>)", raw)
	}
	return path, nil
}
