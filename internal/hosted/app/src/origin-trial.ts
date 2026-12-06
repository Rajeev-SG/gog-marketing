/**
 * Optional WebMCP origin-trial token delivery (#155 rollout).
 *
 * The token is an operator value for the canonical first-party origin. It is
 * sent as the documented `Origin-Trial` HTTP response header, never interpolated
 * into HTML, and only on the signed-in app/chat HTML responses for that exact
 * origin. Unset, malformed or mismatched configuration omits the header.
 */
const MAX_TOKEN_LENGTH = 16_384;
const TOKEN = /^[A-Za-z0-9+/=_-]+$/;

/** A configured canonical origin, or "" when it is not a bare HTTPS origin. */
export function canonicalHttpsOrigin(value: string | undefined): string {
  try {
    const url = new URL((value ?? "").trim());
    return url.protocol === "https:" && url.pathname === "/" ? url.origin : "";
  } catch {
    return "";
  }
}

/** The `Origin-Trial` response header, or an empty set when it must be omitted. */
export function originTrialHeader(
  requestUrl: URL,
  configuredOrigin: string | undefined,
  token: string | undefined,
): Record<string, string> {
  const value = (token ?? "").trim();
  if (!value || value.length > MAX_TOKEN_LENGTH || !TOKEN.test(value)) return {};
  const origin = canonicalHttpsOrigin(configuredOrigin);
  if (!origin || requestUrl.origin !== origin) return {};
  return { "Origin-Trial": value };
}
