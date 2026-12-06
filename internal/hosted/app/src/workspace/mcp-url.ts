/** The server injects the canonical MCP URL; the browser never derives it from its own host. */
export function mcpUrl(): string {
  try {
    const raw = document.getElementById("gog-config")?.textContent ?? "{}";
    const value = (JSON.parse(raw) as { mcpUrl?: unknown }).mcpUrl;
    return typeof value === "string" ? value : "";
  } catch {
    return "";
  }
}
