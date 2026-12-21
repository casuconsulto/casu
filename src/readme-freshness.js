/**
 * readme freshness doctor check (oz 2026-12-21 01:12 cst).
 *
 * flag a project whose README has not been updated within the
 * interval (30 days, oz-proposed). an override is a recorded
 * decision with date + reason (`casu readme override <project>
 * --reason "..."`): it suppresses the flag for one interval from
 * the recorded date, then the flag returns (reflag) unless the
 * readme was updated or a new override recorded. overrides live
 * in snapshots/readme-overrides.json (git-side record, committed
 * with the feature set that records them) and every recording
 * also appends an audit record via the cli.
 *
 * "updated" means last git commit touching the readme when the
 * source dir is a git repo and the readme is committed clean;
 * an uncommitted readme edit counts by file mtime (labeled), and
 * a non-git source dir falls back to mtime (labeled). checkout
 * mtime alone never counts as an update in a git repo.
 *
 * percentages are whole percent (oz 2026-12-21): age as percent
 * of interval per flag, stale/fresh/overridden shares in the
 * doctor summary. no decimals.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { execFileSync } from "node:child_process";

export const README_INTERVAL_DAYS = 30;
const ROOT = resolve(dirname(new URL(import.meta.url).pathname), "..");
export const DEFAULT_OVERRIDES_PATH =
  process.env.CASU_README_OVERRIDES || join(ROOT, "snapshots", "readme-overrides.json");
const DAY_MS = 86400000;

/** whole percent of part/whole; 0 when whole is 0. never decimals. */
export const wholePercent = (part, whole) =>
  whole > 0 ? Math.round((100 * part) / whole) : 0;

const toDate = (v) => {
  const d = v instanceof Date ? v : new Date(v ?? Date.now());
  return Number.isNaN(d.getTime()) ? new Date() : d;
};

/** load recorded overrides; missing/unreadable file is empty, labeled. */
export function loadReadmeOverrides(path = DEFAULT_OVERRIDES_PATH) {
  try {
    const data = JSON.parse(readFileSync(path, "utf8"));
    return { path, interval_days: data.interval_days || README_INTERVAL_DAYS,
      overrides: data.overrides || {}, readable: true };
  } catch {
    return { path, interval_days: README_INTERVAL_DAYS, overrides: {}, readable: false };
  }
}

/**
 * record an override for a project: date + reason required,
 * history preserved, reflag date = recorded + interval.
 * returns the stored entry. caller appends the audit record.
 */
export function recordReadmeOverride({ project, sourceDir = null, reason,
  recordedAt, recordedBy = "tacitus", intervalDays = README_INTERVAL_DAYS,
  path = DEFAULT_OVERRIDES_PATH } = {}) {
  if (!project) throw new Error("readme override: project required");
  if (!reason || !String(reason).trim())
    throw new Error('readme override: --reason "..." required (recorded reason is the point)');
  const at = toDate(recordedAt);
  const store = loadReadmeOverrides(path);
  const entry = {
    project, source_dir: sourceDir || null,
    recorded_at: at.toISOString(), reason: String(reason).trim(),
    recorded_by: recordedBy, interval_days: intervalDays,
    reflag_at: new Date(at.getTime() + intervalDays * DAY_MS).toISOString(),
  };
  const prev = store.overrides[project];
  const history = [...(prev?.history || (prev ? [prev] : [])), entry]
    .map(({ history: _h, ...e }) => e);
  store.overrides[project] = { ...entry, history };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(
    { version: 1, interval_days: store.interval_days, overrides: store.overrides },
    null, 2) + "\n");
  return { ...entry, path };
}

/** latest override matching a project name or its source_dir, else null. */
export function overrideFor(overrides, name, sourceDir) {
  const map = overrides?.overrides || overrides || {};
  if (map[name]) return map[name];
  if (sourceDir) {
    for (const e of Object.values(map))
      if (e?.source_dir && e.source_dir === sourceDir) return e;
  }
  return null;
}

/** readme file at project root: README.md, then readme.md, else null. */
export function readmeFile(dir) {
  if (!dir || !existsSync(dir)) return null;
  for (const f of ["README.md", "readme.md"])
    if (existsSync(join(dir, f))) return f;
  return null;
}

/**
 * when the readme was last updated + how that is known.
 * git commit date when tracked clean; mtime when the readme has
 * uncommitted edits or the dir is not a git repo. null: no readme.
 */
export function readmeUpdatedAt(dir, file = readmeFile(dir)) {
  if (!file) return null;
  const mtime = statSync(join(dir, file)).mtime;
  const git = (args) => {
    try {
      return execFileSync("git", ["-C", dir, ...args],
        { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch { return null; }
  };
  const committed = git(["log", "-1", "--format=%cI", "--", file]);
  if (committed) {
    const dirty = git(["status", "--porcelain", "--", file]);
    if (dirty) return { at: mtime, source: "mtime (uncommitted readme edit)" };
    return { at: new Date(committed), source: "git commit" };
  }
  return { at: mtime, source: "mtime (no git history for readme)" };
}

/**
 * evaluate one project's readme freshness.
 * status: missing | fresh | stale | overridden (stale readme,
 * live override) | stale-override-expired. flag is non-null only
 * when doctor should flag: stale or expired override.
 */
export function evaluateReadme({ name, sourceDir, now, intervalDays = README_INTERVAL_DAYS,
  overrides = null, updated = undefined } = {}) {
  const at = toDate(now);
  const file = readmeFile(sourceDir);
  if (!file) return { project: name, status: "missing", file: null,
    interval_days: intervalDays, flag: null };
  const upd = updated === undefined ? readmeUpdatedAt(sourceDir, file) : updated;
  const ageDays = Math.max(0, Math.floor((at - upd.at) / DAY_MS));
  const agePercent = wholePercent(ageDays, intervalDays);
  const base = { project: name, file, updated_at: upd.at.toISOString(),
    updated_source: upd.source, age_days: ageDays, age_percent: agePercent,
    interval_days: intervalDays };
  if (ageDays <= intervalDays) return { ...base, status: "fresh", flag: null };
  const ov = overrideFor(overrides, name, sourceDir);
  if (ov) {
    const recorded = toDate(ov.recorded_at);
    const reflag = ov.reflag_at ? toDate(ov.reflag_at)
      : new Date(recorded.getTime() + (ov.interval_days || intervalDays) * DAY_MS);
    const overrideInfo = { recorded_at: recorded.toISOString(),
      reason: ov.reason || "", recorded_by: ov.recorded_by || null,
      reflag_at: reflag.toISOString() };
    if (at < reflag) return { ...base, status: "overridden",
      override: overrideInfo, flag: null };
    return { ...base, status: "stale-override-expired", override: overrideInfo,
      flag: { kind: "readme-stale", readme: { ...base, override: overrideInfo },
        detail: `${file} last updated ${base.updated_at.slice(0, 10)} (${upd.source}), ` +
          `${ageDays}d ago = ${agePercent}% of ${intervalDays}d interval; override recorded ` +
          `${overrideInfo.recorded_at.slice(0, 10)} ("${overrideInfo.reason}") expired ` +
          `${overrideInfo.reflag_at.slice(0, 10)} — update readme or record a new override: ` +
          `casu readme override ${name} --reason "..."` } };
  }
  return { ...base, status: "stale",
    flag: { kind: "readme-stale", readme: base,
      detail: `${file} last updated ${base.updated_at.slice(0, 10)} (${upd.source}), ` +
        `${ageDays}d ago = ${agePercent}% of ${intervalDays}d interval — update readme or ` +
        `record an override: casu readme override ${name} --reason "..."` } };
}

/**
 * sweep summary over evaluated projects, deduped by source_dir
 * (registry faces of one repo count once). whole percentages.
 */
export function readmeSummary(evaluations, intervalDays = README_INTERVAL_DAYS) {
  const seen = new Set(), counts = { checked: 0, fresh: 0, stale: 0,
    overridden: 0, missing: 0 };
  for (const e of evaluations || []) {
    const key = e.source_dir || e.project;
    if (seen.has(key)) continue;
    seen.add(key);
    if (e.status === "missing") { counts.missing++; continue; }
    counts.checked++;
    if (e.status === "fresh") counts.fresh++;
    else if (e.status === "overridden") counts.overridden++;
    else counts.stale++;
  }
  return { interval_days: intervalDays, ...counts,
    fresh_percent: wholePercent(counts.fresh, counts.checked),
    stale_percent: wholePercent(counts.stale, counts.checked),
    overridden_percent: wholePercent(counts.overridden, counts.checked) };
}
