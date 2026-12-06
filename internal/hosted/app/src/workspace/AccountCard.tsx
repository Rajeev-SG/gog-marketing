import { useState } from "react";
import { consentServiceIds } from "../consent.js";
import { HOSTED_SERVICES } from "../scopes.js";
import {
  Button,
  Checkbox,
  Disclosure,
  LinkButton,
  SegmentedControl,
  StatusBadge,
} from "../ui/index.js";
import { useWorkspace } from "./state.js";
import { ServiceMark } from "./ServiceMark.js";
import { settingsFocus } from "./focus-dom.js";
import {
  accessModeLabel,
  accountName,
  plural,
  requestConnection,
  safeStatus,
  serviceKey,
  toolSummary,
  unsharedServices,
  type Connection,
} from "./model.js";

const DISMISSED_KEY = "gog:upgrade-dismissed";

function readDismissed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

/** One Google account: status, runnable tool count, and every control in Advanced. */
export function AccountCard({ connection }: { connection: Connection }) {
  const ws = useWorkspace();
  const [tone, statusText] = safeStatus(connection);
  const [dismissed, setDismissed] = useState<Set<string>>(readDismissed);
  const [busy, setBusy] = useState<"use-all" | "share" | null>(null);
  const who = accountName(connection);
  const catalog = ws.toolCatalogs.get(connection.id);
  const tools = catalog ? toolSummary(connection, catalog) : null;
  const runnable = tools?.enabled ?? 0;
  const stranded = tools?.stranded ?? 0;
  const mode = connection.accessMode ?? "custom";
  const active = connection.status === "active";
  const reconnect = !active;
  const services = connection.services ?? [];
  const account = encodeURIComponent(connection.id);
  const update = `/settings/accounts?update=${account}#connect`;
  const focus = settingsFocus();
  // A direct-mode tool denial is fixed by Advanced, so reveal it before the
  // chat/WebMCP focus highlight lands.
  const revealAdvanced =
    focus?.section === "accounts" &&
    focus.account === connection.id &&
    focus.reason === "tool_disabled";
  const missing = unsharedServices(connection, consentServiceIds());

  const dismissUpgrade = () => {
    const next = new Set(dismissed).add(connection.id);
    setDismissed(next);
    try {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify([...next]));
    } catch {
      // A blocked storage API must not block the product.
    }
  };
  const useEverything = async () => {
    setBusy("use-all");
    dismissUpgrade();
    try {
      await ws.setAccessMode(connection, "all");
    } finally {
      setBusy(null);
    }
  };
  const shareMissing = async () => {
    setBusy("share");
    try {
      // Incremental consent: keep every existing scope and ask only for what is
      // missing. Custom keeps its earlier asset and tool choices.
      const shared = services.map(serviceKey).filter((key): key is string => Boolean(key));
      const granted = new Set(connection.grantedScopes ?? []);
      const body =
        mode === "custom"
          ? {
              connectionId: connection.id,
              mode: "custom" as const,
              services: [...new Set([...shared, ...missing])],
              writeServices: shared.filter((key) =>
                HOSTED_SERVICES[key]!.writeScopes.every((scope) => granted.has(scope)),
              ),
            }
          : { connectionId: connection.id, mode };
      window.location.assign(await requestConnection(body));
    } catch (error) {
      ws.setNotice({
        tone: "error",
        text: error instanceof Error ? error.message : "Could not start Google connection.",
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <li
      className={"card account-card" + (tone === "needs_attention" ? " needs-attention" : "")}
      data-settings-account={connection.id}
    >
      <div className="account-main">
        <span className={"account-dot " + tone} aria-hidden="true" />
        <div className="account-identity">
          <h3>{who}</h3>
          <p className="muted">
            {accessModeLabel(connection)} · {runnable} {plural(runnable, "tool", "tools")} usable
          </p>
        </div>
        <div className="account-actions">
          {tone !== "ok" && <StatusBadge tone={tone}>{statusText}</StatusBadge>}
          {reconnect && (
            <LinkButton variant="attention" href={update}>
              Reconnect Google
            </LinkButton>
          )}
        </div>
      </div>

      {active && mode === "custom" && !dismissed.has(connection.id) && (
        <div className="account-offer">
          <p>
            Make everything {who} shares available to your AI apps? Its saved choices stay until you
            choose.
          </p>
          <div className="card-actions">
            <Button
              variant="primary"
              onPress={() => void useEverything()}
              isPending={busy === "use-all"}
            >
              Use everything for this account
            </Button>
            <Button onPress={dismissUpgrade}>Keep my choices</Button>
          </div>
        </div>
      )}

      {stranded > 0 && (
        <p className="account-share">
          {stranded} {plural(stranded, "tool needs", "tools need")} Google access ·{" "}
          <Button variant="quiet" onPress={() => void shareMissing()} isPending={busy === "share"}>
            Share these services
          </Button>
        </p>
      )}

      <Disclosure
        className="granted-disclosure"
        title="Advanced"
        meta={accessModeLabel(connection)}
        defaultExpanded={revealAdvanced}
      >
        <div className="advanced-body">
          <SegmentedControl
            label="Access"
            value={mode}
            options={[
              { id: "all", label: "Everything" },
              { id: "read-only", label: "Read-only" },
              { id: "custom", label: "Custom" },
            ]}
            onChange={(next) => void ws.setAccessMode(connection, next)}
          />
          {mode !== "read-only" && (
            <Checkbox
              isSelected={connection.allowDestructive ?? false}
              onChange={(on) => void ws.setAllowDestructive(connection, on)}
              data-settings-destructive={connection.id}
            >
              Allow delete, replace and publish tools
            </Checkbox>
          )}
          <p className="advanced-links">
            <a href={`/settings/data?account=${account}#assets`}>Choose assets</a> ·{" "}
            <a href={`/settings/tools?account=${account}`}>Choose tools</a> ·{" "}
            <a href={`/settings/data?account=${account}&service=drive#assets`}>Add Drive files</a> ·{" "}
            <a href={`/settings/connect-ai?account=${account}#mcp`}>Read-only MCP link</a>
          </p>
          <p className="muted advanced-unavailable">
            Not available: Gmail, full Drive and Drive Activity need a Google security assessment.
          </p>
          {services.length > 0 && (
            <p className="muted advanced-shared">
              Shared:{" "}
              {services.map((name, index) => (
                <span key={name}>
                  {index > 0 ? ", " : ""}
                  <ServiceMark service={serviceKey(name)} />
                  {name}
                </span>
              ))}
            </p>
          )}
          <Button
            variant="danger"
            className="disconnect-button"
            onPress={() => void ws.runAction("Disconnect", connection, "disconnect")}
          >
            Disconnect
          </Button>
        </div>
      </Disclosure>
    </li>
  );
}
