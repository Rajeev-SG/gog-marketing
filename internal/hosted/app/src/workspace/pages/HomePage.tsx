import { useEffect, useState } from "react";
import { Link } from "react-aria-components";
import { Button, Icon, LinkButton } from "../../ui/index.js";
import { consentServiceIds } from "../../consent.js";
import { HOSTED_SERVICES } from "../../scopes.js";
import { mcpUrl } from "../mcp-url.js";
import { AttentionList } from "./SettingsPage.js";
import { useWorkspace } from "../state.js";
import { navigate } from "../router.js";
import { ServiceMark } from "../ServiceMark.js";
import { LoadingPanel, LoadError } from "../states.js";
import {
  connectOutcome,
  enabledCount,
  plural,
  requestConnection,
  serviceKey,
  serviceOverview,
  setupStep,
  unsharedServices,
  workspaceSummary,
} from "../model.js";

interface Completion {
  connectionId: string | null;
}

export function HomePage() {
  const ws = useWorkspace();
  const [completion, setCompletion] = useState<Completion | null>(null);
  const [copied, setCopied] = useState(false);
  // The upgrade offer is shown once per account; dismissing it is a local
  // preference and never changes access.
  const [dismissed, setDismissed] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem("gog:upgrade-dismissed") ?? "[]"));
    } catch {
      return new Set();
    }
  });
  const [outcome] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return { code: params.get("google"), connection: params.get("connection") };
  });

  // Google OAuth returns to /?google=<outcome>&connection=<id> (#50 completion state).
  useEffect(() => {
    if (!outcome.code || ws.loadState !== "ready") return;
    const [text, tone] = connectOutcome(outcome.code);
    if (outcome.code === "connected") {
      const connection =
        ws.connections.find((item) => item.id === outcome.connection) ??
        ws.connections[ws.connections.length - 1];
      setCompletion({ connectionId: connection?.id ?? null });
    }
    ws.setNotice({ tone: tone === "error" ? "error" : tone === "info" ? "success" : "info", text });
    window.history.replaceState(null, "", "/");
    // Runs once, when the first load finishes after returning from Google.
  }, [ws.loadState]);

  const summary = workspaceSummary(ws.connections);
  const completed = completion
    ? ws.connections.find((item) => item.id === completion.connectionId)
    : undefined;
  const completedMode = completed?.accessMode ?? "custom";
  const completedTools = completed
    ? (ws.toolCatalogs.get(completed.id) ?? []).filter((tool) => tool.enabled).length
    : 0;
  const completedReady = Boolean(
    completed &&
    completed.status === "active" &&
    (completedMode === "custom" ? enabledCount(completed) > 0 : completedTools > 0),
  );
  const missing = completed ? unsharedServices(completed, consentServiceIds()) : [];
  const upgrade = ws.connections.find(
    (item) => item.accessMode === "custom" && item.status === "active" && !dismissed.has(item.id),
  );
  const dismissUpgrade = (id: string) => {
    const next = new Set(dismissed).add(id);
    setDismissed(next);
    try {
      localStorage.setItem("gog:upgrade-dismissed", JSON.stringify([...next]));
    } catch {
      // A blocked storage API must not block the product.
    }
  };
  const shareMissing = async () => {
    if (!completed) return;
    try {
      let init;
      if (completedMode === "custom") {
        // Ask only for the missing services and keep the existing ones. Writes
        // are re-requested only where the account already had them, so an
        // earlier write opt-out is preserved.
        const shared = (completed.services ?? [])
          .map(serviceKey)
          .filter((key): key is string => Boolean(key));
        const granted = new Set(completed.grantedScopes ?? []);
        const services = [...new Set([...shared, ...missing])];
        const writeServices = shared.filter((key) =>
          HOSTED_SERVICES[key]!.writeScopes.every((scope) => granted.has(scope)),
        );
        init = { connectionId: completed.id, mode: "custom" as const, services, writeServices };
      } else {
        init = { connectionId: completed.id, mode: completedMode };
      }
      const url = await requestConnection(init);
      window.location.assign(url);
    } catch (error) {
      ws.setNotice({
        tone: "error",
        text: error instanceof Error ? error.message : "Could not start Google connection.",
      });
    }
  };
  // While setup is incomplete the guide shows the next step, so the attention
  // list keeps only what the guide doesn't already say.
  const setupIds = /^(connect$|data:|tools:)/;
  const rows = serviceOverview(ws.connections);
  const step = setupStep(
    ws.selected,
    ws.toolState === "ready" && [...ws.toolChoices.values()].some((choice) => choice.enabled),
  );
  const attention = step.complete
    ? ws.attention
    : ws.attention.filter((item) => !setupIds.test(item.id));

  return (
    <>
      {completion && completed && (
        <section className="panel completion" aria-labelledby="completion-heading">
          <ol className="completion-progress" aria-label="Connection progress">
            <li className="progress-step done">Connect Google</li>
            <li className={"progress-step" + (completedReady ? " done" : "")}>
              {completedMode === "custom" ? "Choose data" : "Google consent"}
            </li>
            <li className={"progress-step" + (completedReady ? " done" : "")}>Ready</li>
          </ol>
          <div className="completion-body">
            <h2 id="completion-heading">
              {completedReady
                ? `${completedTools || enabledCount(completed)} ${plural(completedTools || enabledCount(completed), "tool", "tools")} ready for your AI apps`
                : "Google connected"}
            </h2>
            <p>
              {completedReady
                ? `${completed.email || "This account"} is connected. Every service it shared is available, including new assets. Google still decides which files and resources it can reach; Drive files must be picked or app-created.`
                : "No tools are available to connected AI apps until you choose data."}
            </p>
            {missing.length > 0 && (
              <p className="completion-partial">
                {missing.map((service) => HOSTED_SERVICES[service]?.label ?? service).join(", ")}{" "}
                {plural(missing.length, "wasn’t", "weren’t")} shared on Google’s screen.{" "}
                <Button onPress={() => void shareMissing()}>Share it</Button>
              </p>
            )}
            {completedReady && (
              <>
                <div className="ai-panel">
                  <code id="mcp-url">{mcpUrl() || "Workspace address not configured"}</code>
                  <Button
                    onPress={async () => {
                      const url = mcpUrl();
                      if (!url) return;
                      await navigator.clipboard.writeText(url);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1800);
                    }}
                  >
                    <Icon name={copied ? "check" : "copy"} />
                    {copied ? "Copied" : "Copy MCP link"}
                  </Button>
                </div>
                <ul className="app-steps" aria-label="Add the link to your AI app">
                  <li>
                    <strong>Claude</strong> Settings › Connectors › Add custom connector
                  </li>
                  <li>
                    <strong>ChatGPT</strong> Settings › Apps &amp; Connectors › Create
                  </li>
                  <li>
                    <strong>Codex</strong> codex mcp add gog-marketing --url &lt;link&gt;
                  </li>
                </ul>
                <LinkButton href="/settings/connect-ai">More setup detail</LinkButton>
              </>
            )}
            <Button
              variant="primary"
              onPress={async () => {
                if (!completedReady) {
                  if (completedMode === "custom") navigate("/settings/data");
                  else navigate("/settings/accounts");
                }
                setCompletion(null);
              }}
            >
              {completedReady
                ? "Done"
                : completedMode === "custom"
                  ? "Choose data"
                  : "Review account"}
            </Button>
          </div>
        </section>
      )}

      <header className="page-header">
        <div>
          <h1>Your Google marketing data</h1>
          <p>Secure access and permissions for AI agents and tools.</p>
        </div>
        <div className="page-actions">
          <LinkButton variant="primary" href="/chat">
            Open chat
          </LinkButton>
        </div>
      </header>

      {ws.loadState === "loading" && <LoadingPanel />}
      {ws.loadState === "error" && <LoadError onRetry={ws.reload} />}
      {ws.loadState === "ready" && (
        <>
          {upgrade && (
            <section className="panel attention-panel" aria-labelledby="upgrade-heading">
              <div className="panel-head">
                <div>
                  <h2 id="upgrade-heading">
                    Make everything this account shares available to your AI apps?
                  </h2>
                  <p>
                    {upgrade.email || "This account"} keeps its current choices until you choose.
                  </p>
                </div>
              </div>
              <div className="card-actions">
                <Button
                  variant="primary"
                  onPress={() => {
                    dismissUpgrade(upgrade.id);
                    void ws.setAccessMode(upgrade, "all");
                  }}
                >
                  Use everything
                </Button>
                <Button onPress={() => dismissUpgrade(upgrade.id)}>Keep my choices</Button>
              </div>
            </section>
          )}

          {attention.length > 0 && (
            <section className="panel attention-panel" aria-labelledby="home-attention-heading">
              <div className="panel-head">
                <div>
                  <h2 id="home-attention-heading">
                    {attention.length} {plural(attention.length, "thing needs", "things need")} your
                    attention
                  </h2>
                </div>
                {attention.length > 3 && (
                  <Link className="panel-link" href="/settings">
                    See all in Settings →
                  </Link>
                )}
              </div>
              <AttentionList items={attention} limit={3} />
            </section>
          )}

          <section className="metric-strip" aria-label="Workspace summary">
            <Metric icon="users" value={String(summary.accounts)} label={summary.accountsLabel} />
            <Metric
              icon="shield"
              value={String(summary.enabledAssets)}
              label={`of ${summary.totalAssets} assets enabled`}
            />
            <Metric icon="plug" value={String(summary.services)} label={summary.servicesLabel} />
            {ws.attention.length ? (
              <Metric
                icon="alert"
                value={`${ws.attention.length} to review`}
                label="See Settings for details"
              />
            ) : (
              <Metric icon="check" value={summary.health} label={summary.healthDetail} />
            )}
          </section>

          {!step.complete && (
            <section className="setup-guide" aria-labelledby="setup-heading">
              <div className="setup-copy">
                <h2 id="setup-heading">Finish setting up</h2>
                <p>{step.copy}</p>
              </div>
              <ol aria-label="Workspace setup">
                <li className={step.done.account ? "is-complete" : ""}>Connect an account</li>
                <li className={step.done.data ? "is-complete" : ""}>Choose data</li>
                <li className={step.done.tools ? "is-complete" : ""}>Enable tools</li>
              </ol>
              <LinkButton variant="primary" href={step.action.href}>
                {step.action.label}
              </LinkButton>
            </section>
          )}

          <section className="panel" aria-labelledby="services-heading">
            <div className="panel-head">
              <div>
                <h2 id="services-heading">Google services</h2>
                <p>Connection status and enabled assets</p>
              </div>
              <Link className="panel-link" href="/settings/data">
                Manage data access →
              </Link>
            </div>
            {rows.length === 0 ? (
              <div className="empty">
                <h2>No Google services connected yet</h2>
                <p>Connect an account to see its approved services here.</p>
                <LinkButton variant="primary" href="/settings/accounts#connect">
                  Connect Google account
                </LinkButton>
              </div>
            ) : (
              <ul className="service-table" aria-label="Google services">
                {rows.map((row) => (
                  <li key={row.service}>
                    <Link
                      className="service-row"
                      href={`/settings/data?service=${encodeURIComponent(row.service)}${row.ownerId ? "&account=" + encodeURIComponent(row.ownerId) : ""}`}
                    >
                      <span className="service-identity">
                        <ServiceMark service={row.service} />
                        <span>
                          <strong>{row.label}</strong>
                          <small>{row.category}</small>
                        </span>
                      </span>
                      <span className="service-cell">
                        {row.total ? (
                          <>
                            <strong>
                              {row.enabled} of {row.total}
                            </strong>
                            <small>assets enabled</small>
                          </>
                        ) : (
                          <>
                            <strong>—</strong>
                            <small>no assets found</small>
                          </>
                        )}
                      </span>
                      <span className="service-cell">
                        {row.accounts} {plural(row.accounts, "account", "accounts")}
                      </span>
                      <span className="service-cell status-cell">
                        {row.status === "attention" && (
                          <span className="status needs_attention">Needs attention</span>
                        )}
                        {row.status === "delayed" && (
                          <span className="status unavailable">Check delayed</span>
                        )}
                        {row.status === "empty" && (
                          <span className="service-quiet">Nothing to choose yet</span>
                        )}
                      </span>
                      <span className="row-chevron" aria-hidden="true">
                        ›
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </>
  );
}

function Metric({ icon, value, label }: { icon: string; value: string; label: string }) {
  return (
    <div className="metric">
      <span className="metric-icon">
        <Icon name={icon} />
      </span>
      <div>
        <strong>{value}</strong>
        <span>{label}</span>
      </div>
    </div>
  );
}
