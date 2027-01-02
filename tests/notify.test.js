import { test, expect } from "bun:test";
import { publish, TOPICS } from "../src/notify.js";

const fakeFetch = (capture) => async (url, opts) => {
  capture.url = url; capture.opts = opts;
  return { ok: true, status: 200, json: async () => ({ id: "abc" }) };
};

test("topics are the four first alert topics", () => {
  expect(Object.keys(TOPICS).sort()).toEqual(
    ["blocked-on-oz", "deploy", "doctor-red", "queue-done"]);
});

test("publish posts with bearer token, defaults, click", async () => {
  const c = {};
  const out = await publish("deploy", "ntfy live", {
    token: "tk_test", fetchImpl: fakeFetch(c) });
  expect(out).toEqual({ topic: "deploy", id: "abc", ok: true });
  expect(c.url.endsWith("/deploy")).toBe(true);
  expect(c.opts.headers.authorization).toBe("Bearer tk_test");
  expect(c.opts.headers.priority).toBe("2");
  expect(c.opts.headers.click).toContain("casuconsulto.click");
  expect(c.opts.body).toBe("ntfy live");
});

test("unknown topic refused by name", async () => {
  await expect(publish("nope", "x", { token: "t" }))
    .rejects.toThrow("notify topic unknown: nope");
});

test("missing token refused by name", async () => {
  await expect(publish("deploy", "x", {
    token: null, env: { CASU_NTFY_TOKEN_FILE: "/nonexistent" } }))
    .rejects.toThrow("publisher token missing");
});
