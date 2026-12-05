import { useState } from "react";
import { CONSENT_GROUPS, consentServiceIds } from "../../consent.js";
import { HOSTED_SERVICES } from "../../scopes.js";
import {
  ActionMenu,
  Button,
  Checkbox,
  Disclosure,
  Icon,
  LinkButton,
  Notice,
  StatusBadge,
} from "../../ui/index.js";
import { useWorkspace } from "../state.js";
import { settingsFocus, useFocusHighlight } from "../focus-dom.js";
import { navigate, useLocation } from "../router.js";
import { ServiceMark } from "../ServiceMark.js";
import { LoadError, LoadingPanel } from "../states.js";
import {
  accessModeLabel,
  accountName,
  discoveryDelayed,
  enabledCount,
  plural,
  requestConnection,
  safeStatus,
  serviceKey,
  toolSummary,
  type Connection,
} from "../model.js";

export function AccountsPage() {
  const ws = useWorkspace();
  const url = useLocation();
  useFocusHighlight(ws.loadState === "ready");
  const target = ws.connections.find((item) => item.id === url.searchParams.get("update"));

  return (
    <>
      <header className="page-header">
        <div>
          <h1>Google accounts</h1>
          <p>Each connected account, what it shares, and how to add or change that.</p>
        </div>
        <div className="page-actions">
          <LinkButton variant="primary" href="/settings/accounts#connect">
            <Icon name="plus" /> Add Google account
          </LinkButton>
        </div>
      </header>

      {ws.loadState === "loading" && <LoadingPanel />}
      {ws.loadState === "error" && <LoadError onRetry={ws.reload} />}
      {ws.loadState === "ready" && ws.connections.length > 0 && (
        <section
          className="panel"
          aria-labelledby="accounts-heading"
          data-settings-alias="accounts"
        >
          <div className="panel-head">
            <div>
              <h2 id="accounts-heading">Connected accounts</h2>
              <p>Your AI apps can use what Google let this account share.</p>
            </div>
          </div>
          <ul className="account-list-cards">
            {ws.connections.map((connection) => (
              <AccountCard key={connection.id} connection={connection} />
            ))}
          </ul>
        </section>
      )}

      <ConnectForm
        key={target?.id ?? "new"}
        targetId={target?.id ?? null}
        targetName={target ? accountName(target) : ""}
        targetMode={target?.accessMode ?? "all"}
      />
    </>
  );
}

function AccountCard({ connection }: { connection: Connection }) {
  const ws = useWorkspace();
  const [tone, text] = safeStatus(connection);
  const who = accountName(connection);
  const catalog = ws.toolCatalogs.get(connection.id);
  const tools = catalog ? toolSummary(connection, catalog) : null;
  const services = connection.services ?? [];
  const reconnect = connection.status !== "active";
  const update = `/settings/accounts?update=${encodeURIComponent(connection.id)}#connect`;
  const account = encodeURIComponent(connection.id);
  const mode = connection.accessMode ?? "custom";
  const focus = settingsFocus();
  // A direct-mode tool denial is fixed by the Advanced permission, so reveal it
  // before the focus highlight lands (chat/WebMCP deep link, including reload).
  const revealAdvanced =
    focus?.section === "accounts" &&
    focus.account === connection.id &&
    focus.reason === "tool_disabled";
  return (
    <li
      className={"card account-card" + (tone === "needs_attention" ? " needs-attention" : "")}
      data-settings-account={connection.id}
    >
      <span className="avatar" aria-hidden="true">
        {who.slice(0, 1).toUpperCase()}
      </span>
      <div>
        <h3>{who}</h3>
        <p className="muted">
          {accessModeLabel(connection)} · {services.length}{" "}
          {plural(services.length, "service", "services")} shared
          {mode === "custom" ? (
            <>
              {" "}
              · {enabledCount(connection)} of {(connection.resources ?? []).length} assets enabled
            </>
          ) : null}
          {tools ? ` · ${tools.enabled} AI ${plural(tools.enabled, "tool", "tools")} ready` : ""}
        </p>
        {tone !== "ok" && (
          <p className="account-status">
            <StatusBadge tone={tone}>{text}</StatusBadge>
          </p>
        )}
      </div>
      <div className="card-actions">
        {reconnect && (
          <LinkButton variant="attention" href={update}>
            Reconnect Google
          </LinkButton>
        )}
        <ActionMenu
          label={`More actions for ${who}`}
          heading={`Actions for ${who}`}
          actions={[
            {
              id: "permissions",
              label: "Change shared services",
              onAction: () => navigate(update),
            },
            {
              id: "access-all",
              label: "Use everything this account shares",
              onAction: () => void ws.setAccessMode(connection, "all"),
            },
            {
              id: "access-readonly",
              label: "Use read-only tools",
              onAction: () => void ws.setAccessMode(connection, "read-only"),
            },
            {
              id: "access-custom",
              label: "Use my custom choices",
              onAction: () => void ws.setAccessMode(connection, "custom"),
            },
            {
              id: "discover",
              label: "Check for new assets",
              onAction: () => void ws.runAction("Asset check", connection, "discover"),
            },
            {
              id: "refresh",
              label: "Refresh connection",
              onAction: () => void ws.runAction("Refresh", connection, "refresh"),
            },
            {
              id: "disconnect",
              label: "Disconnect account",
              danger: true,
              onAction: () => void ws.runAction("Disconnect", connection, "disconnect"),
            },
          ]}
        />
      </div>
      <Disclosure
        className="granted-disclosure"
        title="Advanced"
        meta={accessModeLabel(connection)}
        defaultExpanded={revealAdvanced}
      >
        <p className="muted">
          {mode === "custom"
            ? "This account uses the exact assets and tools you chose."
            : mode === "read-only"
              ? "Every read tool for the services this account shared is available. Changes are off."
              : "Every tool for the services this account shared is available. Your AI app asks before a change, and every write still needs your approval here."}
        </p>
        {mode !== "read-only" && (
          <Checkbox
            isSelected={connection.allowDestructive ?? false}
            onChange={(on) => void ws.setAllowDestructive(connection, on)}
            data-settings-destructive={connection.id}
          >
            Allow delete, replace and publish tools
          </Checkbox>
        )}
        <div className="card-actions">
          <LinkButton href={`/settings/data?account=${account}`}>Choose assets</LinkButton>
          <LinkButton href={`/settings/tools?account=${account}`}>Choose tools</LinkButton>
          <LinkButton href="/settings/connect-ai">MCP link</LinkButton>
        </div>
        <p className="muted">
          Not available: Gmail, full Drive and Drive Activity need a Google security assessment.
        </p>
      </Disclosure>
      {services.length > 0 && (
        <Disclosure
          className="granted-disclosure"
          title="Shared services"
          meta={`${services.length} ${plural(services.length, "service", "services")}`}
        >
          <ul className="granted-services" aria-label={`Services shared by ${who}`}>
            {services.map((name) => (
              <li key={name}>
                <ServiceMark service={serviceKey(name)} />
                {name}
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
      {discoveryDelayed(connection) && (connection.resources ?? []).length > 0 && (
        <div className="partial-banner">
          <div>
            <strong>Some Google services couldn’t be checked</strong>
            <p>Your existing selections are unchanged and remain available.</p>
          </div>
          <Button onPress={() => void ws.runAction("Asset check", connection, "discover")}>
            Check again
          </Button>
        </div>
      )}
    </li>
  );
}

function ConnectForm({
  targetId,
  targetName,
  targetMode,
}: {
  targetId: string | null;
  targetName: string;
  targetMode: "all" | "read-only" | "custom";
}) {
  const [read, setRead] = useState<Set<string>>(new Set());
  const [write, setWrite] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const all = consentServiceIds();

  const setReadFor = (service: string, on: boolean) => {
    setRead((current) => {
      const next = new Set(current);
      if (on) next.add(service);
      else next.delete(service);
      return next;
    });
    // Write consent depends on read consent: clearing read clears write.
    if (!on)
      setWrite((current) => {
        const next = new Set(current);
        next.delete(service);
        return next;
      });
  };
  const setWriteFor = (service: string, on: boolean) =>
    setWrite((current) => {
      const next = new Set(current);
      if (on) next.add(service);
      else next.delete(service);
      return next;
    });

  // A normal reconnect of a saved custom account sends only its handle: the
  // server keeps the previously consented scopes and saved custom choices.
  const start = async (mode: "all" | "read-only" | "custom", preserveCustom = false) => {
    if (pending) return;
    if (mode === "custom" && !read.size && !preserveCustom) {
      setStatus({ tone: "error", text: "Choose at least one Google service to share." });
      return;
    }
    setPending(true);
    setStatus({ tone: "info", text: "Starting Google sign-in…" });
    try {
      const authorizationUrl = await requestConnection({
        mode,
        ...(mode === "custom" && !preserveCustom
          ? { services: [...read], writeServices: [...write] }
          : {}),
        ...(targetId ? { connectionId: targetId } : {}),
      });
      window.location.assign(authorizationUrl);
    } catch (error) {
      setStatus({
        tone: "error",
        text: error instanceof Error ? error.message : "Could not start Google connection.",
      });
    } finally {
      setPending(false);
    }
  };

  return (
    <section
      className="panel connect-panel"
      id="connect"
      data-settings-alias="connect"
      aria-labelledby="connect-heading"
    >
      <div className="connect-layout">
        <div>
          <p className="eyebrow">{targetId ? "Reconnect" : "Add an account"}</p>
          <h2 id="connect-heading">
            {targetId
              ? `Change shared services for ${targetName}`
              : "Connect Google to your AI apps"}
          </h2>
          {targetId ? (
            <Notice tone="info">
              Your saved choices are kept. Sign in with the same Google account to restore access.
            </Notice>
          ) : (
            <p className="connect-help">
              One click asks Google for every audit-free Google service. Everything this account can
              reach is then available to your AI apps. Your AI app asks before it changes anything.
            </p>
          )}
          <div className="connect-actions">
            <Button
              variant="primary"
              onPress={() =>
                start(targetId ? targetMode : "all", Boolean(targetId) && targetMode === "custom")
              }
              isPending={pending}
            >
              <Icon name="plus" />
              {targetId ? "Reconnect Google" : "Connect Google account"}
            </Button>
            {!targetId && (
              <Button onPress={() => start("read-only")} isPending={pending}>
                Connect read-only instead
              </Button>
            )}
          </div>
          {!targetId && (
            <p className="connect-consent-summary">
              Google may say it hasn’t verified this app yet. Choose Advanced › Continue to
              continue.
            </p>
          )}
          <Disclosure className="granted-disclosure" title="Customise what’s shared">
            <p className="connect-consent-summary">
              Ask Google only for the services you choose. This keeps custom asset and tool choices
              for the account.
            </p>
            <div className="connect-consent-toolbar">
              <Button onPress={() => setRead(new Set(all))}>Select all services</Button>
              <Button
                onPress={() => {
                  setRead(new Set());
                  setWrite(new Set());
                }}
              >
                Clear selection
              </Button>
            </div>
            <div
              className="service-consent"
              aria-label="Google service read and write consent"
              role="group"
            >
              {CONSENT_GROUPS.map((group) => (
                <fieldset
                  key={group.legend}
                  className="service-consent-group"
                  data-consent-group={group.legend}
                >
                  <legend>{group.legend}</legend>
                  <div className="service-consent-list">
                    {group.services.map((service) => {
                      const info = HOSTED_SERVICES[service];
                      const reading = read.has(service);
                      return (
                        <div className="service-choice" data-service={service} key={service}>
                          <Checkbox
                            isSelected={reading}
                            onChange={(on) => setReadFor(service, on)}
                            className="service-choice-read"
                          >
                            {info.label}
                          </Checkbox>
                          {info.writeScopes.length ? (
                            <Checkbox
                              isSelected={write.has(service)}
                              isDisabled={!reading}
                              onChange={(on) => setWriteFor(service, on)}
                              aria-label={`Writes for ${info.label}`}
                              className="service-choice-write"
                            >
                              Writes
                            </Checkbox>
                          ) : (
                            <span className="service-choice-note">Read only</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </fieldset>
              ))}
            </div>
            <div className="connect-actions">
              <Button onPress={() => start("custom")} isPending={pending}>
                Connect with these choices
              </Button>
            </div>
          </Disclosure>
          {status && (
            <p
              className={"connect-status " + status.tone}
              role={status.tone === "error" ? "alert" : "status"}
            >
              {status.text}
            </p>
          )}
        </div>
        <aside className="safety-note">
          <strong>Ready by default</strong>
          <p>
            Consent decides what is available. You can switch to read-only or exact choices under
            each account’s Advanced section.
          </p>
        </aside>
      </div>
    </section>
  );
}
