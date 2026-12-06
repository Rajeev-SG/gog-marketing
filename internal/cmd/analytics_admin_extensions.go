package cmd

import (
	"context"
	"encoding/json"
	"regexp"
	"strings"

	analyticsadminalpha "google.golang.org/api/analyticsadmin/v1alpha"

	"github.com/openclaw/gogcli/internal/googleapi"
	"github.com/openclaw/gogcli/internal/ui"
)

// GA4 Admin resources that only exist in the v1alpha surface. Reads are the
// audience/channel-group/BigQuery-link/event-create-rule definitions; writes
// are limited to audiences, which are archived rather than deleted because the
// Admin API offers no immutable delete.

type AnalyticsAudiencesCmd struct {
	List    AnalyticsAudiencesListCmd    `cmd:"" default:"withargs" aliases:"ls"`
	Get     AnalyticsAudiencesGetCmd     `cmd:"" name:"get" aliases:"info,show"`
	Create  AnalyticsAudiencesCreateCmd  `cmd:"" name:"create"`
	Update  AnalyticsAudiencesUpdateCmd  `cmd:"" name:"update"`
	Archive AnalyticsAudiencesArchiveCmd `cmd:"" name:"archive"`
}

type AnalyticsAudiencesListCmd struct {
	Property  string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	PageSize  int64  `name:"page-size" aliases:"max" default:"50"`
	PageToken string `name:"page-token" aliases:"page"`
	All       bool   `name:"all" aliases:"all-pages,allpages"`
	FailEmpty bool   `name:"fail-empty" aliases:"non-empty,require-results"`
}

func (c *AnalyticsAudiencesListCmd) Run(ctx context.Context, flags *RootFlags) error {
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	return runAnalyticsAdminAlphaList(ctx, flags, "audiences", analyticsAlphaListConfig{Parent: property, PageSize: c.PageSize, PageToken: c.PageToken, All: c.All, FailEmpty: c.FailEmpty}, fetchAnalyticsAudiencesPage, func(item *analyticsadminalpha.GoogleAnalyticsAdminV1alphaAudience) map[string]any {
		return map[string]any{
			"name":                        item.Name,
			"display_name":                item.DisplayName,
			"description":                 item.Description,
			"membership_duration_days":    item.MembershipDurationDays,
			"exclusion_duration_mode":     item.ExclusionDurationMode,
			"ads_personalization_enabled": item.AdsPersonalizationEnabled,
			"create_time":                 item.CreateTime,
		}
	})
}

type AnalyticsAudiencesGetCmd struct {
	Audience string `arg:"" name:"audience" help:"properties/ID/audiences/ID"`
}

func (c *AnalyticsAudiencesGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	path, err := analyticsAudiencePath(c.Audience)
	if err != nil {
		return err
	}
	return analyticsAdminAlphaGetAndWrite(ctx, flags, "audience", path, func(svc *analyticsadminalpha.Service, name string) (any, error) {
		return svc.Properties.Audiences.Get(name).Context(ctx).Do()
	})
}

type AnalyticsAudiencesCreateCmd struct {
	Property string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	JSONFile string `name:"json-file" aliases:"body" help:"Inline audience JSON object; unknown and output-only fields are dropped"`
}

func (c *AnalyticsAudiencesCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	body, _, err := analyticsAudiencePayload(c.JSONFile)
	if err != nil {
		return err
	}
	if err := validateAnalyticsAudienceCreate(body); err != nil {
		return err
	}
	return analyticsAdminAlphaCreateAndWrite(ctx, flags, "audience", "analytics.audiences.create", property, body, func(svc *analyticsadminalpha.Service, parent string, value any) (any, error) {
		return svc.Properties.Audiences.Create(parent, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaAudience)).Context(ctx).Do()
	})
}

type AnalyticsAudiencesUpdateCmd struct {
	Audience   string `arg:"" name:"audience" help:"properties/ID/audiences/ID"`
	JSONFile   string `name:"json-file" aliases:"body" help:"Inline audience JSON object; unknown and output-only fields are dropped"`
	UpdateMask string `name:"update-mask" help:"Comma-separated allowlisted mask: display_name, description, event_trigger"`
}

func (c *AnalyticsAudiencesUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	path, err := analyticsAudiencePath(c.Audience)
	if err != nil {
		return err
	}
	body, fields, err := analyticsAudiencePayload(c.JSONFile)
	if err != nil {
		return err
	}
	if strings.TrimSpace(body.Name) != "" && body.Name != path {
		return usage("audience name in --json-file must match the target audience")
	}
	body.Name = path
	mask, err := analyticsAudienceUpdateMask(c.UpdateMask, fields)
	if err != nil {
		return err
	}
	return analyticsAdminAlphaUpdateAndWrite(ctx, flags, "audience", "analytics.audiences.update", path, mask, body, func(svc *analyticsadminalpha.Service, name string, value any, updateMask string) (any, error) {
		return svc.Properties.Audiences.Patch(name, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaAudience)).UpdateMask(updateMask).Context(ctx).Do()
	})
}

type AnalyticsAudiencesArchiveCmd struct {
	Audience string `arg:"" name:"audience" help:"properties/ID/audiences/ID"`
}

func (c *AnalyticsAudiencesArchiveCmd) Run(ctx context.Context, flags *RootFlags) error {
	path, err := analyticsAudiencePath(c.Audience)
	if err != nil {
		return err
	}
	if guardErr := marketingDryRunAndConfirmDestructive(ctx, flags, "analytics.audiences.archive", map[string]any{"name": path}, "archive GA4 audience "+path); guardErr != nil {
		return guardErr
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	if _, err := svc.Properties.Audiences.Archive(path, &analyticsadminalpha.GoogleAnalyticsAdminV1alphaArchiveAudienceRequest{}).Context(ctx).Do(); err != nil {
		return err
	}
	return writeResult(ctx, ui.FromContext(ctx), kv("archived", true), kv("name", path))
}

type AnalyticsChannelGroupsCmd struct {
	List   AnalyticsChannelGroupsListCmd   `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsChannelGroupsGetCmd    `cmd:"" name:"get" aliases:"info,show"`
	Create AnalyticsChannelGroupsCreateCmd `cmd:"" name:"create"`
	Update AnalyticsChannelGroupsUpdateCmd `cmd:"" name:"update"`
}

type AnalyticsChannelGroupsListCmd struct {
	Property  string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	PageSize  int64  `name:"page-size" aliases:"max" default:"50"`
	PageToken string `name:"page-token" aliases:"page"`
	All       bool   `name:"all" aliases:"all-pages,allpages"`
	FailEmpty bool   `name:"fail-empty" aliases:"non-empty,require-results"`
}

func (c *AnalyticsChannelGroupsListCmd) Run(ctx context.Context, flags *RootFlags) error {
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	return runAnalyticsAdminAlphaList(ctx, flags, "channel_groups", analyticsAlphaListConfig{Parent: property, PageSize: c.PageSize, PageToken: c.PageToken, All: c.All, FailEmpty: c.FailEmpty}, fetchAnalyticsChannelGroupsPage, func(item *analyticsadminalpha.GoogleAnalyticsAdminV1alphaChannelGroup) map[string]any {
		return map[string]any{"name": item.Name, "display_name": item.DisplayName, "description": item.Description, "primary": item.Primary, "system_defined": item.SystemDefined}
	})
}

type AnalyticsChannelGroupsGetCmd struct {
	ChannelGroup string `arg:"" name:"channel-group" help:"properties/ID/channelGroups/ID"`
}

func (c *AnalyticsChannelGroupsGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	path, err := analyticsChannelGroupPath(c.ChannelGroup)
	if err != nil {
		return err
	}
	return analyticsAdminAlphaGetAndWrite(ctx, flags, "channel_group", path, func(svc *analyticsadminalpha.Service, name string) (any, error) {
		return svc.Properties.ChannelGroups.Get(name).Context(ctx).Do()
	})
}

type AnalyticsBigQueryLinksCmd struct {
	List   AnalyticsBigQueryLinksListCmd   `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsBigQueryLinksGetCmd    `cmd:"" name:"get" aliases:"info,show"`
	Create AnalyticsBigQueryLinksCreateCmd `cmd:"" name:"create"`
	Update AnalyticsBigQueryLinksUpdateCmd `cmd:"" name:"update"`
}

type AnalyticsBigQueryLinksListCmd struct {
	Property  string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	PageSize  int64  `name:"page-size" aliases:"max" default:"50"`
	PageToken string `name:"page-token" aliases:"page"`
	All       bool   `name:"all" aliases:"all-pages,allpages"`
	FailEmpty bool   `name:"fail-empty" aliases:"non-empty,require-results"`
}

func (c *AnalyticsBigQueryLinksListCmd) Run(ctx context.Context, flags *RootFlags) error {
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	return runAnalyticsAdminAlphaList(ctx, flags, "bigquery_links", analyticsAlphaListConfig{Parent: property, PageSize: c.PageSize, PageToken: c.PageToken, All: c.All, FailEmpty: c.FailEmpty}, fetchAnalyticsBigQueryLinksPage, func(item *analyticsadminalpha.GoogleAnalyticsAdminV1alphaBigQueryLink) map[string]any {
		return map[string]any{
			"name":                       item.Name,
			"project":                    item.Project,
			"dataset_location":           item.DatasetLocation,
			"daily_export_enabled":       item.DailyExportEnabled,
			"streaming_export_enabled":   item.StreamingExportEnabled,
			"fresh_daily_export_enabled": item.FreshDailyExportEnabled,
			"include_advertising_id":     item.IncludeAdvertisingId,
			"excluded_events":            item.ExcludedEvents,
			"export_streams":             item.ExportStreams,
			"create_time":                item.CreateTime,
		}
	})
}

type AnalyticsBigQueryLinksGetCmd struct {
	BigQueryLink string `arg:"" name:"bigquery-link" help:"properties/ID/bigQueryLinks/ID"`
}

func (c *AnalyticsBigQueryLinksGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	path, err := analyticsBigQueryLinkPath(c.BigQueryLink)
	if err != nil {
		return err
	}
	return analyticsAdminAlphaGetAndWrite(ctx, flags, "bigquery_link", path, func(svc *analyticsadminalpha.Service, name string) (any, error) {
		return svc.Properties.BigQueryLinks.Get(name).Context(ctx).Do()
	})
}

type AnalyticsEventRulesCmd struct {
	List   AnalyticsEventRulesListCmd         `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsEventRulesGetCmd          `cmd:"" name:"get" aliases:"info,show"`
	Create AnalyticsEventCreateRulesCreateCmd `cmd:"" name:"create"`
	Update AnalyticsEventCreateRulesUpdateCmd `cmd:"" name:"update"`
}

type AnalyticsEventRulesListCmd struct {
	DataStream string `arg:"" name:"datastream" help:"properties/ID/dataStreams/ID"`
	PageSize   int64  `name:"page-size" aliases:"max" default:"50"`
	PageToken  string `name:"page-token" aliases:"page"`
	All        bool   `name:"all" aliases:"all-pages,allpages"`
	FailEmpty  bool   `name:"fail-empty" aliases:"non-empty,require-results"`
}

func (c *AnalyticsEventRulesListCmd) Run(ctx context.Context, flags *RootFlags) error {
	stream, err := analyticsDataStreamPath(c.DataStream)
	if err != nil {
		return err
	}
	return runAnalyticsAdminAlphaList(ctx, flags, "event_rules", analyticsAlphaListConfig{Parent: stream, PageSize: c.PageSize, PageToken: c.PageToken, All: c.All, FailEmpty: c.FailEmpty}, fetchAnalyticsEventRulesPage, func(item *analyticsadminalpha.GoogleAnalyticsAdminV1alphaEventCreateRule) map[string]any {
		return map[string]any{"name": item.Name, "destination_event": item.DestinationEvent, "source_copy_parameters": item.SourceCopyParameters}
	})
}

type AnalyticsEventRulesGetCmd struct {
	DataStream string `arg:"" name:"datastream" help:"properties/ID/dataStreams/ID"`
	EventRule  string `arg:"" name:"event-rule" help:"Event create rule ID within the data stream"`
}

func (c *AnalyticsEventRulesGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	stream, err := analyticsDataStreamPath(c.DataStream)
	if err != nil {
		return err
	}
	path, err := analyticsEventRulePath(stream, c.EventRule)
	if err != nil {
		return err
	}
	return analyticsAdminAlphaGetAndWrite(ctx, flags, "event_rule", path, func(svc *analyticsadminalpha.Service, name string) (any, error) {
		return svc.Properties.DataStreams.EventCreateRules.Get(name).Context(ctx).Do()
	})
}

var (
	analyticsAudiencePattern     = regexp.MustCompile(`^properties/[0-9]+/audiences/[0-9]+$`)
	analyticsChannelGroupPattern = regexp.MustCompile(`^properties/[0-9]+/channelGroups/[0-9]+$`)
	analyticsBigQueryLinkPattern = regexp.MustCompile(`^properties/[0-9]+/bigQueryLinks/[A-Za-z0-9][A-Za-z0-9_-]{0,255}$`)
	analyticsDataStreamPattern   = regexp.MustCompile(`^properties/[0-9]+/dataStreams/[0-9]+$`)
	analyticsNumericIDPattern    = regexp.MustCompile(`^[0-9]+$`)
)

// analyticsNumericProperty is stricter than analyticsPropertyPath: the v1alpha
// commands only accept an exact numeric property so a selector can never be
// widened into an arbitrary Admin path.
func analyticsNumericProperty(raw string) (string, error) {
	property := analyticsPropertyPath(raw)
	if !strings.HasPrefix(property, "properties/") || !analyticsNumericIDPattern.MatchString(strings.TrimPrefix(property, "properties/")) {
		return "", usagef("invalid property %q (expected properties/<numeric id>)", raw)
	}
	return property, nil
}

func analyticsCanonicalChild(raw string, pattern *regexp.Regexp) (string, error) {
	path := analyticsResourcePath(raw)
	if !pattern.MatchString(path) {
		return "", usagef("invalid resource %q (expected %s)", raw, pattern.String())
	}
	return path, nil
}

func analyticsAudiencePath(raw string) (string, error) {
	return analyticsCanonicalChild(raw, analyticsAudiencePattern)
}

func analyticsChannelGroupPath(raw string) (string, error) {
	return analyticsCanonicalChild(raw, analyticsChannelGroupPattern)
}

func analyticsBigQueryLinkPath(raw string) (string, error) {
	return analyticsCanonicalChild(raw, analyticsBigQueryLinkPattern)
}

func analyticsDataStreamPath(raw string) (string, error) {
	return analyticsCanonicalChild(raw, analyticsDataStreamPattern)
}

func analyticsEventRulePath(stream, id string) (string, error) {
	id = strings.TrimSpace(id)
	if !analyticsNumericIDPattern.MatchString(id) {
		return "", usagef("invalid event rule %q (expected a numeric rule ID)", id)
	}
	return stream + "/eventCreateRules/" + id, nil
}

// analyticsAudiencePayload decodes only the typed audience schema, which drops
// unknown fields, clears output-only fields, and returns the raw JSON keys so
// an update mask cannot silently reset a field the caller did not send.
func analyticsAudiencePayload(spec string) (*analyticsadminalpha.GoogleAnalyticsAdminV1alphaAudience, map[string]any, error) {
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaAudience{}
	if err := decodeAnalyticsJSON(spec, body); err != nil {
		return nil, nil, err
	}
	body.CreateTime = ""
	body.AdsPersonalizationEnabled = false
	raw, err := resolveInlineOrFileBytes(spec, strings.NewReader(""))
	if err != nil {
		return nil, nil, err
	}
	var fields map[string]any
	if err := json.Unmarshal(raw, &fields); err != nil || fields == nil {
		return nil, nil, usage("audience JSON must be an object")
	}
	return body, fields, nil
}

func validateAnalyticsAudienceCreate(body *analyticsadminalpha.GoogleAnalyticsAdminV1alphaAudience) error {
	if strings.TrimSpace(body.Name) != "" {
		return usage("audience name is assigned by GA4; omit it from --json-file")
	}
	if strings.TrimSpace(body.DisplayName) == "" {
		return usage("audience displayName is required")
	}
	if strings.TrimSpace(body.Description) == "" {
		return usage("audience description is required")
	}
	if len(body.FilterClauses) == 0 {
		return usage("audience filterClauses are required")
	}
	if body.MembershipDurationDays < 1 || body.MembershipDurationDays > 540 {
		return usage("audience membershipDurationDays must be 1-540")
	}
	return nil
}

// analyticsAudienceUpdateMaskAllowlist pins the mutable audience fields. Filter
// clauses and membership duration are immutable, so a caller can never reset or
// replace the definition via a partial update.
var analyticsAudienceUpdateMaskAllowlist = map[string]string{
	"display_name":  "displayName",
	"description":   "description",
	"event_trigger": "eventTrigger",
}

func analyticsAudienceUpdateMask(raw string, fields map[string]any) (string, error) {
	parts := strings.Split(raw, ",")
	mask := make([]string, 0, len(parts))
	for _, part := range parts {
		field := strings.TrimSpace(part)
		if field == "" {
			continue
		}
		key, allowed := analyticsAudienceUpdateMaskAllowlist[field]
		if !allowed {
			return "", usagef("unsupported --update-mask field %q (allowed: display_name, description, event_trigger)", field)
		}
		if _, present := fields[key]; !present {
			return "", usagef("update mask field %q has no value in --json-file", field)
		}
		mask = append(mask, field)
	}
	if len(mask) == 0 {
		return "", usage("--update-mask is required and must list display_name, description and/or event_trigger")
	}
	return strings.Join(mask, ","), nil
}

type analyticsAlphaListConfig struct {
	Parent    string
	PageSize  int64
	PageToken string
	All       bool
	FailEmpty bool
}

func analyticsAdminAlphaFor(ctx context.Context, flags *RootFlags) (*analyticsadminalpha.Service, error) {
	account, err := requireAccount(flags)
	if err != nil {
		return nil, err
	}
	return analyticsAdminAlphaService(ctx, account)
}

func runAnalyticsAdminAlphaList[T any](
	ctx context.Context,
	flags *RootFlags,
	key string,
	config analyticsAlphaListConfig,
	fetch func(context.Context, *analyticsadminalpha.Service, analyticsAlphaListConfig, string) ([]T, string, error),
	row func(T) map[string]any,
) error {
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	var items []T
	next := config.PageToken
	for {
		pageItems, nextPage, fetchErr := fetch(ctx, svc, config, next)
		if fetchErr != nil {
			return fetchErr
		}
		items = append(items, pageItems...)
		next = nextPage
		if !config.All || next == "" {
			break
		}
	}
	return writeAnalyticsAdminList(ctx, key, items, next, config.FailEmpty, row)
}

func fetchAnalyticsAudiencesPage(ctx context.Context, svc *analyticsadminalpha.Service, config analyticsAlphaListConfig, pageToken string) ([]*analyticsadminalpha.GoogleAnalyticsAdminV1alphaAudience, string, error) {
	call := svc.Properties.Audiences.List(config.Parent).PageSize(config.PageSize).Context(ctx)
	if pageToken != "" {
		call = call.PageToken(pageToken)
	}
	resp, err := call.Do()
	if err != nil {
		return nil, "", err
	}
	return resp.Audiences, resp.NextPageToken, nil
}

func fetchAnalyticsChannelGroupsPage(ctx context.Context, svc *analyticsadminalpha.Service, config analyticsAlphaListConfig, pageToken string) ([]*analyticsadminalpha.GoogleAnalyticsAdminV1alphaChannelGroup, string, error) {
	call := svc.Properties.ChannelGroups.List(config.Parent).PageSize(config.PageSize).Context(ctx)
	if pageToken != "" {
		call = call.PageToken(pageToken)
	}
	resp, err := call.Do()
	if err != nil {
		return nil, "", err
	}
	return resp.ChannelGroups, resp.NextPageToken, nil
}

func fetchAnalyticsBigQueryLinksPage(ctx context.Context, svc *analyticsadminalpha.Service, config analyticsAlphaListConfig, pageToken string) ([]*analyticsadminalpha.GoogleAnalyticsAdminV1alphaBigQueryLink, string, error) {
	call := svc.Properties.BigQueryLinks.List(config.Parent).PageSize(config.PageSize).Context(ctx)
	if pageToken != "" {
		call = call.PageToken(pageToken)
	}
	resp, err := call.Do()
	if err != nil {
		return nil, "", err
	}
	return resp.BigqueryLinks, resp.NextPageToken, nil
}

func fetchAnalyticsEventRulesPage(ctx context.Context, svc *analyticsadminalpha.Service, config analyticsAlphaListConfig, pageToken string) ([]*analyticsadminalpha.GoogleAnalyticsAdminV1alphaEventCreateRule, string, error) {
	call := svc.Properties.DataStreams.EventCreateRules.List(config.Parent).PageSize(config.PageSize).Context(ctx)
	if pageToken != "" {
		call = call.PageToken(pageToken)
	}
	resp, err := call.Do()
	if err != nil {
		return nil, "", err
	}
	return resp.EventCreateRules, resp.NextPageToken, nil
}

func analyticsAdminAlphaGetAndWrite(ctx context.Context, flags *RootFlags, key, path string, get func(*analyticsadminalpha.Service, string) (any, error)) error {
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := get(svc, path)
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, key, item)
}

func analyticsAdminAlphaCreateAndWrite(ctx context.Context, flags *RootFlags, key, op, parent string, body any, create func(*analyticsadminalpha.Service, string, any) (any, error)) error {
	if err := marketingDryRunExit(ctx, flags, op, map[string]any{"parent": parent, "resource": body}); err != nil {
		return err
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := create(svc, parent, body)
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, key, item)
}

func analyticsAdminAlphaUpdateAndWrite(ctx context.Context, flags *RootFlags, key, op, path, mask string, body any, update func(*analyticsadminalpha.Service, string, any, string) (any, error)) error {
	if err := marketingDryRunExit(ctx, flags, op, map[string]any{"name": path, "resource": body, "update_mask": mask}); err != nil {
		return err
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := update(svc, path, body, mask)
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, key, item)
}
