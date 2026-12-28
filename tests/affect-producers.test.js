import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computeState, doctor, loadEvents } from "../src/affect.js";
import {
  buildReadout, captureAndPublish, correction, deployVerification, loadCountsFromState,
  loadPublishState, loadSnapshot, produce, produceAndPublish, produceCli,
  publishAfterEvent, publishReadout, tallyImport,
  unexaminedAgreement, verification,
} from "../src/affect-producers.js";
import { affectCli } from "../src/affect.js";

const dir = () => mkdtempSync(join(tmpdir(), "casu-affect-prod-"));
const T0 = "2026-12-22T12:00:00Z";

test("deploy success -> verified-live + staleness reset; failure -> deploy-failed", () => {
  const d = dir();
  const r = produce([deployVerification({ project: "x", ok: true, ref: "tok1", ts: T0 })], { dir: d });
  expect(r.counts).toEqual({ appended: 2, skipped: 0, rejected: 0 });
  let s = computeState(loadEvents({ dir: d }).events, { at: T0 });
  expect(s.dimensions.momentum.percent).toBe(25);
  expect(s.dimensions.staleness.percent).toBe(0); // verification resets
  produce([deployVerification({ project: "x", ok: false, ref: "tok2", ts: T0 })], { dir: d });
  s = computeState(loadEvents({ dir: d }).events, { at: T0 });
  expect(s.dimensions.friction.percent).toBe(13); // (1 - 0.5) / 4
  const kinds = loadEvents({ dir: d }).events.map((e) => e.kind);
  expect(kinds).toEqual(["verified-live", "verification", "deploy-failed"]);
  expect(loadEvents({ dir: d }).events[0].source).toBe("mechanism:deploy-verifier");
});

test("clean-ship without live proof does not reset staleness", () => {
  const d = dir();
  produce([deployVerification({ ok: true, verified: false, ref: "c1", ts: T0 })], { dir: d });
  const s = computeState(loadEvents({ dir: d }).events, { at: T0 });
  expect(s.dimensions.momentum.percent).toBe(25);
  expect(s.dimensions.staleness.percent).toBe(100);
});

test("idempotent dedupe by (kind, ref): re-run is a no-op", () => {
  const d = dir();
  const group = () => deployVerification({ ok: true, ref: "tok1", ts: T0 });
  produce([group()], { dir: d });
  const again = produce([group(), verification({ ref: "tok1:verification", ts: T0 })], { dir: d });
  expect(again.counts.appended).toBe(0);
  expect(again.counts.skipped).toBe(3);
  expect(loadEvents({ dir: d }).events.length).toBe(2);
});

test("partial progress: one bad input costs that input only", () => {
  const d = dir();
  const r = produce([
    correction({ ref: "m1", ts: T0 }),
    [{ kind: "clean-ship", source: "self", note: "battery trend", ref: "bad" }],
    unexaminedAgreement({ ref: "m2", ts: T0 }),
  ], { dir: d });
  expect(r.counts).toEqual({ appended: 2, skipped: 0, rejected: 1 });
  expect(r.rejected[0].error).toContain("privacy");
  expect(doctor({ dir: d }).ok).toBe(true);
});

test("explicit hooks are source:self; mechanism ref required", () => {
  const d = dir();
  produce([correction({ ref: "m1", ts: T0 })], { dir: d });
  expect(loadEvents({ dir: d }).events[0].source).toBe("self");
  expect(() => deployVerification({ ok: true })).toThrow(/ref/);
  expect(() => verification({})).toThrow(/ref/);
});

test("load snapshot counts only, from state shapes, titles never enter", () => {
  const d = dir();
  const counts = loadCountsFromState({
    open_loops: { owed_by_tacitus: [{ title: "secret-ish loop" }, { title: "x" }], owed_by_oz: 3 },
  });
  expect(counts).toEqual({ owed_by_tacitus: 2, owed_by_oz: 3 });
  produce([loadSnapshot({ ...counts, ts: T0 })], { dir: d });
  const raw = readFileSync(join(d, "events.jsonl"), "utf8");
  expect(raw).not.toContain("secret-ish");
  const s = computeState(loadEvents({ dir: d }).events, { at: T0 });
  expect(s.dimensions.load.percent).toBe(25); // (2+3)/20
  expect(s.load_detail).toEqual({ owed_by_tacitus: 2, owed_by_oz: 3 });
  expect(() => loadSnapshot({ owed_by_tacitus: -1, owed_by_oz: 0 })).toThrow(/count/);
  expect(() => loadCountsFromState({})).toThrow(/counts/);
});

test("tally import: correction/agreement kinds only, provenance + dedupe", () => {
  const d = dir();
  const rows = [
    { kind: "claim-corrected", ts: "2026-12-10T12:00:00Z", ref: "t1", provenance: "tally chat; gaps named" },
    { kind: "echo", ts: T0, ref: "t2", provenance: "echo tally" },
  ];
  const r = tallyImport(rows, { dir: d });
  expect(r.imported).toBe(1);
  expect(r.rejected.length).toBe(1);
  expect(r.rejected[0].error).toContain("baseline counts");
  expect(tallyImport(rows, { dir: d }).skipped_duplicates).toBe(1);
});

test("readout shape: shadow, percentages, evidence/confidence, crossings", () => {
  const d = dir();
  produce([unexaminedAgreement({ ref: "a1", ts: T0 }),
           unexaminedAgreement({ ref: "a2", ts: T0 })], { dir: d });
  const r = buildReadout({ dir: d, at: T0 });
  expect(r.shadow).toBe(true);
  expect(r.mode).toBe("shadow");
  expect(r.generated_at).toBe("2026-12-22T12:00:00.000Z");
  expect(r.stale_after_seconds).toBe(3600);
  expect(r.percentages.unexamined_agreement).toBe(67);
  expect(r.dimensions.unexamined_agreement.evidence).toBe(2);
  expect(r.dimensions.unexamined_agreement.confidence).toBe("low");
  expect(r.rules_in_force.join(" ")).toContain("weak spot or check");
  expect(r.threshold_crossings).toContainEqual(
    { dimension: "unexamined_agreement", percent: 67, threshold: 60 });
  expect(r.threshold_crossings).toContainEqual(
    { dimension: "staleness", percent: 100, threshold: 60 });
});

test("publish: token ingest posts readout; blocked publish named, never faked", async () => {
  const d = dir();
  produce([verification({ ref: "v1", ts: T0 })], { dir: d });
  let sent = null;
  const okFetch = async (url, init) => {
    sent = { url, init };
    return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
  };
  const r = await publishReadout({ dir: d, at: T0, token: "test-token", fetchFn: okFetch });
  expect(r.published).toBe(true);
  expect(sent.url).toBe("https://api.casuconsulto.click/affect/readout");
  expect(sent.init.headers.Authorization).toBe("Bearer test-token");
  const body = JSON.parse(sent.init.body);
  expect(body.shadow).toBe(true);
  expect(body.percentages.staleness).toBe(0);
  // local readout written either way, doctor green against the log
  expect(JSON.parse(readFileSync(join(d, "readout.json"), "utf8")).shadow).toBe(true);
  expect(doctor({ dir: d, at: T0 }).ok).toBe(true);

  const noToken = await publishReadout({ dir: d, at: T0, tokenFile: join(d, "absent"),
    fetchFn: async () => { throw new Error("must not be called"); } });
  // env token could exist on a real box; only assert shape when absent
  if (!process.env.AFFECT_WRITE_TOKEN) {
    expect(noToken.published).toBe(false);
    expect(noToken.blocker).toContain("no ingest token");
  }
  const refused = await publishReadout({ dir: d, at: T0, token: "x",
    fetchFn: async () => ({ ok: false, status: 401, text: async () => '{"error":"unauthorized"}' }) });
  expect(refused.published).toBe(false);
  expect(refused.blocker).toContain("401");
});

test("cli dispatch: produce + publish --dry-run through produceCli", async () => {
  const d = dir();
  const r = await produceCli(["produce", "deploy-verified", "--ref", "tok9",
    "--project", "corner", "--dir", d, "--ts", T0, "--no-publish"]);
  expect(r.ok).toBe(true);
  expect(r.counts.appended).toBe(2);
  expect(r.publish.skipped).toBe("no-publish");
  const again = await produceCli(["produce", "deploy-verified", "--ref", "tok9", "--dir", d, "--no-publish"]);
  expect(again.counts.skipped).toBe(2);
  expect(again.publish.skipped).toBe("nothing-appended");
  const load = await produceCli(["produce", "load-snapshot",
    "--owed-by-tacitus", "4", "--owed-by-oz", "2", "--dir", d, "--ts", T0, "--no-publish"]);
  expect(load.ok).toBe(true);
  const pub = await produceCli(["publish", "--dry-run", "--dir", d, "--at", T0]);
  expect(pub.dry_run).toBe(true);
  expect(pub.shadow).toBe(true);
  expect(pub.percentages.load).toBe(30);
  const bad = await produceCli(["produce", "nope", "--dir", d]);
  expect(bad.ok).toBe(false);
});

const okFetchCounting = (box) => async (url, init) => {
  box.calls++; box.body = JSON.parse(init.body);
  return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
};

test("publish-on-event: produce appends then publishes shadow readout", async () => {
  const d = dir(); const box = { calls: 0 };
  const r = await produceAndPublish(
    [deployVerification({ project: "x", ok: true, ref: "p1", ts: T0 })],
    { dir: d, at: T0, now: T0, token: "t", fetchFn: okFetchCounting(box) });
  expect(r.counts.appended).toBe(2);
  expect(r.publish.published).toBe(true);
  expect(r.publish.shadow).toBe(true);
  expect(box.calls).toBe(1);
  expect(box.body.percentages.momentum).toBe(25);
  expect(loadPublishState({ dir: d }).pending_since).toBe(null);
  expect(loadPublishState({ dir: d }).last_published_at).toBe("2026-12-22T12:00:00.000Z");
});

test("publish failure isolation: append lands, pending set for hourly fallback", async () => {
  const d = dir();
  const r = await produceAndPublish([correction({ ref: "f1", ts: T0 })],
    { dir: d, at: T0, now: T0, token: "t",
      fetchFn: async () => { throw new Error("network down"); } });
  expect(r.counts.appended).toBe(1); // append never failed by publish
  expect(loadEvents({ dir: d }).events.length).toBe(1);
  expect(r.publish.published).toBe(false);
  expect(r.publish.pending).toBe(true);
  expect(r.publish.blocker).toContain("unreachable");
  expect(loadPublishState({ dir: d }).pending_since).toBe("2026-12-22T12:00:00.000Z");
  // batch fallback (hourly maintenance publish) clears pending
  const box = { calls: 0 };
  const fb = await publishReadout({ dir: d, at: T0, now: T0, token: "t", fetchFn: okFetchCounting(box) });
  expect(fb.published).toBe(true);
  expect(loadPublishState({ dir: d }).pending_since).toBe(null);
});

test("debounce: burst within window skips, pending set, force publishes", async () => {
  const d = dir(); const box = { calls: 0 };
  const opts = { dir: d, token: "t", fetchFn: okFetchCounting(box), debounceMs: 30000 };
  const first = await publishAfterEvent({ ...opts, at: T0, now: T0 });
  expect(first.published).toBe(true);
  const burst = await publishAfterEvent({ ...opts, at: "2026-12-22T12:00:10Z", now: "2026-12-22T12:00:10Z" });
  expect(burst.debounced).toBe(true);
  expect(burst.pending).toBe(true);
  expect(box.calls).toBe(1);
  const later = await publishAfterEvent({ ...opts, at: "2026-12-22T12:01:00Z", now: "2026-12-22T12:01:00Z" });
  expect(later.published).toBe(true);
  expect(box.calls).toBe(2);
  expect(loadPublishState({ dir: d }).pending_since).toBe(null);
});

test("event + adjust cli publish on append; privacy rejection publishes nothing", async () => {
  const d = dir(); const box = { calls: 0 };
  const opts = { dir: d, token: "t", fetchFn: okFetchCounting(box), now: T0, debounceMs: 0 };
  const ev = await affectCli(["event", "--kind", "pushback", "--source", "self", "--ref", "e1"], opts);
  expect(ev.ok).toBe(true);
  expect(ev.publish.published).toBe(true);
  const adj = await affectCli(["adjust", "--dimension", "friction", "--delta-percent", "10"], opts);
  expect(adj.ok).toBe(true);
  expect(adj.event.kind).toBe("manual-adjust");
  expect(adj.publish.published).toBe(true);
  expect(box.calls).toBe(2);
  const bad = await affectCli(["event", "--kind", "pushback", "--note", "battery trend"], opts);
  expect(bad.ok).toBe(false);
  expect(box.calls).toBe(2); // rejected append never publishes
});

test("capture: audit deploys + baseline aggregates + dash load counts, dedupe rerun", async () => {
  const d = dir(); const dash = join(d, "dash"); mkdirSync(dash);
  const auditFile = join(d, "audit.jsonl"), baselineFile = join(d, "baseline.jsonl");
  writeFileSync(auditFile, [
    { ts: "2026-12-27T10:00:00Z", verb: "deploy", project: "x", env: "prod", deployed: true, public_token_verified: true, hash: "h1" },
    { ts: "2026-12-27T11:00:00Z", verb: "deploy", project: "y", env: "prod", deployed: false, hash: "h2" },
    { ts: "2026-12-27T11:30:00Z", verb: "deploy", project: "z", deployed: null, blocked: true, hash: "h3" },
    { ts: "2026-12-28T14:00:00Z", verb: "publish-doctor", ok: true, hash: "h4" },
    { ts: "2026-12-28T14:05:00Z", verb: "snapshot", ok: false, hash: "h5" },
  ].map((r) => JSON.stringify(r)).join("\n") + "\n");
  writeFileSync(baselineFile, JSON.stringify({ date: "2026-12-27", corrections: 15,
    unexamined_agreements: 20, pushbacks: 11, echo: 1, servant: 0, oz_friction_signals: 8 }) + "\n");
  writeFileSync(join(dash, "tasks-data-2026-12-28.json"), JSON.stringify({ groups: [
    { area: "Systems", items: [{ status: "working", headline: "secret title" },
      { status: "waiting" }, { status: "needs_you" }, { status: "watching" }] }] }));
  const opts = { dir: d, auditFile, baselineFile, dashTasksDir: dash,
    now: "2026-12-28T15:00:00Z", at: "2026-12-28T15:00:00Z", noPublish: true };
  const r = await captureAndPublish(opts);
  expect(r.ok).toBe(true);
  expect(r.sources.load).toEqual({ file: "tasks-data-2026-12-28.json", owed_by_tacitus: 2, owed_by_oz: 1 });
  const events = loadEvents({ dir: d }).events;
  const kinds = events.map((e) => e.kind).sort();
  expect(kinds).toEqual(["claim-corrected", "deploy-failed", "load-snapshot",
    "proposal-validated-unexamined", "pushback", "tool-failed",
    "verification", "verification", "verified-live"]);
  // gate evaluation skipped; echo/servant/oz-friction never fed
  expect(events.some((e) => e.ref === "audit:h3")).toBe(false);
  expect(events.find((e) => e.kind === "claim-corrected").weight).toBe(15);
  expect(events.find((e) => e.kind === "claim-corrected").imported).toBe(true);
  const raw = readFileSync(join(d, "events.jsonl"), "utf8");
  expect(raw).not.toContain("secret title");
  expect(doctor({ dir: d, at: opts.now }).ok).toBe(true);
  const s = computeState(events, { at: opts.now });
  expect(s.dimensions.staleness.percent).toBeLessThanOrEqual(1); // publish-doctor verification 1h ago
  expect(s.load_detail).toEqual({ owed_by_tacitus: 2, owed_by_oz: 1 });
  // rerun same hour: watermark + dedupe, nothing appended
  const again = await captureAndPublish(opts);
  expect(again.counts.appended).toBe(0);
  expect(loadEvents({ dir: d }).events.length).toBe(events.length);
});

test("capture: missing/stale sources named as blockers, partial progress", async () => {
  const d = dir(); const dash = join(d, "dash"); mkdirSync(dash);
  writeFileSync(join(dash, "tasks-data-2026-12-20.json"),
    JSON.stringify({ groups: [{ items: [{ status: "working" }] }] }));
  const r = await captureAndPublish({ dir: d, auditFile: join(d, "nope.jsonl"),
    baselineFile: join(d, "nope2.jsonl"), dashTasksDir: dash,
    now: "2026-12-28T15:00:00Z", noPublish: true });
  expect(r.ok).toBe(false);
  expect(r.blockers.length).toBe(3);
  expect(r.counts.appended).toBe(0);
});
