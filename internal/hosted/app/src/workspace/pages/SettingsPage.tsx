import type { ReactNode } from "react";
import { Link } from "react-aria-components";
import { SETTINGS_NAV, type SettingsSectionId } from "../../product-navigation.js";
import { Button, Icon, LinkButton, SaveBar } from "../../ui/index.js";
import { useWorkspace } from "../state.js";
import { attentionBySection, pendingSummary, plural, type AttentionItem } from "../model.js";

/** Settings shell: a three-item secondary nav plus the save bar. */
export function SettingsLayout({
  section,
  children,
}: {
  section: SettingsSectionId;
  children: ReactNode;
}) {
  const ws = useWorkspace();
  const counts = attentionBySection(ws.attention);
  // Data access and AI tools are account-scoped pages reached from Advanced;
  // what needs the owner there belongs to the Accounts item in this nav.
  const accountItems = (counts.accounts ?? 0) + (counts.data ?? 0) + (counts.tools ?? 0);
  const countFor = (id: SettingsSectionId) =>
    id === "accounts" ? accountItems : (counts[id] ?? 0);
  const dirty = ws.assetChanges > 0 || ws.toolsDirty;
  const selectedCount = Array.from(ws.draft.values()).filter(Boolean).length;
  return (
    <div className="settings-layout">
      <nav className="settings-nav" aria-label="Settings sections">
        <p className="settings-nav-title" aria-hidden="true">
          Settings
        </p>
        <ul>
          {SETTINGS_NAV.map((item) => {
            const count = countFor(item.id);
            return (
              <li key={item.id}>
                <Link
                  href={item.href}
                  aria-current={item.id === section ? "page" : undefined}
                  className="settings-nav-link"
                >
                  <span>{item.label}</span>
                  {count > 0 && (
                    <span className="settings-nav-flag">
                      <Icon name="alert" />
                      <span className="sr-only">: needs attention</span>
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="settings-content">
        {children}
        {dirty && (
          <SaveBar
            summary={`${selectedCount} ${plural(selectedCount, "asset", "assets")} selected`}
            detail={pendingSummary(ws.assetChanges, ws.toolsDirty)}
            onSave={ws.saveAll}
            onCancel={ws.discardAll}
            isSaving={ws.saving}
          />
        )}
      </div>
    </div>
  );
}

export function AttentionList({ items, limit }: { items: AttentionItem[]; limit?: number }) {
  const ws = useWorkspace();
  const shown = limit ? items.slice(0, limit) : items;
  return (
    <ul className="attention-list">
      {shown.map((item) => (
        <li key={item.id} className={"attention-item " + item.level}>
          <span className="attention-icon">
            <Icon name={item.level === "action" ? "alert" : "circle"} />
          </span>
          <div className="attention-copy">
            <strong>{item.title}</strong>
            <p>{item.detail}</p>
          </div>
          {item.action.href ? (
            <LinkButton
              variant={item.level === "action" ? "primary" : "secondary"}
              href={item.action.href}
            >
              {item.action.label}
            </LinkButton>
          ) : (
            <Button
              onPress={() => {
                const connection = ws.connections.find((c) => c.id === item.action.discover);
                if (connection) void ws.runAction("Asset check", connection, "discover");
              }}
            >
              {item.action.label}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}
