import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Link, RouterProvider } from "react-aria-components";
import { PRODUCT_CSS } from "../product-css.generated.js";
import { SETTINGS_SECTIONS, productNavFor, type SettingsSectionId } from "../product-navigation.js";
import { ProductNav } from "../ui/ProductNav.js";
import { clerk, isWorkspacePath, navigate, redirectLegacyAnchor, useLocation } from "./router.js";
import { Button, ConfirmProvider, Icon, LinkButton, Notice } from "../ui/index.js";
import { WorkspaceProvider, useWorkspace } from "./state.js";
import { HomePage } from "./pages/HomePage.js";
import { DataAccessPage, ToolsPage } from "./pages/DataPage.js";
import { AccountsPage } from "./pages/AccountsPage.js";
import { ConnectAiPage } from "./pages/ConnectAiPage.js";
import { ActivityPage } from "./pages/ActivityPage.js";
import { SettingsLayout } from "./pages/SettingsPage.js";
import { focusHref, focusSummary, type SettingsFocus } from "./focus.js";
import { settingsFocus } from "./focus-dom.js";
import "./workspace.css";

const TITLES: Record<string, string> = {
  "/": "Home",
  "/settings": "Settings",
  ...Object.fromEntries(SETTINGS_SECTIONS.map((item) => [item.href, `${item.label} · Settings`])),
};
/** /settings is the old Overview URL: it lands on the Accounts section. */
const SECTION_FOR: Record<string, SettingsSectionId> = {
  "/settings": "accounts",
  ...Object.fromEntries(SETTINGS_SECTIONS.map((item) => [item.href, item.id])),
};

// A chat action arrives as /?section=…#anchor. Move to the React page before the
// first render (replace, so browser Back still returns to the conversation).
const initialFocus = settingsFocus();
if (initialFocus) {
  const target = new URL(focusHref(initialFocus), window.location.origin);
  if (target.pathname !== window.location.pathname)
    window.history.replaceState(null, "", target.pathname + target.search + target.hash);
}

function SettingsFocusBanner({
  focus,
  onDismiss,
}: {
  focus: SettingsFocus;
  onDismiss: () => void;
}) {
  const workspace = useWorkspace();
  const account = focus.account
    ? workspace.connections.find((connection) => connection.id === focus.account)
    : undefined;
  return (
    <section
      className="panel settings-focus"
      id="settings-focus-banner"
      aria-labelledby="settings-focus-title"
    >
      <div>
        <h2 id="settings-focus-title">Opened from chat</h2>
        <p id="settings-focus-detail">{focusSummary(focus, account?.email ?? "")}</p>
      </div>
      <div className="page-actions">
        {focus.returnHref && <LinkButton href={focus.returnHref}>Back to chat</LinkButton>}
        <Button onPress={onDismiss}>Dismiss</Button>
      </div>
    </section>
  );
}

function UserButton() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let cancelled = false;
    const mount = () => {
      const c = clerk();
      if (cancelled) return;
      if (c?.loaded && ref.current && c.mountUserButton) c.mountUserButton(ref.current);
      else setTimeout(mount, 150);
    };
    mount();
    return () => {
      cancelled = true;
    };
  }, []);
  return <div ref={ref} className="user-button" />;
}

function Shell() {
  const url = useLocation();
  const path = isWorkspacePath(url.pathname) ? url.pathname : "/";
  const workspace = useWorkspace();
  const [focus, setFocus] = useState(initialFocus);
  const [query, setQuery] = useState("");
  const main = useRef<HTMLElement>(null);
  const firstRender = useRef(true);
  const active = productNavFor(path);
  const section = SECTION_FOR[path];
  const badges = { settings: workspace.attention.length };

  useEffect(redirectLegacyAnchor, []);
  // Phones use the bottom bar; the off-canvas sidebar must not take focus (N03, L13).
  const sidebar = useRef<HTMLElement>(null);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 900px)");
    const update = () => {
      if (sidebar.current) sidebar.current.inert = query.matches;
    };
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    document.title = `${TITLES[path]} — gog-marketing`;
    // Move focus to the new page so screen readers announce it (route change).
    if (firstRender.current) firstRender.current = false;
    else main.current?.focus({ preventScroll: true });
  }, [path]);

  const signOut = () => {
    const c = clerk();
    if (!c?.signOut) return;
    c.signOut({ redirectUrl: "/" }).catch(() =>
      workspace.setNotice({
        tone: "warning",
        text: "Could not complete sign-out. Your workspace remains open; retry when the sign-in service is available.",
      }),
    );
  };

  return (
    <div className="app-shell" id="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <aside className="sidebar" id="app-sidebar" aria-label="Application navigation" ref={sidebar}>
        <Link className="sidebar-brand" href="/">
          <span className="brand-mark" aria-hidden="true">
            g
          </span>
          <span>gog-marketing</span>
        </Link>
        <div className="sidebar-rule" />
        <ProductNav active={active} label="Primary" className="side-nav" badges={badges} />
        <div className="sidebar-spacer" />
        <div className="trust-card">
          <Icon name="shield" />
          <strong>Ready by default</strong>
          <p>Your AI apps use what each Google account shares. Changes need your approval.</p>
        </div>
      </aside>
      <div className="app-frame">
        <header className="topbar">
          <form
            className="topbar-search"
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              navigate("/settings/data?q=" + encodeURIComponent(query.trim()));
            }}
          >
            <Icon name="search" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Find a file or resource"
              aria-label="Find a file or resource"
            />
          </form>
          <div className="topbar-actions">
            <a className="ui-button secondary" href="/about#help">
              <Icon name="help" /> Help
            </a>
            <button type="button" className="ui-button secondary" onClick={signOut}>
              Sign out
            </button>
            <UserButton />
          </div>
        </header>
        <main className="app-main" id="main-content" tabIndex={-1} ref={main}>
          {workspace.notice && (
            <Notice tone={workspace.notice.tone} onDismiss={() => workspace.setNotice(null)}>
              {workspace.notice.text}
            </Notice>
          )}
          {focus && new URL(focusHref(focus), window.location.origin).pathname === path && (
            <SettingsFocusBanner focus={focus} onDismiss={() => setFocus(null)} />
          )}
          {path === "/" && <HomePage />}
          {section && (
            <SettingsLayout section={section}>
              {section === "accounts" && <AccountsPage />}
              {section === "data" && <DataAccessPage />}
              {section === "tools" && <ToolsPage />}
              {section === "activity" && <ActivityPage />}
              {section === "connect-ai" && <ConnectAiPage />}
            </SettingsLayout>
          )}
        </main>
        <footer className="app-footer">
          <span>gog-marketing · Your AI apps use what each Google account shares</span>
          <a href="/about">Help &amp; privacy</a>
        </footer>
      </div>
      <ProductNav
        active={active}
        label="Mobile navigation"
        className="bottom-nav"
        badges={badges}
      />
    </div>
  );
}

function App() {
  return (
    <RouterProvider navigate={(href) => navigate(String(href))}>
      <ConfirmProvider>
        <WorkspaceProvider>
          <Shell />
        </WorkspaceProvider>
      </ConfirmProvider>
    </RouterProvider>
  );
}

const style = document.createElement("style");
style.textContent = PRODUCT_CSS;
document.head.prepend(style);
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
