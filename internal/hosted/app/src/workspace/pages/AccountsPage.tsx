import { useState } from "react";
import { CONSENT_GROUPS, consentServiceIds } from "../../consent.js";
import { HOSTED_SERVICES } from "../../scopes.js";
import { Button, Checkbox, Disclosure, Icon, LinkButton, Notice } from "../../ui/index.js";
import { useWorkspace } from "../state.js";
import { useLocation } from "../router.js";
import { useFocusHighlight } from "../focus-dom.js";
import { LoadError, LoadingPanel } from "../states.js";
import { accountName, requestConnection } from "../model.js";
import { AccountCard } from "./AccountCard.js";

/** Settings › Accounts: one quiet card per account, and the connect form behind a link. */
export function AccountsPage() {
  const ws = useWorkspace();
  const url = useLocation();
  useFocusHighlight(ws.loadState === "ready");
  const target = ws.connections.find((item) => item.id === url.searchParams.get("update"));
  const connectOpen =
    url.searchParams.get("connect") === "1" || Boolean(target) || url.hash === "#connect";
  const empty = ws.loadState === "ready" && ws.connections.length === 0;
  const form = (
    <ConnectForm
      key={target?.id ?? "new"}
      targetId={target?.id ?? null}
      targetName={target ? accountName(target) : ""}
      targetMode={target?.accessMode ?? "all"}
      embedded={!empty}
    />
  );

  return (
    <>
      <header className="page-header">
        <div>
          <h1>Google accounts</h1>
          <p>The accounts your AI apps can use, and what each one shares.</p>
        </div>
        {!empty && (
          <div className="page-actions">
            <LinkButton variant="primary" href="/settings/accounts?connect=1#connect">
              <Icon name="plus" /> Connect Google account
            </LinkButton>
          </div>
        )}
      </header>

      {ws.loadState === "loading" && <LoadingPanel />}
      {ws.loadState === "error" && <LoadError onRetry={ws.reload} />}
      {ws.loadState === "ready" && !empty && (
        <>
          <ul className="account-list-cards" aria-label="Google accounts">
            {ws.connections.map((connection) => (
              <AccountCard key={connection.id} connection={connection} />
            ))}
          </ul>
          <div id="connect">
            <Disclosure
              key={connectOpen ? "open" : "closed"}
              className="connect-disclosure"
              title={
                target
                  ? `Shared services for ${accountName(target)}`
                  : "Connect another Google account"
              }
              defaultExpanded={connectOpen}
            >
              {form}
            </Disclosure>
          </div>
        </>
      )}
      {empty && form}
    </>
  );
}

function ConnectForm({
  targetId,
  targetName,
  targetMode,
  embedded = false,
}: {
  targetId: string | null;
  targetName: string;
  targetMode: "all" | "read-only" | "custom";
  embedded?: boolean;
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

  const body = (
    <div className="connect-layout">
      <div>
        <p className="eyebrow">{targetId ? "Reconnect" : "Add an account"}</p>
        <h2 id="connect-heading">
          {targetId ? `Change shared services for ${targetName}` : "Connect Google to your AI apps"}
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
            Google may say it hasn’t verified this app yet. Choose Advanced › Continue to continue.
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
      {!embedded && (
        <aside className="safety-note">
          <strong>Ready by default</strong>
          <p>
            Consent decides what is available. You can switch to read-only or exact choices under
            each account’s Advanced section.
          </p>
        </aside>
      )}
    </div>
  );

  if (embedded)
    return (
      <div className="connect-embedded" aria-labelledby="connect-heading">
        {body}
      </div>
    );
  return (
    <section
      className="panel connect-panel"
      id="connect"
      data-settings-alias="connect"
      aria-labelledby="connect-heading"
    >
      {body}
    </section>
  );
}
