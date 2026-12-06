package cmd

import (
	"context"
	"strings"

	analyticsadminalpha "google.golang.org/api/analyticsadmin/v1alpha"

	"github.com/openclaw/gogcli/internal/googleapi"
)

// GA4 Admin property-settings writes. Each command accepts only the documented
// fields, sends a fixed snake_case mask for the supplied values, and runs
// through the existing dry-run/read-only and hosted one-use approval paths.

type AnalyticsAttributionUpdateCmd struct {
	Property    string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	Acquisition string `name:"acquisition-lookback" help:"ACQUISITION_CONVERSION_EVENT_LOOKBACK_WINDOW_7_DAYS or _30_DAYS"`
	Other       string `name:"other-lookback" help:"OTHER_CONVERSION_EVENT_LOOKBACK_WINDOW_30_DAYS, _60_DAYS or _90_DAYS"`
	AdsScope    string `name:"ads-scope" help:"ADS_WEB_CONVERSION_DATA_EXPORT_SCOPE"`
	Model       string `name:"model" help:"REPORTING_ATTRIBUTION_MODEL"`
}

func (c *AnalyticsAttributionUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	path, err := analyticsSettingsPath(c.Property, "attributionSettings")
	if err != nil {
		return err
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaAttributionSettings{Name: path}
	var mask []string
	if value := strings.TrimSpace(c.Acquisition); value != "" {
		if !analyticsAllowedValue(value, analyticsAttributionAcquisitionWindows) {
			return usagef("unsupported --acquisition-lookback %q", value)
		}
		body.AcquisitionConversionEventLookbackWindow = value
		mask = append(mask, "acquisition_conversion_event_lookback_window")
	}
	if value := strings.TrimSpace(c.Other); value != "" {
		if !analyticsAllowedValue(value, analyticsAttributionOtherWindows) {
			return usagef("unsupported --other-lookback %q", value)
		}
		body.OtherConversionEventLookbackWindow = value
		mask = append(mask, "other_conversion_event_lookback_window")
	}
	if value := strings.TrimSpace(c.AdsScope); value != "" {
		if !analyticsAllowedValue(value, analyticsAttributionAdsScopes) {
			return usagef("unsupported --ads-scope %q", value)
		}
		body.AdsWebConversionDataExportScope = value
		mask = append(mask, "ads_web_conversion_data_export_scope")
	}
	if value := strings.TrimSpace(c.Model); value != "" {
		if !analyticsAllowedValue(value, analyticsAttributionModels) {
			return usagef("unsupported --model %q", value)
		}
		body.ReportingAttributionModel = value
		mask = append(mask, "reporting_attribution_model")
	}
	if len(mask) == 0 {
		return usage("at least one attribution field is required")
	}
	updateMask := strings.Join(mask, ",")
	if guardErr := marketingDryRunExit(ctx, flags, "analytics.attribution.update", map[string]any{"name": path, "update_mask": updateMask, "resource": body}); guardErr != nil {
		return guardErr
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := svc.Properties.UpdateAttributionSettings(path, body).UpdateMask(updateMask).Context(ctx).Do()
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "attribution_settings", item)
}

type AnalyticsGoogleSignalsUpdateCmd struct {
	Property string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	State    string `name:"state" required:"" help:"GOOGLE_SIGNALS_ENABLED or GOOGLE_SIGNALS_DISABLED"`
}

func (c *AnalyticsGoogleSignalsUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	path, err := analyticsSettingsPath(c.Property, "googleSignalsSettings")
	if err != nil {
		return err
	}
	state := strings.TrimSpace(c.State)
	if state != "GOOGLE_SIGNALS_ENABLED" && state != "GOOGLE_SIGNALS_DISABLED" {
		return usagef("unsupported --state %q", state)
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaGoogleSignalsSettings{Name: path, State: state}
	if guardErr := marketingDryRunExit(ctx, flags, "analytics.googleSignals.update", map[string]any{"name": path, "update_mask": "state", "resource": body}); guardErr != nil {
		return guardErr
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := svc.Properties.UpdateGoogleSignalsSettings(path, body).UpdateMask("state").Context(ctx).Do()
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "google_signals_settings", item)
}

type AnalyticsReportingIdentityUpdateCmd struct {
	Property string `arg:"" name:"property" help:"GA4 property ID or properties/ID"`
	Identity string `name:"identity" required:"" help:"BLENDED, OBSERVED or DEVICE_BASED"`
}

func (c *AnalyticsReportingIdentityUpdateCmd) Run(ctx context.Context, flags *RootFlags) error {
	ctx = googleapi.WithoutRetries(ctx)
	path, err := analyticsSettingsPath(c.Property, "reportingIdentitySettings")
	if err != nil {
		return err
	}
	identity := strings.TrimSpace(c.Identity)
	if !analyticsAllowedValue(identity, analyticsReportingIdentities) {
		return usagef("unsupported --identity %q", identity)
	}
	body := &analyticsadminalpha.GoogleAnalyticsAdminV1alphaReportingIdentitySettings{Name: path, ReportingIdentity: identity}
	if guardErr := marketingDryRunExit(ctx, flags, "analytics.reportingIdentity.update", map[string]any{"name": path, "update_mask": "reporting_identity", "resource": body}); guardErr != nil {
		return guardErr
	}
	svc, err := analyticsAdminAlphaFor(ctx, flags)
	if err != nil {
		return err
	}
	item, err := svc.Properties.UpdateReportingIdentitySettings(path, body).UpdateMask("reporting_identity").Context(ctx).Do()
	if err != nil {
		return err
	}
	return writeAnalyticsAdminItem(ctx, "reporting_identity_settings", item)
}

func analyticsSettingsPath(raw, settings string) (string, error) {
	property, err := analyticsNumericProperty(raw)
	if err != nil {
		return "", err
	}
	return property + "/" + settings, nil
}

func analyticsAllowedValue(value string, allowed map[string]bool) bool {
	return allowed[value]
}

var (
	analyticsAttributionAcquisitionWindows = map[string]bool{
		"ACQUISITION_CONVERSION_EVENT_LOOKBACK_WINDOW_7_DAYS":  true,
		"ACQUISITION_CONVERSION_EVENT_LOOKBACK_WINDOW_30_DAYS": true,
	}
	analyticsAttributionOtherWindows = map[string]bool{
		"OTHER_CONVERSION_EVENT_LOOKBACK_WINDOW_30_DAYS": true,
		"OTHER_CONVERSION_EVENT_LOOKBACK_WINDOW_60_DAYS": true,
		"OTHER_CONVERSION_EVENT_LOOKBACK_WINDOW_90_DAYS": true,
	}
	analyticsAttributionAdsScopes = map[string]bool{
		"NOT_SELECTED_YET": true, "PAID_AND_ORGANIC_CHANNELS": true, "GOOGLE_PAID_CHANNELS": true,
	}
	analyticsAttributionModels = map[string]bool{
		"PAID_AND_ORGANIC_CHANNELS_DATA_DRIVEN": true, "PAID_AND_ORGANIC_CHANNELS_LAST_CLICK": true, "GOOGLE_PAID_CHANNELS_LAST_CLICK": true,
	}
	analyticsReportingIdentities = map[string]bool{
		"BLENDED": true, "OBSERVED": true, "DEVICE_BASED": true,
	}
)
