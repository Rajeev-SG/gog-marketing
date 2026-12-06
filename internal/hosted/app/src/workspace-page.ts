import { clerkScriptTags, type HtmlConfig } from "./html.js";
import { renderAccessState } from "./access-pages.js";
import { settingsFocusJson, settingsReturnHref, type SettingsFocus } from "./settings-deep-link.js";
import { originTrialHeader } from "./origin-trial.js";

/**
 * The signed-in workspace (Home, Settings) is the built React app in
 * dist/client/app.html. The server injects Clerk, the canonical MCP URL and the
 * validated chat deep-link focus; it never derives any of them from request
 * headers.
 */
export async function renderWorkspacePage(
  assets: Fetcher | undefined,
  requestUrl: URL,
  htmlConfig: HtmlConfig,
  headers: Headers,
  focus: SettingsFocus | null = null,
): Promise<Response> {
  const asset = assets
    ? await assets.fetch(
        new Request(new URL("/app.html", requestUrl), { headers: { Accept: "text/html" } }),
      )
    : null;
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  if (!asset?.ok)
    return new Response(renderAccessState("unavailable", "/"), { status: 503, headers });
  for (const [name, value] of Object.entries(
    originTrialHeader(requestUrl, htmlConfig.mcpOrigin, htmlConfig.webmcpOriginTrialToken),
  ))
    headers.set(name, value);
  const mcpUrl = htmlConfig.mcpOrigin ? new URL("/mcp", htmlConfig.mcpOrigin).toString() : "";
  const config = workspaceConfig(mcpUrl, focus);
  const bootstrap =
    clerkScriptTags(htmlConfig) +
    '<script>window.addEventListener("load",async function(){await window.Clerk.load({ui:{ClerkUI:window.__internal_ClerkUICtor}});});</script>' +
    `<script type="application/json" id="gog-config">${config}</script>`;
  const html = (await asset.text()).replace("</head>", bootstrap + "</head>");
  return new Response(html, { status: 200, headers });
}

/** The browser reads only server-validated values: no raw query string is passed through. */
export function workspaceConfig(mcpUrl: string, focus: SettingsFocus | null): string {
  if (!focus) return JSON.stringify({ mcpUrl }).replaceAll("<", "\\u003c");
  const parsedFocus = JSON.parse(settingsFocusJson(focus)) as Record<string, unknown>;
  return JSON.stringify({
    mcpUrl,
    focus: { ...parsedFocus, fromChat: focus.fromChat, thread: focus.thread },
    returnHref: settingsReturnHref(focus),
  }).replaceAll("<", "\\u003c");
}
