package cmd

import (
	"context"
	"regexp"
	"strings"
	"time"

	analyticsadminalpha "google.golang.org/api/analyticsadmin/v1alpha"

	"github.com/openclaw/gogcli/internal/outfmt"
	"github.com/openclaw/gogcli/internal/ui"
)

// Remaining GA4 Admin v1alpha reads whose official methods accept the
// already-consented analytics.readonly/analytics.edit scopes. Change history
// and access reports identify users, so the CLI and hosted tools require an
// explicit user-level acknowledgement before returning rows.

const analyticsChangeHistoryTotalCap = 1000

var (
	analyticsEnumToken         = regexp.MustCompile(`^[A-Z][A-Z0-9_]{0,63}$`)
	analyticsMetricNamePattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,127}$`)
)

// Public Data Access Report schema. Some dimensions are 360-only; they are
// still accepted and return an empty result without the entitlement.
var analyticsAccessDimensionsAllowed = map[string]bool{
	"accessDateHour": true, "accessMechanism": true, "accessedPropertyId": true,
	"accessedPropertyName": true, "accessorAppName": true, "costDataReturned": true,
	"dataApiQuotaCategory": true, "epochTimeMicros": true,
	"mostRecentAccessEpochTimeMicros": true, "reportType": true,
	"revenueDataReturned": true, "userCountry": true, "userCountryId": true,
	"userEmail": true, "userIP": true,
}

var analyticsAccessMetricsAllowed = map[string]bool{
	"accessCount": true, "dataApiQuotaPropertyTokensConsumed": true,
}

type AnalyticsAccountResourcesCmd struct {
	List   AnalyticsAccountsListCmd  `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsAccountsGetCmd   `cmd:"" name:"get" aliases:"info,show"`
	Update AnalyticsAccountUpdateCmd `cmd:"" name:"update"`
}

type AnalyticsAccountsListCmd struct {
	Max       int64  `name:"max" aliases:"limit" help:"Max account resources per page (API max 200)" default:"50"`
	Page      string `name:"page" aliases:"cursor" help:"Page token"`
	All       bool   `name:"all" aliases:"all-pages,allpages" help:"Fetch all pages"`
	FailEmpty bool   `name:"fail-empty" aliases:"non-empty,require-results" help:"Exit with code 3 if no results"`
}

func (c *AnalyticsAccountsListCmd) Run(ctx context.Context, flags *RootFlags) error {
	if c.Max <= 0 || c.Max > 200 {
		return usage("--max must be 1-200")
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	fetch := func(pageToken string) ([]*analyticsadminalpha.GoogleAnalyticsAdminV1alphaAccount, string, error) {
		call := svc.Accounts.List().PageSize(c.Max).Context(ctx)
		if strings.TrimSpace(pageToken) != "" {
			call = call.PageToken(pageToken)
		}
		resp, callErr := call.Do()
		if callErr != nil {
			return nil, "", callErr
		}
		return resp.Accounts, resp.NextPageToken, nil
	}
	items, next, err := collectAnalyticsAdminPages(c.Page, c.All, fetch)
	if err != nil {
		return err
	}
	return writeAnalyticsAdminList(ctx, "accounts", items, next, c.FailEmpty, func(item *analyticsadminalpha.GoogleAnalyticsAdminV1alphaAccount) map[string]any {
		return map[string]any{
			"name":         item.Name,
			"display_name": item.DisplayName,
			"region_code":  item.RegionCode,
			"create_time":  item.CreateTime,
			"update_time":  item.UpdateTime,
		}
	})
}

type AnalyticsAccountsGetCmd struct {
	Account string `arg:"" name:"account" help:"Analytics account ID or accounts/ID"`
}

func (c *AnalyticsAccountsGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	account, err := analyticsAlphaAccountParent(c.Account)
	if err != nil {
		return err
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := svc.Accounts.Get(account).Context(ctx).Do()
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "account", item)
}

type AnalyticsChangeHistoryCmd struct {
	Account      string `arg:"" name:"account" help:"Analytics account ID or accounts/ID"`
	From         string `name:"from" help:"Earliest change time (RFC3339); default 30 days ago"`
	To           string `name:"to" help:"Latest change time (RFC3339); default now"`
	Email        string `name:"email" help:"Only changes by this actor email"`
	Property     string `name:"property" help:"Only changes for this property (properties/ID)"`
	ResourceType string `name:"resource-type" help:"Comma-separated resource types (e.g. PROPERTY,DATA_STREAM)"`
	Action       string `name:"action" help:"Comma-separated actions: CREATED,UPDATED,DELETED"`
	Max          int64  `name:"max" aliases:"limit" help:"Max changes per page (1-200)" default:"50"`
	Page         string `name:"page" aliases:"cursor" help:"Page token"`
	All          bool   `name:"all" aliases:"all-pages,allpages" help:"Fetch all pages"`
	UserLevel    bool   `name:"user-level" required:"" help:"Acknowledge that rows identify actors"`
	FailEmpty    bool   `name:"fail-empty" aliases:"non-empty,require-results" help:"Exit with code 3 if no results"`
}

func (c *AnalyticsChangeHistoryCmd) Run(ctx context.Context, flags *RootFlags) error {
	account, err := analyticsAlphaAccountParent(c.Account)
	if err != nil {
		return err
	}
	if !c.UserLevel {
		return usage("--user-level is required: change history identifies actors")
	}
	if c.Max <= 0 || c.Max > 200 {
		return usage("--max must be 1-200")
	}
	from, to, err := analyticsChangeWindow(c.From, c.To)
	if err != nil {
		return err
	}
	actions, err := analyticsEnumList(c.Action, "action", map[string]bool{"CREATED": true, "UPDATED": true, "DELETED": true})
	if err != nil {
		return err
	}
	resourceTypes, err := analyticsEnumList(c.ResourceType, "resource type", nil)
	if err != nil {
		return err
	}
	request := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaSearchChangeHistoryEventsRequest{
		EarliestChangeTime: from,
		LatestChangeTime:   to,
		Action:             actions,
		ResourceType:       resourceTypes,
		PageSize:           c.Max,
	}
	if email := strings.TrimSpace(c.Email); email != "" {
		if !strings.Contains(email, "@") {
			return usage("--email must be an email address")
		}
		request.ActorEmail = []string{email}
	}
	if property := strings.TrimSpace(c.Property); property != "" {
		canonical, propErr := analyticsNumericProperty(property)
		if propErr != nil {
			return propErr
		}
		request.Property = canonical
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	var items []*analyticsadminalpha.GoogleAnalyticsAdminV1alphaChangeHistoryEvent
	next := c.Page
	for {
		request.PageToken = next
		resp, callErr := svc.Accounts.SearchChangeHistoryEvents(account, request).Context(ctx).Do()
		if callErr != nil {
			return callErr
		}
		items = append(items, resp.ChangeHistoryEvents...)
		next = resp.NextPageToken
		if !c.All || next == "" || len(items) >= analyticsChangeHistoryTotalCap {
			break
		}
	}
	return writeAnalyticsAdminList(ctx, "changes", items, next, c.FailEmpty, func(item *analyticsadminalpha.GoogleAnalyticsAdminV1alphaChangeHistoryEvent) map[string]any {
		return map[string]any{
			"id":          item.Id,
			"change_time": item.ChangeTime,
			"actor_email": item.UserActorEmail,
			"actor_type":  item.ActorType,
			"action":      analyticsChangeAction(item),
			"resource":    analyticsChangeResource(item),
		}
	})
}

func analyticsChangeAction(item *analyticsadminalpha.GoogleAnalyticsAdminV1alphaChangeHistoryEvent) string {
	if item == nil || len(item.Changes) == 0 || item.Changes[0] == nil {
		return ""
	}
	return item.Changes[0].Action
}

func analyticsChangeResource(item *analyticsadminalpha.GoogleAnalyticsAdminV1alphaChangeHistoryEvent) string {
	if item == nil || len(item.Changes) == 0 || item.Changes[0] == nil {
		return ""
	}
	return item.Changes[0].Resource
}

func analyticsChangeWindow(rawFrom, rawTo string) (string, string, error) {
	now := time.Now().UTC()
	from := now.AddDate(0, 0, -30)
	to := now
	if strings.TrimSpace(rawFrom) != "" {
		parsed, err := time.Parse(time.RFC3339, strings.TrimSpace(rawFrom))
		if err != nil {
			return "", "", usage("--from must be RFC3339, e.g. 2026-11-01T00:00:00Z")
		}
		from = parsed
	}
	if strings.TrimSpace(rawTo) != "" {
		parsed, err := time.Parse(time.RFC3339, strings.TrimSpace(rawTo))
		if err != nil {
			return "", "", usage("--to must be RFC3339, e.g. 2026-12-01T00:00:00Z")
		}
		to = parsed
	}
	if to.Before(from) {
		return "", "", usage("--to must not be before --from")
	}
	return from.Format(time.RFC3339), to.Format(time.RFC3339), nil
}

// analyticsEnumList validates an optional comma-separated enum list. When
// allowed is nil only an upper-snake token shape is enforced.
func analyticsEnumList(raw, label string, allowed map[string]bool) ([]string, error) {
	if strings.TrimSpace(raw) == "" {
		return nil, nil
	}
	var values []string
	for _, part := range strings.Split(raw, ",") {
		value := strings.ToUpper(strings.TrimSpace(part))
		if value == "" || !analyticsEnumToken.MatchString(value) || (allowed != nil && !allowed[value]) {
			return nil, usagef("invalid %s %q", label, part)
		}
		values = append(values, value)
	}
	return values, nil
}

type AnalyticsAccessReportCmd struct {
	Account  AnalyticsAccessReportAccountCmd  `cmd:"" name:"account" help:"Account-level access report"`
	Property AnalyticsAccessReportPropertyCmd `cmd:"" name:"property" help:"Property-level access report"`
}

type AnalyticsAccessReportAccountCmd struct {
	Account string `arg:"" name:"account" help:"Analytics account ID or accounts/ID"`
	analyticsAccessReportFlags
}

func (c *AnalyticsAccessReportAccountCmd) Run(ctx context.Context, flags *RootFlags) error {
	entity, err := analyticsAlphaAccountParent(c.Account)
	if err != nil {
		return err
	}
	return runAnalyticsAccessReport(ctx, flags, "account", entity, c.analyticsAccessReportFlags)
}

type AnalyticsAccessReportPropertyCmd struct {
	Property string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	analyticsAccessReportFlags
}

func (c *AnalyticsAccessReportPropertyCmd) Run(ctx context.Context, flags *RootFlags) error {
	entity, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	return runAnalyticsAccessReport(ctx, flags, "property", entity, c.analyticsAccessReportFlags)
}

type analyticsAccessReportFlags struct {
	From       string `name:"from" help:"Start date (YYYY-MM-DD or GA relative date)" default:"30daysAgo"`
	To         string `name:"to" help:"End date (YYYY-MM-DD or GA relative date)" default:"today"`
	Dimensions string `name:"dimensions" required:"" help:"Comma-separated access dimensions (e.g. userEmail,date)"`
	Metrics    string `name:"metrics" help:"Comma-separated access metrics"`
	TimeZone   string `name:"time-zone" help:"IANA time zone, e.g. Europe/London"`
	Max        int64  `name:"max" aliases:"limit" help:"Rows to return (1-1000); paginate with --offset" default:"100"`
	Offset     int64  `name:"offset" help:"Row offset" default:"0"`
	UserLevel  bool   `name:"user-level" required:"" help:"Acknowledge that rows identify users"`
	FailEmpty  bool   `name:"fail-empty" aliases:"non-empty,require-results" help:"Exit with code 3 if no rows"`
}

func runAnalyticsAccessReport(ctx context.Context, flags *RootFlags, entityType, entity string, f analyticsAccessReportFlags) error {
	u := ui.FromContext(ctx)
	if !f.UserLevel {
		return usage("--user-level is required: access reports identify users")
	}
	if f.Max <= 0 || f.Max > 1000 {
		return usage("--max must be 1-1000")
	}
	if f.Offset < 0 {
		return usage("--offset must be >= 0")
	}
	dimensions, err := analyticsNamedList(f.Dimensions, "dimension", true)
	if err != nil {
		return err
	}
	if len(dimensions) > 9 {
		return usage("at most 9 access report dimensions are supported")
	}
	metrics, err := analyticsNamedList(f.Metrics, "metric", false)
	if err != nil {
		return err
	}
	if len(metrics) > 10 {
		return usage("at most 10 access report metrics are supported")
	}
	for _, name := range dimensions {
		if !analyticsAccessDimensionsAllowed[name] {
			return usagef("unsupported access dimension %q", name)
		}
	}
	for _, name := range metrics {
		if !analyticsAccessMetricsAllowed[name] {
			return usagef("unsupported access metric %q", name)
		}
	}
	request := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaRunAccessReportRequest{
		DateRanges: []*analyticsadminalpha.GoogleAnalyticsAdminV1alphaAccessDateRange{{StartDate: f.From, EndDate: f.To}},
		Dimensions: analyticsAccessDimensions(dimensions),
		Metrics:    analyticsAccessMetrics(metrics),
		Limit:      f.Max,
		Offset:     f.Offset,
		TimeZone:   strings.TrimSpace(f.TimeZone),
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	var resp *analyticsadminalpha.GoogleAnalyticsAdminV1alphaRunAccessReportResponse
	if entityType == "account" {
		resp, err = svc.Accounts.RunAccessReport(entity, request).Context(ctx).Do()
	} else {
		resp, err = svc.Properties.RunAccessReport(entity, request).Context(ctx).Do()
	}
	if err != nil {
		return err
	}
	if outfmt.IsJSON(ctx) {
		if err := outfmt.WriteJSON(ctx, stdoutWriter(ctx), map[string]any{
			"entity":     entity,
			"row_count":  resp.RowCount,
			"dimensions": resp.DimensionHeaders,
			"metrics":    resp.MetricHeaders,
			"rows":       resp.Rows,
		}); err != nil {
			return err
		}
		if len(resp.Rows) == 0 {
			return failEmptyExit(f.FailEmpty)
		}
		return nil
	}
	if len(resp.Rows) == 0 {
		u.Err().Println("No access report rows")
		return failEmptyExit(f.FailEmpty)
	}
	rows := make([]map[string]any, 0, len(resp.Rows))
	for _, row := range resp.Rows {
		values := make([]string, 0, len(row.DimensionValues)+len(row.MetricValues))
		for _, value := range row.DimensionValues {
			if value != nil {
				values = append(values, value.Value)
			}
		}
		for _, value := range row.MetricValues {
			if value != nil {
				values = append(values, value.Value)
			}
		}
		rows = append(rows, map[string]any{"values": strings.Join(values, "\t")})
	}
	return writeTagManagerMaps(ctx, rows)
}

func analyticsAccessDimensions(names []string) []*analyticsadminalpha.GoogleAnalyticsAdminV1alphaAccessDimension {
	values := make([]*analyticsadminalpha.GoogleAnalyticsAdminV1alphaAccessDimension, 0, len(names))
	for _, name := range names {
		values = append(values, &analyticsadminalpha.GoogleAnalyticsAdminV1alphaAccessDimension{DimensionName: name})
	}
	return values
}

func analyticsAccessMetrics(names []string) []*analyticsadminalpha.GoogleAnalyticsAdminV1alphaAccessMetric {
	values := make([]*analyticsadminalpha.GoogleAnalyticsAdminV1alphaAccessMetric, 0, len(names))
	for _, name := range names {
		values = append(values, &analyticsadminalpha.GoogleAnalyticsAdminV1alphaAccessMetric{MetricName: name})
	}
	return values
}

func analyticsNamedList(raw, label string, required bool) ([]string, error) {
	var values []string
	for _, part := range strings.Split(raw, ",") {
		value := strings.TrimSpace(part)
		if value == "" {
			continue
		}
		if !analyticsMetricNamePattern.MatchString(value) {
			return nil, usagef("invalid %s %q", label, value)
		}
		values = append(values, value)
	}
	if required && len(values) == 0 {
		return nil, usagef("at least one %s is required", label)
	}
	return values, nil
}
