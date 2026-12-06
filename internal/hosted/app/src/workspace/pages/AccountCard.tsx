import { useState } from "react";
import { Link } from "react-aria-components";
import {
  Button,
  Checkbox,
  Disclosure,
  LinkButton,
  SegmentedControl,
  StatusBadge,
} from "../../ui/index.js";
import { consentServiceIds } from "../../consent.js";
import { useWorkspace } from "../state.js";
import { settingsFocus } from "../focus-dom.js";
import {
  accountName,
  accessModeLabel,
  missingServiceRequest,
  plural,
  requestConnection,
  safeStatus,
  toolSummary,
  type Connection,
} from "../model.js";

const MODES = [
  { id: "all", label: "Everything" },
  { id: "read-only", label: "Read-only" },
  { id: "custom", label: "Custom" },
] as const;

/** One Google account, with its consented action and a collapsed Advanced section. */
export function AccountCard({
  connection,
  reconnectInCard = true,
}: {
  connection: Connection;
  /** Home shows one reconnect banner, so the card does not repeat the CTA there. */
  reconnectInCard?: boolean;
}) {
  const ws = useWorkspace();
  const [tone, text] = safeStatus(connection);
  const who = accountName(connection);
  const catalog = ws.toolCatalogs.get(connection.id);
  const summary = catalog ? toolSummary(connection, catalog) : null;
  const services = connection.services ?? [];
  const reconnect = connection.status !== "active";
  const mode = connection.accessMode ?? "custom";
  const account = encodeURIComponent(connection.id);
  const update = `/settings/accounts?update=${account}#connect`;
  const focus = settingsFocus();
  // A direct-mode tool denial is fixed by the Advanced control, so reveal it
  // before the chat/WebMCP focus highlight lands.
  const revealAdvanced =
    focus?.section === "accounts" &&
    focus.account === connection.id &&
    focus.reason === "tool_disabled";

  // The offer is shown once per account; dismissing it is a local preference
  // and never changes access.
  const [dismissed, setDismissed] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem("gog:upgrade-dismissed") ?? "[]"));
    } catch {
      return new Set();
    }
  });
  const dismiss = () => {
    const next = new Set(dismissed).add(connection.id);
    setDismissed(next);
    try {
      localStorage.setItem("gog:upgrade-dismissed", JSON.stringify([...next]));
    } catch {
      // A blocked storage API must not block the product.
    }
  };
  const offer = mode === "custom" && !reconnect && !dismissed.has(connection.id);
  const share = async () => {
    const request = missingServiceRequest(connection, consentServiceIds(), catalog ?? []);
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

  return (
    <li
      className={"card account-card" + (tone === "needs_attention" ? " needs-attention" : "")}
      data-settings-account={connection.id}
    >
      <div className="account-summary">
        <span className={"account-dot " + tone} aria-hidden="true" />
        <div className="account-identity">
          <h3>{who}</h3>
          <p className="muted">
            {mode === "all" ? "Everything shared" : accessModeLabel(connection)}
            {reconnect
              ? " · Sign in to Google again"
              : " · " +
                (summary
                  ? `${summary.enabled} ${plural(summary.enabled, "tool", "tools")} usable`
                  : "Checking tools…")}
          </p>
        </div>
        <div className="account-actions">
          {tone !== "ok" && <StatusBadge tone={tone}>{text}</StatusBadge>}
          {reconnect && reconnectInCard && (
            <LinkButton variant="attention" href={update}>
              Reconnect Google
            </LinkButton>
          )}
        </div>
      </div>

      {offer && (
        <div className="account-upgrade" role="group" aria-label={`Access for ${who}`}>
          <p>Let your AI apps use everything {who} shares with Google?</p>
          <div className="card-actions">
            <Button
              variant="primary"
              onPress={async () => {
                // Keep the offer visible if the save fails, so the owner can retry.
                if (await ws.setAccessMode(connection, "all")) dismiss();
              }}
            >
              Use everything for this account
            </Button>
            <Button onPress={dismiss}>Keep my choices</Button>
          </div>
        </div>
      )}

      {summary && summary.stranded > 0 && (
        <p className="account-share">
          {summary.stranded} {plural(summary.stranded, "tool needs", "tools need")} Google access ·{" "}
          <Button variant="quiet" onPress={() => void share()}>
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
        <p className="advanced-label">Access</p>
        <SegmentedControl
          label={`Access for ${who}`}
          options={MODES}
          value={mode}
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
          <Link href={`/settings/data?account=${account}#assets`}>Choose assets</Link>
          <span aria-hidden="true"> · </span>
          <Link href={`/settings/tools?account=${account}`}>Choose tools</Link>
          <span aria-hidden="true"> · </span>
          <Link href={`/settings/data?account=${account}&service=drive#assets`}>
            Add Drive files
          </Link>
          <span aria-hidden="true"> · </span>
          <Link href={`/settings/connect-ai?account=${account}#mcp`}>MCP link</Link>
        </p>
        <p className="muted advanced-readonly">
          Read-only: choose Read-only above, then copy the same MCP link. The address is shared; the
          account's access mode limits it to reads.
        </p>
        <p className="muted">
          Not available: Gmail, full Drive and Drive Activity need a Google security assessment.
        </p>
        <div className="card-actions">
          <Button
            variant="danger"
            onPress={() => void ws.runAction("Disconnect", connection, "disconnect")}
          >
            Disconnect
          </Button>
        </div>
        {services.length > 0 && (
          <p className="advanced-shared muted">Shared: {services.join(", ")}</p>
        )}
      </Disclosure>
    </li>
  );
}
