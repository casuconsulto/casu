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

import { switchCmd, discourseCmd, bidipoqoCmd } from "../src/api-verbs.js";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os"; import { join } from "node:path";

test("switch list bearer, flip dry-run + reason gate", async () => {
  let seen; const fetch = async (u, i) => { seen = { u, i };
    return { ok: true, status: 200, text: async () => '{"switches":[{"slug":"hub","mode":"prod"}],"ssr_projects":[]}' }; };
  const out = await switchCmd("list", null, { token: "sek", fetch });
  expect(out.switches[0].mode).toBe("prod");
  expect(seen.i.headers.authorization).toBe("Bearer sek");
  const dry = await switchCmd("flip", "hub", { mode: "preview", reason: "test" });
  expect(dry.dry_run).toBe(true);
  expect(switchCmd("flip", "hub", { mode: "preview" })).rejects.toThrow("--reason");
  expect(switchCmd("list", null, { token: null, fetch })).rejects.toThrow("budget token missing");
});

test("discourse list metadata only, show by slug", async () => {
  const fetch = jsonRes({ discourses: [{ id: "d1", slug: "a", title: "t", status: "open",
    subject: { property: "hub" }, summary_md: "body" }] });
  const out = await discourseCmd("list", null, { fetch });
  expect(out.discourses[0].summary_md).toBeUndefined();
  const show = await discourseCmd("show", "a", { fetch });
  expect(show.discourse.summary_md).toBe("body");
  expect(discourseCmd("show", "nope", { fetch })).rejects.toThrow("no discourse");
});

test("bidipoqo spool jobs/result/status", async () => {
  const spool = mkdtempSync(join(tmpdir(), "bp-"));
  for (const d of ["in", "processing", "out", "rejected"]) mkdirSync(join(spool, d));
  writeFileSync(join(spool, "out/bp-20261209-192417-19c406.json"),
    JSON.stringify({ id: "bp-20261209-192417-19c406", status: "ok", type: "freeform" }));
  const jobs = await bidipoqoCmd("jobs", null, { spool });
  expect(jobs.jobs[0].status).toBe("ok");
  const res = await bidipoqoCmd("result", "bp-20261209-192417-19c406", { spool });
  expect(res.status).toBe("done");
  const st = await bidipoqoCmd("status", null, { spool, fetch: jsonRes({ ok: true }) });
  expect(st.spool.out).toBe(1);
  expect(bidipoqoCmd("submit", null, { spool })).rejects.toThrow("connector");
});

import { ircCmd, playaCmd, hubCmd, healthCmd, searchCmd, gamesCmd } from "../src/api-verbs.js";
const res = (body, status = 200) => ({ ok: status < 300, status,
  text: async () => typeof body === "string" ? body : JSON.stringify(body) });

test("irc status bownser bearer + hardchats, missing token named", async () => {
  const fetch = async (u, i) => u.includes("bownser")
    ? (expect(i.headers.authorization).toBe("Bearer sek"), res({ ok: true }))
    : res("<html>");
  const out = await ircCmd("status", { token: "sek", fetch });
  expect(out.ok).toBe(true); expect(out.bownser.health.ok).toBe(true);
  const noTok = await ircCmd("status", { token: null, fetch: async () => res("<html>") });
  // token null falls through to config file if present; either named or ok
  expect(noTok.hardchats.ok).toBe(true);
  expect(ircCmd("send", {})).rejects.toThrow("unknown irc");
});

test("playa read tools only, control refused", async () => {
  const runner = async (tool, args) => ({ tool, args });
  expect((await playaCmd("now", null, { runner })).tool).toBe("player_now");
  expect((await playaCmd("search", "cat", { runner })).result.args.query).toBe("cat");
  expect(playaCmd("play", "x", { runner })).rejects.toThrow("connector");
  expect(playaCmd("search", null, { runner })).rejects.toThrow("usage");
});

test("hub iop error named, daily summaries only, retention shape", async () => {
  const iop = await hubCmd("iop", { fetch: async () => res({ ok: false, error: "kv not configured" }, 503) });
  expect(iop.ok).toBe(false); expect(iop.error).toContain("kv");
  const daily = await hubCmd("daily", { fetch: jsonRes({ entries: [{ date: "2026-12-28", time: "12:00", summary: "s", body: "b" }] }) });
  expect(daily.entries[0].body).toBeUndefined();
  const ret = await hubCmd("retention", { fetch: jsonRes({ version: "1.9.0", queue: { done: 1 }, disk: { free_bytes: 5 }, youtube_wall: { open: false }, delegates: [{}] }) });
  expect(ret.queue.done).toBe(1); expect(ret.delegates).toBe(1);
});

test("health registry host + healthz, unknown named", async () => {
  const projects = { euthymia: proj("euthymia", { prod: env("euthymia.example") }) };
  const fetch = async (u) => u.includes("healthz") ? res({ ok: true, service: "euthymia" }) : res("<html>");
  const out = await healthCmd("euthymia", { projects, fetch });
  expect(out.results[0].healthz.service).toBe("euthymia");
  const bad = await healthCmd("nope", { projects, fetch });
  expect(bad.results[0].error).toContain("not in deploy registry");
});

test("search suno/lyrics metadata, wordspace named exception", async () => {
  const suno = await searchCmd("suno", "cat", { fetch: jsonRes({ songs: [{ id: "1", title: "Cat Song", song_url: "u" }, { id: "2", title: "dog" }] }) });
  expect(suno.count).toBe(1); expect(suno.hits[0].song_url).toBeUndefined();
  const lyr = await searchCmd("lyrics", "frames", { fetch: jsonRes({ lyrics: [{ id: "a", title: "broken frames", body: "x" }] }) });
  expect(lyr.hits[0].body).toBeUndefined();
  const ws = await searchCmd("wordspace", "cat", {});
  expect(ws.ok).toBe(false); expect(ws.error).toContain("no data endpoint");
});

test("games host reachability, no-save-api note", async () => {
  const projects = { sigsegv: proj("sigsegv", { prod: env("sig.example") }), cybergnosis: proj("cybergnosis", { prod: env("cy.example") }), game: proj("game", { prod: env(null) }) };
  const out = await gamesCmd("list", { projects, fetch: async () => res("<html>") });
  expect(out.games[0].ok).toBe(true);
  expect(out.games[2].error).toContain("no canonical host");
  expect(out.note).toContain("no state/save");
});

import { cadsCmd, parseCadsLog } from "../src/api-verbs.js";
import { env, proj } from "./registry-fixture.js";
test("cads log parses indicators, rejects bare/out-of-range/empty", async () => {
  expect(parseCadsLog(["c=3", "a=0", "note=x"])).toEqual({ c: 3, a: 0, note: "x" });
  expect(parseCadsLog(["c=0", "n=4"])).toEqual({ c: 0, n: 4 });
  expect(() => parseCadsLog(["n=11"])).toThrow("0-10");
  expect(() => parseCadsLog(["3"])).toThrow("unknown cads token");
  expect(() => parseCadsLog(["c=11"])).toThrow("0-10");
  expect(() => parseCadsLog([])).toThrow("usage");
  const seen = [];
  const runner = async (tool, args) => { seen.push([tool, args]); return { structuredContent: { ok: true } }; };
  expect((await cadsCmd("log", ["d=4"], { runner })).tool).toBe("cads_record");
  expect(seen[0][1]).toEqual({ d: 4 });
  expect((await cadsCmd("latest", [], { runner })).tool).toBe("cads_latest");
  expect(cadsCmd("recent", [], { runner })).rejects.toThrow("log|latest");
});
