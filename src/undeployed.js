/**
 * built-but-undeployed scan (oz 2026-12-31): prod-direct drift
 * signal — registry deployable properties whose last-touched
 * commit (the last thing done, with date) is newer than the
 * newest deploy artifact on record, aged past one business
 * week. deploy artifacts read: casu audit deploy records
 * (deployed:true) + driver pending log. driver-direct deploys
 * that never touched casu audit are invisible here, so rows
 * carry evidence source and no-artifact rows are labeled
 * unknown, never claimed undeployed. kb built-undeployed.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { homedir } from "node:os";
import { execFileSync } from "node:child_process";
import { channelsOf, hostOf, primaryComponent } from "./registry.js";

export const UNDEPLOYED_KIND = "built-undeployed";
export const AGED_BUSINESS_DAYS = 5;

const expandHome = (p) => p?.startsWith("~/") ? join(homedir(), p.slice(2)) : p;

/** business days between two dates (mon-fri count, oz rule). */
export function businessDaysBetween(from, to) {
  let n = 0;
  const d = new Date(from); d.setHours(0, 0, 0, 0);
  const end = new Date(to); end.setHours(0, 0, 0, 0);
  while (d < end) { d.setDate(d.getDate() + 1); if (d.getDay() % 6 !== 0) n++; }
  return n;
}

/** newest deploy artifact per project from jsonl sources. */
export function deployArtifacts({ auditPath, pendingPath } = {}) {
  const byProject = new Map();
  const take = (project, ts, source) => {
    if (!project || !ts) return;
    const cur = byProject.get(project);
    if (!cur || ts > cur.ts) byProject.set(project, { ts, source });
  };
  const read = (path, fn) => {
    if (!path || !existsSync(path)) return;
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try { fn(JSON.parse(line)); } catch { /* torn line: not evidence */ }
    }
  };
  read(auditPath, (r) => {
    if (r.verb === "deploy" && r.deployed) take(r.project, r.ts, "casu-audit");
  });
  read(pendingPath, (r) => {
    if (r.outcome?.deployed || r.deployed) take(r.project, r.ts || r.created_at, "driver-pending");
  });
  return byProject;
}

/** latest deployed ledger entry per project via driver
 * subprocess (bearer never read by casu, switch.py pattern).
 * failure = empty map, rows stay evidence-unknown. */
export function ledgerArtifacts(opts = {}) {
  const out = new Map();
  if (opts.ledger === false) return out;
  const driver = opts.driver ||
    join(homedir(), "workspace/deploy-budget/driver/deploy.py");
  try {
    const raw = execFileSync("python3", [driver, "ledger-latest"],
      { encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "ignore"] });
    for (const [project, v] of Object.entries(JSON.parse(raw).latest || {}))
      if (v?.ts) out.set(project, { ts: v.ts, source: "deploy-ledger" });
  } catch { /* ledger unreachable: unknown, not undeployed */ }
  return out;
}

/** last commit touching source_dir: {hash, date, subject} or null. */
export function lastTouched(sourceDir, git = null) {
  const dir = expandHome(sourceDir || "");
  if (!dir || !existsSync(dir)) return null;
  const run = git || ((args) => {
    try {
      return execFileSync("git", ["-C", dir, ...args],
        { encoding: "utf8", timeout: 10000, stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch { return null; }
  });
  const top = run(["rev-parse", "--show-toplevel"]);
  if (!top) return null;
  const rel = relative(top, dir) || ".";
  const out = run(["log", "-1", "--format=%H%x00%cI%x00%s", "--", rel]);
  if (!out) return null;
  const [hash, date, subject] = out.split("\x00");
  const dirty = (run(["status", "--porcelain", "--", rel]) || "")
    .split("\n").filter(Boolean).length;
  return { hash: hash?.slice(0, 9), date, subject, dirty };
}

/**
 * scan registry deployables. row: property, last thing + date,
 * last deploy artifact, age, verdict:
 * deployed-current | built-undeployed (aged) | undeployed-fresh
 * | deploy-evidence-unknown.
 */
export function scanUndeployed(registry, opts = {}) {
  const now = opts.now || new Date();
  const artifacts = opts.artifacts || (() => {
    const merged = deployArtifacts({
      auditPath: opts.auditPath || join(homedir(), "workspace/casu/audit/audit.jsonl"),
      pendingPath: opts.pendingPath ||
        join(homedir(), ".local/state/deploy-budget/pending.jsonl"),
    });
    for (const [project, v] of ledgerArtifacts(opts)) {
      const cur = merged.get(project);
      if (!cur || v.ts > cur.ts) merged.set(project, v);
    }
    return merged;
  })();
  const rows = [];
  for (const [name, p] of Object.entries(registry?.projects || {})) {
    if (p.retired) continue;
    const deployable = channelsOf(p).length || hostOf(name, p, "prod") || primaryComponent(name, p)?.deploy_set;
    if (!deployable || !p.source_dir) continue;
    const touched = opts.lastTouched
      ? opts.lastTouched(name, p) : lastTouched(p.source_dir);
    if (!touched) continue;
    const artifact = artifacts.get(name) || null;
    const ageBusinessDays = businessDaysBetween(touched.date, now);
    let verdict;
    if (!artifact) verdict = "deploy-evidence-unknown";
    else if (touched.date <= artifact.ts) verdict = "deployed-current";
    else verdict = ageBusinessDays >= AGED_BUSINESS_DAYS
      ? "built-undeployed" : "undeployed-fresh";
    rows.push({
      property: name,
      last_thing: touched.subject,
      last_touched: touched.date,
      hash: touched.hash,
      dirty: touched.dirty || 0,
      last_deploy: artifact?.ts || null,
      evidence: artifact?.source || null,
      age_business_days: ageBusinessDays,
      verdict,
    });
  }
  rows.sort((a, b) => b.age_business_days - a.age_business_days ||
    a.property.localeCompare(b.property));
  return rows;
}

/** doctor debt: aged built-undeployed only, named per property. */
export function undeployedDebt(registry, opts = {}) {
  const rows = scanUndeployed(registry, opts);
  const aged = rows.filter((r) => r.verdict === "built-undeployed");
  return {
    rows,
    aged: aged.length,
    unknown: rows.filter((r) => r.verdict === "deploy-evidence-unknown").length,
    flags: aged.map((r) => ({
      kind: UNDEPLOYED_KIND,
      detail: `${r.property}: last thing "${r.last_thing}" ${r.last_touched.slice(0, 10)} (${r.age_business_days} business days), last deploy artifact ${r.last_deploy.slice(0, 10)} via ${r.evidence}; deploy or name why held`,
    })),
  };
}

/** one line per property: last thing + date done. */
export function undeployedLine(r) {
  const dirty = r.dirty ? ` +${r.dirty} dirty` : "";
  return `${r.property} — ${r.last_thing} (${r.last_touched.slice(0, 10)}, ${r.age_business_days}bd${dirty})`;
}

/**
 * daily-note shape options (oz decides, not picked silently):
 * full = every aged row named daily; weekly-stale = aged rows
 * only in weekly, daily count only; daily-collapsed = daily
 * one collapsed line count + oldest three named.
 */
export function renderUndeployed(rows, shape) {
  const aged = rows.filter((r) => r.verdict === "built-undeployed");
  if (!aged.length) return "built-but-undeployed: none aged";
  if (shape === "full")
    return [`built-but-undeployed aged (${aged.length}):`,
      ...aged.map((r) => `- ${undeployedLine(r)}`)].join("\n");
  if (shape === "weekly-stale")
    return `built-but-undeployed aged: ${aged.length} (named in weekly)`;
  if (shape === "daily-collapsed")
    return `built-but-undeployed aged (${aged.length}): ` +
      aged.slice(0, 3).map(undeployedLine).join("; ") +
      (aged.length > 3 ? `; +${aged.length - 3} more` : "");
  throw new Error(`unknown undeployed shape: ${shape} (full|weekly-stale|daily-collapsed)`);
}
