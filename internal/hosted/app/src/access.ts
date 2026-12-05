/**
 * Direct access modes (Option A). Consent is the authority: a service whose
 * read scopes were granted is available without a second asset or tool grant.
 * Custom keeps the explicit grant layer.
 */
import { HOSTED_SERVICES } from "./scopes.js";
import type { GoogleConnection } from "../../state/src/types.js";

export function grantedScopesFor(connection: GoogleConnection): string[] {
  try {
    const parsed = JSON.parse(connection.grantedScopesJson);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function serviceConsented(connection: GoogleConnection, service: string): boolean {
  const info = HOSTED_SERVICES[service];
  if (!info) return false;
  const granted = grantedScopesFor(connection);
  return info.scopes.every((scope) => granted.includes(scope));
}

export function modeAllowsTool(
  connection: GoogleConnection,
  service: string,
  write: boolean,
): boolean {
  if (connection.accessMode === "custom") return false;
  if (!serviceConsented(connection, service)) return false;
  if (connection.accessMode === "read-only" && write) return false;
  // Google can leave a write scope unticked while the read scope is granted.
  // Do not advertise a write tool the token cannot run.
  const writeScopes = HOSTED_SERVICES[service]?.writeScopes ?? [];
  if (write && !writeScopes.every((scope) => grantedScopesFor(connection).includes(scope)))
    return false;
  return true;
}
