package runner

import (
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/openclaw/gogcli/internal/bigqueryreport"
)

const (
	bigQueryReportTool = "bigquery_saved_report"
	// bigQueryReportMaxResponseBytes holds one bounded report page: 1000 rows
	// of the fixed 14-column shape plus schema and job metadata stay under it.
	bigQueryReportMaxResponseBytes = 1 << 20
)

var bigQueryJobID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

// nativeBigQueryReportBindings exposes fixed saved reports only. The caller
// selects a report key and typed date parameters; the SQL and the parameter
// list are recomputed here from the same template package the CLI uses, so a
// request cannot carry caller SQL, a second project or a wider billing cap.
func nativeBigQueryReportBindings() []NativeToolBinding {
	return []NativeToolBinding{{
		Name: bigQueryReportTool, Service: "bigquery",
		ResourceType: "project", ResourceArgument: "project",
		hosts: []string{"bigquery.googleapis.com"}, scopes: []string{"bigquery"},
		methods: []string{http.MethodPost, http.MethodGet}, paths: exactPaths("", ""),
		argumentPaths: func(args map[string]any) ([]string, error) {
			project, _ := args["project"].(string)
			if !bigqueryreport.ValidProject(project) {
				return nil, invalidf("invalid or platform-owned BigQuery project")
			}

			report, _ := args["report"].(string)
			startDate, _ := args["start_date"].(string)

			endDate, _ := args["end_date"].(string)
			if _, _, err := bigqueryreport.Build(report, project, startDate, endDate); err != nil {
				return nil, invalidf("invalid saved report request")
			}

			return []string{bigQueryQueriesPath(project)}, nil
		},
	}}
}

// admitBigQueryReportPath admits the query submission and the bounded result
// polling call for the granted project only. Job ids stay opaque and are never
// taken from tool arguments.
func admitBigQueryReportPath(invocation *ToolInvocation, request *http.Request) (bool, bool) {
	if invocation == nil || invocation.Name != bigQueryReportTool || request == nil || request.URL == nil {
		return false, false
	}

	project, _ := invocation.Arguments["project"].(string)
	if !bigqueryreport.ValidProject(project) {
		return true, false
	}

	base := bigQueryQueriesPath(project)

	switch request.Method {
	case http.MethodPost:
		return true, request.URL.Path == base
	case http.MethodGet:
		jobID := strings.TrimPrefix(request.URL.Path, base+"/")
		if jobID == request.URL.Path || !bigQueryJobID.MatchString(jobID) {
			return true, false
		}

		return true, true
	default:
		return true, false
	}
}

// admitBigQuerySavedReport pins the wire body to the fixed template: exact SQL,
// exact typed parameters, no caller dataset/table/session, and a billing cap no
// higher than the server maximum. The dry-run and execution calls differ only in
// the dryRun flag.
func admitBigQuerySavedReport(invocation *ToolInvocation, request *http.Request) error {
	if request.Method == http.MethodGet {
		return nil
	}

	body, err := readRequestJSONBody(request)
	if err != nil {
		return err
	}

	project, _ := invocation.Arguments["project"].(string)
	report, _ := invocation.Arguments["report"].(string)
	startDate, _ := invocation.Arguments["start_date"].(string)
	endDate, _ := invocation.Arguments["end_date"].(string)

	sql, parameters, err := bigqueryreport.Build(report, project, startDate, endDate)
	if err != nil {
		return invalidf("invalid saved report request")
	}

	if body["query"] != sql {
		return invalidf("report SQL does not match the fixed template")
	}

	if legacy, ok := body["useLegacySql"].(bool); !ok || legacy {
		return invalidf("saved reports require standard SQL")
	}

	capBytes, ok := bigQueryReportByteCap(body["maximumBytesBilled"])
	if !ok || capBytes <= 0 || capBytes > bigqueryreport.MaxBytesBilled {
		return invalidf("saved report billing cap is not permitted")
	}

	if dryRun, present := body["dryRun"]; present {
		if _, ok := dryRun.(bool); !ok {
			return invalidf("invalid dry-run flag")
		}
	}

	if err := admitBigQueryReportParameters(body["queryParameters"], parameters); err != nil {
		return err
	}

	for key := range body {
		switch key {
		case "query", "useLegacySql", "maximumBytesBilled", "queryParameters", "dryRun", "requestId", "formatOptions":
		default:
			return invalidf("unexpected saved report body field")
		}
	}

	return nil
}

// bigQueryReportByteCap accepts the int64 wire forms the Go client uses
// (string) and the raw form used by other callers (number).
func bigQueryReportByteCap(raw any) (int64, bool) {
	switch value := raw.(type) {
	case float64:
		if value != float64(int64(value)) {
			return 0, false
		}

		return int64(value), true
	case string:
		parsed, err := strconv.ParseInt(value, 10, 64)
		return parsed, err == nil
	default:
		return 0, false
	}
}

func admitBigQueryReportParameters(raw any, expected []bigqueryreport.Parameter) error {
	values, ok := raw.([]any)
	if !ok || len(values) != len(expected) {
		return invalidf("saved report parameters do not match the template")
	}

	for index, want := range expected {
		parameter, ok := values[index].(map[string]any)
		if !ok || len(parameter) != 3 || parameter["name"] != want.Name {
			return invalidf("saved report parameters do not match the template")
		}

		parameterType, ok := parameter["parameterType"].(map[string]any)
		if !ok || len(parameterType) != 1 || parameterType["type"] != want.Type {
			return invalidf("saved report parameters do not match the template")
		}

		parameterValue, ok := parameter["parameterValue"].(map[string]any)
		if !ok || len(parameterValue) != 1 || parameterValue["value"] != want.Value {
			return invalidf("saved report parameters do not match the template")
		}
	}

	return nil
}

func bigQueryQueriesPath(project string) string {
	return "/bigquery/v2/projects/" + project + "/queries"
}
