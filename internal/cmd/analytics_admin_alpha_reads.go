package cmd

import (
	"context"
	"encoding/json"
	"regexp"
	"strings"

	analyticsadminalpha "google.golang.org/api/analyticsadmin/v1alpha"
)

// GA4 Admin v1alpha reads that need only the already-consented
// analytics.readonly/analytics.edit scopes. Every selector is rebuilt from a
// canonical property, data stream or account; no Admin path is accepted from
// the caller. Access-binding reads are absent because they need the separate
// analytics.manage.users.readonly grant.

type analyticsAlphaParentKind int

const (
	analyticsAlphaProperty analyticsAlphaParentKind = iota
	analyticsAlphaAccount
	analyticsAlphaStream
)

type analyticsAlphaReadSpec struct {
	Command     string
	API         string
	OutputKey   string
	Parent      analyticsAlphaParentKind
	IDPattern   *regexp.Regexp
	Settings    bool
	Description string
	Project     func(any) any
	List        func(context.Context, *analyticsadminalpha.Service, string, int64, string) ([]any, string, error)
	Get         func(context.Context, *analyticsadminalpha.Service, string) (any, error)
}

func analyticsAlphaAnyItems[T any](items []T) []any {
	out := make([]any, len(items))
	for i := range items {
		out[i] = items[i]
	}
	return out
}

var analyticsAlphaOpaqueID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$`)

var analyticsAlphaReadSpecs = func() map[string]analyticsAlphaReadSpec {
	specs := []analyticsAlphaReadSpec{
		{
			Command:     "adsense-links",
			API:         "adSenseLinks",
			OutputKey:   "adsense_links",
			Parent:      analyticsAlphaProperty,
			IDPattern:   analyticsAlphaOpaqueID,
			Description: "read GA4 AdSense link definitions",
			List: func(ctx context.Context, svc *analyticsadminalpha.Service, parent string, size int64, token string) ([]any, string, error) {
				resp, err := svc.Properties.AdSenseLinks.List(parent).PageSize(size).PageToken(token).Context(ctx).Do()
				if err != nil {
					return nil, "", err
				}
				return analyticsAlphaAnyItems(resp.AdsenseLinks), resp.NextPageToken, nil
			},
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.AdSenseLinks.Get(name).Context(ctx).Do()
			},
		},
		{
			Command:     "calculated-metrics",
			API:         "calculatedMetrics",
			OutputKey:   "calculated_metrics",
			Parent:      analyticsAlphaProperty,
			IDPattern:   analyticsAlphaOpaqueID,
			Description: "read GA4 calculated metric definitions",
			List: func(ctx context.Context, svc *analyticsadminalpha.Service, parent string, size int64, token string) ([]any, string, error) {
				resp, err := svc.Properties.CalculatedMetrics.List(parent).PageSize(size).PageToken(token).Context(ctx).Do()
				if err != nil {
					return nil, "", err
				}
				return analyticsAlphaAnyItems(resp.CalculatedMetrics), resp.NextPageToken, nil
			},
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.CalculatedMetrics.Get(name).Context(ctx).Do()
			},
		},
		{
			Command:     "conversion-events",
			API:         "conversionEvents",
			OutputKey:   "conversion_events",
			Parent:      analyticsAlphaProperty,
			IDPattern:   analyticsAlphaOpaqueID,
			Description: "read GA4 conversion event definitions",
			List: func(ctx context.Context, svc *analyticsadminalpha.Service, parent string, size int64, token string) ([]any, string, error) {
				resp, err := svc.Properties.ConversionEvents.List(parent).PageSize(size).PageToken(token).Context(ctx).Do()
				if err != nil {
					return nil, "", err
				}
				return analyticsAlphaAnyItems(resp.ConversionEvents), resp.NextPageToken, nil
			},
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.ConversionEvents.Get(name).Context(ctx).Do()
			},
		},
		{
			Command:     "dv360-links",
			API:         "displayVideo360AdvertiserLinks",
			OutputKey:   "dv360_links",
			Parent:      analyticsAlphaProperty,
			IDPattern:   analyticsAlphaOpaqueID,
			Description: "read GA4 Display & Video 360 advertiser links",
			List: func(ctx context.Context, svc *analyticsadminalpha.Service, parent string, size int64, token string) ([]any, string, error) {
				resp, err := svc.Properties.DisplayVideo360AdvertiserLinks.List(parent).PageSize(size).PageToken(token).Context(ctx).Do()
				if err != nil {
					return nil, "", err
				}
				return analyticsAlphaAnyItems(resp.DisplayVideo360AdvertiserLinks), resp.NextPageToken, nil
			},
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.DisplayVideo360AdvertiserLinks.Get(name).Context(ctx).Do()
			},
		},
		{
			Command:     "dv360-link-proposals",
			API:         "displayVideo360AdvertiserLinkProposals",
			OutputKey:   "dv360_link_proposals",
			Parent:      analyticsAlphaProperty,
			IDPattern:   analyticsAlphaOpaqueID,
			Description: "read GA4 Display & Video 360 link proposals",
			List: func(ctx context.Context, svc *analyticsadminalpha.Service, parent string, size int64, token string) ([]any, string, error) {
				resp, err := svc.Properties.DisplayVideo360AdvertiserLinkProposals.List(parent).PageSize(size).PageToken(token).Context(ctx).Do()
				if err != nil {
					return nil, "", err
				}
				return analyticsAlphaAnyItems(resp.DisplayVideo360AdvertiserLinkProposals), resp.NextPageToken, nil
			},
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.DisplayVideo360AdvertiserLinkProposals.Get(name).Context(ctx).Do()
			},
		},
		{
			Command:     "expanded-datasets",
			API:         "expandedDataSets",
			OutputKey:   "expanded_datasets",
			Parent:      analyticsAlphaProperty,
			IDPattern:   analyticsAlphaOpaqueID,
			Description: "read GA4 expanded data set definitions",
			List: func(ctx context.Context, svc *analyticsadminalpha.Service, parent string, size int64, token string) ([]any, string, error) {
				resp, err := svc.Properties.ExpandedDataSets.List(parent).PageSize(size).PageToken(token).Context(ctx).Do()
				if err != nil {
					return nil, "", err
				}
				return analyticsAlphaAnyItems(resp.ExpandedDataSets), resp.NextPageToken, nil
			},
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.ExpandedDataSets.Get(name).Context(ctx).Do()
			},
		},
		{
			Command:     "annotations",
			API:         "reportingDataAnnotations",
			OutputKey:   "annotations",
			Parent:      analyticsAlphaProperty,
			IDPattern:   analyticsAlphaOpaqueID,
			Description: "read GA4 reporting data annotations",
			List: func(ctx context.Context, svc *analyticsadminalpha.Service, parent string, size int64, token string) ([]any, string, error) {
				resp, err := svc.Properties.ReportingDataAnnotations.List(parent).PageSize(size).PageToken(token).Context(ctx).Do()
				if err != nil {
					return nil, "", err
				}
				return analyticsAlphaAnyItems(resp.ReportingDataAnnotations), resp.NextPageToken, nil
			},
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.ReportingDataAnnotations.Get(name).Context(ctx).Do()
			},
		},
		{
			Command:     "rollup-source-links",
			API:         "rollupPropertySourceLinks",
			OutputKey:   "rollup_source_links",
			Parent:      analyticsAlphaProperty,
			IDPattern:   analyticsAlphaOpaqueID,
			Description: "read GA4 rollup property source links",
			List: func(ctx context.Context, svc *analyticsadminalpha.Service, parent string, size int64, token string) ([]any, string, error) {
				resp, err := svc.Properties.RollupPropertySourceLinks.List(parent).PageSize(size).PageToken(token).Context(ctx).Do()
				if err != nil {
					return nil, "", err
				}
				return analyticsAlphaAnyItems(resp.RollupPropertySourceLinks), resp.NextPageToken, nil
			},
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.RollupPropertySourceLinks.Get(name).Context(ctx).Do()
			},
		},
		{
			Command:     "searchads-links",
			API:         "searchAds360Links",
			OutputKey:   "searchads_links",
			Parent:      analyticsAlphaProperty,
			IDPattern:   analyticsAlphaOpaqueID,
			Description: "read GA4 Search Ads 360 links",
			List: func(ctx context.Context, svc *analyticsadminalpha.Service, parent string, size int64, token string) ([]any, string, error) {
				resp, err := svc.Properties.SearchAds360Links.List(parent).PageSize(size).PageToken(token).Context(ctx).Do()
				if err != nil {
					return nil, "", err
				}
				return analyticsAlphaAnyItems(resp.SearchAds360Links), resp.NextPageToken, nil
			},
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.SearchAds360Links.Get(name).Context(ctx).Do()
			},
		},
		{
			Command:     "subproperty-filters",
			API:         "subpropertyEventFilters",
			OutputKey:   "subproperty_filters",
			Parent:      analyticsAlphaProperty,
			IDPattern:   analyticsAlphaOpaqueID,
			Description: "read GA4 subproperty event filters",
			List: func(ctx context.Context, svc *analyticsadminalpha.Service, parent string, size int64, token string) ([]any, string, error) {
				resp, err := svc.Properties.SubpropertyEventFilters.List(parent).PageSize(size).PageToken(token).Context(ctx).Do()
				if err != nil {
					return nil, "", err
				}
				return analyticsAlphaAnyItems(resp.SubpropertyEventFilters), resp.NextPageToken, nil
			},
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.SubpropertyEventFilters.Get(name).Context(ctx).Do()
			},
		},
		{
			Command:     "subproperty-sync",
			API:         "subpropertySyncConfigs",
			OutputKey:   "subproperty_sync_configs",
			Parent:      analyticsAlphaProperty,
			IDPattern:   analyticsAlphaOpaqueID,
			Description: "read GA4 subproperty sync configurations",
			List: func(ctx context.Context, svc *analyticsadminalpha.Service, parent string, size int64, token string) ([]any, string, error) {
				resp, err := svc.Properties.SubpropertySyncConfigs.List(parent).PageSize(size).PageToken(token).Context(ctx).Do()
				if err != nil {
					return nil, "", err
				}
				return analyticsAlphaAnyItems(resp.SubpropertySyncConfigs), resp.NextPageToken, nil
			},
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.SubpropertySyncConfigs.Get(name).Context(ctx).Do()
			},
		},
		{
			Command:     "firebase-links",
			API:         "firebaseLinks",
			OutputKey:   "firebase_links",
			Parent:      analyticsAlphaProperty,
			IDPattern:   analyticsAlphaOpaqueID,
			Description: "read GA4 Firebase links",
			List: func(ctx context.Context, svc *analyticsadminalpha.Service, parent string, size int64, token string) ([]any, string, error) {
				resp, err := svc.Properties.FirebaseLinks.List(parent).PageSize(size).PageToken(token).Context(ctx).Do()
				if err != nil {
					return nil, "", err
				}
				return analyticsAlphaAnyItems(resp.FirebaseLinks), resp.NextPageToken, nil
			},
		},
		{
			Command:     "event-edit-rules",
			API:         "eventEditRules",
			OutputKey:   "event_edit_rules",
			Parent:      analyticsAlphaStream,
			IDPattern:   analyticsAlphaOpaqueID,
			Description: "read GA4 event edit rules for a data stream",
			List: func(ctx context.Context, svc *analyticsadminalpha.Service, parent string, size int64, token string) ([]any, string, error) {
				resp, err := svc.Properties.DataStreams.EventEditRules.List(parent).PageSize(size).PageToken(token).Context(ctx).Do()
				if err != nil {
					return nil, "", err
				}
				return analyticsAlphaAnyItems(resp.EventEditRules), resp.NextPageToken, nil
			},
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.DataStreams.EventEditRules.Get(name).Context(ctx).Do()
			},
		},
		{
			Command:     "measurement-protocol-secrets",
			API:         "measurementProtocolSecrets",
			OutputKey:   "measurement_protocol_secrets",
			Parent:      analyticsAlphaStream,
			IDPattern:   analyticsAlphaOpaqueID,
			Description: "read GA4 Measurement Protocol secrets for a data stream",
			Project: func(item any) any {
				secret, ok := item.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaMeasurementProtocolSecret)
				if !ok {
					return item
				}
				return map[string]any{
					"name":                 secret.Name,
					"display_name":         secret.DisplayName,
					"secret_value_present": secret.SecretValue != "",
				}
			},
			List: func(ctx context.Context, svc *analyticsadminalpha.Service, parent string, size int64, token string) ([]any, string, error) {
				resp, err := svc.Properties.DataStreams.MeasurementProtocolSecrets.List(parent).PageSize(size).PageToken(token).Context(ctx).Do()
				if err != nil {
					return nil, "", err
				}
				return analyticsAlphaAnyItems(resp.MeasurementProtocolSecrets), resp.NextPageToken, nil
			},
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.DataStreams.MeasurementProtocolSecrets.Get(name).Context(ctx).Do()
			},
		},
		{
			Command:     "skadnetwork-schema",
			API:         "sKAdNetworkConversionValueSchema",
			OutputKey:   "skadnetwork_schemas",
			Parent:      analyticsAlphaStream,
			IDPattern:   analyticsAlphaOpaqueID,
			Description: "read GA4 SKAdNetwork conversion value schemas for a data stream",
			List: func(ctx context.Context, svc *analyticsadminalpha.Service, parent string, size int64, token string) ([]any, string, error) {
				resp, err := svc.Properties.DataStreams.SKAdNetworkConversionValueSchema.List(parent).PageSize(size).PageToken(token).Context(ctx).Do()
				if err != nil {
					return nil, "", err
				}
				return analyticsAlphaAnyItems(resp.SkadnetworkConversionValueSchemas), resp.NextPageToken, nil
			},
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.DataStreams.SKAdNetworkConversionValueSchema.Get(name).Context(ctx).Do()
			},
		},
		{
			Command:     "attribution",
			API:         "attributionSettings",
			OutputKey:   "attribution_settings",
			Parent:      analyticsAlphaProperty,
			Settings:    true,
			Description: "read GA4 attribution settings",
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.GetAttributionSettings(name).Context(ctx).Do()
			},
		},
		{
			Command:     "google-signals",
			API:         "googleSignalsSettings",
			OutputKey:   "google_signals_settings",
			Parent:      analyticsAlphaProperty,
			Settings:    true,
			Description: "read GA4 Google Signals settings",
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.GetGoogleSignalsSettings(name).Context(ctx).Do()
			},
		},
		{
			Command:     "reporting-identity",
			API:         "reportingIdentitySettings",
			OutputKey:   "reporting_identity_settings",
			Parent:      analyticsAlphaProperty,
			Settings:    true,
			Description: "read GA4 reporting identity settings",
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.GetReportingIdentitySettings(name).Context(ctx).Do()
			},
		},
		{
			Command:     "user-data-settings",
			API:         "userProvidedDataSettings",
			OutputKey:   "user_provided_data_settings",
			Parent:      analyticsAlphaProperty,
			Settings:    true,
			Description: "read GA4 user-provided data collection settings",
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.GetUserProvidedDataSettings(name).Context(ctx).Do()
			},
		},
		{
			Command:     "data-sharing",
			API:         "dataSharingSettings",
			OutputKey:   "data_sharing_settings",
			Parent:      analyticsAlphaAccount,
			Settings:    true,
			Description: "read GA4 account data-sharing settings",
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Accounts.GetDataSharingSettings(name).Context(ctx).Do()
			},
		},
		{
			Command:     "datastreams global-site-tag",
			API:         "globalSiteTag",
			OutputKey:   "global_site_tag",
			Parent:      analyticsAlphaStream,
			Settings:    true,
			Description: "read the GA4 global site tag for a data stream",
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.DataStreams.GetGlobalSiteTag(name).Context(ctx).Do()
			},
		},
		{
			Command:     "datastreams enhanced-measurement",
			API:         "enhancedMeasurementSettings",
			OutputKey:   "enhanced_measurement_settings",
			Parent:      analyticsAlphaStream,
			Settings:    true,
			Description: "read GA4 enhanced measurement settings for a data stream",
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.DataStreams.GetEnhancedMeasurementSettings(name).Context(ctx).Do()
			},
		},
		{
			Command:     "datastreams data-redaction",
			API:         "dataRedactionSettings",
			OutputKey:   "data_redaction_settings",
			Parent:      analyticsAlphaStream,
			Settings:    true,
			Description: "read GA4 data redaction settings for a data stream",
			Get: func(ctx context.Context, svc *analyticsadminalpha.Service, name string) (any, error) {
				return svc.Properties.DataStreams.GetDataRedactionSettings(name).Context(ctx).Do()
			},
		},
	}
	result := make(map[string]analyticsAlphaReadSpec, len(specs))
	for _, spec := range specs {
		result[spec.Command] = spec
	}
	return result
}()

func analyticsAlphaReadSpecFor(command string) (analyticsAlphaReadSpec, error) {
	spec, ok := analyticsAlphaReadSpecs[command]
	if !ok {
		return analyticsAlphaReadSpec{}, usagef("unsupported GA4 Admin read %q", command)
	}
	return spec, nil
}

type analyticsAlphaPropertyListFlags struct {
	Property  string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	PageSize  int64  `name:"page-size" aliases:"max" default:"50"`
	PageToken string `name:"page-token" aliases:"page"`
	All       bool   `name:"all" aliases:"all-pages,allpages"`
	FailEmpty bool   `name:"fail-empty" aliases:"non-empty,require-results"`
}

type analyticsAlphaStreamListFlags struct {
	DataStream string `arg:"" name:"data-stream" help:"properties/ID/dataStreams/ID"`
	PageSize   int64  `name:"page-size" aliases:"max" default:"50"`
	PageToken  string `name:"page-token" aliases:"page"`
	All        bool   `name:"all" aliases:"all-pages,allpages"`
	FailEmpty  bool   `name:"fail-empty" aliases:"non-empty,require-results"`
}

type analyticsAlphaPropertyGetFlags struct {
	Resource string `arg:"" name:"resource" help:"Canonical properties/ID/<collection>/ID"`
}

type analyticsAlphaStreamGetFlags struct {
	DataStream string `arg:"" name:"data-stream" help:"properties/ID/dataStreams/ID"`
	ResourceID string `arg:"" name:"resource-id" help:"Child resource ID within the data stream"`
}

type analyticsAlphaSettingsFlags struct {
	Property string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
}

type analyticsAlphaAccountSettingsFlags struct {
	Account string `arg:"" name:"account" help:"Analytics account ID or accounts/ID"`
}

func analyticsAlphaPropertyParent(raw string) (string, error) {
	return analyticsNumericProperty(raw)
}

func analyticsAlphaAccountParent(raw string) (string, error) {
	if analyticsNumericIDPattern.MatchString(strings.TrimSpace(raw)) {
		return "accounts/" + strings.TrimSpace(raw), nil
	}
	path := analyticsResourcePath(raw)
	parts := strings.Split(path, "/")
	if len(parts) != 2 || parts[0] != "accounts" || !analyticsNumericIDPattern.MatchString(parts[1]) {
		return "", usagef("invalid account %q (expected accounts/<numeric id>)", raw)
	}
	return path, nil
}

func analyticsAlphaStreamParent(raw string) (string, error) {
	return analyticsDataStreamPath(raw)
}

func analyticsAlphaChildPath(spec analyticsAlphaReadSpec, raw string) (string, error) {
	parts := strings.Split(analyticsResourcePath(raw), "/")
	if len(parts) != 4 ||
		parts[0] != "properties" ||
		!analyticsNumericIDPattern.MatchString(parts[1]) ||
		parts[2] != spec.API ||
		!spec.IDPattern.MatchString(parts[3]) {
		return "", usagef("invalid %s resource %q (expected properties/<id>/%s/<id>)", spec.Command, raw, spec.API)
	}
	return strings.Join(parts, "/"), nil
}

func analyticsAlphaStreamChildPath(spec analyticsAlphaReadSpec, streamRaw, id string) (string, error) {
	stream, err := analyticsAlphaStreamParent(streamRaw)
	if err != nil {
		return "", err
	}
	id = strings.TrimSpace(id)
	if !spec.IDPattern.MatchString(id) {
		return "", usagef("invalid %s resource ID %q", spec.Command, id)
	}
	return stream + "/" + spec.API + "/" + id, nil
}

func runAnalyticsAlphaReadList(ctx context.Context, flags *RootFlags, command string, f analyticsAlphaPropertyListFlags) error {
	spec, err := analyticsAlphaReadSpecFor(command)
	if err != nil {
		return err
	}
	parent, err := analyticsAlphaPropertyParent(f.Property)
	if err != nil {
		return err
	}
	return runAnalyticsAlphaList(ctx, flags, spec, parent, f.PageSize, f.PageToken, f.All, f.FailEmpty)
}

func runAnalyticsAlphaStreamReadList(ctx context.Context, flags *RootFlags, command string, f analyticsAlphaStreamListFlags) error {
	spec, err := analyticsAlphaReadSpecFor(command)
	if err != nil {
		return err
	}
	parent, err := analyticsAlphaStreamParent(f.DataStream)
	if err != nil {
		return err
	}
	return runAnalyticsAlphaList(ctx, flags, spec, parent, f.PageSize, f.PageToken, f.All, f.FailEmpty)
}

func runAnalyticsAlphaList(ctx context.Context, flags *RootFlags, spec analyticsAlphaReadSpec, parent string, pageSize int64, pageToken string, all, failEmpty bool) error {
	if spec.List == nil {
		return usagef("%s does not support list", spec.Command)
	}
	fetch := func(ctx context.Context, svc *analyticsadminalpha.Service, cfg analyticsAlphaListConfig, token string) ([]any, string, error) {
		return spec.List(ctx, svc, cfg.Parent, cfg.PageSize, token)
	}
	listConfig := analyticsAlphaListConfig{Parent: parent, PageSize: pageSize, PageToken: pageToken, All: all, FailEmpty: failEmpty}
	projected := func(items []any) []any {
		if spec.Project == nil {
			return items
		}
		out := make([]any, 0, len(items))
		for _, item := range items {
			out = append(out, spec.Project(item))
		}
		return out
	}
	fetchProjected := func(ctx context.Context, svc *analyticsadminalpha.Service, cfg analyticsAlphaListConfig, token string) ([]any, string, error) {
		items, next, err := fetch(ctx, svc, cfg, token)
		if err != nil {
			return nil, "", err
		}
		return projected(items), next, nil
	}
	return runAnalyticsAdminAlphaList(ctx, flags, spec.OutputKey, listConfig, fetchProjected, analyticsAlphaRow)
}

func runAnalyticsAlphaChildGet(ctx context.Context, flags *RootFlags, command, raw string) error {
	spec, err := analyticsAlphaReadSpecFor(command)
	if err != nil {
		return err
	}
	path, err := analyticsAlphaChildPath(spec, raw)
	if err != nil {
		return err
	}
	return analyticsAlphaGetAndWrite(ctx, flags, spec, path)
}

func runAnalyticsAlphaStreamChildGet(ctx context.Context, flags *RootFlags, command, streamRaw, id string) error {
	spec, err := analyticsAlphaReadSpecFor(command)
	if err != nil {
		return err
	}
	path, err := analyticsAlphaStreamChildPath(spec, streamRaw, id)
	if err != nil {
		return err
	}
	return analyticsAlphaGetAndWrite(ctx, flags, spec, path)
}

func runAnalyticsAlphaSettingsGet(ctx context.Context, flags *RootFlags, command, rawParent string) error {
	spec, err := analyticsAlphaReadSpecFor(command)
	if err != nil {
		return err
	}
	var parent string
	switch spec.Parent {
	case analyticsAlphaAccount:
		parent, err = analyticsAlphaAccountParent(rawParent)
	default:
		parent, err = analyticsAlphaPropertyParent(rawParent)
	}
	if err != nil {
		return err
	}
	return analyticsAlphaGetAndWrite(ctx, flags, spec, parent+"/"+spec.API)
}

func runAnalyticsAlphaStreamSettingsGet(ctx context.Context, flags *RootFlags, command, streamRaw string) error {
	spec, err := analyticsAlphaReadSpecFor(command)
	if err != nil {
		return err
	}
	stream, err := analyticsAlphaStreamParent(streamRaw)
	if err != nil {
		return err
	}
	return analyticsAlphaGetAndWrite(ctx, flags, spec, stream+"/"+spec.API)
}

func analyticsAlphaGetAndWrite(ctx context.Context, flags *RootFlags, spec analyticsAlphaReadSpec, path string) error {
	if spec.Get == nil {
		return usagef("%s does not support get", spec.Command)
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := spec.Get(ctx, svc, path)
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, spec.OutputKey, analyticsAlphaProjected(spec, item))
}

// analyticsAlphaProjected lets a resource expose only explicit safe fields.
// Measurement Protocol secrets use it so secretValue never reaches local or
// hosted output; callers get a presence marker instead.
func analyticsAlphaProjected(spec analyticsAlphaReadSpec, item any) any {
	if spec.Project == nil {
		return item
	}
	return spec.Project(item)
}

// analyticsAlphaRow keeps human table output to stable identifying fields while
// JSON output carries the complete typed resource.
func analyticsAlphaRow(item any) map[string]any {
	row := map[string]any{}
	raw, err := json.Marshal(item)
	if err != nil {
		return row
	}
	var value map[string]any
	if json.Unmarshal(raw, &value) != nil {
		return row
	}
	for _, key := range []string{"name", "displayName", "state"} {
		if field, present := value[key]; present {
			row[key] = field
		}
	}
	return row
}

type AnalyticsCalculatedMetricsCmd struct {
	List   AnalyticsCalculatedMetricsListCmd   `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsCalculatedMetricsGetCmd    `cmd:"" name:"get" aliases:"info,show"`
	Create AnalyticsCalculatedMetricsCreateCmd `cmd:"" name:"create"`
	Update AnalyticsCalculatedMetricsUpdateCmd `cmd:"" name:"update"`
}
type AnalyticsCalculatedMetricsListCmd struct {
	analyticsAlphaPropertyListFlags
}

func (c *AnalyticsCalculatedMetricsListCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaReadList(ctx, flags, "calculated-metrics", c.analyticsAlphaPropertyListFlags)
}

type AnalyticsCalculatedMetricsGetCmd struct{ analyticsAlphaPropertyGetFlags }

func (c *AnalyticsCalculatedMetricsGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaChildGet(ctx, flags, "calculated-metrics", c.Resource)
}

type AnalyticsConversionEventsCmd struct {
	List   AnalyticsConversionEventsListCmd   `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsConversionEventsGetCmd    `cmd:"" name:"get" aliases:"info,show"`
	Create AnalyticsConversionEventsCreateCmd `cmd:"" name:"create"`
	Update AnalyticsConversionEventsUpdateCmd `cmd:"" name:"update"`
}
type AnalyticsConversionEventsListCmd struct {
	analyticsAlphaPropertyListFlags
}

func (c *AnalyticsConversionEventsListCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaReadList(ctx, flags, "conversion-events", c.analyticsAlphaPropertyListFlags)
}

type AnalyticsConversionEventsGetCmd struct{ analyticsAlphaPropertyGetFlags }

func (c *AnalyticsConversionEventsGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaChildGet(ctx, flags, "conversion-events", c.Resource)
}

type AnalyticsAdSenseLinksCmd struct {
	List   AnalyticsAdSenseLinksListCmd   `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsAdSenseLinksGetCmd    `cmd:"" name:"get" aliases:"info,show"`
	Create AnalyticsAdSenseLinksCreateCmd `cmd:"" name:"create"`
}
type AnalyticsAdSenseLinksListCmd struct {
	analyticsAlphaPropertyListFlags
}

func (c *AnalyticsAdSenseLinksListCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaReadList(ctx, flags, "adsense-links", c.analyticsAlphaPropertyListFlags)
}

type AnalyticsAdSenseLinksGetCmd struct{ analyticsAlphaPropertyGetFlags }

func (c *AnalyticsAdSenseLinksGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaChildGet(ctx, flags, "adsense-links", c.Resource)
}

type AnalyticsDV360LinksCmd struct {
	List   AnalyticsDV360LinksListCmd   `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsDV360LinksGetCmd    `cmd:"" name:"get" aliases:"info,show"`
	Create AnalyticsDV360LinksCreateCmd `cmd:"" name:"create"`
	Update AnalyticsDV360LinksUpdateCmd `cmd:"" name:"update"`
}
type AnalyticsDV360LinksListCmd struct {
	analyticsAlphaPropertyListFlags
}

func (c *AnalyticsDV360LinksListCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaReadList(ctx, flags, "dv360-links", c.analyticsAlphaPropertyListFlags)
}

type AnalyticsDV360LinksGetCmd struct{ analyticsAlphaPropertyGetFlags }

func (c *AnalyticsDV360LinksGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaChildGet(ctx, flags, "dv360-links", c.Resource)
}

type AnalyticsDV360LinkProposalsCmd struct {
	List    AnalyticsDV360LinkProposalsListCmd `cmd:"" default:"withargs" aliases:"ls"`
	Get     AnalyticsDV360LinkProposalsGetCmd  `cmd:"" name:"get" aliases:"info,show"`
	Create  AnalyticsDV360ProposalsCreateCmd   `cmd:"" name:"create"`
	Approve AnalyticsDV360ProposalsApproveCmd  `cmd:"" name:"approve"`
	Cancel  AnalyticsDV360ProposalsCancelCmd   `cmd:"" name:"cancel"`
}
type AnalyticsDV360LinkProposalsListCmd struct {
	analyticsAlphaPropertyListFlags
}

func (c *AnalyticsDV360LinkProposalsListCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaReadList(ctx, flags, "dv360-link-proposals", c.analyticsAlphaPropertyListFlags)
}

type AnalyticsDV360LinkProposalsGetCmd struct{ analyticsAlphaPropertyGetFlags }

func (c *AnalyticsDV360LinkProposalsGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaChildGet(ctx, flags, "dv360-link-proposals", c.Resource)
}

type AnalyticsExpandedDataSetsCmd struct {
	List   AnalyticsExpandedDataSetsListCmd   `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsExpandedDataSetsGetCmd    `cmd:"" name:"get" aliases:"info,show"`
	Create AnalyticsExpandedDataSetsCreateCmd `cmd:"" name:"create"`
	Update AnalyticsExpandedDataSetsUpdateCmd `cmd:"" name:"update"`
}
type AnalyticsExpandedDataSetsListCmd struct {
	analyticsAlphaPropertyListFlags
}

func (c *AnalyticsExpandedDataSetsListCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaReadList(ctx, flags, "expanded-datasets", c.analyticsAlphaPropertyListFlags)
}

type AnalyticsExpandedDataSetsGetCmd struct{ analyticsAlphaPropertyGetFlags }

func (c *AnalyticsExpandedDataSetsGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaChildGet(ctx, flags, "expanded-datasets", c.Resource)
}

type AnalyticsAnnotationsCmd struct {
	List   AnalyticsAnnotationsListCmd   `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsAnnotationsGetCmd    `cmd:"" name:"get" aliases:"info,show"`
	Create AnalyticsAnnotationsCreateCmd `cmd:"" name:"create"`
	Update AnalyticsAnnotationsUpdateCmd `cmd:"" name:"update"`
}
type AnalyticsAnnotationsListCmd struct {
	analyticsAlphaPropertyListFlags
}

func (c *AnalyticsAnnotationsListCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaReadList(ctx, flags, "annotations", c.analyticsAlphaPropertyListFlags)
}

type AnalyticsAnnotationsGetCmd struct{ analyticsAlphaPropertyGetFlags }

func (c *AnalyticsAnnotationsGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaChildGet(ctx, flags, "annotations", c.Resource)
}

type AnalyticsRollupSourceLinksCmd struct {
	List   AnalyticsRollupSourceLinksListCmd   `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsRollupSourceLinksGetCmd    `cmd:"" name:"get" aliases:"info,show"`
	Create AnalyticsRollupSourceLinksCreateCmd `cmd:"" name:"create"`
}
type AnalyticsRollupSourceLinksListCmd struct {
	analyticsAlphaPropertyListFlags
}

func (c *AnalyticsRollupSourceLinksListCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaReadList(ctx, flags, "rollup-source-links", c.analyticsAlphaPropertyListFlags)
}

type AnalyticsRollupSourceLinksGetCmd struct{ analyticsAlphaPropertyGetFlags }

func (c *AnalyticsRollupSourceLinksGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaChildGet(ctx, flags, "rollup-source-links", c.Resource)
}

type AnalyticsSearchAdsLinksCmd struct {
	List   AnalyticsSearchAdsLinksListCmd   `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsSearchAdsLinksGetCmd    `cmd:"" name:"get" aliases:"info,show"`
	Create AnalyticsSearchAdsLinksCreateCmd `cmd:"" name:"create"`
	Update AnalyticsSearchAdsLinksUpdateCmd `cmd:"" name:"update"`
}
type AnalyticsSearchAdsLinksListCmd struct {
	analyticsAlphaPropertyListFlags
}

func (c *AnalyticsSearchAdsLinksListCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaReadList(ctx, flags, "searchads-links", c.analyticsAlphaPropertyListFlags)
}

type AnalyticsSearchAdsLinksGetCmd struct{ analyticsAlphaPropertyGetFlags }

func (c *AnalyticsSearchAdsLinksGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaChildGet(ctx, flags, "searchads-links", c.Resource)
}

type AnalyticsSubpropertyFiltersCmd struct {
	List   AnalyticsSubpropertyFiltersListCmd   `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsSubpropertyFiltersGetCmd    `cmd:"" name:"get" aliases:"info,show"`
	Create AnalyticsSubpropertyFiltersCreateCmd `cmd:"" name:"create"`
	Update AnalyticsSubpropertyFiltersUpdateCmd `cmd:"" name:"update"`
}
type AnalyticsSubpropertyFiltersListCmd struct {
	analyticsAlphaPropertyListFlags
}

func (c *AnalyticsSubpropertyFiltersListCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaReadList(ctx, flags, "subproperty-filters", c.analyticsAlphaPropertyListFlags)
}

type AnalyticsSubpropertyFiltersGetCmd struct{ analyticsAlphaPropertyGetFlags }

func (c *AnalyticsSubpropertyFiltersGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaChildGet(ctx, flags, "subproperty-filters", c.Resource)
}

type AnalyticsSubpropertySyncCmd struct {
	List   AnalyticsSubpropertySyncListCmd   `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsSubpropertySyncGetCmd    `cmd:"" name:"get" aliases:"info,show"`
	Update AnalyticsSubpropertySyncUpdateCmd `cmd:"" name:"update"`
}
type AnalyticsSubpropertySyncListCmd struct {
	analyticsAlphaPropertyListFlags
}

func (c *AnalyticsSubpropertySyncListCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaReadList(ctx, flags, "subproperty-sync", c.analyticsAlphaPropertyListFlags)
}

type AnalyticsSubpropertySyncGetCmd struct{ analyticsAlphaPropertyGetFlags }

func (c *AnalyticsSubpropertySyncGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaChildGet(ctx, flags, "subproperty-sync", c.Resource)
}

type AnalyticsFirebaseLinksCmd struct {
	List   AnalyticsFirebaseLinksListCmd   `cmd:"" default:"withargs" aliases:"ls"`
	Create AnalyticsFirebaseLinksCreateCmd `cmd:"" name:"create"`
}
type AnalyticsFirebaseLinksListCmd struct {
	analyticsAlphaPropertyListFlags
}

func (c *AnalyticsFirebaseLinksListCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaReadList(ctx, flags, "firebase-links", c.analyticsAlphaPropertyListFlags)
}

type AnalyticsEventEditRulesCmd struct {
	List    AnalyticsEventEditRulesListCmd    `cmd:"" default:"withargs" aliases:"ls"`
	Get     AnalyticsEventEditRulesGetCmd     `cmd:"" name:"get" aliases:"info,show"`
	Create  AnalyticsEventEditRulesCreateCmd  `cmd:"" name:"create"`
	Update  AnalyticsEventEditRulesUpdateCmd  `cmd:"" name:"update"`
	Reorder AnalyticsEventEditRulesReorderCmd `cmd:"" name:"reorder"`
}
type AnalyticsEventEditRulesListCmd struct{ analyticsAlphaStreamListFlags }

func (c *AnalyticsEventEditRulesListCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaStreamReadList(ctx, flags, "event-edit-rules", c.analyticsAlphaStreamListFlags)
}

type AnalyticsEventEditRulesGetCmd struct{ analyticsAlphaStreamGetFlags }

func (c *AnalyticsEventEditRulesGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaStreamChildGet(ctx, flags, "event-edit-rules", c.DataStream, c.ResourceID)
}

type AnalyticsMeasurementProtocolSecretsCmd struct {
	List   AnalyticsMeasurementProtocolSecretsListCmd   `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsMeasurementProtocolSecretsGetCmd    `cmd:"" name:"get" aliases:"info,show"`
	Create AnalyticsMeasurementProtocolSecretsCreateCmd `cmd:"" name:"create"`
	Update AnalyticsMeasurementProtocolSecretsUpdateCmd `cmd:"" name:"update"`
}
type AnalyticsMeasurementProtocolSecretsListCmd struct{ analyticsAlphaStreamListFlags }

func (c *AnalyticsMeasurementProtocolSecretsListCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaStreamReadList(ctx, flags, "measurement-protocol-secrets", c.analyticsAlphaStreamListFlags)
}

type AnalyticsMeasurementProtocolSecretsGetCmd struct{ analyticsAlphaStreamGetFlags }

func (c *AnalyticsMeasurementProtocolSecretsGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaStreamChildGet(ctx, flags, "measurement-protocol-secrets", c.DataStream, c.ResourceID)
}

type AnalyticsSKAdNetworkSchemaCmd struct {
	List   AnalyticsSKAdNetworkSchemaListCmd   `cmd:"" default:"withargs" aliases:"ls"`
	Get    AnalyticsSKAdNetworkSchemaGetCmd    `cmd:"" name:"get" aliases:"info,show"`
	Create AnalyticsSKAdNetworkSchemaCreateCmd `cmd:"" name:"create"`
	Update AnalyticsSKAdNetworkSchemaUpdateCmd `cmd:"" name:"update"`
}
type AnalyticsSKAdNetworkSchemaListCmd struct{ analyticsAlphaStreamListFlags }

func (c *AnalyticsSKAdNetworkSchemaListCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaStreamReadList(ctx, flags, "skadnetwork-schema", c.analyticsAlphaStreamListFlags)
}

type AnalyticsSKAdNetworkSchemaGetCmd struct{ analyticsAlphaStreamGetFlags }

func (c *AnalyticsSKAdNetworkSchemaGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaStreamChildGet(ctx, flags, "skadnetwork-schema", c.DataStream, c.ResourceID)
}

type AnalyticsAttributionCmd struct {
	Get    AnalyticsAttributionGetCmd    `cmd:"" default:"withargs" name:"get" aliases:"info,show"`
	Update AnalyticsAttributionUpdateCmd `cmd:"" name:"update"`
}
type AnalyticsAttributionGetCmd struct{ analyticsAlphaSettingsFlags }

func (c *AnalyticsAttributionGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaSettingsGet(ctx, flags, "attribution", c.Property)
}

type AnalyticsGoogleSignalsCmd struct {
	Get    AnalyticsGoogleSignalsGetCmd    `cmd:"" default:"withargs" name:"get" aliases:"info,show"`
	Update AnalyticsGoogleSignalsUpdateCmd `cmd:"" name:"update"`
}
type AnalyticsGoogleSignalsGetCmd struct{ analyticsAlphaSettingsFlags }

func (c *AnalyticsGoogleSignalsGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaSettingsGet(ctx, flags, "google-signals", c.Property)
}

type AnalyticsReportingIdentityCmd struct {
	Get    AnalyticsReportingIdentityGetCmd    `cmd:"" default:"withargs" name:"get" aliases:"info,show"`
	Update AnalyticsReportingIdentityUpdateCmd `cmd:"" name:"update"`
}
type AnalyticsReportingIdentityGetCmd struct{ analyticsAlphaSettingsFlags }

func (c *AnalyticsReportingIdentityGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaSettingsGet(ctx, flags, "reporting-identity", c.Property)
}

type AnalyticsUserDataSettingsCmd struct {
	Get AnalyticsUserDataSettingsGetCmd `cmd:"" default:"withargs" name:"get" aliases:"info,show"`
}
type AnalyticsUserDataSettingsGetCmd struct{ analyticsAlphaSettingsFlags }

func (c *AnalyticsUserDataSettingsGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaSettingsGet(ctx, flags, "user-data-settings", c.Property)
}

type AnalyticsDataSharingCmd struct {
	Get AnalyticsDataSharingGetCmd `cmd:"" default:"withargs" name:"get" aliases:"info,show"`
}
type AnalyticsDataSharingGetCmd struct {
	analyticsAlphaAccountSettingsFlags
}

func (c *AnalyticsDataSharingGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaSettingsGet(ctx, flags, "data-sharing", c.Account)
}

type AnalyticsDataStreamGlobalSiteTagCmd struct {
	Get AnalyticsDataStreamGlobalSiteTagGetCmd `cmd:"" default:"withargs" name:"get" aliases:"info,show"`
}
type AnalyticsDataStreamGlobalSiteTagGetCmd struct {
	DataStream string `arg:"" name:"data-stream" help:"properties/ID/dataStreams/ID"`
}

func (c *AnalyticsDataStreamGlobalSiteTagGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaStreamSettingsGet(ctx, flags, "datastreams global-site-tag", c.DataStream)
}

type AnalyticsDataStreamEnhancedMeasurementCmd struct {
	Get    AnalyticsDataStreamEnhancedMeasurementGetCmd    `cmd:"" default:"withargs" name:"get" aliases:"info,show"`
	Update AnalyticsDataStreamEnhancedMeasurementUpdateCmd `cmd:"" name:"update"`
}
type AnalyticsDataStreamEnhancedMeasurementGetCmd struct {
	DataStream string `arg:"" name:"data-stream" help:"properties/ID/dataStreams/ID"`
}

func (c *AnalyticsDataStreamEnhancedMeasurementGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaStreamSettingsGet(ctx, flags, "datastreams enhanced-measurement", c.DataStream)
}

type AnalyticsDataStreamDataRedactionCmd struct {
	Get    AnalyticsDataStreamDataRedactionGetCmd    `cmd:"" default:"withargs" name:"get" aliases:"info,show"`
	Update AnalyticsDataStreamDataRedactionUpdateCmd `cmd:"" name:"update"`
}
type AnalyticsDataStreamDataRedactionGetCmd struct {
	DataStream string `arg:"" name:"data-stream" help:"properties/ID/dataStreams/ID"`
}

func (c *AnalyticsDataStreamDataRedactionGetCmd) Run(ctx context.Context, flags *RootFlags) error {
	return runAnalyticsAlphaStreamSettingsGet(ctx, flags, "datastreams data-redaction", c.DataStream)
}
