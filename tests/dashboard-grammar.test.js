import { describe, test, expect } from "bun:test";
import { dashboardGrammarCli, formatDashboardGrammar } from "../src/dashboard-grammar.js";

const fakeFetch = (routes) => async (url) => {
  const path = new URL(url).pathname;
  const route = routes[path];
  if (!route) return new Response("nope", { status: 404 });
  return new Response(route.body, { status: route.status || 200 });
};

describe("casu dashboard-grammar", () => {
  test("health reads healthz", async () => {
    const out = await dashboardGrammarCli(["health"], {
      base: "https://example.invalid",
      fetch: fakeFetch({ "/healthz": { body: JSON.stringify({ ok: true, service: "dashboard-grammar", instances: 1 }) } }),
    });
    expect(out.ok).toBe(true);
    expect(formatDashboardGrammar(out)).toContain("●");
  });

  test("doctor flags a public view that is on", async () => {
    const out = await dashboardGrammarCli(["doctor"], {
      base: "https://example.invalid",
      fetch: fakeFetch({
        "/healthz": { body: JSON.stringify({ ok: true, service: "dashboard-grammar", instances: 1 }) },
        "/login": { body: "og:image use passkey" },
        "/og.png": { body: "png" },
        "/view/demo": { body: "public!", status: 200 },
        "/api/me": { body: "{}", status: 401 },
      }),
    });
    expect(out.ok).toBe(false);
    expect(out.flags).toContain("▲ public view off by default");
  });

  test("list-components needs a wiring token, then maps mcp result", async () => {
    const missing = await dashboardGrammarCli(["list-components"], { token: null, tokenPath: "/nonexistent" });
    expect(missing.ok).toBe(false);
    expect(missing.error).toContain("wiring token missing");
    const out = await dashboardGrammarCli(["list-components"], {
      base: "https://example.invalid", token: "test-token",
      fetch: fakeFetch({ "/mcp": { body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: {
        isError: false,
        structuredContent: { components: [{ id: "task-list", source: "global", dataShape: "list-of-records" }], overlay: [] },
      } }) } }),
    });
    expect(out.ok).toBe(true);
    expect(out.components).toEqual([{ id: "task-list", source: "global", dataShape: "list-of-records" }]);
  });
});
