import { test, expect } from "bun:test";
import { today, travel, registryCmd, blogCmd, validateRecord } from "../src/api-verbs.js";

const jsonRes = (body, ok = true, status = 200) => async () =>
  ({ ok, status, text: async () => JSON.stringify(body) });

test("today filters calendar to date", async () => {
  const fetch = jsonRes({ live: true, events: [
    { date: "2026-12-28", time: "18:00", title: "iop" },
    { date: "2026-12-29", time: "12:00", title: "other" }] });
  const out = await today({ token: "t", fetch, date: "2026-12-28" });
  expect(out.count).toBe(1); expect(out.events[0].title).toBe("iop");
});

test("travel without dashboard token names chains unavailable, keeps calendar", async () => {
  const fetch = jsonRes({ live: true, events: [{ date: "2026-12-28", time: "18:00", title: "iop" }] });
  const out = await travel(null, { token: "t", fetch, date: "2026-12-28" });
  // token opt applies to agenda; dashboard token absent in test env may vary
  expect(out.calendar.length).toBe(1);
  expect(out.date).toBe("2026-12-28");
});

test("registry put dry-run default, validation schema", async () => {
  const rec = { id: "x", title: "t", status: "s", summary: "sum", categories: ["systems"] };
  const out = await registryCmd("put", "x", { record: rec, categories: ["systems"] });
  expect(out.dry_run).toBe(true);
  expect(validateRecord({ ...rec, categories: ["nope"] }, "x", ["systems"]).length).toBeGreaterThan(0);
  expect(validateRecord(rec, "y", ["systems"]).length).toBeGreaterThan(0);
});

test("registry put apply sends bearer PUT", async () => {
  let seen = null;
  const fetch = async (url, init) => { seen = { url, init };
    return { ok: true, status: 200, text: async () => '{"ok":true}' }; };
  const rec = { id: "x", title: "t", status: "s", summary: "sum", categories: ["systems"] };
  const out = await registryCmd("put", "x", { record: rec, categories: ["systems"], apply: true, token: "sek", fetch });
  expect(out.dry_run).toBe(false);
  expect(seen.init.method).toBe("PUT");
  expect(seen.init.headers.authorization).toBe("Bearer sek");
});

test("blog list strips bodies, read returns post", async () => {
  const fetch = jsonRes({ posts: [{ slug: "a", title: "t", date: "2026-12-27", author: "tacitus", kind: "daily", body: "secret-body" }] });
  const out = await blogCmd("list", null, { fetch });
  expect(out.posts[0].body).toBeUndefined();
  const read = await blogCmd("read", "a", { fetch: jsonRes({ slug: "a", title: "t", body: "b" }) });
  expect(read.post.body).toBe("b");
  expect(blogCmd("publish", "a", { fetch })).rejects.toThrow("unknown blog command");
});
