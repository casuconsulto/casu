// typed reads: tx + modular specs http faces, pairing device
// gate (scriptable:read, same facts as facts). run:
// bun test tests/typed-reads.test.js
import { test, expect, beforeEach } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCasuServer } from "../src/server.js";
import { leanTx, txStoryRecord, deriveTxOutcome,
  parseDependencies } from "../src/typed-reads.js";
import { txStory, deriveOutcome } from "../src/transactions.js";

let tmp, vars;
const txFixture = (over = {}) => ({ id: "tx-abc123", kind: "task",
  title: "fixture tx", parent: null, chat: null, path: "/work/x",
  sharedScope: null, taskTypes: [], inferredTypes: [],
  conventions: null, autonomous: false, origin: null, state: "open",
  opened: "2027-01-01T00:00:00.000Z", closed: null, turns: [],
  actions: [{ command: "ls" }], progress: [], witnesses: [],
  touchedFiles: [], footprint: {}, closeResults: [], flags: [],
  firings: [], ...over });

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "casu-typed-"));
  const txStore = path.join(tmp, "transactions");
  fs.mkdirSync(txStore, { recursive: true });
  const write = (t) => fs.writeFileSync(
    path.join(txStore, `${t.id}.json`), JSON.stringify(t));
  write(txFixture({ owner: { type: "terminal", id: "term-1" },
    progress: [
      { at: "2027-01-01T00:01:00.000Z", phase: "orient",
        note: "starting", state: "running", next: "build",
        done: 0, total: 2 },
      { at: "2027-01-01T00:02:00.000Z", phase: "building",
        note: "halfway", state: "running", next: null,
        done: 1, total: 2 }] }));
  write(txFixture({ id: "tx-closed1", state: "closed",
    title: "done tx", closed: "2027-01-01T01:00:00.000Z",
    sealSummary: "shipped it" }));
  write(txFixture({ id: "tx-test1", origin: "test", title: "fixture" }));
  fs.writeFileSync(path.join(txStore, "tx-bad.json"), "{nope");

  const spec = (rel, text) => {
    const p = path.join(tmp, "specs", "demo", rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  };
  spec("index.md", "# demo — main spec\n\nstatus: living, 2027-01-01.\n");
  spec("done/base.md",
    "# demo — base\n\nstatus: done, 2027-01-01. shipped.\n");
  spec("pending/next.md",
    "# demo — next\n\nstatus: pending, ratified 2027-01-01.\n\n" +
    "dependencies: `base.md`; analyzer feature-set reports.\n");
  spec("pending/blocked.md",
    "# demo — blocked\n\nstatus: pending, ratified 2027-01-01.\n\n" +
    "dependencies: `next.md`; `ghost.md`.\n");
  spec("proposed/idea.md",
    "# demo — idea\n\nstatus: proposed, 2027-01-01.\n");
  spec("proposed/next.md",
    "# demo — next (proposed twin)\n\nstatus: proposed, 2027-01-01.\n");
  spec("pending/sub/deep.md",
    "# demo — deep\n\nstatus: pending, 2027-01-01.\n\nbody text.\n");

  vars = { CASU_BASE: "/casu", CASU_HOST_LABEL: "ec2",
    CASU_SCAN_ROOT: tmp,
    CASU_AUDIT_STORE: path.join(tmp, "audit.jsonl"),
    CASU_REGISTRY_DOCTOR_FILE: path.join(tmp, "doctor.json"),
    CASU_TX_STORE: txStore, CASU_SPECS_DIR: path.join(tmp, "specs"),
    CASU_SCRIPTABLE_STORE: path.join(tmp, "scriptable.json"),
    CASU_SCRIPTABLE_SIGNING_SECRET: "test-signing",
    CASU_SCRIPTABLE_ADMIN_TOKEN: "test-admin" };
});

const call = (s, method, p, token) => s.handle(new Request(
  `http://x${p}`, { method,
    headers: token ? { authorization: `Bearer ${token}` } : {} }), {});

async function pairedToken(s) {
  const secret = "s".repeat(40);
  const en = await (await s.handle(new Request(
    "http://x/casu/scriptable/enroll", { method: "POST",
      body: JSON.stringify({ secret, label: "throwaway" }) }), {})).json();
  await s.handle(new Request("http://x/casu/scriptable/approve",
    { method: "POST",
      headers: { authorization: "Bearer test-admin" },
      body: JSON.stringify({ code: en.pairing_code }) }), {});
  const st = await (await call(s, "GET",
    "/casu/scriptable/enroll/status", secret)).json();
  return { token: st.token, deviceId: en.device_id };
}

test("contract: replicated shapes match cli modules", () => {
  const t = txFixture({ state: "closed", sealSummary: "shipped" });
  expect(Object.keys(txStoryRecord(t)).sort())
    .toEqual(Object.keys(txStory(t)).sort());
  expect(txStoryRecord(t)).toEqual(txStory(t));
  expect(deriveTxOutcome(t)).toEqual(deriveOutcome(t));
  // lean row: the casu tx list projection keys
  expect(Object.keys(leanTx(t)).sort()).toEqual(
    ["actions", "autonomous", "id", "kind", "origin", "outcome",
     "parent", "sharedScope", "state", "title"].sort());
  expect(leanTx(t).actions).toBe(1);
});

test("gate: unauth 401, unconfigured 503, same facts as facts", async () => {
  const s = createCasuServer(vars);
  for (const p of ["/casu/tx.json", "/casu/tx/tx-abc123.json",
      "/casu/tx/tx-abc123/history.json",
      "/casu/spec.json?project=demo&slug=idea",
      "/casu/specs.json?project=demo"]) {
    const r = await call(s, "GET", p);
    expect(r.status).toBe(401);
    expect((await r.json()).error).toBe("unauthorized");
    const bad = await call(s, "GET", p, "v1.nope.nope");
    expect(bad.status).toBe(401);
  }
  const closed = createCasuServer(
    { ...vars, CASU_SCRIPTABLE_SIGNING_SECRET: "" });
  const r = await call(closed, "GET", "/casu/tx.json");
  expect(r.status).toBe(503);
  expect((await r.json()).error).toContain("unconfigured");
});

test("tx list: state filter, counts, test excluded, bad named", async () => {
  const s = createCasuServer(vars);
  const { token } = await pairedToken(s);
  const all = await (await call(s, "GET", "/casu/tx.json", token)).json();
  expect(all.ok).toBe(true);
  expect(all.counts.total).toBe(2);
  expect(all.counts.by_state).toEqual({ open: 1, closed: 1 });
  expect(all.store.excluded_test).toBe(1);
  expect(all.store.unparseable.length).toBe(1);
  expect(all.store.newest_mtime).toBeTruthy();
  const open = await (await call(s, "GET",
    "/casu/tx.json?state=open", token)).json();
  expect(open.records.map((r) => r.id)).toEqual(["tx-abc123"]);
  const badState = await call(s, "GET", "/casu/tx.json?state=nope", token);
  expect(badState.status).toBe(400);
  expect((await badState.json()).error).toContain("known:");
  const withTest = await (await call(s, "GET",
    "/casu/tx.json?include_test=1", token)).json();
  expect(withTest.counts.total).toBe(3);
});

test("tx show: story record, unknown 404, bad id 400", async () => {
  const s = createCasuServer(vars);
  const { token } = await pairedToken(s);
  const r = await call(s, "GET", "/casu/tx/tx-closed1.json", token);
  expect(r.status).toBe(200);
  const body = await r.json();
  expect(body.record.id).toBe("tx-closed1");
  expect(body.record.outcome.reason).toBe("shipped it");
  expect((await call(s, "GET", "/casu/tx/tx-nope99.json", token)).status)
    .toBe(404);
  expect((await call(s, "GET", "/casu/tx/nope.json", token)).status)
    .toBe(400);
});

test("specs: project graph, blocked/unblocked, unresolved named", async () => {
  const s = createCasuServer(vars);
  const { token } = await pairedToken(s);
  const index = await (await call(s, "GET", "/casu/specs.json", token))
    .json();
  expect(index.projects).toEqual([{ project: "demo",
    counts: { proposed: 2, pending: 3, done: 1 } }]);
  const r = await call(s, "GET", "/casu/specs.json?project=demo", token);
  expect(r.status).toBe(200);
  const body = await r.json();
  expect(body.counts).toEqual({ proposed: 2, pending: 3, done: 1 });
  const bySlug = Object.fromEntries(body.specs.map((x) => [x.slug, x]));
  expect(bySlug.next.unblocked).toBe(true);
  expect(bySlug.next.dependencies[0]).toEqual({ ref: "base.md",
    resolved: true, to: "done/base.md", to_state: "done" });
  expect(bySlug.blocked.blocked).toBe(true);
  expect(body.graph.edges).toContainEqual(
    { from: "pending/next.md", to: "done/base.md", ref: "base.md" });
  expect(body.unresolved).toContainEqual({ from: "pending/next.md",
    dependency: "analyzer feature-set reports", kind: "prose" });
  expect(body.unresolved).toContainEqual({ from: "pending/blocked.md",
    dependency: "ghost.md", kind: "spec-ref" });
  expect(body.indexes.length).toBe(0); // index.md at project root
  const unknown = await call(s, "GET",
    "/casu/specs.json?project=nope", token);
  expect(unknown.status).toBe(404);
  expect((await unknown.json()).error).toContain("demo");
});

test("missing store is unavailable 503, empty store is real empty", async () => {
  const s = createCasuServer({ ...vars,
    CASU_TX_STORE: path.join(tmp, "absent"),
    CASU_SPECS_DIR: path.join(tmp, "absent-specs") });
  const { token } = await pairedToken(s);
  const tx = await call(s, "GET", "/casu/tx.json", token);
  expect(tx.status).toBe(503);
  expect((await tx.json()).error).toContain("unavailable");
  expect((await call(s, "GET", "/casu/specs.json", token)).status)
    .toBe(503);
  const emptyDir = path.join(tmp, "empty");
  fs.mkdirSync(emptyDir);
  const s2 = createCasuServer({ ...vars, CASU_TX_STORE: emptyDir });
  const { token: t2 } = await pairedToken(s2);
  const empty = await (await call(s2, "GET", "/casu/tx.json", t2)).json();
  expect(empty.ok).toBe(true);
  expect(empty.counts.total).toBe(0);
  expect(empty.records).toEqual([]);
});

test("revoked device loses typed reads (gate is store state)", async () => {
  const s = createCasuServer(vars);
  const { token, deviceId } = await pairedToken(s);
  expect((await call(s, "GET", "/casu/tx.json", token)).status).toBe(200);
  await s.handle(new Request("http://x/casu/scriptable/revoke",
    { method: "POST",
      headers: { authorization: "Bearer test-admin" },
      body: JSON.stringify({ device_id: deviceId }) }), {});
  expect((await call(s, "GET", "/casu/tx.json", token)).status).toBe(401);
  expect((await call(s, "GET", "/casu/specs.json", token)).status)
    .toBe(401);
  expect((await call(s, "GET", "/casu/tx/tx-abc123/history.json", token))
    .status).toBe(401);
  expect((await call(s, "GET",
    "/casu/spec.json?project=demo&slug=idea", token)).status).toBe(401);
});

test("tx history: events in order, actor from owner, freshness", async () => {
  const s = createCasuServer(vars);
  const { token } = await pairedToken(s);
  const r = await call(s, "GET", "/casu/tx/tx-abc123/history.json", token);
  expect(r.status).toBe(200);
  const body = await r.json();
  expect(body.tx).toEqual({ id: "tx-abc123", title: "fixture tx",
    state: "open", opened: "2027-01-01T00:00:00.000Z", closed: null,
    owner: { type: "terminal", id: "term-1" },
    actor: "terminal:term-1" });
  expect(body.count).toBe(2);
  expect(body.events.map((e) => e.phase)).toEqual(["orient", "building"]);
  expect(body.events[0]).toEqual({ at: "2027-01-01T00:01:00.000Z",
    phase: "orient", note: "starting", state: "running",
    next: "build", done: 0, total: 2, actor: "terminal:term-1" });
  expect(body.freshness.as_of).toBe(body.store.newest_mtime);
  expect(body.freshness.caveat).toContain("seeded snapshot");
  // no owner on record -> actor null, never invented; empty is real
  const closed = await (await call(s, "GET",
    "/casu/tx/tx-closed1/history.json", token)).json();
  expect(closed.tx.actor).toBeNull();
  expect(closed.events).toEqual([]);
  expect((await call(s, "GET", "/casu/tx/tx-nope99/history.json", token))
    .status).toBe(404);
  expect((await call(s, "GET", "/casu/tx/nope/history.json", token))
    .status).toBe(400);
});

test("spec content: markdown by path and slug, index, ambiguity", async () => {
  const s = createCasuServer(vars);
  const { token } = await pairedToken(s);
  const byPath = await (await call(s, "GET",
    "/casu/spec.json?project=demo&path=pending/sub/deep.md", token)).json();
  expect(byPath.ok).toBe(true);
  expect(byPath.spec).toMatchObject({ project: "demo", state: "pending",
    path: "pending/sub/deep.md", slug: "deep", title: "demo — deep",
    status: "pending", source: "server-local specs tree" });
  expect(byPath.spec.markdown).toContain("body text.");
  expect(byPath.spec.updated).toBeTruthy();
  expect(byPath.spec.bytes).toBeGreaterThan(0);
  expect(byPath.freshness.caveat).toContain("not live vm state");
  const bySlug = await (await call(s, "GET",
    "/casu/spec.json?project=demo&slug=idea", token)).json();
  expect(bySlug.spec.path).toBe("proposed/idea.md");
  expect(bySlug.spec.state).toBe("proposed");
  const index = await (await call(s, "GET",
    "/casu/spec.json?project=demo&slug=index", token)).json();
  expect(index.spec.path).toBe("index.md");
  expect(index.spec.state).toBe("index");
  const amb = await call(s, "GET",
    "/casu/spec.json?project=demo&slug=next", token);
  expect(amb.status).toBe(409);
  expect((await amb.json()).matches.sort())
    .toEqual(["pending/next.md", "proposed/next.md"]);
  expect((await call(s, "GET",
    "/casu/spec.json?project=demo&slug=ghost", token)).status).toBe(404);
  expect((await call(s, "GET",
    "/casu/spec.json?project=nope&slug=idea", token)).status).toBe(404);
  expect((await call(s, "GET", "/casu/spec.json?project=demo", token))
    .status).toBe(400);
  expect((await call(s, "GET", "/casu/spec.json", token)).status).toBe(400);
});

test("spec content: traversal refused, symlink escape refused", async () => {
  const s = createCasuServer(vars);
  const { token } = await pairedToken(s);
  for (const p of ["../index.md", "pending/../../index.md",
      "/etc/passwd", "pending/deep.txt", "other/x.md",
      "pending\\sub\\deep.md", "..%2findex.md"]) {
    const r = await call(s, "GET",
      `/casu/spec.json?project=demo&path=${encodeURIComponent(p)}`, token);
    expect(r.status).toBe(400);
  }
  const outside = path.join(tmp, "outside.md");
  fs.writeFileSync(outside, "# outside\n");
  fs.symlinkSync(outside,
    path.join(tmp, "specs", "demo", "pending", "escape.md"));
  const esc = await call(s, "GET",
    "/casu/spec.json?project=demo&path=pending/escape.md", token);
  expect(esc.status).toBe(400);
  expect((await esc.json()).error).toContain("escapes");
});

test("dependencies parse: refs vs prose", () => {
  expect(parseDependencies(
    "dependencies: `machine-core.md`; analyzer reports.\n"))
    .toEqual({ refs: ["machine-core.md"], prose: ["analyzer reports"] });
  expect(parseDependencies("# no deps\n"))
    .toEqual({ refs: [], prose: [] });
});
