import { expect, test } from "bun:test";
import { createLogger, loggerFromEnv } from "../src/log-producer.js";

const okFetch = (calls) => async (url, opts) => {
  calls.push({ url, opts, body: JSON.parse(opts.body) });
  return { ok: true, status: 200,
    json: async () => ({ ok: true, accepted: 1, fingerprints: ["fp1"] }) };
};

test("producer batches, redacts, debug stays local", async () => {
  const calls = [], local = [];
  const log = createLogger({ property: "hub", token: "t-hub",
    url: "https://api.example/casu", fetchFn: okFetch(calls),
    batchSize: 10, flushMs: 0, localSink: (e) => local.push(e) });
  log.error("fetch-fail", "upstream token=abc123 down", { route: "/", api_key: "xyz" }, "tx-1");
  log.warning("slow", "p95 high");
  log.debug("trace", "local only");
  expect(local.length).toBe(1);
  expect(calls.length).toBe(0);
  const out = await log.flush();
  expect(out.sent).toBe(2);
  expect(calls[0].url).toBe("https://api.example/casu/logs/ingest");
  expect(calls[0].opts.headers.authorization).toBe("Bearer t-hub");
  const [e1] = calls[0].body.events;
  expect(e1.property).toBe("hub");
  expect(e1.msg).not.toContain("abc123");
  expect(e1.fields.api_key).toBe("[redacted]");
  expect(e1.trace).toBe("tx-1");
  expect(calls[0].body.events.some((e) => e.level === "debug")).toBe(false);
});

test("producer failure buffers, never throws at log site, drops counted", async () => {
  let fail = true;
  const log = createLogger({ property: "hub", token: "t",
    fetchFn: async () => { if (fail) throw new Error("down");
      return { ok: true, json: async () => ({ ok: true, fingerprints: [] }) }; },
    batchSize: 100, flushMs: 0, bufferMax: 3 });
  log.info("boot", "a"); log.info("boot", "b");
  const r1 = await log.flush();
  expect(r1.error).toContain("down");
  expect(r1.buffered).toBe(2);
  log.info("boot", "c"); log.info("boot", "d"); log.info("boot", "e");
  expect(log.stats().buffered).toBeLessThanOrEqual(3);
  expect(log.stats().dropped).toBeGreaterThan(0);
  fail = false;
  const r2 = await log.close();
  expect(r2.buffered).toBe(0);
});

test("producer validation + env wiring fail loud", () => {
  expect(() => createLogger({ property: "hub" })).toThrow(/token/);
  expect(() => createLogger({ token: "t" })).toThrow(/property/);
  const log = loggerFromEnv("hub",
    { CASU_LOGS_TOKEN: "t", CASU_LOGS_URL: "https://x/casu" },
    { fetchFn: okFetch([]), flushMs: 0 });
  expect(() => log.log("fatal", "k", "m")).toThrow(/unknown level/);
  expect(() => log.error("", "m")).toThrow(/kind/);
  expect(() => loggerFromEnv("hub", {})).toThrow(/token/);
});
