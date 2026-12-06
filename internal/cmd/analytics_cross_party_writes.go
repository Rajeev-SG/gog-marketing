package cmd

import (
	"context"
	"regexp"
	"strings"

	analyticsadminalpha "google.golang.org/api/analyticsadmin/v1alpha"

	"github.com/openclaw/gogcli/internal/googleapi"
)

// GA4 cross-party link writes. Each command names the external partner target
// explicitly, sends only documented fields, and runs through the existing
// dry-run/read-only guards and hosted one-use exact-argument approval. No call
// is made without the owner's explicit operation.

type AnalyticsDV360LinksCreateCmd struct {
	Property            string `arg:"" name:"property" help:"GA4 property ID or properties/ID; link changes may take time to appear"`
	AdvertiserID        string `name:"advertiser-id" required:"" help:"Display & Video 360 advertiser ID"`
	CampaignDataSharing string `name:"campaign-data-sharing" required:"" help:"true or false; immutable after create"`
	CostDataSharing     string `name:"cost-data-sharing" required:"" help:"true or false; immutable after create"`
	AdsPersonalization  string `name:"ads-personalization" required:"" help:"true or false; defaults true if omitted by the API"`
}

func (c *AnalyticsDV360LinksCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaDisplayVideo360AdvertiserLink{
		AdvertiserId:    strings.TrimSpace(c.AdvertiserID),
		ForceSendFields: []string{"CampaignDataSharingEnabled", "CostDataSharingEnabled", "AdsPersonalizationEnabled"},
	}
	if body.AdvertiserId == "" {
		return usage("--advertiser-id is required")
	}
	campaign, cost, personalization, err := analyticsSharingFlags(c.CampaignDataSharing, c.CostDataSharing, c.AdsPersonalization)
	if err != nil {
		return err
	}
	if cost && !campaign {
		return usage("cost data sharing requires campaign data sharing")
	}
	body.CampaignDataSharingEnabled, body.CostDataSharingEnabled, body.AdsPersonalizationEnabled = campaign, cost, personalization
	return runAnalyticsDV360Create(ctx, flags, "dv360_link", "analytics.displayVideo360AdvertiserLinks.create", property, body, false)
}

type AnalyticsDV360LinksUpdateCmd struct {
	Dv360Link          string `arg:"" name:"dv360-link" help:"properties/ID/displayVideo360AdvertiserLinks/ID"`
	AdsPersonalization string `name:"ads-personalization" required:"" help:"true or false; campaign/cost sharing is immutable in GA4"`
}

func (c *AnalyticsDV360LinksUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	path, err := analyticsAlphaChildPath(analyticsAlphaReadSpecs["dv360-links"], c.Dv360Link)
	if err != nil {
		return err
	}
	value, err := analyticsBool(c.AdsPersonalization)
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaDisplayVideo360AdvertiserLink{
		Name: path, AdsPersonalizationEnabled: value, ForceSendFields: []string{"AdsPersonalizationEnabled"},
	}
	return analyticsAdminAlphaUpdateAndWrite(ctx, flags, "dv360_link", "analytics.displayVideo360AdvertiserLinks.update", path, "ads_personalization_enabled", body, func(svc *analyticsadminalpha.Service, name string, value any, updateMask string) (any, error) {
		return svc.Properties.DisplayVideo360AdvertiserLinks.Patch(name, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaDisplayVideo360AdvertiserLink)).UpdateMask(updateMask).Context(ctx).Do()
	})
}

type AnalyticsDV360ProposalsCreateCmd struct {
	Property            string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	AdvertiserID        string `name:"advertiser-id" required:""`
	ValidationEmail     string `name:"validation-email" required:"" help:"Email of an admin on the target DV360 advertiser"`
	CampaignDataSharing string `name:"campaign-data-sharing" required:"" help:"true or false; immutable after create"`
	CostDataSharing     string `name:"cost-data-sharing" required:"" help:"true or false; immutable after create"`
	AdsPersonalization  string `name:"ads-personalization" required:"" help:"true or false; immutable after proposal creation"`
}

func (c *AnalyticsDV360ProposalsCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	email := strings.TrimSpace(c.ValidationEmail)
	if !analyticsValidationEmail.MatchString(email) {
		return usagef("invalid --validation-email %q", email)
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaDisplayVideo360AdvertiserLinkProposal{
		AdvertiserId: strings.TrimSpace(c.AdvertiserID), ValidationEmail: email,
		ForceSendFields: []string{"CampaignDataSharingEnabled", "CostDataSharingEnabled", "AdsPersonalizationEnabled"},
	}
	if body.AdvertiserId == "" {
		return usage("--advertiser-id is required")
	}
	campaign, cost, personalization, err := analyticsSharingFlags(c.CampaignDataSharing, c.CostDataSharing, c.AdsPersonalization)
	if err != nil {
		return err
	}
	if cost && !campaign {
		return usage("cost data sharing requires campaign data sharing")
	}
	body.CampaignDataSharingEnabled, body.CostDataSharingEnabled, body.AdsPersonalizationEnabled = campaign, cost, personalization
	return runAnalyticsDV360Create(ctx, flags, "dv360_link_proposal", "analytics.displayVideo360AdvertiserLinkProposals.create", property, body, true)
}

type AnalyticsDV360ProposalsApproveCmd struct {
	Proposal string `arg:"" name:"proposal" help:"properties/ID/displayVideo360AdvertiserLinkProposals/ID"`
}

func (c *AnalyticsDV360ProposalsApproveCmd) Run(ctx context.Context, flags *RootFlags) error {
	return analyticsDV360ProposalDecision(ctx, flags, c.Proposal, true)
}

type AnalyticsDV360ProposalsCancelCmd struct {
	Proposal string `arg:"" name:"proposal" help:"properties/ID/displayVideo360AdvertiserLinkProposals/ID"`
}

func (c *AnalyticsDV360ProposalsCancelCmd) Run(ctx context.Context, flags *RootFlags) error {
	return analyticsDV360ProposalDecision(ctx, flags, c.Proposal, false)
}

func analyticsDV360ProposalDecision(ctx context.Context, flags *RootFlags, raw string, approve bool) error {
	ctx = googleapi.WithoutRetries(ctx)
	path, err := analyticsAlphaChildPath(analyticsAlphaReadSpecs["dv360-link-proposals"], raw)
	if err != nil {
		return err
	}
	op, key := "analytics.displayVideo360AdvertiserLinkProposals.cancel", "cancelled"
	if approve {
		op, key = "analytics.displayVideo360AdvertiserLinkProposals.approve", "approved"
	}
	if guardErr := marketingDryRunExit(ctx, flags, op, map[string]any{"name": path}); guardErr != nil {
		return guardErr
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	var item any
	if approve {
		item, err = svc.Properties.DisplayVideo360AdvertiserLinkProposals.Approve(path, &analyticsadminalpha.GoogleAnalyticsAdminV1alphaApproveDisplayVideo360AdvertiserLinkProposalRequest{}).Context(ctx).Do()
	} else {
		item, err = svc.Properties.DisplayVideo360AdvertiserLinkProposals.Cancel(path, &analyticsadminalpha.GoogleAnalyticsAdminV1alphaCancelDisplayVideo360AdvertiserLinkProposalRequest{}).Context(ctx).Do()
	}
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, key, item)
}

type AnalyticsSearchAdsLinksCreateCmd struct {
	Property            string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	AdvertiserID        string `name:"advertiser-id" required:""`
	CampaignDataSharing string `name:"campaign-data-sharing" required:"" help:"true or false; immutable after create"`
	CostDataSharing     string `name:"cost-data-sharing" required:"" help:"true or false; immutable after create"`
	AdsPersonalization  string `name:"ads-personalization" required:"" help:"true or false; defaults true if omitted by the API"`
	SiteStatsSharing    string `name:"site-stats-sharing" required:"" help:"true or false; defaults true if omitted by the API"`
}

func (c *AnalyticsSearchAdsLinksCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaSearchAds360Link{
		AdvertiserId:    strings.TrimSpace(c.AdvertiserID),
		ForceSendFields: []string{"CampaignDataSharingEnabled", "CostDataSharingEnabled", "AdsPersonalizationEnabled", "SiteStatsSharingEnabled"},
	}
	if body.AdvertiserId == "" {
		return usage("--advertiser-id is required")
	}
	if body.CampaignDataSharingEnabled, err = analyticsBool(c.CampaignDataSharing); err != nil {
		return err
	}
	if body.CostDataSharingEnabled, err = analyticsBool(c.CostDataSharing); err != nil {
		return err
	}
	if body.AdsPersonalizationEnabled, err = analyticsBool(c.AdsPersonalization); err != nil {
		return err
	}
	if body.SiteStatsSharingEnabled, err = analyticsBool(c.SiteStatsSharing); err != nil {
		return err
	}
	if body.CostDataSharingEnabled && !body.CampaignDataSharingEnabled {
		return usage("cost data sharing requires campaign data sharing")
	}
	return analyticsAdminAlphaCreateAndWrite(ctx, flags, "searchads_link", "analytics.searchAds360Links.create", property, body, func(svc *analyticsadminalpha.Service, parent string, value any) (any, error) {
		return svc.Properties.SearchAds360Links.Create(parent, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaSearchAds360Link)).Context(ctx).Do()
	})
}

type AnalyticsSearchAdsLinksUpdateCmd struct {
	SearchAdsLink      string `arg:"" name:"searchads-link" help:"properties/ID/searchAds360Links/ID"`
	AdsPersonalization string `name:"ads-personalization" help:"true or false"`
	SiteStatsSharing   string `name:"site-stats-sharing" help:"true or false"`
}

func (c *AnalyticsSearchAdsLinksUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	path, err := analyticsAlphaChildPath(analyticsAlphaReadSpecs["searchads-links"], c.SearchAdsLink)
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaSearchAds360Link{Name: path}
	var mask []string
	for _, field := range []struct {
		raw, key string
		dst      *bool
	}{
		{c.AdsPersonalization, "ads_personalization_enabled", &body.AdsPersonalizationEnabled},
		{c.SiteStatsSharing, "site_stats_sharing_enabled", &body.SiteStatsSharingEnabled},
	} {
		if strings.TrimSpace(field.raw) == "" {
			continue
		}
		value, err := analyticsBool(field.raw)
		if err != nil {
			return err
		}
		*field.dst = value
		body.ForceSendFields = append(body.ForceSendFields, forceField(field.key))
		mask = append(mask, field.key)
	}
	if len(mask) == 0 {
		return usage("at least one Search Ads 360 link field is required")
	}
	return analyticsAdminAlphaUpdateAndWrite(ctx, flags, "searchads_link", "analytics.searchAds360Links.update", path, strings.Join(mask, ","), body, func(svc *analyticsadminalpha.Service, name string, value any, updateMask string) (any, error) {
		return svc.Properties.SearchAds360Links.Patch(name, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaSearchAds360Link)).UpdateMask(updateMask).Context(ctx).Do()
	})
}

type AnalyticsAdSenseLinksCreateCmd struct {
	Property     string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	AdClientCode string `name:"ad-client-code" required:"" help:"AdSense client code, e.g. ca-pub-1234567890123456; access takes effect after Google verification"`
}

func (c *AnalyticsAdSenseLinksCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	code := strings.TrimSpace(c.AdClientCode)
	if !analyticsAdSenseClientCode.MatchString(code) {
		return usagef("invalid --ad-client-code %q", code)
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaAdSenseLink{AdClientCode: code}
	return analyticsAdminAlphaCreateAndWrite(ctx, flags, "adsense_link", "analytics.adSenseLinks.create", property, body, func(svc *analyticsadminalpha.Service, parent string, value any) (any, error) {
		return svc.Properties.AdSenseLinks.Create(parent, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaAdSenseLink)).Context(ctx).Do()
	})
}

type AnalyticsFirebaseLinksCreateCmd struct {
	Property string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	Project  string `name:"partner-project" required:"" help:"Firebase project ID or number, e.g. projects/123 or projects/example.com:my-project; linking enables event-level data sharing"`
}

func (c *AnalyticsFirebaseLinksCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	project := strings.TrimSpace(c.Project)
	if !analyticsFirebaseProject.MatchString(project) {
		return usagef("invalid --project %q", project)
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaFirebaseLink{Project: project}
	return analyticsAdminAlphaCreateAndWrite(ctx, flags, "firebase_link", "analytics.firebaseLinks.create", property, body, func(svc *analyticsadminalpha.Service, parent string, value any) (any, error) {
		return svc.Properties.FirebaseLinks.Create(parent, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaFirebaseLink)).Context(ctx).Do()
	})
}

type AnalyticsBigQueryLinksCreateCmd struct {
	Property         string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	Project          string `name:"partner-project" required:"" help:"BigQuery project ID or number, e.g. projects/123 or projects/example.com:my-project; event-level export may incur BigQuery storage/query billing"`
	DatasetLocation  string `name:"dataset-location" required:"" help:"BigQuery dataset location, e.g. EU; immutable after create"`
	DailyExport      string `name:"daily-export" help:"true or false"`
	StreamingExport  string `name:"streaming-export" help:"true or false"`
	FreshDailyExport string `name:"fresh-daily-export" help:"true or false"`
	IncludeAdsID     string `name:"include-advertising-id" help:"true or false"`
	ExcludedEvents   string `name:"excluded-events" help:"Comma-separated event names"`
	ExportStreams    string `name:"export-streams" help:"Comma-separated properties/ID/dataStreams/ID; omit to export all streams"`
}

func (c *AnalyticsBigQueryLinksCreateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	property, err := analyticsNumericProperty(c.Property)
	if err != nil {
		return err
	}
	project := strings.TrimSpace(c.Project)
	if !analyticsBigQueryProject.MatchString(project) {
		return usagef("invalid --project %q", project)
	}
	location := strings.TrimSpace(c.DatasetLocation)
	if !analyticsDatasetLocation.MatchString(location) {
		return usagef("invalid --dataset-location %q", location)
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaBigQueryLink{Project: project, DatasetLocation: location}
	var errValue error
	if body.DailyExportEnabled, errValue = analyticsOptionalBool(c.DailyExport); errValue != nil {
		return errValue
	} else if strings.TrimSpace(c.DailyExport) != "" {
		body.ForceSendFields = append(body.ForceSendFields, "DailyExportEnabled")
	}
	if body.StreamingExportEnabled, errValue = analyticsOptionalBool(c.StreamingExport); errValue != nil {
		return errValue
	} else if strings.TrimSpace(c.StreamingExport) != "" {
		body.ForceSendFields = append(body.ForceSendFields, "StreamingExportEnabled")
	}
	if body.FreshDailyExportEnabled, errValue = analyticsOptionalBool(c.FreshDailyExport); errValue != nil {
		return errValue
	} else if strings.TrimSpace(c.FreshDailyExport) != "" {
		body.ForceSendFields = append(body.ForceSendFields, "FreshDailyExportEnabled")
	}
	if body.IncludeAdvertisingId, errValue = analyticsOptionalBool(c.IncludeAdsID); errValue != nil {
		return errValue
	} else if strings.TrimSpace(c.IncludeAdsID) != "" {
		body.ForceSendFields = append(body.ForceSendFields, "IncludeAdvertisingId")
	}
	if strings.TrimSpace(c.ExcludedEvents) != "" {
		values, err := analyticsNamedList(c.ExcludedEvents, "event", true)
		if err != nil {
			return err
		}
		body.ExcludedEvents = values
	}
	if strings.TrimSpace(c.ExportStreams) != "" {
		values, err := analyticsStreamList(c.ExportStreams)
		if err != nil {
			return err
		}
		body.ExportStreams = values
	}
	return analyticsAdminAlphaCreateAndWrite(ctx, flags, "bigquery_link", "analytics.bigQueryLinks.create", property, body, func(svc *analyticsadminalpha.Service, parent string, value any) (any, error) {
		return svc.Properties.BigQueryLinks.Create(parent, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaBigQueryLink)).Context(ctx).Do()
	})
}

type AnalyticsBigQueryLinksUpdateCmd struct {
	BigQueryLink     string `arg:"" name:"bigquery-link" help:"properties/ID/bigQueryLinks/ID"`
	DailyExport      string `name:"daily-export" help:"true or false"`
	StreamingExport  string `name:"streaming-export" help:"true or false"`
	FreshDailyExport string `name:"fresh-daily-export" help:"true or false"`
	IncludeAdsID     string `name:"include-advertising-id" help:"true or false"`
	ExcludedEvents   string `name:"excluded-events" help:"Comma-separated event names"`
	ExportStreams    string `name:"export-streams" help:"Comma-separated properties/ID/dataStreams/ID; omit to export all streams"`
}

func (c *AnalyticsBigQueryLinksUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	path, err := analyticsBigQueryLinkPath(c.BigQueryLink)
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaBigQueryLink{Name: path}
	var mask []string
	for _, field := range []struct {
		raw, key string
		dst      *bool
	}{
		{c.DailyExport, "daily_export_enabled", &body.DailyExportEnabled},
		{c.StreamingExport, "streaming_export_enabled", &body.StreamingExportEnabled},
		{c.FreshDailyExport, "fresh_daily_export_enabled", &body.FreshDailyExportEnabled},
		{c.IncludeAdsID, "include_advertising_id", &body.IncludeAdvertisingId},
	} {
		if strings.TrimSpace(field.raw) == "" {
			continue
		}
		value, err := analyticsBool(field.raw)
		if err != nil {
			return err
		}
		*field.dst = value
		body.ForceSendFields = append(body.ForceSendFields, forceField(field.key))
		mask = append(mask, field.key)
	}
	if strings.TrimSpace(c.ExcludedEvents) != "" {
		values, err := analyticsNamedList(c.ExcludedEvents, "event", true)
		if err != nil {
			return err
		}
		body.ExcludedEvents = values
		mask = append(mask, "excluded_events")
	}
	if strings.TrimSpace(c.ExportStreams) != "" {
		values, err := analyticsStreamList(c.ExportStreams)
		if err != nil {
			return err
		}
		body.ExportStreams = values
		mask = append(mask, "export_streams")
	}
	if len(mask) == 0 {
		return usage("at least one BigQuery link field is required")
	}
	return analyticsAdminAlphaUpdateAndWrite(ctx, flags, "bigquery_link", "analytics.bigQueryLinks.update", path, strings.Join(mask, ","), body, func(svc *analyticsadminalpha.Service, name string, value any, updateMask string) (any, error) {
		return svc.Properties.BigQueryLinks.Patch(name, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaBigQueryLink)).UpdateMask(updateMask).Context(ctx).Do()
	})
}

func runAnalyticsDV360Create(ctx context.Context, flags *RootFlags, key, op, property string, body any, proposal bool) error {
	if proposal {
		return analyticsAdminAlphaCreateAndWrite(ctx, flags, key, op, property, body, func(svc *analyticsadminalpha.Service, parent string, value any) (any, error) {
			return svc.Properties.DisplayVideo360AdvertiserLinkProposals.Create(parent, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaDisplayVideo360AdvertiserLinkProposal)).Context(ctx).Do()
		})
	}
	return analyticsAdminAlphaCreateAndWrite(ctx, flags, key, op, property, body, func(svc *analyticsadminalpha.Service, parent string, value any) (any, error) {
		return svc.Properties.DisplayVideo360AdvertiserLinks.Create(parent, value.(*analyticsadminalpha.GoogleAnalyticsAdminV1alphaDisplayVideo360AdvertiserLink)).Context(ctx).Do()
	})
}

func forceField(snake string) string {
	parts := strings.Split(snake, "_")
	for i, part := range parts {
		parts[i] = strings.ToUpper(part[:1]) + part[1:]
	}
	return strings.Join(parts, "")
}

func analyticsStreamList(raw string) ([]string, error) {
	var streams []string
	for _, part := range strings.Split(raw, ",") {
		stream := strings.TrimSpace(part)
		if !analyticsDataStreamPattern.MatchString(stream) {
			return nil, usagef("invalid data stream %q", stream)
		}
		streams = append(streams, stream)
	}
	if len(streams) == 0 {
		return nil, usage("at least one data stream is required")
	}
	return streams, nil
}

func analyticsSharingFlags(campaign, cost, personalization string) (bool, bool, bool, error) {
	campaignValue, err := analyticsBool(campaign)
	if err != nil {
		return false, false, false, err
	}
	costValue, err := analyticsBool(cost)
	if err != nil {
		return false, false, false, err
	}
	personalizationValue, err := analyticsBool(personalization)
	if err != nil {
		return false, false, false, err
	}
	return campaignValue, costValue, personalizationValue, nil
}

func analyticsOptionalBool(raw string) (bool, error) {
	if strings.TrimSpace(raw) == "" {
		return false, nil
	}
	return analyticsBool(raw)
}

var (
	analyticsAdSenseClientCode = regexp.MustCompile(`^ca-pub-[0-9]{16}$`)
	analyticsFirebaseProject   = regexp.MustCompile(`^projects/[A-Za-z0-9.:_-]{1,100}$`)
	analyticsBigQueryProject   = regexp.MustCompile(`^projects/[A-Za-z0-9.:_-]{1,100}$`)
	analyticsDatasetLocation   = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
	analyticsValidationEmail   = regexp.MustCompile(`^[^@\s]+@[^@\s]+\.[^@\s]+$`)
)
