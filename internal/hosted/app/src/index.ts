/**
 * Cloudflare Worker entrypoint for the hosted v1 Clerk-protected UI shell.
 *
 * Routes:
 * - `GET /` — Clerk sign-in/sign-up for unauthenticated visitors; product
 *   home for authenticated users.
 * - `GET /api/tenant` — protected product API; returns user-safe session
 *   status and identity only (never the internal tenant UUID).
 * - `GET /api/google/connections` — protected list of the tenant's Google
 *   connections (verified identity + discovery status, never credentials).
 * - `POST /api/google/connect` — starts the hosted Google OAuth flow; the
 *   returned authorization URL is bound to the Clerk tenant/session and the
 *   intended connection via a one-use server-side state/PKCE record.
 * - `GET /oauth/google/callback` — completes the Google OAuth flow (the
 *   canonical registered redirect URI is /oauth/google/callback).
 * - `POST /api/google/connections/:id/disconnect` — revokes + deletes the
 *   connection, its credentials, and its grants.
 * - `POST /api/google/connections/:id/refresh` — validates/refreshes the
 *   stored credential; expired/revoked grants surface a distinct outcome.
 * - `POST /mcp` — OAuth-protected MCP Streamable HTTP for initialize, ping,
 *   policy-filtered tools/list, and non-executing tools/call routing (#65).
 * - `GET /.well-known/oauth-protected-resource` and
 *   `GET /.well-known/oauth-authorization-server` — OAuth discovery metadata.
 * - `POST /oauth/register` — Clerk DCR proxy or a structured unavailable error.
 *
 * No generic HTTP proxy, exec tool, or runner endpoint is exposed.
 */
import { renderNotFound, safeWorkspaceReturn } from "./access-pages.js";
import { handleChat } from "./chat/routes.js";
import type { ChatEnv } from "./chat/access.js";
import { HostedRepository } from "../../state/src/repository.js";
import { saveToolPermissions, toolPermissionView } from "./tool-permissions.js";
import { startPicker, completePicker } from "./picker.js";
import { authenticate, type ClerkEnv } from "./auth.js";
import {
  buildConnectDeps,
  discoverConnection,
  completeCallback,
  ConnectError,
  disconnect,
  listConnections,
  listResources,
  refreshConnection,
  saveResourceGrants,
  setConnectionAccessMode,
  setConnectionDestructivePermission,
  startConnect,
  type ConnectEnv,
  type ConnectSession,
} from "./connect.js";
import {
  deriveClerkDomain,
  renderCallbackNotice,
  renderSignIn,
  renderLanding,
  renderRequestAccess,
  renderAccessState,
  renderPublicAbout,
  securityHeaders,
  type HtmlConfig,
} from "./html.js";
import { handleMcp, handleMcpMetadata } from "./mcp.js";
import { actionApprovalId, handleActionApprovalPage } from "./mcp-approvals.js";
import { LEGACY_WORKSPACE_PATHS, WORKSPACE_PATHS } from "./product-navigation.js";
import { activityView } from "./activity.js";
import { renderWorkspacePage } from "./workspace-page.js";
import { parseSettingsFocus } from "./settings-deep-link.js";

export interface Env extends ClerkEnv, ConnectEnv, ChatEnv {
  CLERK_SECRET_KEY?: string;
  CLERK_PUBLISHABLE_KEY?: string;
  CLERK_AUTHORIZED_PARTIES?: string;
  CLERK_ISSUER?: string;
  CLERK_JWT_KEY?: string;
  /** Operator-configured canonical public origin; /mcp is appended by the UI. */
  GOG_HOSTED_CANONICAL_ORIGIN?: string;
  /** Optional public contact address shown to people without an invitation (P03). */
  GOG_CONTACT_EMAIL?: string;
  /** Operator-configured UTC-day tool-call quota per tenant; defaults to 100. */
  GOG_MCP_TOOL_CALL_DAILY_LIMIT?: string;
  /** Operator-configured fixed-minute request limit per tenant/IP; defaults to 60. */
  GOG_MCP_REQUESTS_PER_MINUTE_LIMIT?: string;
  /** Test-only UTC clock injection for deterministic limit windows. */
  __testNow?: () => number;
  DB: D1Database;
}

const isWorkspacePath = (path: string) => (WORKSPACE_PATHS as readonly string[]).includes(path);

function safeError(status: number, message: string, clerkDomain = ""): Response {
  return Response.json({ error: message }, { status, headers: securityHeaders(clerkDomain) });
}

function connectErrorResponse(status: number, code: string, message: string): Response {
  return Response.json({ error: message, code }, { status, headers: securityHeaders() });
}

/**
 * True only for a real browser navigation to the Google OAuth callback.
 * Terminal Clerk failures on this route must never strand the browser on a
 * secret-bearing code/state URL with a JSON body.
 */
function isBrowserGoogleCallback(request: Request, path: string): boolean {
  return (
    path === "/oauth/google/callback" &&
    request.method === "GET" &&
    Boolean(request.headers.get("accept")?.includes("text/html"))
  );
}

/**
 * Safe human-facing HTML for a terminal Clerk failure on the browser Google
 * callback. `title` and `message` are fixed operator-defined strings only;
 * request-derived values (code, state, nonce, raw auth/provider errors) are
 * never interpolated. The page strips the callback query parameters from the
 * address bar client-side, which cannot create a redirect loop.
 */
function browserCallbackNotice(status: number, title: string, message: string): Response {
  return new Response(renderCallbackNotice(title, message), {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      ...securityHeaders(),
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

const GOOGLE_API_PATHS = [
  "/api/google/connections",
  "/api/google/connect",
  "/api/google/resources",
  "/api/google/grants",
  "/api/google/tools",
  "/api/google/picker/start",
  "/api/google/picker/complete",
  "/oauth/google/callback",
];
const GOOGLE_CONNECTION_ACTION =
  /^\/api\/google\/connections\/([^/]+)\/(disconnect|refresh|discover|access)$/;

async function handleRoute(request: Request, env: Env, repo: HostedRepository): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const approvalId = actionApprovalId(path);
  if (path === "/about") {
    if (request.method !== "GET" && request.method !== "HEAD")
      return new Response("Method not allowed.", { status: 405, headers: { Allow: "GET, HEAD" } });
    return new Response(request.method === "HEAD" ? null : renderPublicAbout(), {
      headers: {
        ...securityHeaders(),
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "public, max-age=300",
      },
    });
  }
  if (path === "/request-access") {
    if (request.method !== "GET")
      return new Response(null, { status: 405, headers: { Allow: "GET", ...securityHeaders() } });
    return new Response(renderRequestAccess(env.GOG_CONTACT_EMAIL), {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        ...securityHeaders(),
      },
    });
  }
  // Pages from the previous IA move permanently; the query survives, the browser keeps the hash.
  const legacyTarget = LEGACY_WORKSPACE_PATHS[path];
  if (legacyTarget && (request.method === "GET" || request.method === "HEAD"))
    return new Response(null, {
      status: 301,
      headers: { Location: legacyTarget + url.search, ...securityHeaders() },
    });
  if (path === "/sign-in" && request.method !== "GET")
    return new Response(null, { status: 405, headers: { Allow: "GET", ...securityHeaders() } });
  if (
    path === "/" &&
    request.method === "GET" &&
    !request.headers.has("authorization") &&
    !request.headers.has("cookie") &&
    !url.searchParams.has("__clerk_handshake")
  ) {
    return new Response(renderLanding(), {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        ...securityHeaders(),
      },
    });
  }
  const connectionAction = GOOGLE_CONNECTION_ACTION.exec(path);

  const metadataResponse = await handleMcpMetadata(request, env, path);
  if (metadataResponse) return metadataResponse;
  const mcpResponse = await handleMcp(request, env, repo, path);
  if (mcpResponse) return mcpResponse;

  // Only the known routes are served. Everything else is 404.
  const knownPaths = [
    ...WORKSPACE_PATHS,
    "/sign-in",
    "/api/tenant",
    "/api/activity",
    ...GOOGLE_API_PATHS,
  ];
  if (!knownPaths.includes(path) && !connectionAction && !approvalId) {
    // Browser page navigations get a recoverable HTML page; API/protocol paths keep JSON (P01).
    const machinePath = /^\/(api|mcp|oauth|agents|\.well-known)(\/|$)/.test(path);
    if (request.method === "GET" && !machinePath)
      return new Response(renderNotFound(), {
        status: 404,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          ...securityHeaders(),
        },
      });
    return safeError(404, "Not found.");
  }

  if ((GOOGLE_API_PATHS.includes(path) || connectionAction) && request.method === "POST") {
    // Cookie-bearing requests always require a trusted same-origin Origin,
    // even if an Authorization header is also present. Bearer-only API
    // clients may omit Origin; supplied origins must still match.
    const origin = request.headers.get("origin");
    if (
      (request.headers.has("cookie") && !origin) ||
      (origin !== null &&
        (origin !== url.origin ||
          !(env.CLERK_AUTHORIZED_PARTIES ?? "")
            .split(",")
            .map((s) => s.trim())
            .includes(origin)))
    ) {
      return connectErrorResponse(403, "csrf_rejected", "This request could not be verified.");
    }
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
      return connectErrorResponse(400, "invalid_request", "A JSON request is required.");
    }
    try {
      const body = await request.clone().json();
      if (body === null || typeof body !== "object" || Array.isArray(body))
        throw new Error("shape");
    } catch {
      return connectErrorResponse(
        400,
        "invalid_request",
        "The Google connection request was invalid.",
      );
    }
  }

  if (approvalId) {
    // The MCP bearer token may request an approval, never confirm one. Only a
    // browser cookie session plus a same-origin form POST can decide it.
    if (request.headers.has("authorization"))
      return safeError(403, "Open this page in a signed-in browser.");
    if (request.method === "POST") {
      const origin = request.headers.get("origin");
      if (
        !origin ||
        origin !== url.origin ||
        !(env.CLERK_AUTHORIZED_PARTIES ?? "")
          .split(",")
          .map((s) => s.trim())
          .includes(origin)
      ) {
        return connectErrorResponse(403, "csrf_rejected", "This request could not be verified.");
      }
      if (
        request.headers.get("content-type")?.split(";")[0].trim() !==
        "application/x-www-form-urlencoded"
      ) {
        return connectErrorResponse(400, "invalid_request", "A form request is required.");
      }
    }
  }

  // The authorized-party allowlist comes from configuration only; it is
  // never overridden with the untrusted request origin.
  const outcome = await authenticate(request, env, repo);

  switch (outcome.kind) {
    case "authenticated": {
      const { session } = outcome;
      // Account recovery is public UI, not admission to an inactive workspace.
      if (
        path === "/sign-in" &&
        (url.searchParams.get("switch") === "1" || url.searchParams.get("expired") === "1")
      ) {
        const config = buildHtmlConfig(env);
        const headers = new Headers(outcome.headers);
        headers.set("Content-Type", "text/html; charset=utf-8");
        for (const [name, value] of Object.entries(securityHeaders(config.clerkDomain)))
          headers.set(name, value);
        return new Response(
          renderSignIn(
            config,
            safeWorkspaceReturn(url.searchParams.get("returnTo") ?? undefined),
            true,
          ),
          { headers },
        );
      }
      if (session.tenant.status !== "active") {
        if (isBrowserGoogleCallback(request, path)) {
          return browserCallbackNotice(
            403,
            "Workspace unavailable",
            "This workspace is not available. Please contact support if you believe this is an error.",
          );
        }
        return safeError(403, "Tenant access is not available.");
      }
      // Handshake completion can be signed-in while still carrying the
      // SDK's session cookie directives and redirect back to the clean URL.
      if (outcome.headers.has("location")) {
        return new Response(null, { status: 307, headers: outcome.headers });
      }
      if (approvalId) {
        const approvalResponse = await handleActionApprovalPage(
          request,
          env,
          repo,
          session,
          approvalId,
          url,
        );
        // Preserve any Clerk session-cookie directives from the SDK result.
        const headers = new Headers(approvalResponse.headers);
        for (const [name, value] of outcome.headers.entries()) {
          if (name.toLowerCase() === "set-cookie") headers.append(name, value);
        }
        return new Response(approvalResponse.body, {
          status: approvalResponse.status,
          statusText: approvalResponse.statusText,
          headers,
        });
      }
      if (path === "/api/tenant") {
        return Response.json(
          { status: session.tenant.status, userId: session.userId },
          { headers: outcome.headers },
        );
      }
      if (path === "/api/activity") {
        if (request.method !== "GET") return safeError(405, "Unsupported request for this route.");
        return Response.json(await activityView(repo, session.tenant.id), {
          headers: { ...securityHeaders(), "Cache-Control": "no-store" },
        });
      }
      if (path === "/api/google/resources") {
        const result = await listResources(repo, {
          userId: session.userId,
          sessionId: session.sessionId,
          tenantId: session.tenant.id,
        });
        return Response.json(result, { headers: securityHeaders() });
      }
      if (path === "/api/google/tools") {
        const context = {
          userId: session.userId,
          sessionId: session.sessionId,
          tenantId: session.tenant.id,
        };
        try {
          if (request.method === "GET") {
            return Response.json(
              await toolPermissionView(repo, context, url.searchParams.get("connectionId") ?? ""),
              { headers: securityHeaders() },
            );
          }
          if (request.method === "POST") {
            let body: Record<string, unknown>;
            try {
              body = (await request.json()) as Record<string, unknown>;
            } catch {
              throw new ConnectError("invalid_request", 400);
            }
            if (
              !body ||
              Array.isArray(body) ||
              typeof body.connectionId !== "string" ||
              Object.keys(body).some((key) => !["connectionId", "grants"].includes(key))
            ) {
              throw new ConnectError("invalid_request", 400);
            }
            return Response.json(
              await saveToolPermissions(repo, context, body.connectionId, body.grants),
              { headers: securityHeaders() },
            );
          }
          return safeError(405, "Unsupported request for this route.");
        } catch (error) {
          if (error instanceof ConnectError)
            return connectErrorResponse(error.status, error.code, error.message);
          throw error;
        }
      }
      if (path === "/api/google/grants" && request.method === "POST") {
        let body: Record<string, unknown> = {};
        try {
          const raw = await request.text();
          const parsed = raw ? (JSON.parse(raw) as unknown) : null;
          if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error("invalid shape");
          }
          body = parsed as Record<string, unknown>;
        } catch {
          return safeError(400, "The Google access request was invalid.");
        }
        const connectionId = String(body.connectionId ?? "").trim();
        if (!connectionId) {
          return safeError(404, "That Google connection no longer exists.");
        }
        let result: unknown;
        try {
          result = await saveResourceGrants(
            repo,
            { userId: session.userId, sessionId: session.sessionId, tenantId: session.tenant.id },
            connectionId,
            body,
          );
        } catch (error) {
          if (error instanceof ConnectError) {
            return connectErrorResponse(error.status, error.code, error.message);
          }
          throw error;
        }
        return Response.json(result, { headers: securityHeaders() });
      }
      const isGoogleRoute = Boolean(connectionAction) || GOOGLE_API_PATHS.includes(path);
      if (isGoogleRoute) {
        const connectResponse = await handleGoogleRoute(
          request,
          env,
          repo,
          { userId: session.userId, sessionId: session.sessionId, tenantId: session.tenant.id },
          path,
          Boolean(connectionAction),
          url,
        );
        // Preserve any Clerk session-cookie directives from the SDK result.
        const headers = new Headers(connectResponse.headers);
        for (const [name, value] of outcome.headers.entries()) {
          if (name.toLowerCase() === "set-cookie") headers.append(name, value);
        }
        return new Response(connectResponse.body, {
          status: connectResponse.status,
          statusText: connectResponse.statusText,
          headers,
        });
      }
      const htmlConfig = buildHtmlConfig(env);
      if (path === "/sign-in") {
        const headers = new Headers(outcome.headers);
        if (url.searchParams.get("switch") === "1" || url.searchParams.get("expired") === "1") {
          headers.set("Content-Type", "text/html; charset=utf-8");
          for (const [name, value] of Object.entries(securityHeaders(htmlConfig.clerkDomain)))
            headers.set(name, value);
          return new Response(
            renderSignIn(
              htmlConfig,
              safeWorkspaceReturn(url.searchParams.get("returnTo") ?? undefined),
              true,
            ),
            { headers },
          );
        }
        headers.set("Location", safeWorkspaceReturn(url.searchParams.get("returnTo") ?? undefined));
        return new Response(null, { status: 303, headers });
      }
      const headers = new Headers(outcome.headers);
      for (const [name, value] of Object.entries(securityHeaders(htmlConfig.clerkDomain))) {
        headers.set(name, value);
      }
      if (!isWorkspacePath(path) || request.method !== "GET") {
        headers.set("Allow", "GET");
        return new Response(null, { status: 405, headers });
      }
      return renderWorkspacePage(
        env.ASSETS,
        url,
        htmlConfig,
        headers,
        parseSettingsFocus(url.searchParams),
      );
    }
    case "handshake":
      return new Response(null, { status: 307, headers: outcome.headers });
    case "unauthenticated": {
      if (isBrowserGoogleCallback(request, path)) {
        return browserCallbackNotice(
          401,
          "Session ended",
          "Your session has ended. Sign in again, then reconnect your Google account.",
        );
      }
      if (approvalId) {
        if (request.method !== "GET") return safeError(401, "Authentication required.");
        const htmlConfig = buildHtmlConfig(env);
        if (!htmlConfig.clerkDomain || !htmlConfig.publishableKey) {
          return new Response(renderAccessState("unavailable", path), {
            status: 503,
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "no-store",
              ...securityHeaders(),
            },
          });
        }
        return new Response(renderSignIn(htmlConfig, path), {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            ...securityHeaders(htmlConfig.clerkDomain),
          },
        });
      }
      if (
        path === "/api/tenant" ||
        path === "/api/activity" ||
        GOOGLE_API_PATHS.includes(path) ||
        connectionAction
      ) {
        return safeError(401, "Authentication required.");
      }
      const htmlConfig = buildHtmlConfig(env);
      if (path === "/")
        return new Response(renderLanding(), {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            ...securityHeaders(),
          },
        });
      if (!htmlConfig.clerkDomain || !htmlConfig.publishableKey) {
        return new Response(renderAccessState("unavailable", "/sign-in"), {
          status: 503,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            ...securityHeaders(),
          },
        });
      }
      return new Response(
        renderSignIn(
          htmlConfig,
          safeWorkspaceReturn(
            url.searchParams.get("returnTo") ?? (isWorkspacePath(path) ? path : undefined),
          ),
        ),
        {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            ...securityHeaders(htmlConfig.clerkDomain),
          },
        },
      );
    }
    case "error":
      if (isBrowserGoogleCallback(request, path)) {
        return browserCallbackNotice(
          outcome.status,
          outcome.status === 503 ? "Sign-in unavailable" : "Session check failed",
          outcome.status === 503
            ? "Sign-in is not available right now. Please try again later."
            : "We could not verify your sign-in session. Please try again in a moment.",
        );
      }
      if (path === "/sign-in") {
        const config = buildHtmlConfig(env);
        if (config.clerkDomain && config.publishableKey)
          return new Response(
            renderSignIn(
              config,
              safeWorkspaceReturn(url.searchParams.get("returnTo") ?? undefined),
              url.searchParams.has("expired") || url.searchParams.has("switch"),
            ),
            {
              headers: {
                "Content-Type": "text/html; charset=utf-8",
                ...securityHeaders(config.clerkDomain),
              },
            },
          );
      }
      if (path === "/" || path === "/sign-in")
        return new Response(
          renderAccessState(outcome.status === 401 ? "expired" : "unavailable", path),
          {
            status: outcome.status,
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "no-store",
              ...securityHeaders(),
            },
          },
        );
      return safeError(outcome.status, outcome.message);
  }
}

async function handleGoogleRoute(
  request: Request,
  env: Env,
  repo: HostedRepository,
  session: ConnectSession,
  path: string,
  isConnectionAction: boolean,
  url: URL,
): Promise<Response> {
  const browserCallback = isBrowserGoogleCallback(request, path);
  const browserResult = (code: string, connectionId = ""): Response => {
    const query = new URLSearchParams({ google: code });
    if (connectionId) query.set("connection", connectionId);
    return new Response(null, {
      status: 303,
      headers: {
        Location: "/?" + query.toString(),
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  };
  const depsOutcome = buildConnectDeps(env, repo);
  if (!depsOutcome.ok) {
    return browserCallback
      ? browserResult(depsOutcome.code)
      : connectErrorResponse(503, depsOutcome.code, depsOutcome.message);
  }
  const deps = depsOutcome.deps;

  try {
    if (request.method === "POST" && path === "/api/google/picker/start") {
      const body = (await request.json()) as Record<string, unknown>;
      if (
        typeof body.connectionId !== "string" ||
        Object.keys(body).some((key) => key !== "connectionId")
      )
        throw new ConnectError("invalid_request", 400);
      const result = await startPicker(deps, session, body.connectionId, {
        apiKey: env.GOG_GOOGLE_PICKER_API_KEY ?? "",
        appId: env.GOG_GOOGLE_PICKER_APP_ID ?? "",
      });
      return Response.json(result, {
        headers: {
          ...securityHeaders(),
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
        },
      });
    }
    if (request.method === "POST" && path === "/api/google/picker/complete") {
      const result = await completePicker(deps, session, await request.json());
      return Response.json(result, {
        headers: { ...securityHeaders(), "Cache-Control": "no-store" },
      });
    }
    if (request.method === "GET" && path === "/api/google/connections") {
      const result = await listConnections(deps, session);
      return Response.json(result, { headers: securityHeaders() });
    }
    if (request.method === "POST" && path === "/api/google/connect") {
      let body: Record<string, unknown> = {};
      try {
        const raw = await request.text();
        if (raw) {
          const parsed = JSON.parse(raw) as unknown;
          if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
            body = parsed as Record<string, unknown>;
          } else {
            throw new Error("invalid shape");
          }
        } else {
          throw new Error("missing JSON");
        }
      } catch {
        return connectErrorResponse(
          400,
          "invalid_request",
          "The Google connection request was invalid.",
        );
      }
      const result = await startConnect(deps, session, body);
      return Response.json(result, { headers: securityHeaders() });
    }
    if (request.method === "GET" && path === "/oauth/google/callback") {
      const result = await completeCallback(deps, session, url.searchParams);
      return browserCallback
        ? browserResult("connected", result.connection.id)
        : Response.json(result, { headers: securityHeaders() });
    }
    if (isConnectionAction) {
      const match = GOOGLE_CONNECTION_ACTION.exec(path)!;
      const connectionId = decodeURIComponent(match[1] ?? "").trim();
      if (!connectionId) {
        return connectErrorResponse(
          404,
          "connection_not_found",
          "That Google connection no longer exists.",
        );
      }
      if (request.method === "POST" && match[2] === "disconnect") {
        await disconnect(deps, session, connectionId);
        return Response.json({ ok: true }, { headers: securityHeaders() });
      }
      if (request.method === "POST" && match[2] === "refresh") {
        const connection = await refreshConnection(deps, session, connectionId);
        return Response.json({ connection }, { headers: securityHeaders() });
      }
      if (request.method === "POST" && match[2] === "discover") {
        const result = await discoverConnection(deps, session, connectionId);
        return Response.json(result, { headers: securityHeaders() });
      }
      if (request.method === "POST" && match[2] === "access") {
        const body = (await request.json()) as Record<string, unknown>;
        if (
          body === null ||
          typeof body !== "object" ||
          Array.isArray(body) ||
          Object.keys(body).some((key) => key !== "mode" && key !== "allowDestructive") ||
          (body.mode === undefined && body.allowDestructive === undefined)
        )
          throw new ConnectError("invalid_request", 400);
        const connection =
          body.mode !== undefined
            ? await setConnectionAccessMode(repo, session, connectionId, body)
            : await setConnectionDestructivePermission(repo, session, connectionId, body);
        return Response.json({ connection }, { headers: securityHeaders() });
      }
    }
    return connectErrorResponse(405, "invalid_request", "Unsupported request for this route.");
  } catch (error) {
    if (error instanceof ConnectError) {
      return browserCallback
        ? browserResult(error.code)
        : connectErrorResponse(error.status, error.code, error.message);
    }
    if (browserCallback) return browserResult("internal_error");
    return connectErrorResponse(
      500,
      "internal_error",
      "Something went wrong connecting your Google account.",
    );
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const canonical = canonicalPageRedirect(request, env);
    if (canonical) return canonical;
    const repo = new HostedRepository(env.DB);
    try {
      const chatResponse = await handleChat(request, env, repo);
      if (chatResponse) return chatResponse;
      if (
        new URL(request.url).pathname.startsWith("/assets/") &&
        env.ASSETS &&
        request.method === "GET"
      ) {
        return env.ASSETS.fetch(request);
      }
      return await handleRoute(request, env, repo);
    } catch {
      if (isBrowserGoogleCallback(request, new URL(request.url).pathname)) {
        return browserCallbackNotice(
          500,
          "Unexpected error",
          "Something went wrong. Please try again later.",
        );
      }
      return safeError(500, "Internal error.");
    }
  },
};

const BROWSER_PAGES = new Set<string>([
  ...WORKSPACE_PATHS,
  ...Object.keys(LEGACY_WORKSPACE_PATHS),
  "/chat",
  "/sign-in",
  "/about",
  "/request-access",
]);
/**
 * Browser pages on any other host (the workers.dev address) move to the
 * canonical origin: production Clerk only signs in there. Machine routes
 * (MCP, OAuth, API, runner identity) are never redirected.
 */
function canonicalPageRedirect(request: Request, env: Env): Response | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const url = new URL(request.url);
  if (
    !url.hostname.endsWith(".workers.dev") ||
    (!BROWSER_PAGES.has(url.pathname) && !actionApprovalId(url.pathname))
  )
    return null;
  let origin: string;
  try {
    const configured = new URL((env.GOG_HOSTED_CANONICAL_ORIGIN ?? "").trim());
    if (configured.protocol !== "https:" || configured.pathname !== "/") return null;
    origin = configured.origin;
  } catch {
    return null;
  }
  if (origin === url.origin) return null;
  return new Response(null, {
    status: 308,
    headers: { Location: origin + url.pathname + url.search, "Cache-Control": "no-store" },
  });
}

function buildHtmlConfig(env: Env): HtmlConfig {
  const publishableKey = env.CLERK_PUBLISHABLE_KEY ?? "";
  let mcpOrigin = "";
  try {
    const configured = new URL((env.GOG_HOSTED_CANONICAL_ORIGIN ?? "").trim());
    // The operator configuration is the only authority for the public MCP
    // address. Host/forwarded-client headers are never used.
    if (configured.protocol === "https:" && configured.pathname === "/") {
      mcpOrigin = configured.origin;
    }
  } catch {
    mcpOrigin = "";
  }
  return {
    publishableKey,
    authorizedParties: [],
    clerkDomain: deriveClerkDomain(publishableKey),
    mcpOrigin,
    webmcpOriginTrialToken: env.GOG_WEBMCP_ORIGIN_TRIAL_TOKEN,
  };
}
