import { useEffect, useState } from "react";
import { Link } from "react-aria-components";
import { Button, Icon, LinkButton, SegmentedControl } from "../../ui/index.js";
import { consentServiceIds } from "../../consent.js";
import { HOSTED_SERVICES } from "../../scopes.js";
import { mcpUrl } from "../mcp-url.js";
import { useWorkspace } from "../state.js";
import { navigate } from "../router.js";
import { LoadingPanel, LoadError } from "../states.js";
import { AccountCard } from "./AccountCard.js";
import {
  accountName,
  connectOutcome,
  missingServiceRequest,
  plural,
  requestConnection,
  toolSummary,
  unsharedServices,
  type Connection,
} from "../model.js";

interface Completion {
  connectionId: string | null;
}

const APPS = [
  {
    id: "claude",
    label: "Claude",
    steps: [
      "Open Settings › Connectors, then choose Add custom connector.",
      "Paste the link above and choose Connect.",
      "Sign in. Claude asks before any change.",
    ],
  },
  {
    id: "chatgpt",
    label: "ChatGPT",
    steps: [
      "Open Settings › Apps & Connectors and choose Create.",
      "Paste the link above and choose Connect.",
      "Sign in. ChatGPT asks before any change.",
    ],
  },
  {
    id: "codex",
    label: "Codex",
    steps: [
      "Run codex mcp add gog-marketing with the link above as its URL.",
      "Run codex mcp login gog-marketing.",
      "Sign in. Codex asks before any change.",
    ],
  },
  {
    id: "other",
    label: "Other",
    steps: [
      "Add a remote MCP server in your AI app.",
      "Paste the link above and sign in.",
      "Approve each change when your app asks.",
    ],
  },
] as const;
type AppId = (typeof APPS)[number]["id"];

export function HomePage() {
  const ws = useWorkspace();
  const [completion, setCompletion] = useState<Completion | null>(null);
  const [copied, setCopied] = useState(false);
  const [starting, setStarting] = useState<"all" | "read-only" | null>(null);
  const [connectError, setConnectError] = useState("");
  const [outcome] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return { code: params.get("google"), connection: params.get("connection") };
  });

  // Google OAuth returns to /?google=<outcome>&connection=<id>.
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

  const completed = completion
    ? ws.connections.find((item) => item.id === completion.connectionId)
    : undefined;
  const completedCatalog = completed ? ws.toolCatalogs.get(completed.id) : undefined;
  const completedTools =
    completed && completedCatalog ? toolSummary(completed, completedCatalog) : null;
  const completedReady = Boolean(
    completed && completed.status === "active" && (completedTools?.enabled ?? 0) > 0,
  );
  const missing = completed ? unsharedServices(completed, consentServiceIds()) : [];
  const shareRequest = completed
    ? missingServiceRequest(completed, consentServiceIds(), completedCatalog ?? [])
    : null;
  const sharedKeys = new Set(
    (completed?.services ?? [])
      .map((name) =>
        Object.keys(HOSTED_SERVICES).find((key) => HOSTED_SERVICES[key].label === name),
      )
      .filter((key): key is string => Boolean(key)),
  );
  const blocked = (shareRequest?.services ?? []).filter((service) => !sharedKeys.has(service));
  const shareCount =
    (completed?.accessMode ?? "custom") === "custom" ? blocked.length : missing.length;
  const shareLabel =
    shareCount === 1
      ? (HOSTED_SERVICES[(blocked[0] ?? missing[0])!]?.label ?? "One service")
      : `${shareCount} Google services`;

  const url = mcpUrl();
  const copyLink = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      ws.setNotice({
        tone: "warning",
        text: "The link could not be copied. Select it and copy it.",
      });
    }
  };
  const start = async (mode: "all" | "read-only") => {
    setStarting(mode);
    setConnectError("");
    try {
      window.location.assign(await requestConnection({ mode }));
    } catch (error) {
      setConnectError(
        error instanceof Error ? error.message : "Could not start Google connection.",
      );
    } finally {
      setStarting(null);
    }
  };
  const shareMissing = async (connection: Connection) => {
    const request = missingServiceRequest(
      connection,
      consentServiceIds(),
      ws.toolCatalogs.get(connection.id) ?? [],
    );
    if (!request) return;
    try {
      window.location.assign(await requestConnection(request));
    } catch (error) {
      ws.setNotice({
        tone: "error",
        text: error instanceof Error ? error.message : "Could not start Google connection.",
      });
    }
  };

  if (ws.loadState === "loading") return <LoadingPanel />;
  if (ws.loadState === "error") return <LoadError onRetry={ws.reload} />;

  // First run: one button, with customising and read-only as secondary links.
  if (!ws.connections.length) {
    return (
      <>
        <header className="page-header">
          <div>
            <h1>Connect Google to your AI apps</h1>
          </div>
        </header>
        <section className="panel connect-panel one-button" aria-labelledby="one-button-heading">
          <h2 id="one-button-heading">One sign-in, then your AI apps can work.</h2>
          <p className="connect-help">
            Sign in with Google once. Your AI apps can then use Analytics, Tag Manager, Search
            Console, BigQuery, Calendar, Docs, Sheets, Slides, Forms, Tasks and Apps Script. They
            ask you before changing anything.
          </p>
          <div className="connect-actions">
            <Button
              variant="primary"
              onPress={() => void start("all")}
              isPending={starting === "all"}
            >
              Connect Google account
            </Button>
          </div>
          <p className="one-button-links">
            <Link href="/settings/accounts?connect=1&customise=1#connect">
              Customise what’s shared
            </Link>
            <span aria-hidden="true"> · </span>
            <Button
              variant="quiet"
              onPress={() => void start("read-only")}
              isPending={starting === "read-only"}
            >
              Connect read-only instead
            </Button>
          </p>
          <p className="connect-note">
            Google may say it hasn’t verified this app yet. Choose Advanced › Continue. (Shown only
            until verification is approved.)
          </p>
          {connectError && (
            <p className="connect-status error" role="alert">
              {connectError}
            </p>
          )}
        </section>
      </>
    );
  }

  const reconnecting = ws.connections.filter((item) => item.status !== "active");

  return (
    <>
      <header className="page-header home-header">
        <div>
          <h1>Your AI apps can use Google</h1>
          <p>Your AI apps use what each Google account shares. Changes need your approval.</p>
        </div>
        {url && (
          <div className="page-actions">
            <Button onPress={() => void copyLink()}>
              <Icon name={copied ? "check" : "copy"} />
              {copied ? "Copied" : "Copy MCP link"}
            </Button>
          </div>
        )}
      </header>

      {reconnecting.map((connection) => (
        <section
          className="panel reconnect-banner"
          key={connection.id}
          aria-labelledby={`reconnect-${connection.id}`}
        >
          <p id={`reconnect-${connection.id}`}>
            <strong>{accountName(connection)}</strong> needs you to sign in to Google again. Your
            settings are kept.
          </p>
          <LinkButton
            variant="attention"
            href={`/settings/accounts?update=${encodeURIComponent(connection.id)}#connect`}
          >
            Reconnect
          </LinkButton>
        </section>
      ))}

      {completion && completed && (
        <section className="panel ready-panel" aria-labelledby="ready-heading">
          {completedReady ? (
            <>
              <h2 id="ready-heading">
                <span className="account-dot ok" aria-hidden="true" />
                Ready: {completedTools?.enabled ?? 0}{" "}
                {plural(completedTools?.enabled ?? 0, "tool", "tools")} for your AI apps
              </h2>
              <p>
                {accountName(completed)} is connected. Every asset this account can reach is
                available, including new ones.
              </p>
              {url && (
                <div className="ai-panel">
                  <code id="mcp-url">{url}</code>
                  <Button variant="primary" onPress={() => void copyLink()}>
                    <Icon name={copied ? "check" : "copy"} />
                    {copied ? "Copied" : "Copy link"}
                  </Button>
                </div>
              )}
              <ReadySteps />
            </>
          ) : (
            <>
              <h2 id="ready-heading">Google connected</h2>
              <p>
                No AI tools can use {accountName(completed)} yet. Choose the data and tools it may
                use, or let it use everything it shares with Google.
              </p>
              <div className="card-actions">
                <Button
                  variant="primary"
                  onPress={() => {
                    navigate("/settings/accounts");
                    setCompletion(null);
                  }}
                >
                  Review this account
                </Button>
              </div>
            </>
          )}
          {shareRequest && shareCount > 0 && completed.status === "active" && (
            <p className="completion-partial">
              {shareCount === 1
                ? `${shareLabel} wasn’t shared.`
                : `${shareCount} Google services weren’t shared.`}{" "}
              Everything Google shared is already available; your saved choices are kept.{" "}
              <Button onPress={() => void shareMissing(completed)}>
                Share the missing {plural(shareCount, "service", "services")}
              </Button>
            </p>
          )}
          <Button variant="quiet" onPress={() => setCompletion(null)}>
            Done
          </Button>
        </section>
      )}

      <ul className="account-list-cards home-accounts">
        {ws.connections.map((connection) => (
          <AccountCard key={connection.id} connection={connection} reconnectInCard={false} />
        ))}
      </ul>

      <div className="card connect-another">
        <Link href="/settings/accounts?connect=1#connect">+ Connect another Google account</Link>
      </div>
    </>
  );
}

/** The three steps for the app the owner is setting up. */
function ReadySteps() {
  const [app, setApp] = useState<AppId>("claude");
  const chosen = APPS.find((item) => item.id === app)!;
  return (
    <>
      <SegmentedControl
        label="Choose your AI app"
        options={APPS.map((item) => ({ id: item.id, label: item.label }))}
        value={app}
        onChange={setApp}
      />
      <ol className="app-steps" aria-label={`Set up ${chosen.label}`}>
        {chosen.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </>
  );
}
