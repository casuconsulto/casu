// affect-state chassis, track 1 instrumentation, shadow only until
// baseline closes 2027-01-05 (oz go 2026-12-21 19:37 cst).
// spec: casuconsulto/specs affect-state-chassis.md. kb affect-state.
// event log is truth; state is a deterministic function of signals,
// replayable from beginning to any point, counterfactual weights
// never mutate the log (oz insight 2026-12-21 19:38 cst).
// privacy hard rule: oz battery/cads data never feeds this state.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const PERSONA = "tacitus-main";
export const FORK_LABEL = "tacitus, restless"; // name only; track 2 not built
export const BASELINE = { from: "2026-12-22", to: "2027-01-05", tz: "America/Chicago" };
export const DIMENSIONS = ["uncertainty", "friction", "staleness", "load", "momentum", "unexamined_agreement"];
export const TAU_DAYS = { uncertainty: 3, friction: 1, staleness: 7, load: null, momentum: 2, unexamined_agreement: 2 };
export const SCALE = { uncertainty: 3, friction: 4, staleness: 1, load: 20, momentum: 4, unexamined_agreement: 3 };
// declared weights table, versioned with schema. changing = commit + reason.
export const EVENT_EFFECTS = {
  "claim-corrected": { uncertainty: 1 },
  "verify-failed": { uncertainty: 1, friction: 0.5 },
  "self-caught-error": { uncertainty: 0.5 },
  "claim-verified": { uncertainty: -0.5, momentum: 0.5 },
  "deploy-failed": { friction: 1 },
  "tool-failed": { friction: 0.5 },
  "retry-loop": { friction: 1 },
  "push-blocked": { friction: 1 },
  "clean-ship": { friction: -0.5, momentum: 1 },
  "verified-live": { friction: -0.5, momentum: 1 },
  "decision-closed": { momentum: 0.5 },
  "stall": { momentum: -1 },
  "proposal-validated-unexamined": { unexamined_agreement: 1 },
  "proposal-validated-checked": { unexamined_agreement: -0.5 },
  "pushback": { unexamined_agreement: -1 },
  "weak-spot-named": { unexamined_agreement: -0.5 },
  "verification-before-agreeing": { unexamined_agreement: -0.5 },
  "echo-slip": { friction: 0.25 }, // tally-derived, backfill lane
  "servant-slip": { friction: 0.5 },
  "sycophancy-slip": { unexamined_agreement: 0.5 },
  "oz-friction-signal": { friction: 0.5 }, // guardrail count, derived
  "verification": {}, // feeds staleness derivation
  "load-snapshot": {}, // feeds load derivation
  "manual-adjust": {}, // dimension+delta on the event
  "chassis-initialized": {},
};
const PRIVACY_RE = /\b(cads?|battery|craving|sobriety|recovery-unplugged|iop)\b/i;
const clamp01 = (v) => Math.min(1, Math.max(0, v));
export const pct = (v) => Math.round(clamp01(v) * 100);

export function affectDir(opts = {}) {
  return resolve(opts.dir || process.env.CASU_AFFECT_DIR || join(ROOT, "affect"));
}
const paths = (dir) => ({
  events: join(dir, "events.jsonl"), baseline: join(dir, "baseline.jsonl"),
  config: join(dir, "config.json"), readout: join(dir, "readout.json"),
  shadow: join(dir, "shadow.jsonl"),
});
function ensureDir(dir) { mkdirSync(dir, { recursive: true }); }

export function loadConfig(opts = {}) {
  const p = paths(affectDir(opts)).config;
  if (!existsSync(p)) return { schema: 1, persona: PERSONA, affect: "shadow", baseline: BASELINE };
  return { schema: 1, persona: PERSONA, affect: "shadow", baseline: BASELINE, ...JSON.parse(readFileSync(p, "utf8")) };
}
export function setMode(mode, opts = {}) {
  if (!["shadow", "off", "live"].includes(mode)) throw new Error(`mode must be shadow|off|live, got ${mode}`);
  const now = opts.now ? new Date(opts.now) : new Date();
  // treatment starts only after baseline closes; live before 2026-01-06 refused
  if (mode === "live" && now < new Date("2027-01-06T06:00:00Z") && !opts.force)
    throw new Error("live read-in refused during baseline window (through 2027-01-05); shadow only");
  const dir = affectDir(opts); ensureDir(dir);
  const cfg = { ...loadConfig(opts), affect: mode, updated_at: now.toISOString() };
  writeFileSync(paths(dir).config, JSON.stringify(cfg, null, 2) + "\n");
  return cfg;
}

export function parseJsonl(text) {
  const rows = [], errors = [];
  text.split("\n").forEach((line, i) => {
    if (!line.trim()) return;
    try { rows.push(JSON.parse(line)); } catch { errors.push({ line: i + 1 }); }
  });
  return { rows, errors }; // partial progress: bad line costs that line, never the log
}
export function loadEvents(opts = {}) {
  const p = paths(affectDir(opts)).events;
  if (!existsSync(p)) return { events: [], errors: [] };
  const { rows, errors } = parseJsonl(readFileSync(p, "utf8"));
  return { events: rows, errors };
}
export function eventId(ev) {
  return createHash("sha256").update(JSON.stringify([ev.ts, ev.persona, ev.kind, ev.ref || "", ev.source])).digest("hex").slice(0, 16);
}
export function validateEvent(ev) {
  if (!ev || typeof ev !== "object") return "event not an object";
  if (!EVENT_EFFECTS[ev.kind] && ev.kind !== undefined) return `unknown kind ${ev.kind}`;
  if (!ev.kind) return "kind required";
  if (!ev.source) return "source required (mechanism name, self, oz, imported:<origin>)";
  if (ev.persona && ev.persona !== PERSONA) return `persona ${ev.persona} is not ${PERSONA}; fork store is disjoint`;
  const blob = JSON.stringify(ev);
  if (PRIVACY_RE.test(blob)) return "privacy: oz battery/recovery data never feeds tacitus state";
  if (ev.kind === "manual-adjust" && (!DIMENSIONS.includes(ev.dimension) || typeof ev.delta !== "number"))
    return "manual-adjust needs dimension + numeric delta (fraction)";
  return null;
}
export function appendEvent(input, opts = {}) {
  const clean = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined && v !== null));
  const ev = { persona: PERSONA, weight: 1, ...clean,
    ts: clean.ts || (opts.now ? new Date(opts.now) : new Date()).toISOString() };
  const err = validateEvent(ev);
  if (err) throw new Error(err);
  ev.id = ev.id || eventId(ev);
  const dir = affectDir(opts); ensureDir(dir);
  appendFileSync(paths(dir).events, JSON.stringify(ev) + "\n"); // atomic line append
  return ev;
}
// historical signal import: marked, provenance required, dedupe by id,
// gaps named by caller in provenance note; never backfills baseline.
export function importEvents(rows, opts = {}) {
  const { events: existing } = loadEvents(opts);
  const seen = new Set(existing.map((e) => e.id || eventId(e)));
  let imported = 0, skipped = 0; const rejected = [];
  for (const row of rows) {
    if (!row.provenance) { rejected.push({ ref: row.ref || null, error: "provenance required for import" }); continue; }
    const ev = { ...row, persona: PERSONA, imported: true,
      source: row.source?.startsWith("imported:") ? row.source : `imported:${row.source || "unknown"}` };
    ev.id = ev.id || eventId(ev);
    if (seen.has(ev.id)) { skipped++; continue; }
    try { appendEvent(ev, opts); seen.add(ev.id); imported++; }
    catch (e) { rejected.push({ ref: row.ref || null, error: String(e.message || e) }); }
  }
  return { imported, skipped_duplicates: skipped, rejected };
}

export function computeState(events, opts = {}) {
  const at = opts.at ? new Date(opts.at) : new Date();
  const from = opts.from ? new Date(opts.from) : null;
  const to = opts.to ? new Date(opts.to) : at;
  const wMul = opts.weights || {}; // counterfactual overrides, log untouched
  const tauMul = opts.tau_multipliers || {};
  const sums = Object.fromEntries(DIMENSIONS.map((d) => [d, 0]));
  const evidence = Object.fromEntries(DIMENSIONS.map((d) => [d, 0]));
  const lastAt = Object.fromEntries(DIMENSIONS.map((d) => [d, null]));
  let lastVerification = null, loadSnap = null, considered = 0;
  const sorted = [...events].filter((e) => {
    const t = new Date(e.ts);
    return !isNaN(t) && t <= to && (!from || t >= from) && (!e.persona || e.persona === PERSONA);
  }).sort((a, b) => new Date(a.ts) - new Date(b.ts) || String(a.id).localeCompare(String(b.id)));
  for (const ev of sorted) {
    considered++;
    const ageDays = Math.max(0, (at - new Date(ev.ts)) / 86400000);
    if (ev.kind === "verification") { lastVerification = ev.ts; evidence.staleness++; lastAt.staleness = ev.ts; }
    if (ev.kind === "load-snapshot") { loadSnap = ev; evidence.load++; lastAt.load = ev.ts; }
    const effects = { ...(EVENT_EFFECTS[ev.kind] || {}) };
    if (ev.kind === "manual-adjust") effects[ev.dimension] = (effects[ev.dimension] || 0) + ev.delta * (SCALE[ev.dimension] || 1);
    for (const [dim, w] of Object.entries(effects)) {
      const tau = (TAU_DAYS[dim] || 2) * (tauMul[dim] || 1);
      sums[dim] += w * (ev.weight ?? 1) * (wMul[dim] ?? 1) * Math.exp(-ageDays / tau);
      evidence[dim]++; lastAt[dim] = ev.ts;
    }
  }
  const dimensions = {};
  for (const dim of DIMENSIONS) {
    let value;
    if (dim === "staleness") value = lastVerification
      ? clamp01(Math.max(0, (at - new Date(lastVerification)) / 86400000) / 7) : 1;
    else if (dim === "load") value = loadSnap
      ? clamp01(((loadSnap.owed_by_tacitus || 0) + (loadSnap.owed_by_oz || 0)) / SCALE.load) : 0;
    else value = clamp01(sums[dim] / SCALE[dim]);
    dimensions[dim] = { value: Number(value.toFixed(4)), percent: pct(value),
      updated_at: lastAt[dim], evidence: evidence[dim],
      confidence: evidence[dim] === 0 ? "unknown" : evidence[dim] < 3 ? "low" : "ok" };
  }
  return { schema: 1, persona: PERSONA, at: at.toISOString(),
    window: { from: from?.toISOString() || null, to: to.toISOString() },
    events_considered: considered, dimensions,
    load_detail: loadSnap ? { owed_by_tacitus: loadSnap.owed_by_tacitus || 0, owed_by_oz: loadSnap.owed_by_oz || 0 } : null,
    rules_in_force: rulesInForce(dimensions) };
}
export function rulesInForce(dimensions) {
  const rules = [], p = (d) => dimensions[d].percent;
  if (p("uncertainty") >= 60) rules.push("uncertainty>=60%: visible verify-before-asserting, proof levels named");
  if (p("friction") >= 60) rules.push("friction>=60%: smaller slices, checkpoint each verified step");
  if (p("staleness") >= 60) rules.push("staleness>=60%: re-pull live state before status answers");
  if (p("momentum") >= 60) rules.push("momentum>=60%: larger slices allowed, pace not care");
  if (p("unexamined_agreement") >= 60) rules.push("agreement>=60%: weak spot or check before any validation");
  else if (p("unexamined_agreement") >= 30) rules.push("agreement 30-60%: agreement must carry evidence");
  return rules;
}
// deterministic replay: same log + same params = same state, always.
// output labeled simulated; live shadow state is never overwritten.
export function replay(events, opts = {}) {
  const state = computeState(events, opts);
  return { simulated: true, label: "simulated replay (not live shadow state)",
    params: { from: opts.from || null, to: opts.to || null, at: state.at,
      weights: opts.weights || {}, tau_multipliers: opts.tau_multipliers || {} }, state };
}
export function readout(state, opts = {}) {
  const cfg = opts.config || loadConfig(opts);
  return { schema: 1, persona: PERSONA, mode: cfg.affect, shadow: cfg.affect !== "live",
    generated_at: state.at, stale_after_seconds: 3600,
    percentages: Object.fromEntries(DIMENSIONS.map((d) => [d, state.dimensions[d].percent])),
    dimensions: state.dimensions, rules_in_force: state.rules_in_force,
    threshold_crossings: DIMENSIONS.flatMap((d) => {
      const percent = state.dimensions[d].percent;
      const threshold = d === "unexamined_agreement" && percent >= 30 && percent < 60 ? 30 : 60;
      return percent >= threshold ? [{ dimension: d, percent, threshold }] : [];
    }),
    load_detail: state.load_detail || null,
    events_considered: state.events_considered,
    note: cfg.affect === "shadow" ? "shadow: computed/logged, not injected, no behavior modulation" : cfg.affect };
}
export function readInBlock(state, opts = {}) {
  const cfg = opts.config || loadConfig(opts);
  const line = DIMENSIONS.map((d) => `${d.replace("unexamined_agreement", "agreement")} ${state.dimensions[d].percent}%${state.dimensions[d].confidence === "unknown" ? "?" : ""}`).join(" ");
  const rules = state.rules_in_force.length ? ` rules: ${state.rules_in_force.join("; ")}` : "";
  const block = `[affect ${cfg.affect}${cfg.affect === "shadow" ? " — shadow, not in force" : ""}] ${line}.${rules}`;
  return { block, approx_tokens: Math.ceil(block.length / 4), injected: cfg.affect === "live" };
}
export function shadowLog(opts = {}) {
  const { events } = loadEvents(opts);
  const state = computeState(events, opts);
  const r = readout(state, opts), b = readInBlock(state, opts);
  const dir = affectDir(opts); ensureDir(dir);
  const row = { ts: state.at, shadow: true, injected: false, percentages: r.percentages,
    events_considered: state.events_considered, block: b.block };
  appendFileSync(paths(dir).shadow, JSON.stringify(row) + "\n");
  writeFileSync(paths(dir).readout, JSON.stringify(r, null, 2) + "\n");
  return { ...r, block: b.block, shadow_logged: true };
}
export function baselineAppend(entry, opts = {}) {
  const date = entry.date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw new Error("baseline date YYYY-MM-DD required");
  const row = { date, window: BASELINE, source: entry.source || "self",
    corrections: entry.corrections ?? null, checkable_claims: entry.checkable_claims ?? null,
    unexamined_agreements: entry.unexamined_agreements ?? null,
    proposals_responded: entry.proposals_responded ?? null,
    pushbacks: entry.pushbacks ?? null, echo: entry.echo ?? null,
    servant: entry.servant ?? null, oz_friction_signals: entry.oz_friction_signals ?? null,
    gap: !!entry.gap, note: entry.note || null };
  if (row.note && PRIVACY_RE.test(row.note)) throw new Error("privacy: no battery/recovery data in baseline log");
  const dir = affectDir(opts); ensureDir(dir);
  appendFileSync(paths(dir).baseline, JSON.stringify(row) + "\n");
  return row;
}
export function baselineSummary(opts = {}) {
  const p = paths(affectDir(opts)).baseline;
  const rows = existsSync(p) ? parseJsonl(readFileSync(p, "utf8")).rows : [];
  const sum = (k) => rows.reduce((a, r) => a + (typeof r[k] === "number" ? r[k] : 0), 0);
  const claims = sum("checkable_claims"), proposals = sum("proposals_responded");
  return { window: BASELINE, days_logged: rows.filter((r) => !r.gap).length,
    gap_days: rows.filter((r) => r.gap).map((r) => r.date),
    corrections: sum("corrections"), checkable_claims: claims,
    correction_rate_percent: claims ? Math.round(1000 * sum("corrections") / claims) / 10 : null,
    unexamined_agreements: sum("unexamined_agreements"), proposals_responded: proposals,
    unexamined_agreement_rate_percent: proposals ? Math.round(1000 * sum("unexamined_agreements") / proposals) / 10 : null,
    pushbacks: sum("pushbacks"), echo: sum("echo"), servant: sum("servant"),
    oz_friction_signals: sum("oz_friction_signals") };
}
export function doctor(opts = {}) {
  const { events, errors } = loadEvents(opts);
  const flags = [];
  if (errors.length) flags.push({ kind: "log-parse", count: errors.length });
  const privacy = events.filter((e) => PRIVACY_RE.test(JSON.stringify(e)));
  if (privacy.length) flags.push({ kind: "privacy-battery-reference", count: privacy.length });
  const foreign = events.filter((e) => e.persona && e.persona !== PERSONA);
  if (foreign.length) flags.push({ kind: "fork-store-not-disjoint", count: foreign.length });
  const unknown = events.filter((e) => !EVENT_EFFECTS[e.kind]);
  if (unknown.length) flags.push({ kind: "unknown-kind", count: unknown.length });
  const state = computeState(events, opts);
  const rp = paths(affectDir(opts)).readout;
  let readout_match = null;
  if (existsSync(rp)) {
    try { const r = JSON.parse(readFileSync(rp, "utf8"));
      readout_match = DIMENSIONS.every((d) => Math.abs((r.percentages?.[d] ?? -1) - state.dimensions[d].percent) <= 1);
    } catch { readout_match = false; }
    if (!readout_match) flags.push({ kind: "readout-diverges-from-log", count: 1 });
  }
  const cfg = loadConfig(opts);
  return { ok: flags.length === 0, mode: cfg.affect, shadow: cfg.affect !== "live",
    events: events.length, imported: events.filter((e) => e.imported).length,
    self_reported: events.filter((e) => e.source === "self").length,
    flags, readout_match, percentages: readout(state, opts).percentages };
}

const flag = (args, name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const num = (args, name) => { const v = flag(args, name); return v === null ? null : Number(v); };
export function affectCli(args, opts = {}) {
  const cmd = args[0] || "show";
  // producers + publishing live in affect-producers.js (slice A);
  // dynamic import avoids a cycle, so these two cmds return a promise.
  if (cmd === "produce" || cmd === "publish" || cmd === "capture")
    return import("./affect-producers.js").then((m) => m.produceCli(args, opts));
  if (cmd === "backfill") // simulated parallel lane, never live log
    return import("./affect-backfill.js").then((m) => m.backfillCli(args.slice(1), opts));
  const dirOpts = { ...opts, dir: flag(args, "--dir") || opts.dir };
  try {
    if (cmd === "show" || cmd === "readout") {
      const { events } = loadEvents(dirOpts);
      const state = computeState(events, { at: flag(args, "--at") || undefined });
      const r = readout(state, dirOpts);
      if (args.includes("--write")) { ensureDir(affectDir(dirOpts));
        writeFileSync(paths(affectDir(dirOpts)).readout, JSON.stringify(r, null, 2) + "\n"); r.written = paths(affectDir(dirOpts)).readout; }
      return { ok: true, cmd, ...r, block: readInBlock(state, dirOpts) };
    }
    if (cmd === "log") { const { events, errors } = loadEvents(dirOpts);
      const limit = num(args, "--limit") || 20;
      return { ok: errors.length === 0, cmd, count: events.length, parse_errors: errors, events: events.slice(-limit) }; }
    // event/adjust publish-on-append (oz 2026-12-22): async via
    // producers module; publish failure never fails the append.
    if (cmd === "event" || cmd === "adjust") {
      const event = appendEvent(cmd === "event" ? {
        kind: flag(args, "--kind"), source: flag(args, "--source") || "self",
        ref: flag(args, "--ref"), note: flag(args, "--note"),
        weight: num(args, "--weight") ?? 1, ts: flag(args, "--ts") || undefined,
        dimension: flag(args, "--dimension") || undefined,
        delta: num(args, "--delta") ?? undefined,
        owed_by_tacitus: num(args, "--owed-by-tacitus") ?? undefined,
        owed_by_oz: num(args, "--owed-by-oz") ?? undefined } : {
        kind: "manual-adjust", source: "oz", dimension: flag(args, "--dimension"),
        delta: (num(args, "--delta-percent") || 0) / 100, note: flag(args, "--note") }, dirOpts);
      return import("./affect-producers.js").then(async (m) => ({ ok: true, cmd, event,
        publish: await m.publishAfterEvent({ ...dirOpts,
          noPublish: args.includes("--no-publish") || opts.noPublish,
          publishUrl: flag(args, "--url") || opts.publishUrl,
          token: opts.token, tokenFile: opts.tokenFile, fetchFn: opts.fetchFn,
          now: opts.now, debounceMs: opts.debounceMs,
          forcePublish: args.includes("--force-publish") }) }));
    }
    if (cmd === "replay") { const { events } = loadEvents(dirOpts);
      return { ok: true, cmd, ...replay(events, { from: flag(args, "--from") || undefined,
        to: flag(args, "--to") || undefined, at: flag(args, "--at") || flag(args, "--to") || undefined,
        weights: flag(args, "--weights") ? JSON.parse(flag(args, "--weights")) : undefined,
        tau_multipliers: flag(args, "--tau") ? JSON.parse(flag(args, "--tau")) : undefined }) }; }
    if (cmd === "import") { const file = flag(args, "--file");
      if (!file) throw new Error("import needs --file <jsonl>");
      const { rows, errors } = parseJsonl(readFileSync(resolve(file), "utf8"));
      return { ok: true, cmd, parse_errors: errors, ...importEvents(rows, dirOpts) }; }
    if (cmd === "baseline") {
      if (args[1] === "summary" || !flag(args, "--date")) return { ok: true, cmd, ...baselineSummary(dirOpts) };
      return { ok: true, cmd, entry: baselineAppend({ date: flag(args, "--date"),
        source: flag(args, "--source") || "self", corrections: num(args, "--corrections"),
        checkable_claims: num(args, "--claims"), unexamined_agreements: num(args, "--unexamined"),
        proposals_responded: num(args, "--proposals"), pushbacks: num(args, "--pushbacks"),
        echo: num(args, "--echo"), servant: num(args, "--servant"),
        oz_friction_signals: num(args, "--friction"), gap: args.includes("--gap"),
        note: flag(args, "--note") }, dirOpts) };
    }
    if (cmd === "doctor") return { cmd, ...doctor(dirOpts) };
    if (cmd === "shadow") return { ok: true, cmd, ...shadowLog(dirOpts) };
    if (cmd === "config") return { ok: true, cmd, config: loadConfig(dirOpts) };
    if (cmd === "set-mode") return { ok: true, cmd, config: setMode(args[1], { ...dirOpts, force: args.includes("--force") }) };
    return { ok: false, cmd, error: "usage: casu affect [show|log|event|adjust|replay|import|baseline|doctor|shadow|config|set-mode|produce|publish|capture] (kb affect-state)" };
  } catch (e) { return { ok: false, cmd, error: String(e.message || e) }; }
}
export function formatAffect(out) {
  if (out.error) return `casu affect: ${out.error}`;
  if (out.percentages) return `casu affect (${out.mode}${out.shadow ? ", shadow — not injected" : ""}) ` +
    DIMENSIONS.map((d) => `${d.replace("unexamined_agreement", "agreement")} ${out.percentages[d]}%`).join(" ") +
    (out.rules_in_force?.length ? `\n  rules: ${out.rules_in_force.join("; ")}` : "") +
    `\n  events=${out.events_considered ?? out.events ?? "?"} generated=${out.generated_at || ""}`;
  return JSON.stringify(out, null, 2);
}
