package cmd

import (
	"sort"
	"strconv"
	"strings"

	"github.com/mark3labs/mcp-go/mcp"
)

// One tool per reviewed read method. The table is shared with the native CLI
// so a method cannot appear in the catalogue without a CLI path and runner
// binding.
func analyticsAlphaReadTools() []mcpToolSpec {
	commands := make([]string, 0, len(analyticsAlphaReadSpecs))
	for command := range analyticsAlphaReadSpecs {
		commands = append(commands, command)
	}
	sort.Strings(commands)

	tools := make([]mcpToolSpec, 0, len(commands)*2)
	for _, command := range commands {
		spec := analyticsAlphaReadSpecs[command]
		if spec.List != nil {
			tools = append(tools, analyticsAlphaListToolForSpec(spec))
		}
		if spec.Get == nil {
			continue
		}
		switch {
		case spec.Settings:
			tools = append(tools, analyticsAlphaSettingsTool(spec))
		case spec.Parent == analyticsAlphaStream:
			tools = append(tools, analyticsAlphaStreamGetTool(spec))
		default:
			tools = append(tools, analyticsAlphaPropertyGetTool(spec))
		}
	}
	return tools
}

func analyticsAlphaToolName(spec analyticsAlphaReadSpec, operation string) string {
	return "analytics_" + strings.ReplaceAll(spec.Command, " ", "_") + "_" + operation
}

func analyticsAlphaListToolForSpec(spec analyticsAlphaReadSpec) mcpToolSpec {
	command := spec.Command
	parent := analyticsAdminToolProperty
	if spec.Parent == analyticsAlphaStream {
		parent = analyticsAdminToolStream
	}
	return analyticsAdminListTool(analyticsAlphaToolName(spec, "list"), spec.Description, command, analyticsAlphaExtraOptions(spec), parent)
}

func analyticsAlphaPropertyGetTool(spec analyticsAlphaReadSpec) mcpToolSpec {
	command := spec.Command
	return analyticsAdminGetTool(analyticsAlphaToolName(spec, "get"), spec.Description, command, nil, analyticsAdminToolProperty, spec.IDPattern, func(command, parentPath, id string) []string {
		return []string{"analytics", command, "get", "--", parentPath + "/" + spec.API + "/" + id}
	})
}

func analyticsAlphaStreamGetTool(spec analyticsAlphaReadSpec) mcpToolSpec {
	command := spec.Command
	return analyticsAdminGetTool(analyticsAlphaToolName(spec, "get"), spec.Description, command, analyticsAlphaExtraOptions(spec), analyticsAdminToolStream, spec.IDPattern, func(command, stream, id string) []string {
		return []string{"analytics", command, "get", "--", stream, id}
	})
}

func analyticsAlphaSettingsTool(spec analyticsAlphaReadSpec) mcpToolSpec {
	command := spec.Command
	options := []mcp.ToolOption{}
	argument := "property"
	description := "Canonical properties/<numeric id>"
	fields := strings.Fields(command)
	args := append([]string{"analytics"}, fields...)
	args = append(args, "get", "--")
	switch spec.Parent {
	case analyticsAlphaAccount:
		argument = "account"
		description = "Canonical accounts/<numeric id>"
	case analyticsAlphaStream:
		argument = "data_stream"
		description = "Canonical properties/<granted property>/dataStreams/<id>"
		options = append(options, mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")))
	}
	options = append(options, mcp.WithString(argument, mcp.Required(), mcp.Description(description)))
	return mcpToolSpec{
		Name: analyticsAlphaToolName(spec, "get"), Service: "analytics", Risk: mcpRiskRead,
		Description: "Run native GA4 Admin " + spec.Description + " within one explicitly authorized resource. Requires analytics.readonly or analytics.edit and an exact tool/resource grant; no arbitrary Admin path, filter or account-wide access.",
		Options:     options,
		BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
			value, err := requireMCPString(req, argument)
			if err != nil {
				return nil, err
			}
			var canonical string
			switch spec.Parent {
			case analyticsAlphaAccount:
				account, err := analyticsAlphaAccountParent(value)
				if err != nil {
					return nil, usage("account must be accounts/<numeric id>")
				}
				canonical = account
			case analyticsAlphaStream:
				stream, err := analyticsAdminToolStream(req)
				if err != nil {
					return nil, err
				}
				canonical = stream
			default:
				property, err := analyticsAdminToolProperty(req)
				if err != nil {
					return nil, err
				}
				canonical = property
			}
			return append(args, canonical), nil
		},
	}
}

func analyticsAlphaExtraOptions(spec analyticsAlphaReadSpec) []mcp.ToolOption {
	if spec.Parent != analyticsAlphaStream {
		return nil
	}
	return []mcp.ToolOption{mcp.WithString("data_stream", mcp.Required(), mcp.Description("Canonical properties/<granted property>/dataStreams/<id>"))}
}

func analyticsAudienceExportTools() []mcpToolSpec {
	return []mcpToolSpec{
		{
			Name: "analytics_audience-exports_list", Service: "analytics", Risk: mcpRiskRead,
			Description: "List GA4 audience exports for one explicitly enabled property. Requires analytics.readonly or the full analytics scope and an exact tool/property grant; no account-wide access.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithInteger("max", mcp.DefaultNumber(50), mcp.Min(1), mcp.Max(200)),
				mcp.WithString("page"),
				mcp.WithBoolean("all"),
				mcp.WithBoolean("fail_empty"),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				property, err := analyticsAdminToolProperty(req)
				if err != nil {
					return nil, err
				}
				return analyticsAdminToolListArgs(req, "audience-exports", property), nil
			},
		},
		{
			Name: "analytics_audience-exports_create", Service: "analytics", Risk: mcpRiskWrite,
			Description: "Create a GA4 audience export snapshot for one audience on one explicitly enabled property. Starts a long-running user-level export and consumes Data API quota; no data is deleted. Requires an exact property write grant and one-use exact-argument approval, and honours --read-only/--dry-run.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("audience", mcp.Required(), mcp.Description("Canonical properties/<same property>/audiences/<id>")),
				mcp.WithString("dimensions", mcp.Required(), mcp.Description("Comma-separated audience dimension names, e.g. deviceId,userId")),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				property, err := analyticsAdminToolProperty(req)
				if err != nil {
					return nil, err
				}
				audience, err := requireMCPString(req, "audience")
				if err != nil {
					return nil, err
				}
				canonical, err := analyticsAudiencePath(audience)
				if err != nil || !strings.HasPrefix(canonical, property+"/") {
					return nil, usage("audience must belong to the selected property")
				}
				dimensions, err := requireMCPString(req, "dimensions")
				if err != nil {
					return nil, err
				}
				if _, err := analyticsAudienceExportDimensions(dimensions); err != nil {
					return nil, err
				}
				return []string{"analytics", "audience-exports", "create", property, "--audience=" + canonical, "--dimensions=" + dimensions}, nil
			},
		},
		{
			Name: "analytics_audience-exports_get", Service: "analytics", Risk: mcpRiskRead,
			Description: "Read one GA4 audience export. Requires analytics.readonly or the full analytics scope and an exact tool/property grant; the export must belong to the selected property.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("audience_export", mcp.Required(), mcp.Description("Canonical properties/<same property>/audienceExports/<id>")),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				property, err := analyticsAdminToolProperty(req)
				if err != nil {
					return nil, err
				}
				name, err := analyticsAudienceExportForProperty(req, property)
				if err != nil {
					return nil, err
				}
				return []string{"analytics", "audience-exports", "get", "--", name}, nil
			},
		},
		{
			Name: "analytics_audience-exports_query", Service: "analytics", Risk: mcpRiskRead,
			Description: "Query rows from a completed GA4 audience export. Returns pseudonymous user identifiers, so the tool is exposure-sensitive and stays off until the owner grants the explicit destructive/exposure permission; it does not delete data. Requires analytics.readonly or the full analytics scope and an exact tool/property grant.",
			Options: []mcp.ToolOption{
				mcp.WithString("property", mcp.Required(), mcp.Description("Canonical properties/<numeric id>")),
				mcp.WithString("audience_export", mcp.Required(), mcp.Description("Canonical properties/<same property>/audienceExports/<id>")),
				mcp.WithInteger("limit", mcp.DefaultNumber(100), mcp.Min(1), mcp.Max(1000)),
				mcp.WithInteger("offset", mcp.DefaultNumber(0), mcp.Min(0)),
				mcp.WithBoolean("fail_empty"),
			},
			BuildArgs: func(req mcp.CallToolRequest) ([]string, error) {
				property, err := analyticsAdminToolProperty(req)
				if err != nil {
					return nil, err
				}
				name, err := analyticsAudienceExportForProperty(req, property)
				if err != nil {
					return nil, err
				}
				args := []string{
					"analytics", "audience-exports", "query", "--user-level",
					"--limit=" + strconv.Itoa(clampMCPInt(req.GetInt("limit", 100), 1, 1000)),
					"--offset=" + strconv.Itoa(clampMCPInt(req.GetInt("offset", 0), 0, 1000000000)),
				}
				if req.GetBool("fail_empty", false) {
					args = append(args, "--fail-empty")
				}
				return append(args, "--", name), nil
			},
		},
	}
}

func analyticsAudienceExportForProperty(req mcp.CallToolRequest, property string) (string, error) {
	raw, err := requireMCPString(req, "audience_export")
	if err != nil {
		return "", err
	}
	name, err := analyticsAudienceExportPath(raw)
	if err != nil || !strings.HasPrefix(name, property+"/") {
		return "", usage("audience_export must belong to the selected property")
	}
	return name, nil
}
