/**
 * typed reads (server follow-up, 2027-01-02): http faces for
 * the cli's tx + modular-specs records, so a paired device
 * (scriptable:read, same deviceGate as facts — see
 * authorizeScriptableDevice) can read them typed instead of
 * scraping cli text.
 *
 *   GET /casu/tx.json?state=open&limit=&offset=&include_test=1
 *   GET /casu/tx/<id>.json
 *   GET /casu/specs.json?project=<slug>
 *   GET /casu/specs.json            (project index + counts)
 *
 * records are cli-shape: tx list rows are the lean projection
 * `casu tx list` prints, tx/<id> is the `casu tx show` story
 * shape, spec rows carry the `casu spec list` fields (slug,
 * title, status, date) plus lifecycle state + dependencies.
 * shapes are replicated here, not imported: transactions.js /
 * spec.js pull modules outside the server sync set, and the
 * tenant rule is config in vars, never process env. a contract
 * test pins the replicated key sets against the cli modules.
 *
 * stores are server-local: CASU_TX_STORE (default
 * ../snapshots/transactions beside src/) and CASU_SPECS_DIR
 * (default ../specs). a missing store is ok:false unavailable
 * (503, named), never an empty list claiming nothing exists;
 * a present-but-empty store is a real empty. every payload
 * names source + store freshness (newest record mtime) so a
 * seeded snapshot cannot pose as live vm state. javascript/bun.
 */
import fs from "node:fs";
import path from "node:path";
import { authorizeScriptableDevice } from "./scriptable.js";

export const TX_STATES = ["open", "close-requested", "suspended",
  "closed", "aborted"];
export const SPEC_STATES = ["proposed", "pending", "done"];

const moduleDir = import.meta.dirname;
export const txStoreOf = (vars = {}) => vars.CASU_TX_STORE ||
  path.join(moduleDir, "..", "snapshots", "transactions");
export const specsDirOf = (vars = {}) => vars.CASU_SPECS_DIR ||
  path.join(moduleDir, "..", "specs");

// ---------- tx records (cli shape, replicated) ----------

/** test-fixture guard, same rule as transactions.classifyTx. */
export const isTestTxRecord = (t = {}) =>
  t.test === true || t.origin === "test" || t.chat === "test"
  || String(t.id || "").startsWith("test:")
  || /^(?:\/tmp|\/private\/tmp|\/var\/folders)\//.test(String(t.path || ""));

/** outcome derivation, same evidence rules as
 * transactions.deriveOutcome: never invents a reason. */
export function deriveTxOutcome(t = {}) {
  if (t.outcome?.state) return { ...t.outcome, evidence: "outcome" };
  if (t.state === "open" || !t.state) return null;
  const state = t.state === "aborted" ? "aborted" : "sealed";
  const feed = String(t.progressFeed?.terminal || "");
  const feedReason = feed.replace(
    /^(done|aborted)(?::\s*|\s*\((?:tx closed|tx aborted|tx sealed by exec\.post)\))/,
    "").trim();
  const evidence = t.abortReason ? ["abortReason", t.abortReason]
    : t.sealSummary ? ["sealSummary", t.sealSummary]
    : t.dischargedBy ? ["dischargedBy", `sealed by ${t.dischargedBy}`]
    : feedReason && feedReason !== feed
      ? ["progressFeed.terminal", feedReason]
    : t.summary?.outcome ? ["summary.outcome", t.summary.outcome] : null;
  if (!evidence) return null;
  return { state, reason: String(evidence[1]), at: t.closed || null,
    via: "backfill", evidence: evidence[0] };
}

/** lean list row: exactly `casu tx list`'s projection. */
export const leanTx = (t) => ({ id: t.id, kind: t.kind,
  title: t.title, state: t.state, autonomous: !!t.autonomous,
  origin: t.origin || null, actions: (t.actions || []).length,
  parent: t.parent || null, sharedScope: t.sharedScope || null,
  outcome: deriveTxOutcome(t) });

/** story record: exactly `casu tx show`'s txStory shape. */
export function txStoryRecord(t = {}) {
  return { id: t.id, kind: t.kind || "task",
    lifecycleType: t.lifecycleType || null, title: t.title || "",
    parent: t.parent || null, chat: t.chat || null,
    path: t.path || null, sharedScope: t.sharedScope || null,
    taskTypes: t.taskTypes || [], inferredTypes: t.inferredTypes || [],
    conventions: t.conventions || null,
    autonomous: !!t.autonomous, origin: t.origin || null,
    state: t.state, opened: t.opened || null, closed: t.closed || null,
    outcome: deriveTxOutcome(t), abortReason: t.abortReason || null,
    sealSummary: t.sealSummary || null,
    dischargedBy: t.dischargedBy || null,
    turns: t.turns || [], actions: t.actions || [],
    progress: t.progress || [], witnesses: t.witnesses || [],
    touchedFiles: t.touchedFiles || [], footprint: t.footprint || {},
    scopeDiffs: t.scopeDiffs || {}, reconciliation: t.reconciliation || null,
    closeResults: t.closeResults || [], flags: t.flags || [],
    firings: t.firings || [], progressFeed: t.progressFeed || null,
    staleProposal: t.staleProposal || null, summary: t.summary || null,
    test: isTestTxRecord(t) };
}

/** read the tx store dir. missing dir = unavailable (named);
 * unparseable records are counted + named, never dropped
 * silently and never fatal to the readable rest. */
export function readTxStore(store) {
  if (!fs.existsSync(store))
    return { available: false, store,
      error: `tx store unavailable: ${store} not present on this host` };
  const rows = [], bad = [];
  let newest = null;
  for (const f of fs.readdirSync(store).filter((x) => x.endsWith(".json"))) {
    const p = path.join(store, f);
    try {
      const st = fs.statSync(p);
      if (!newest || st.mtimeMs > newest) newest = st.mtimeMs;
      rows.push(JSON.parse(fs.readFileSync(p, "utf8")));
    } catch (e) { bad.push({ file: f, error: e.name }); }
  }
  rows.sort((a, b) => String(a.opened || "")
    .localeCompare(String(b.opened || "")));
  return { available: true, store, rows, bad,
    newest_mtime: newest ? new Date(newest).toISOString() : null };
}

export function txListPayload(vars, params, now = () => Date.now()) {
  const read = readTxStore(txStoreOf(vars));
  if (!read.available)
    return { status: 503, body: { ok: false, error: read.error,
      source: "server-local tx store", generated_at: iso(now) } };
  const state = params.get("state") || null;
  if (state && !TX_STATES.includes(state))
    return { status: 400, body: { ok: false,
      error: `unknown tx state: ${state} (known: ${TX_STATES.join(", ")})` } };
  const includeTest = params.get("include_test") === "1";
  const all = includeTest ? read.rows
    : read.rows.filter((t) => !isTestTxRecord(t));
  const byState = {};
  for (const t of all) byState[t.state] = (byState[t.state] || 0) + 1;
  const filtered = state ? all.filter((t) => t.state === state) : all;
  const limit = clampInt(params.get("limit"), 1000, 1, 5000);
  const offset = clampInt(params.get("offset"), 0, 0, Number.MAX_SAFE_INTEGER);
  return { status: 200, body: { ok: true,
    source: "server-local tx store",
    generated_at: iso(now),
    store: { records: read.rows.length,
      excluded_test: read.rows.length - all.length,
      unparseable: read.bad, newest_mtime: read.newest_mtime },
    state, counts: { total: filtered.length, by_state: byState },
    limit, offset,
    records: filtered.slice(offset, offset + limit).map(leanTx) } };
}

export function txShowPayload(vars, id, now = () => Date.now()) {
  if (!/^tx-[\w-]+$/.test(id))
    return { status: 400, body: { ok: false,
      error: `bad tx id: ${id} (expected tx-<id>)` } };
  const store = txStoreOf(vars);
  if (!fs.existsSync(store))
    return { status: 503, body: { ok: false,
      error: `tx store unavailable: ${store} not present on this host`,
      source: "server-local tx store", generated_at: iso(now) } };
  const p = path.join(store, `${id}.json`);
  if (!fs.existsSync(p))
    return { status: 404, body: { ok: false,
      error: `unknown transaction ${id}` } };
  let record;
  try { record = JSON.parse(fs.readFileSync(p, "utf8")); }
  catch (e) {
    return { status: 503, body: { ok: false,
      error: `tx record unreadable: ${id} (${e.name})` } };
  }
  return { status: 200, body: { ok: true,
    source: "server-local tx store", generated_at: iso(now),
    store: { newest_mtime: fs.statSync(p).mtime.toISOString() },
    record: txStoryRecord(record) } };
}

// ---------- modular specs tree ----------

/** title/status parse, same rule as spec.parseSpec. */
export function parseSpecHead(text) {
  const title = text.match(/^#\s+(.+)$/m)?.[1].trim() || null;
  const raw = text.match(/^status:\s*(.+)$/im)?.[1].trim() || null;
  const status = raw ? raw.split(/[,;]|\.\s/)[0].trim().toLowerCase() : null;
  const date = raw?.match(/\d{4}-\d{2}-\d{2}/)?.[0] || null;
  return { title, status, status_raw: raw, status_date: date };
}

/** dependencies line: backticked *.md refs are spec refs,
 * the rest of the line is prose dependencies (feature sets,
 * reports) kept verbatim — unresolved is named, never dropped. */
export function parseDependencies(text) {
  const para = text.match(/^dependencies:\s*([\s\S]*?)(?:\n\s*\n|$)/im)?.[1];
  if (!para) return { refs: [], prose: [] };
  const line = para.replace(/\s+/g, " ").trim();
  const refs = [...line.matchAll(/`([^`]+\.md)`/g)].map((m) => m[1]);
  // prose = substantive remainder: drop connectives, location
  // filler left by removed refs, and declared non-dependencies
  // ("no dependency on x" is a statement, not an unresolved dep).
  const prose = line.replace(/`[^`]+`/g, " ")
    .split(/;|\.\s+/)
    .map((s) => s.trim().replace(/\.$/, "")
      .replace(/^[\s,;:]+/, "").replace(/^(and|or)\s+/i, "")
      .replace(/^[\s,;:]+/, "").trim())
    .filter((s) => /[a-z]{3,}/i.test(s)
      && !/^(and|or|in this (pending|done|proposed) directory.*)$/i.test(s)
      && !/^no dependency\b/i.test(s));
  return { refs, prose };
}

const walkMd = (dir, base = dir, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkMd(p, base, out);
    else if (e.name.endsWith(".md"))
      out.push(path.relative(base, p).split(path.sep).join("/"));
  }
  return out;
};

/** projects = subdirs of the specs dir carrying at least one
 * lifecycle dir (proposed|pending|done). */
export function specProjects(specsDir) {
  if (!fs.existsSync(specsDir)) return null;
  return fs.readdirSync(specsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .filter((name) => SPEC_STATES.some((s) =>
      fs.existsSync(path.join(specsDir, name, s))))
    .sort();
}

export function readProjectSpecs(specsDir, project) {
  const root = path.join(specsDir, project);
  const specs = [], indexes = [];
  let newest = null;
  for (const state of SPEC_STATES) {
    const dir = path.join(root, state);
    if (!fs.existsSync(dir)) continue;
    for (const rel of walkMd(dir)) {
      const p = path.join(dir, rel);
      const text = fs.readFileSync(p, "utf8");
      const st = fs.statSync(p);
      if (!newest || st.mtimeMs > newest) newest = st.mtimeMs;
      const head = parseSpecHead(text);
      const row = { project, state,
        path: `${state}/${rel}`,
        slug: path.basename(rel, ".md"),
        title: head.title, status: head.status,
        date: head.status_date
          || st.mtime.toISOString().slice(0, 10),
        date_source: head.status_date ? "status" : "mtime" };
      if (row.slug === "index") indexes.push(row);
      else specs.push({ ...row, dependencies: parseDependencies(text) });
    }
  }
  // dependency graph: a ref resolves by basename slug against
  // every discrete spec in the project (any lifecycle state);
  // prose + unresolvable refs stay named in unresolved.
  const bySlug = new Map(specs.map((s) => [s.slug, s]));
  const edges = [], unresolved = [];
  for (const s of specs) {
    const deps = [];
    for (const ref of s.dependencies.refs) {
      const target = bySlug.get(path.basename(ref, ".md"));
      if (target) {
        deps.push({ ref, resolved: true, to: target.path,
          to_state: target.state });
        edges.push({ from: s.path, to: target.path, ref });
      } else {
        deps.push({ ref, resolved: false });
        unresolved.push({ from: s.path, dependency: ref,
          kind: "spec-ref" });
      }
    }
    for (const prose of s.dependencies.prose) {
      deps.push({ ref: prose, resolved: false, kind: "prose" });
      unresolved.push({ from: s.path, dependency: prose, kind: "prose" });
    }
    s.dependencies = deps;
    s.blocked = deps.some((d) => d.resolved && d.to_state !== "done");
    s.unblocked = s.state === "pending" && !s.blocked;
  }
  const counts = Object.fromEntries(SPEC_STATES.map((s) =>
    [s, specs.filter((x) => x.state === s).length]));
  return { specs, indexes, counts, graph: { edges }, unresolved,
    newest_mtime: newest ? new Date(newest).toISOString() : null };
}

export function specsPayload(vars, params, now = () => Date.now()) {
  const specsDir = specsDirOf(vars);
  const projects = specProjects(specsDir);
  if (projects === null)
    return { status: 503, body: { ok: false,
      error: `specs store unavailable: ${specsDir} not present on this host`,
      source: "server-local specs tree", generated_at: iso(now) } };
  const project = params.get("project") || null;
  if (!project) {
    return { status: 200, body: { ok: true,
      source: "server-local specs tree", generated_at: iso(now),
      projects: projects.map((name) => ({ project: name,
        counts: readProjectSpecs(specsDir, name).counts })) } };
  }
  if (!/^[\w-]+$/.test(project) || !projects.includes(project))
    return { status: 404, body: { ok: false,
      error: `unknown specs project: ${project} (known: ${projects.join(", ") || "none"})`,
      projects } };
  const read = readProjectSpecs(specsDir, project);
  return { status: 200, body: { ok: true, project,
    source: "server-local specs tree", generated_at: iso(now),
    store: { newest_mtime: read.newest_mtime },
    counts: read.counts, specs: read.specs, indexes: read.indexes,
    graph: read.graph, unresolved: read.unresolved } };
}

// ---------- handler ----------

const iso = (now) => new Date(now()).toISOString();
const clampInt = (v, dflt, lo, hi) => {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isNaN(n) ? dflt : Math.max(lo, Math.min(hi, n));
};

export const TYPED_READ_ROUTES = ["/tx.json", "/tx/<id>.json",
  "/specs.json"];
export const isTypedReadRoute = (rel) =>
  rel === "/tx.json" || rel === "/specs.json"
  || /^\/tx\/[\w-]+\.json$/.test(rel);

/** GET/HEAD only, pairing device gate first (same facts as
 * scriptable facts: 503 unconfigured, 401 unauth). */
export function createTypedReadsHandler(vars = {}, opts = {}) {
  const now = opts.now || (() => Date.now());
  return async function handleTypedReads(req, rel, url) {
    const send = (status, body) => {
      const buf = Buffer.from(JSON.stringify(body, null, 1) + "\n");
      return new Response(req.method === "HEAD" ? null : buf, {
        status, headers: { "content-type": "application/json",
          "content-length": String(buf.length),
          "cache-control": "no-store" } });
    };
    if (!["GET", "HEAD"].includes(req.method))
      return send(405, { ok: false, error: "read-only, GET/HEAD only" });
    const gate = authorizeScriptableDevice(vars, req);
    if (gate.error) return send(gate.error.status, gate.error.body);
    try {
      if (rel === "/tx.json") {
        const out = txListPayload(vars, url.searchParams, now);
        return send(out.status, out.body);
      }
      if (rel === "/specs.json") {
        const out = specsPayload(vars, url.searchParams, now);
        return send(out.status, out.body);
      }
      const m = rel.match(/^\/tx\/([\w-]+)\.json$/);
      if (m) {
        const out = txShowPayload(vars, m[1], now);
        return send(out.status, out.body);
      }
      return send(404, { ok: false, error: "unknown typed-read route",
        routes: TYPED_READ_ROUTES });
    } catch (e) {
      return send(503, { ok: false,
        error: `typed read unavailable: ${e.name}` });
    }
  };
}
