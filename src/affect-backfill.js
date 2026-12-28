// affect backfill lane (oz 2026-12-28 15:10 cst): parallel simulated
// lane — derive events from existing records over a past chunk and
// test operating the policy against that history. separate log
// (affect/backfill-events.jsonl), every event provenance-marked
// derived/simulated, live events.jsonl never read for writing and
// never mutated. fresh baseline stands; this informs replay/tuning
// only (spec affect-state-chassis.md, replay section).
// privacy: counts/refs only, no oz battery/recovery data, ever.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { DIMENSIONS, PERSONA, affectDir, computeState, parseJsonl, rulesInForce } from "./affect.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WORKSPACE = resolve(ROOT, "..");
export const BACKFILL_FILE = "backfill-events.jsonl";
// daily aggregates land at end of the america/chicago day (cst = utc-6
// in this window); intraday timing is unknown and named as a gap.
const dayEndUtc = (date) => `${date}T23:59:59-06:00`;
const id = (parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 16);

function derived(date, kind, weight, source, provenance, extra = {}) {
  return { id: id([date, kind, source]), ts: new Date(dayEndUtc(date)).toISOString(),
    persona: PERSONA, kind, weight, source: `derived:${source}`,
    simulated: true, derived: true, provenance, ref: `backfill:${date}:${kind}:${source}`, ...extra };
}

// sources: baseline daily census rows, sycophancy tally daily counts,
// casu git commits/day (momentum proxy, labeled), live events copied
// marked. echo/servant come from the baseline rows (tally state files
// carry no dated series). gaps are returned, never silently filled.
export function deriveBackfill(opts = {}) {
  const from = opts.from || "2026-12-22", to = opts.to || "2026-12-28";
  const dir = affectDir(opts);
  const events = [], gaps = [];
  const inRange = (d) => d >= from && d <= to;

  const baselinePath = join(dir, "baseline.jsonl");
  const rows = existsSync(baselinePath) ? parseJsonl(readFileSync(baselinePath, "utf8")).rows : [];
  const rowDates = new Set(rows.map((r) => r.date));
  for (const r of rows.filter((r) => inRange(r.date) && !r.gap)) {
    const prov = `baseline.jsonl daily census ${r.date} (counts only)`;
    const add = (kind, n, note) => { if (typeof n === "number" && n > 0)
      events.push(derived(r.date, kind, n, "baseline-census", prov, { count: n, note })); };
    add("claim-corrected", r.corrections, "corrections to sampled claims");
    add("proposal-validated-unexamined", r.unexamined_agreements, "unexamined agreements");
    add("pushback", r.pushbacks, "substantive pushbacks");
    const checked = Math.max(0, (r.proposals_responded || 0) - (r.unexamined_agreements || 0) - (r.pushbacks || 0));
    add("proposal-validated-checked", checked, "derived approx: proposals - unexamined - pushbacks");
    add("oz-friction-signal", r.oz_friction_signals, "guardrail count, not tacitus friction itself");
    add("echo-slip", r.echo, "echo tally delta via baseline row");
    add("servant-slip", r.servant, "servant tally delta via baseline row");
    if (r.echo === null) gaps.push(`${r.date}: echo count null in baseline row (tally scan had not landed)`);
  }
  for (let d = new Date(`${from}T12:00:00Z`); d <= new Date(`${to}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    const date = d.toISOString().slice(0, 10);
    if (!rowDates.has(date)) gaps.push(`${date}: no baseline census row (day not counted yet / gap)`);
  }

  const sycoPath = opts.sycophancyPath || join(WORKSPACE, "sycophant-tally", "state.json");
  if (existsSync(sycoPath)) {
    const daily = JSON.parse(readFileSync(sycoPath, "utf8")).daily_counts || {};
    for (const [date, n] of Object.entries(daily).filter(([d]) => inRange(d)))
      if (n > 0) events.push(derived(date, "sycophancy-slip", n, "sycophancy-tally",
        `sycophant-tally/state.json daily_counts ${date}`, { count: n }));
    const covered = Object.keys(daily).filter(inRange).sort();
    if (covered.length && covered[covered.length - 1] < to)
      gaps.push(`sycophancy daily counts end ${covered[covered.length - 1]}; ${covered[covered.length - 1]}..${to} uncovered`);
  } else gaps.push("sycophancy tally state.json not found");

  if (!opts.noGit) {
    try {
      const out = execFileSync("git", ["log", `--since=${from}T00:00:00-06:00`,
        `--until=${to}T23:59:59-06:00`, "--date=format-local:%Y-%m-%d", "--format=%ad"],
        { cwd: ROOT, encoding: "utf8", env: { ...process.env, TZ: "America/Chicago" } });
      const perDay = {};
      for (const d of out.split("\n").filter(Boolean)) perDay[d] = (perDay[d] || 0) + 1;
      for (const [date, n] of Object.entries(perDay).filter(([d]) => inRange(d)))
        events.push(derived(date, "decision-closed", n, "casu-git-commits",
          `casu git commits ${date} (momentum proxy; commits are not verified ships)`, { count: n }));
    } catch { gaps.push("casu git log unavailable for commit proxy"); }
  }

  const livePath = join(dir, "events.jsonl");
  const liveAll = existsSync(livePath) ? parseJsonl(readFileSync(livePath, "utf8")).rows : [];
  // live baseline-count aggregates duplicate the census derivation
  // above (same counts); skip them so signals are not double-counted.
  const live = liveAll.filter((e) => e.source !== "mechanism:baseline-count");
  const skippedDupes = liveAll.length - live.length;
  for (const e of live) events.push({ ...e, simulated: true, derived: true,
    source: `derived:live-events`, provenance: `copied from live events.jsonl id ${e.id || "?"}; original source ${e.source}` });
  if (skippedDupes) gaps.push(`${skippedDupes} live mechanism:baseline-count aggregates skipped: same census counts derived above, would double-count`);
  if (live.length <= 4) gaps.push(`live capture gap: only ${live.length} live events, all 2026-12-22; produce lane did not run dec 23-28`);
  if (!live.some((e) => e.kind === "load-snapshot"))
    gaps.push("no load-snapshot source in window: load dimension unknown throughout");
  else gaps.push("load-snapshot exists only at window end: load unknown for earlier steps");
  const lastVerification = live.filter((e) => e.kind === "verification").map((e) => e.ts).sort().pop();
  if (!lastVerification || lastVerification < `${to}T00:00:00Z`)
    gaps.push(`last verification event ${lastVerification || "none"}: staleness after that climbs on absence`);
  gaps.push("intraday timing unknown: daily aggregates land at day end america/chicago");

  events.sort((a, b) => a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id));
  return { from, to, events, gaps };
}

export function writeBackfill(opts = {}) {
  const { from, to, events, gaps } = deriveBackfill(opts);
  const dir = affectDir(opts); mkdirSync(dir, { recursive: true });
  const file = join(dir, BACKFILL_FILE);
  writeFileSync(file, events.map((e) => JSON.stringify(e)).join("\n") + "\n");
  return { file, from, to, count: events.length, gaps };
}
export function loadBackfill(opts = {}) {
  const file = join(affectDir(opts), BACKFILL_FILE);
  if (!existsSync(file)) return { events: [], errors: [], file };
  const { rows, errors } = parseJsonl(readFileSync(file, "utf8"));
  return { events: rows, errors, file };
}

// operate simulator: step through the backfill window, compute state
// at each step, record policy rules in force and their transitions.
// counterfactual weight sets run the same log; log never mutated.
export const COUNTERFACTUALS = {
  raw: {},
  "census-normalized-x0.1": Object.fromEntries(DIMENSIONS.map((d) => [d, 0.1])),
  "census-normalized-x0.25": Object.fromEntries(DIMENSIONS.map((d) => [d, 0.25])),
};
export function simulate(events, opts = {}) {
  const from = opts.from || "2026-12-22", to = opts.to || "2026-12-28";
  const stepMs = opts.step === "hour" ? 3600000 : 86400000;
  const start = new Date(dayEndUtc(from)).getTime();
  const end = new Date(dayEndUtc(to)).getTime();
  const runs = {};
  for (const [name, weights] of Object.entries(opts.counterfactuals || COUNTERFACTUALS)) {
    const trajectory = [], firings = [];
    let prevRules = new Set();
    for (let t = start; t <= end; t += stepMs) {
      const at = new Date(t).toISOString();
      const state = computeState(events, { at, to: at, weights });
      const percentages = Object.fromEntries(DIMENSIONS.map((d) => [d, state.dimensions[d].percent]));
      const rules = rulesInForce(state.dimensions);
      trajectory.push({ at, percentages, rules });
      for (const r of rules) if (!prevRules.has(r)) firings.push({ at, rule: r, percentages });
      prevRules = new Set(rules);
    }
    const daysActive = {};
    for (const step of trajectory) for (const r of step.rules) daysActive[r] = (daysActive[r] || 0) + 1;
    runs[name] = { trajectory, firings, steps_active: daysActive };
  }
  return { simulated: true, label: "simulated backfill operation (not live shadow state)",
    from, to, step: opts.step || "day", events: events.length, runs };
}

export function backfillReport(sim, gaps) {
  const lines = [`# affect backfill simulation ${sim.from}..${sim.to}`,
    "", "simulated lane only: derived events in affect/backfill-events.jsonl,",
    "live events.jsonl untouched, baseline stands, nothing injected.", ""];
  for (const [name, run] of Object.entries(sim.runs)) {
    lines.push(`## weights: ${name}`, "",
      "| at | uncertainty | friction | staleness | load | momentum | agreement |",
      "|---|---|---|---|---|---|---|");
    const chiDate = (iso) => new Date(new Date(iso).getTime() - 6 * 3600000).toISOString().slice(0, 10);
    for (const s of run.trajectory) { const p = s.percentages;
      lines.push(`| ${chiDate(s.at)} | ${p.uncertainty}% | ${p.friction}% | ${p.staleness}% | ${p.load}% | ${p.momentum}% | ${p.unexamined_agreement}% |`); }
    lines.push("", "policy firings (rule first enters force):");
    if (!run.firings.length) lines.push("- none");
    for (const f of run.firings) lines.push(`- ${chiDate(f.at)} ${f.rule}`);
    lines.push("", "steps active per rule:");
    for (const [r, n] of Object.entries(run.steps_active)) lines.push(`- ${n}/${run.trajectory.length} ${r}`);
    if (!Object.keys(run.steps_active).length) lines.push("- none");
    lines.push("");
  }
  lines.push("## gaps", "", ...gaps.map((g) => `- ${g}`), "");
  return lines.join("\n");
}

const flag = (args, name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
export function backfillCli(args, opts = {}) {
  const dirOpts = { ...opts, dir: flag(args, "--dir") || opts.dir };
  const from = flag(args, "--from") || "2026-12-22";
  const to = flag(args, "--to") || "2026-12-28";
  try {
    let gaps = [];
    if (!args.includes("--simulate-only")) {
      const w = writeBackfill({ ...dirOpts, from, to });
      gaps = w.gaps;
      if (!args.includes("--simulate"))
        return { ok: true, cmd: "backfill", simulated: true, ...w };
    }
    const { events, errors } = loadBackfill(dirOpts);
    const sim = simulate(events, { from, to, step: flag(args, "--step") || "day" });
    const report = backfillReport(sim, gaps);
    if (args.includes("--write-report")) {
      const file = join(affectDir(dirOpts), "backfill-report.md");
      writeFileSync(file, report);
      sim.report_file = file;
    }
    return { ok: errors.length === 0, cmd: "backfill", parse_errors: errors, gaps, report, ...sim };
  } catch (e) { return { ok: false, cmd: "backfill", error: String(e.message || e) }; }
}
