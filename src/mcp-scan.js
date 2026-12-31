/**
 * casu mcp scan — advisory candidates for an mcp connector
 * (oz 2026-12-23 00:27 idea, 00:32 go). three signal layers:
 * declared interfaces in manifest, inference from repo shape
 * (bounded, labeled a guess), usage evidence from the casu
 * audit log. advisory only: never blocks or stalls deploy or
 * doctor; candidates carry evidence, dismissal records a
 * reason, re-flag only when the evidence signature changes.
 */
import { existsSync, readFileSync, readdirSync, statSync,
  writeFileSync, mkdirSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import { enumerateMcp } from "./mcp.js";
import { hostOf } from "./registry.js";

const ROOT = join(dirname(new URL(import.meta.url).pathname), "..");
export const DISMISSALS_REL = "snapshots/mcp-scan-dismissals.json";
const CACHE_TTL_MS = 3600_000;
const CANDIDATE_THRESHOLD = 40;

/** module name -> registry project names it already covers. */
const COVER_ALIASES = {
  player: ["tunes", "laplaya", "la-playa", "laplaya-remote"],
  local: ["local-agent"],
  pond: ["retention-pond", "retention-pond-page"],
  bouncer: ["hardchats", "bownser"],
  tacitus: ["tacitus-corner", "corner"],
  up: ["up-service"],
};

const expandHome = (p) => p?.startsWith("~/")
  ? join(homedir(), p.slice(2)) : p;
const hash16 = (v) => createHash("sha256")
  .update(typeof v === "string" ? v : JSON.stringify(v))
  .digest("hex").slice(0, 16);
const readJson = (path) => {
  try { return JSON.parse(readFileSync(path, "utf8")); }
  catch { return null; }
};
const listNames = (dir) => {
  try { return readdirSync(dir).slice(0, 200); } catch { return []; }
};

/** names already served by an mcp module/connector. */
export function coveredNames(opts = {}) {
  const covered = new Set();
  for (const s of enumerateMcp(opts)) {
    if (s.kind === "api-connector") continue;
    const name = s.name.replace(/^custom\./, "");
    covered.add(name);
    for (const alias of COVER_ALIASES[name] || []) covered.add(alias);
  }
  return covered;
}

function projectKeys(name, p) {
  const keys = new Set([name]);
  keys.add(name.replace(/-(api|preview|dev|service)$/, ""));
  if (p.source_dir) keys.add(basename(expandHome(p.source_dir)));
  if (p.label) keys.add(p.label);
  const prodHost = hostOf(name, p, "prod"); if (prodHost) keys.add(prodHost.split(".")[0]);
  return keys;
}

/** declared interfaces: registry entry wins, else casu.json. */
export function declaredInterfaces(name, p) {
  const dir = expandHome(p.source_dir || "");
  const casu = dir && existsSync(dir)
    ? readJson(join(dir, "casu.json")) : null;
  const interfaces = p.interfaces || casu?.interfaces || null;
  const mcp = p.mcp || casu?.mcp || null;
  return { interfaces: Array.isArray(interfaces) ? interfaces : null,
    mcp: mcp && typeof mcp === "object" ? mcp : null };
}

/** bounded shape inference: names at root + one level into
 * src/tools/bin/scripts/api, package.json, and a capped
 * content probe for api routes. no deep crawl. */
export function inferInterfaces(sourceDir) {
  const dir = expandHome(sourceDir || "");
  const evidence = [];
  if (!dir || !existsSync(dir)) return evidence;
  const root = listNames(dir);
  const sub = {};
  for (const d of ["src", "tools", "bin", "scripts", "api"])
    sub[d] = listNames(join(dir, d));
  const all = [...root, ...Object.values(sub).flat()];
  const pkg = readJson(join(dir, "package.json")) || {};

  // http api: route patterns in a capped probe of top files
  let routes = 0;
  const probe = [...root.filter((f) => /\.(js|ts|py|go)$/.test(f))
      .map((f) => join(dir, f)),
    ...sub.src.filter((f) => /\.(js|ts|py|go)$/.test(f))
      .map((f) => join(dir, "src", f))].slice(0, 12);
  for (const f of probe) {
    try {
      if (statSync(f).size > 262144) continue;
      const text = readFileSync(f, "utf8");
      routes += (text.match(
        /\/(?:api)\/[a-z0-9_/-]+|\b(?:app|router|mux)\.(?:get|post|put|patch|delete|HandleFunc)\s*\(|@app\.route/g)
        || []).length;
    } catch { /* unreadable file is no evidence */ }
  }
  if (routes >= 2) evidence.push({ layer: "inferred", kind: "http-api",
    weight: 40, detail: `${routes} api route patterns in top-level source` });
  else if (sub.api.length || root.some((f) => /^api\./.test(f)))
    evidence.push({ layer: "inferred", kind: "http-api", weight: 25,
      detail: "api entrypoint present, routes not probed deep" });

  const binTools = sub.bin.filter((f) => /\.(py|js|sh)$/.test(f)).length
    + sub.tools.filter((f) => /\.(py|js|sh)$/.test(f)).length;
  if (pkg.bin || binTools >= 2)
    evidence.push({ layer: "inferred", kind: "cli", weight: 25,
      detail: pkg.bin ? "package.json bin declared"
        : `${binTools} cli tools in bin/tools` });

  const deps = { ...(pkg.dependencies || {}),
    ...(pkg.devDependencies || {}) };
  if (all.some((f) => /\.(sqlite3?|db)$/.test(f))
      || Object.keys(deps).some((d) => /sqlite/.test(d)))
    evidence.push({ layer: "inferred", kind: "store", weight: 20,
      detail: "sqlite store present" });

  const reports = sub.scripts.filter((f) =>
    /report|cron|digest|snapshot/.test(f)).length;
  if (reports || root.some((f) => /\.(timer|cron)$/.test(f)))
    evidence.push({ layer: "inferred", kind: "cron-report", weight: 15,
      detail: reports ? `${reports} report/cron scripts`
        : "timer/cron unit present" });

  if (root.some((f) => f.endsWith(".service"))
      || sub.src.includes("service.js"))
    evidence.push({ layer: "inferred", kind: "service", weight: 10,
      detail: "long-running service shape" });
  return evidence;
}

/** usage evidence: audit records naming the project. manual
 * operation repeated is revealed demand. counts only. */
export function auditUsage(names, opts = {}) {
  const path = opts.auditPath || join(ROOT, "audit/audit.jsonl");
  const counts = Object.fromEntries(names.map((n) => [n, 0]));
  if (!existsSync(path)) return counts;
  let text = "";
  try {
    const size = statSync(path).size;
    text = readFileSync(path, "utf8");
    if (size > 4_194_304) text = text.slice(-4_194_304);
  } catch { return counts; }
  for (const line of text.split("\n")) {
    if (!line) continue;
    let rec;
    try { rec = JSON.parse(line); } catch { continue; }
    const named = [rec.project, rec.verb, rec.cmd, rec.session_id]
      .filter((v) => typeof v === "string");
    for (const n of names)
      if (named.includes(n)) counts[n]++;
  }
  return counts;
}

export function loadDismissals(opts = {}) {
  const path = opts.dismissalsPath || join(ROOT, DISMISSALS_REL);
  const data = readJson(path);
  return { path, dismissals: data?.dismissals || {} };
}

/** record a dismissal with reason + current evidence signature. */
export function dismissCandidate(project, reason, opts = {}) {
  if (!project || !reason)
    return { ok: false, error: "usage: casu mcp dismiss <project> --reason <text>" };
  const scan = scanMcp(opts.registry, { ...opts, useCache: false });
  const cand = scan.candidates.find((c) => c.project === project)
    || scan.dismissed.find((c) => c.project === project);
  const { path, dismissals } = loadDismissals(opts);
  dismissals[project] = { reason,
    date: new Date().toISOString().slice(0, 10),
    evidence_hash: cand?.evidence_hash || null,
    evidence: cand?.evidence.map((e) => e.kind) || [] };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(
    { version: 1, dismissals }, null, 2) + "\n");
  return { ok: true, cmd: "dismiss", project, reason,
    evidence_hash: dismissals[project].evidence_hash,
    was_candidate: !!cand, path };
}

function scanFresh(registry, opts) {
  const projects = registry?.projects || {};
  const covered = coveredNames(opts);
  const { dismissals } = loadDismissals(opts);
  const usage = auditUsage(Object.keys(projects), opts);
  const seenDirs = new Set();
  const candidates = [], dismissed = [], coveredList = [];
  let scanned = 0;
  for (const [name, p] of Object.entries(projects)) {
    const dirKey = p.source_dir || name;
    if (seenDirs.has(dirKey)) continue; // faces of one repo scan once
    seenDirs.add(dirKey);
    scanned++;
    const keys = projectKeys(name, p);
    if ([...keys].some((k) => covered.has(k))) {
      coveredList.push(name); continue;
    }
    const { interfaces, mcp } = declaredInterfaces(name, p);
    if (mcp?.status === "live" || mcp?.endpoint) {
      coveredList.push(name); continue;
    }
    const evidence = [];
    if (interfaces?.length) {
      const kinds = interfaces.map((i) =>
        typeof i === "string" ? i : i.kind).filter(Boolean);
      evidence.push({ layer: "declared", kind: "declared-interfaces",
        weight: 50,
        detail: `manifest interfaces: ${kinds.join(", ")}; mcp status ${mcp?.status || "undeclared"}` });
    } else {
      evidence.push(...inferInterfaces(p.source_dir));
    }
    const used = usage[name] || 0;
    if (used >= 3) evidence.push({ layer: "usage", kind: "audit-usage",
      weight: 20, detail: `${used} audit records naming ${name}` });
    else if (used >= 1) evidence.push({ layer: "usage",
      kind: "audit-usage", weight: 5,
      detail: `${used} audit record(s) naming ${name}` });
    const score = evidence.reduce((a, e) => a + e.weight, 0);
    if (score < CANDIDATE_THRESHOLD) continue;
    const signature = evidence.map((e) => e.kind).sort();
    const cand = { project: name, score, evidence,
      evidence_hash: hash16(signature),
      source_dir: p.source_dir || null,
      canonical_host: hostOf(name, p, "prod") };
    const dis = dismissals[name];
    if (dis && dis.evidence_hash === cand.evidence_hash)
      dismissed.push({ ...cand, dismissal: dis });
    else candidates.push(dis
      ? { ...cand, previously_dismissed: dis } : cand);
  }
  candidates.sort((a, b) => b.score - a.score
    || a.project.localeCompare(b.project));
  return { ok: true, cmd: "scan", advisory: true,
    scanned, covered: coveredList.length,
    candidates, dismissed,
    counts: { candidates: candidates.length,
      dismissed: dismissed.length, covered: coveredList.length } };
}

/** scan with optional cache (doctor path). cache key covers
 * registry shape + dismissals; ttl bounds staleness. */
export function scanMcp(registry, opts = {}) {
  const cachePath = opts.cachePath
    || join(homedir(), ".cache/casu/mcp-scan.json");
  const key = hash16({ projects: Object.entries(registry?.projects || {})
      .map(([n, p]) => [n, p.source_dir, p.interfaces, p.mcp]),
    dismissals: loadDismissals(opts).dismissals });
  if (opts.useCache) {
    const cached = readJson(cachePath);
    if (cached?.key === key
        && Date.now() - cached.at < CACHE_TTL_MS)
      return { ...cached.result, cached: true };
  }
  const result = scanFresh(registry, opts);
  try {
    mkdirSync(dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, JSON.stringify(
      { key, at: Date.now(), result }));
  } catch { /* cache is an optimization, never a failure */ }
  return result;
}

/** doctor surface: one aggregated advisory flag, never a block. */
export function mcpCandidateDebt(registry, opts = {}) {
  const scan = scanMcp(registry, { ...opts, useCache: true });
  const names = scan.candidates.map((c) => c.project);
  const shown = names.slice(0, 8).join(", ")
    + (names.length > 8 ? `, +${names.length - 8} more` : "");
  return { ...scan,
    flags: names.length ? [{ kind: "mcp-candidate",
      count: names.length, advisory: true,
      detail: `${names.length} project(s) might benefit from an mcp connector: ${shown} — casu mcp scan (advisory, never blocks)` }]
      : [] };
}

