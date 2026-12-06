import { describe, expect, it } from "vitest";
import type { Fetcher } from "@cloudflare/workers-types";
import { canonicalHttpsOrigin, originTrialHeader } from "./origin-trial.js";
import type { HtmlConfig } from "./html.js";
import { renderWorkspacePage } from "./workspace-page.js";

const ORIGIN = "https://gog-marketing.rajeevg.com";
const TOKEN = "origin-trial-placeholder-not-a-real-token";

const config: HtmlConfig = {
  publishableKey: "pk_test_fixture",
  authorizedParties: [ORIGIN],
  clerkDomain: "",
  mcpOrigin: ORIGIN,
};

const assets = {
  fetch: async () =>
    new Response('<!doctype html><html><head></head><body><div id="root"></div></body></html>', {
      headers: { "content-type": "text/html" },
    }),
} as unknown as Fetcher;

describe("WebMCP origin-trial delivery (#155)", () => {
  it("omits the header when no token is configured", () => {
    expect(originTrialHeader(new URL(ORIGIN + "/"), ORIGIN, undefined)).toEqual({});
    expect(originTrialHeader(new URL(ORIGIN + "/"), ORIGIN, "  ")).toEqual({});
  });

  it("sends the token only for the exact configured HTTPS origin", () => {
    expect(originTrialHeader(new URL(ORIGIN + "/chat?thread=1"), ORIGIN, TOKEN)).toEqual({
      "Origin-Trial": TOKEN,
    });
    expect(
      originTrialHeader(new URL("https://gog-marketing.rajeev-sgill.workers.dev/"), ORIGIN, TOKEN),
    ).toEqual({});
    expect(originTrialHeader(new URL("https://other.example/"), ORIGIN, TOKEN)).toEqual({});
    expect(originTrialHeader(new URL("http://gog-marketing.rajeevg.com/"), ORIGIN, TOKEN)).toEqual(
      {},
    );
  });

  it("rejects malformed tokens and non-bare canonical origins", () => {
    expect(originTrialHeader(new URL(ORIGIN + "/"), ORIGIN, "has space")).toEqual({});
    expect(originTrialHeader(new URL(ORIGIN + "/"), ORIGIN, "<script>")).toEqual({});
    expect(originTrialHeader(new URL(ORIGIN + "/"), ORIGIN, "x".repeat(16_385))).toEqual({});
    expect(
      originTrialHeader(new URL(ORIGIN + "/"), "https://gog-marketing.rajeevg.com/path", TOKEN),
    ).toEqual({});
    expect(canonicalHttpsOrigin("http://gog-marketing.rajeevg.com")).toBe("");
    expect(canonicalHttpsOrigin("not a url")).toBe("");
    expect(canonicalHttpsOrigin(ORIGIN)).toBe(ORIGIN);
  });

  it("sets the header on signed-in workspace HTML only when configured and matching", async () => {
    const response = await renderWorkspacePage(
      assets,
      new URL(ORIGIN + "/settings/data"),
      { ...config, webmcpOriginTrialToken: TOKEN },
      new Headers(),
    );
    expect(response.headers.get("Origin-Trial")).toBe(TOKEN);

    const unset = await renderWorkspacePage(
      assets,
      new URL(ORIGIN + "/settings/data"),
      config,
      new Headers(),
    );
    expect(unset.headers.get("Origin-Trial")).toBeNull();

    const mismatch = await renderWorkspacePage(
      assets,
      new URL("https://other.example/settings/data"),
      { ...config, webmcpOriginTrialToken: TOKEN },
      new Headers(),
    );
    expect(mismatch.headers.get("Origin-Trial")).toBeNull();
  });
});
