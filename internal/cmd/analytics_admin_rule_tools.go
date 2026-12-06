package cmd

import (
	"strings"

	"github.com/mark3labs/mcp-go/mcp"
)

// Tools for nested GA4 Admin rules. Nested conditions are inline JSON arrays
// decoded by the typed native handlers; no raw API passthrough.
func analyticsRuleWriteTools() []mcpToolSpec {
	return []mcpToolSpec{
		{
			Name: "analytics_channel-groups_create", Service: "analytics", Risk: mcpRiskWrite,
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("display_name", mcp.Required()), mcp.WithString("description"),
				mcp.WithString("grouping_rule_json", mcp.Required(), mcp.Description("Inline JSON array of grouping rules")),
			},
			Description: "Create a GA4 channel group definition. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				property, err := analyticsAdminToolProperty(req)
				if err != nil {
					return nil, err
				}
				name, err := requireMCPString(req, "display_name")
				if err != nil {
					return nil, err
				}
				args := []string{"analytics", "channel-groups", "create", "--display-name=" + name}
				args = appendOptionalFlag(args, req, "description", "description")
				args = appendOptionalFlag(args, req, "grouping_rule_json", "grouping-rule-json")
				return append(args, "--", property), nil
			},
		},
		analyticsPropertyUpdateTool("analytics_channel-groups_update", "channel-groups", "channelGroups", "channel group", []struct{ key, flag string }{
			{"display_name", "display-name"}, {"description", "description"}, {"grouping_rule_json", "grouping-rule-json"},
		}),
		analyticsStreamCreateTool("analytics_event-rules_create", "event-rules", "event create rule", []struct{ key, flag string }{
			{"destination_event", "destination-event"},
			{"event_conditions_json", "event-conditions-json"},
			{"parameter_mutations_json", "parameter-mutations-json"},
			{"source_copy_parameters", "source-copy-parameters"},
		}, map[string]bool{"destination_event": true, "event_conditions_json": true}),
		analyticsStreamUpdateTool("analytics_event-rules_update", "event-rules", "event create rule", []struct{ key, flag string }{
			{"destination_event", "destination-event"},
			{"event_conditions_json", "event-conditions-json"},
			{"parameter_mutations_json", "parameter-mutations-json"},
			{"source_copy_parameters", "source-copy-parameters"},
		}),
		analyticsStreamCreateTool("analytics_event-edit-rules_create", "event-edit-rules", "event edit rule", []struct{ key, flag string }{
			{"display_name", "display-name"},
			{"event_conditions_json", "event-conditions-json"},
			{"parameter_mutations_json", "parameter-mutations-json"},
		}, map[string]bool{"display_name": true, "event_conditions_json": true, "parameter_mutations_json": true}),
		analyticsStreamUpdateTool("analytics_event-edit-rules_update", "event-edit-rules", "event edit rule", []struct{ key, flag string }{
			{"display_name", "display-name"},
			{"event_conditions_json", "event-conditions-json"},
			{"parameter_mutations_json", "parameter-mutations-json"},
		}),
		{
			Name: "analytics_event-edit-rules_reorder", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Reorder all GA4 event edit rules for one data stream. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("resource_id", mcp.Required(), mcp.Description("Data stream ID")),
				mcp.WithString("rule_ids", mcp.Required(), mcp.Description("Comma-separated rule IDs in processing order")),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				stream, err := analyticsDataStreamTarget(req)
				if err != nil {
					return nil, err
				}
				ids, err := requireMCPString(req, "rule_ids")
				if err != nil {
					return nil, err
				}
				return []string{"analytics", "event-edit-rules", "reorder", "--rule-ids=" + ids, "--", stream}, nil
			},
		},
		{
			Name: "analytics_measurement-protocol-secrets_create", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Create a GA4 Measurement Protocol secret. The response returns only metadata and a presence marker, never the secret value. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("resource_id", mcp.Required(), mcp.Description("Data stream ID")),
				mcp.WithString("display_name", mcp.Required()),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				stream, err := analyticsDataStreamTarget(req)
				if err != nil {
					return nil, err
				}
				name, err := requireMCPString(req, "display_name")
				if err != nil {
					return nil, err
				}
				return []string{"analytics", "measurement-protocol-secrets", "create", "--display-name=" + name, "--", stream}, nil
			},
		},
		analyticsStreamItemUpdateTool("analytics_measurement-protocol-secrets_update", "measurement-protocol-secrets", "measurement protocol secret", "measurementProtocolSecrets", []struct{ key, flag string }{
			{"display_name", "display-name"},
		}),
		{
			Name: "analytics_subproperty-filters_create", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Create a GA4 subproperty event filter. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("apply_to_property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("filter_clauses_json", mcp.Required(), mcp.Description("Inline JSON array of filter clauses")),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				property, err := analyticsAdminToolProperty(req)
				if err != nil {
					return nil, err
				}
				applyTo, err := requireMCPString(req, "apply_to_property")
				if err != nil {
					return nil, err
				}
				clauses, err := requireMCPString(req, "filter_clauses_json")
				if err != nil {
					return nil, err
				}
				return []string{"analytics", "subproperty-filters", "create", "--apply-to-property=" + applyTo, "--filter-clauses-json=" + clauses, "--", property}, nil
			},
		},
		analyticsPropertyUpdateTool("analytics_subproperty-filters_update", "subproperty-filters", "subpropertyEventFilters", "subproperty filter", []struct{ key, flag string }{
			{"apply_to_property", "apply-to-property"}, {"filter_clauses_json", "filter-clauses-json"},
		}),
		{
			Name: "analytics_annotations_create", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Create a GA4 reporting data annotation. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("title", mcp.Required()), mcp.WithString("description"),
				mcp.WithString("color", mcp.Required(), mcp.Enum("PURPLE", "BROWN", "BLUE", "GREEN", "RED", "CYAN"), mcp.Description("Annotation color enum")), mcp.WithString("date", mcp.Description("YYYY-MM-DD")),
				mcp.WithString("date_range_json"),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				property, err := analyticsAdminToolProperty(req)
				if err != nil {
					return nil, err
				}
				title, err := requireMCPString(req, "title")
				if err != nil {
					return nil, err
				}
				args := []string{"analytics", "annotations", "create", "--title=" + title}
				args = appendOptionalFlag(args, req, "description", "description")
				args = appendOptionalFlag(args, req, "color", "color")
				args = appendOptionalFlag(args, req, "date", "date")
				args = appendOptionalFlag(args, req, "date_range_json", "date-range-json")
				return append(args, "--", property), nil
			},
		},
		analyticsPropertyUpdateTool("analytics_annotations_update", "annotations", "reportingDataAnnotations", "annotation", []struct{ key, flag string }{
			{"title", "title"}, {"description", "description"}, {"color", "annotation-color"}, {"date", "date"}, {"date_range_json", "date-range-json"},
		}),
		{
			Name: "analytics_skadnetwork-schema_create", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Create the GA4 SKAdNetwork conversion value schema for one data stream. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("resource_id", mcp.Required(), mcp.Description("Data stream ID")),
				mcp.WithString("postback_windows_json", mcp.Required(), mcp.Description("Inline JSON postback windows object")),
				mcp.WithString("apply_conversion_values"),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				stream, err := analyticsDataStreamTarget(req)
				if err != nil {
					return nil, err
				}
				windows, err := requireMCPString(req, "postback_windows_json")
				if err != nil {
					return nil, err
				}
				args := []string{"analytics", "skadnetwork-schema", "create", "--postback-windows-json=" + windows}
				if value := strings.TrimSpace(req.GetString("apply_conversion_values", "")); value != "" {
					args = append(args, "--apply-conversion-values="+value)
				}
				return append(args, "--", stream), nil
			},
		},
		{
			Name: "analytics_skadnetwork-schema_update", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Update the GA4 SKAdNetwork conversion value schema for one data stream. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("resource_id", mcp.Required(), mcp.Description("Data stream ID")),
				mcp.WithString("schema_id", mcp.Required()),
				mcp.WithString("postback_windows_json"), mcp.WithString("apply_conversion_values"),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				stream, err := analyticsDataStreamTarget(req)
				if err != nil {
					return nil, err
				}
				schema, err := requireMCPString(req, "schema_id")
				if err != nil {
					return nil, err
				}
				args := []string{"analytics", "skadnetwork-schema", "update"}
				args = appendOptionalFlag(args, req, "postback_windows_json", "postback-windows-json")
				args = appendOptionalFlag(args, req, "apply_conversion_values", "apply-conversion-values")
				if len(args) == 4 {
					return nil, usage("at least one schema field is required")
				}
				return append(args, "--", stream+"/sKAdNetworkConversionValueSchema/"+schema), nil
			},
		},
	}
}

func appendOptionalFlag(args []string, req mcp.CallToolRequest, key, flag string) []string {
	if value := strings.TrimSpace(req.GetString(key, "")); value != "" {
		args = append(args, "--"+flag+"="+value)
	}
	return args
}

func analyticsPropertyUpdateTool(name, command, collection, label string, fields []struct{ key, flag string }) mcpToolSpec {
	options := make([]mcp.ToolOption, 0, 2+len(fields))
	options = append(options, mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")), mcp.WithString("resource_id", mcp.Required()))
	for _, field := range fields {
		options = append(options, mcp.WithString(field.key))
	}
	return mcpToolSpec{
		Name: name, Service: "analytics", Risk: mcpRiskWrite,
		Description: "Update one GA4 " + label + ". Only supplied fields change. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
		Options:     options,
		BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
			target, err := analyticsDataAlphaToolTarget(req, collection)
			if err != nil {
				return nil, err
			}
			args := []string{"analytics", command, "update"}
			for _, field := range fields {
				args = appendOptionalFlag(args, req, field.key, field.flag)
			}
			if len(args) == 3 {
				return nil, usage("at least one " + label + " field is required")
			}
			return append(args, "--", target), nil
		},
	}
}

func analyticsStreamCreateTool(name, command, label string, fields []struct{ key, flag string }, required map[string]bool) mcpToolSpec {
	options := make([]mcp.ToolOption, 0, 2+len(fields))
	options = append(options, mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")), mcp.WithString("resource_id", mcp.Required(), mcp.Description("Data stream ID")))
	for _, field := range fields {
		if required[field.key] {
			options = append(options, mcp.WithString(field.key, mcp.Required()))
		} else {
			options = append(options, mcp.WithString(field.key))
		}
	}
	return mcpToolSpec{
		Name: name, Service: "analytics", Risk: mcpRiskWrite,
		Description: "Create a GA4 " + label + " for one data stream. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
		Options:     options,
		BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
			stream, err := analyticsDataStreamTarget(req)
			if err != nil {
				return nil, err
			}
			args := []string{"analytics", command, "create"}
			for _, field := range fields {
				value := strings.TrimSpace(req.GetString(field.key, ""))
				if value == "" {
					if required[field.key] {
						return nil, usage("--" + field.flag + " is required")
					}
					continue
				}
				args = append(args, "--"+field.flag+"="+value)
			}
			return append(args, "--", stream), nil
		},
	}
}

func analyticsStreamUpdateTool(name, command, label string, fields []struct{ key, flag string }) mcpToolSpec {
	options := make([]mcp.ToolOption, 0, 3+len(fields))
	options = append(options, mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")), mcp.WithString("resource_id", mcp.Required(), mcp.Description("Data stream ID")), mcp.WithString("rule_id", mcp.Required(), mcp.Description("Numeric rule ID")))
	for _, field := range fields {
		options = append(options, mcp.WithString(field.key))
	}
	return mcpToolSpec{
		Name: name, Service: "analytics", Risk: mcpRiskWrite,
		Description: "Update one GA4 " + label + ". Only supplied fields change. Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
		Options:     options,
		BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
			stream, err := analyticsDataStreamTarget(req)
			if err != nil {
				return nil, err
			}
			rule, err := requireMCPString(req, "rule_id")
			if err != nil {
				return nil, err
			}
			args := []string{"analytics", command, "update"}
			for _, field := range fields {
				args = appendOptionalFlag(args, req, field.key, field.flag)
			}
			if len(args) == 3 {
				return nil, usage("at least one " + label + " field is required")
			}
			return append(args, "--", stream, rule), nil
		},
	}
}

func analyticsStreamItemUpdateTool(name, command, label, collection string, fields []struct{ key, flag string }) mcpToolSpec {
	options := make([]mcp.ToolOption, 0, 3+len(fields))
	options = append(options, mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")), mcp.WithString("resource_id", mcp.Required(), mcp.Description("Data stream ID")), mcp.WithString("item_id", mcp.Required(), mcp.Description("Child resource ID")))
	for _, field := range fields {
		options = append(options, mcp.WithString(field.key))
	}
	return mcpToolSpec{
		Name: name, Service: "analytics", Risk: mcpRiskWrite,
		Description: "Update one GA4 " + label + ". Requires analytics.edit, an exact property write grant and one-use exact-argument approval.",
		Options:     options,
		BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
			stream, err := analyticsDataStreamTarget(req)
			if err != nil {
				return nil, err
			}
			item, err := requireMCPString(req, "item_id")
			if err != nil {
				return nil, err
			}
			args := []string{"analytics", command, "update"}
			for _, field := range fields {
				args = appendOptionalFlag(args, req, field.key, field.flag)
			}
			if len(args) == 3 {
				return nil, usage("at least one " + label + " field is required")
			}
			return append(args, "--", stream+"/"+collection+"/"+item), nil
		},
	}
}
