import { test, expect } from "bun:test";
import { harnessCli, formatHarness } from "../src/harness.js";

const fixture = (routes) => async (url) => {
  const path = new URL(url).pathname;
  const r = routes[path];
  if (!r) return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
  return new Response(JSON.stringify(r.body), { status: r.status || 200 });
};
const env = (state, data) => ({ state, source: "fixture archive", fetched_at: "2026-12-31T00:00:00Z", data });

test("doctor ok when health + archive probe answer", async () => {
  const fetchImpl = fixture({
    "/health": { body: { status: "ok", providers: [{ name: "gemini" }] } },
    "/api/archive/search": { body: env("empty", { hits: [] }) },
  });
  const r = await harnessCli(["doctor"], { fetchImpl });
  expect(r.ok).toBe(true);
  expect(r.archive_state).toBe("empty");
  expect(formatHarness(r)).toContain("ok: status=ok");
});

test("doctor flags unavailable harness by name", async () => {
  const fetchImpl = async () => { throw new Error("connection refused"); };
  const r = await harnessCli(["doctor"], { fetchImpl });
  expect(r.ok).toBe(false);
  expect(r.flags[0]).toContain("harness-unavailable");
});

test("archive search empty distinct from unavailable", async () => {
  const empty = await harnessCli(["archive", "search", "x"], {
    fetchImpl: fixture({ "/api/archive/search": { body: env("empty", { hits: [] }) } }) });
  expect(empty.state).toBe("empty");
  expect(empty.ok).toBe(true);
  const down = await harnessCli(["archive", "search", "x"], {
    fetchImpl: fixture({ "/api/archive/search": { status: 503, body: env("unavailable", { error: "archive disabled" }) } }) });
  expect(down.state).toBe("unavailable");
  expect(down.ok).toBe(false);
});

test("models empty state, usage passes through", async () => {
  const fetchImpl = fixture({
    "/v1/models": { body: { object: "list", data: [] } },
    "/usage": { body: { period: "daily", totals: {} } },
  });
  expect((await harnessCli(["models"], { fetchImpl })).state).toBe("empty");
  expect((await harnessCli(["usage", "--period", "daily"], { fetchImpl })).state).toBe("ok");
});

test("bad subcommand is a usage error, not empty", async () => {
  const r = await harnessCli(["archive", "bogus"]);
  expect(r.ok).toBe(false);
  expect(r.error).toContain("usage:");
});
