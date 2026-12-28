// affect track-1 mechanism event producers + readout publishing
// (slice A, shadow only; oz go 2026-12-21, baseline 2026-12-22..2027-01-05).
// spec casuconsulto/specs affect-state-chassis.md v0.4, kb affect-state.
// events are written by mechanisms where a mechanism exists; explicit
// hooks are source:"self" where none does, so evaluation can discount
// them. idempotent: mechanism events require a ref, deduped by
// (kind, ref) against the log — re-running a producer is a no-op.
// partial progress: one bad input costs that input, never the batch.
// privacy hard rule: oz battery/cads data never enters here; load
// snapshots carry counts only, never titles or content.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  DIMENSIONS, affectDir, appendEvent, computeState, importEvents,
  loadConfig, loadEvents, readout,
} from "./affect.js";

export const READOUT_URL = "https://api.casuconsulto.click/affect/readout.json";
export const PUBLISH_URL = "https://api.casuconsulto.click/affect/readout";
export const TOKEN_FILE = join(homedir(), ".config", "affect", "write-token");

// --- event constructors (pure; produce() writes) ---------------------------

function needRef(ref, what) {
  if (!ref || typeof ref !== "string") throw new Error(`${what} needs a ref (idempotency key: commit, deploy token, url, message id)`);
  return ref;
}

// deploy verification success -> verified-live + verification (staleness
// reset); a clean ship with no live proof -> clean-ship only.
// failure -> deploy-failed. source is the mechanism, never self.
export function deployVerification({ project, ok, ref, ts, verified = true, note } = {}) {
  needRef(ref, "deploy verification");
  const base = { source: "mechanism:deploy-verifier", ref, ts, note: note || (project ? `deploy ${project}` : undefined) };
  if (!ok) return [{ ...base, kind: "deploy-failed" }];
  const events = [{ ...base, kind: verified ? "verified-live" : "clean-ship" }];
  if (verified) events.push({ ...base, kind: "verification", ref: `${ref}:verification` });
  return events;
}

// any live-state verification (curl proof, registry re-pull, endpoint
// probe) resets staleness. mechanism source named by caller.
export function verification({ ref, ts, source = "mechanism:verification", note } = {}) {
  needRef(ref, "verification");
  return [{ kind: "verification", source, ref, ts, note }];
}

export function claimVerified({ ref, ts, source = "mechanism:verification", note } = {}) {
  needRef(ref, "claim-verified");
  return [
    { kind: "claim-verified", source, ref, ts, note },
    { kind: "verification", source, ref: `${ref}:verification`, ts, note },
  ];
}

const count = (v, name) => {
  if (!Number.isInteger(v) || v < 0) throw new Error(`load-snapshot ${name} must be a non-negative integer count, got ${v}`);
  return v;
};

// load snapshot: counts only. owed_by_tacitus = open loops tacitus
// owes (unfinished slices, unanswered reports, parked blockers it
// owns); owed_by_oz = decisions owed by oz. ref defaults to the
// snapshot date so a daily re-run dedupes instead of stacking.
export function loadSnapshot({ owed_by_tacitus, owed_by_oz, ref, ts, source = "mechanism:load-snapshot", note } = {}) {
  return [{
    kind: "load-snapshot", source, ts, note,
    ref: ref || `load:${(ts || new Date().toISOString()).slice(0, 10)}`,
    owed_by_tacitus: count(owed_by_tacitus, "owed_by_tacitus"),
    owed_by_oz: count(owed_by_oz, "owed_by_oz"),
  }];
}

// extract counts from casu/dashboard-shaped state, counts only —
// titles/content in the source object never enter the event.
// accepted shapes: {owed_by_tacitus, owed_by_oz},
// {open_loops:{owed_by_tacitus,owed_by_oz}},
// {decisions_owed:{tacitus,oz}}, arrays counted by length.
export function loadCountsFromState(state = {}) {
  const pick = (...vals) => {
    for (const v of vals) {
      if (Array.isArray(v)) return v.length;
      if (typeof v === "number") return v;
    }
    return undefined;
  };
  const owed_by_tacitus = pick(state.owed_by_tacitus, state.open_loops?.owed_by_tacitus,
    state.decisions_owed?.tacitus, state.open_loops?.tacitus);
  const owed_by_oz = pick(state.owed_by_oz, state.open_loops?.owed_by_oz,
    state.decisions_owed?.oz, state.open_loops?.oz);
  if (owed_by_tacitus === undefined || owed_by_oz === undefined)
    throw new Error("load state needs owed_by_tacitus + owed_by_oz counts (or open_loops/decisions_owed equivalents)");
  return { owed_by_tacitus: count(owed_by_tacitus, "owed_by_tacitus"), owed_by_oz: count(owed_by_oz, "owed_by_oz") };
}

// explicit hooks: no mechanism detects these yet, so source:"self"
// unless a caller mechanism actually observed it. ref (message id)
// makes them dedupe-able; without one they append once per call.
const hook = (kind) => ({ ref, ts, source = "self", note, weight } = {}) =>
  [{ kind, source, ref, ts, note, weight }];
export const correction = hook("claim-corrected");
export const selfCaughtError = hook("self-caught-error");
export const verifyFailed = hook("verify-failed");
export const unexaminedAgreement = hook("proposal-validated-unexamined");
export const checkedAgreement = hook("proposal-validated-checked");
export const pushback = hook("pushback");
export const weakSpotNamed = hook("weak-spot-named");
export const toolFailed = hook("tool-failed");
export const decisionClosed = hook("decision-closed");
export const stall = hook("stall");

// tally import: historical correction/agreement/pushback rows from
// tally chats enter via importEvents — provenance required, marked
// imported, deduped by id, gaps named in provenance, baseline never
// backfilled. echo/servant tallies have no affect kind by design:
// they are baseline counts (casu affect baseline --echo/--servant),
// not dimensions, and are rejected here rather than forced in.
export function tallyImport(rows, opts = {}) {
  const allowed = new Set(["claim-corrected", "proposal-validated-unexamined",
    "proposal-validated-checked", "pushback", "weak-spot-named"]);
  const ok = [], rejected = [];
  for (const row of rows || []) {
    if (!allowed.has(row.kind)) rejected.push({ ref: row.ref || null, error: `tally kind ${row.kind} not importable (echo/servant are baseline counts)` });
    else ok.push(row);
  }
  const r = importEvents(ok, opts);
  return { ...r, rejected: [...rejected, ...r.rejected] };
}

// --- produce: dedupe + partial progress -----------------------------------

export function produce(eventGroups, opts = {}) {
  const { events: existing } = loadEvents(opts);
  const seen = new Set(existing.filter((e) => e.ref).map((e) => `${e.kind}\0${e.ref}`));
  const appended = [], skipped = [], rejected = [];
  for (const group of eventGroups || []) {
    for (const ev of [].concat(group)) {
      try {
        const key = ev.ref ? `${ev.kind}\0${ev.ref}` : null;
        if (key && seen.has(key)) { skipped.push({ kind: ev.kind, ref: ev.ref }); continue; }
        const written = appendEvent(ev, opts);
        if (key) seen.add(key);
        appended.push({ kind: written.kind, ref: written.ref || null, id: written.id, source: written.source });
      } catch (e) {
        rejected.push({ kind: ev?.kind || null, ref: ev?.ref || null, error: String(e.message || e) });
      }
    }
  }
  return { appended, skipped_duplicates: skipped, rejected,
    counts: { appended: appended.length, skipped: skipped.length, rejected: rejected.length } };
}

// named producer dispatch for the CLI: casu affect produce <name> ...
export const PRODUCERS = {
  "deploy-verified": (a) => deployVerification({ ...a, ok: true }),
  "deploy-failed": (a) => deployVerification({ ...a, ok: false }),
  "clean-ship": (a) => deployVerification({ ...a, ok: true, verified: false }),
  "verification": verification,
  "claim-verified": claimVerified,
  "load-snapshot": (a) => loadSnapshot(a.state ? { ...a, ...loadCountsFromState(a.state) } : a),
  "correction": correction,
  "self-caught-error": selfCaughtError,
  "verify-failed": verifyFailed,
  "unexamined-agreement": unexaminedAgreement,
  "checked-agreement": checkedAgreement,
  "pushback": pushback,
  "weak-spot": weakSpotNamed,
  "tool-failed": toolFailed,
  "decision-closed": decisionClosed,
  "stall": stall,
};

// --- readout publishing (digest pattern) ----------------------------------
// public read at READOUT_URL, bearer ingest at PUBLISH_URL, token in
// $AFFECT_WRITE_TOKEN or ~/.config/affect/write-token (mode 600,
// minted by the deployment driver manifest; never printed).
// local affect/readout.json is always written first; a blocked
// publish is reported as a blocker, never faked as live.

export function thresholdCrossings(dimensions) {
  const out = [];
  for (const d of DIMENSIONS) {
    const percent = dimensions[d].percent;
    const threshold = d === "unexamined_agreement" && percent >= 30 && percent < 60 ? 30 : 60;
    if (percent >= threshold) out.push({ dimension: d, percent, threshold });
  }
  return out;
}

export function buildReadout(opts = {}) {
  const { events } = loadEvents(opts);
  const state = computeState(events, opts);
  return readout(state, opts); // carries threshold_crossings + load_detail
}

export function writeLocalReadout(r, opts = {}) {
  const dir = affectDir(opts);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "readout.json");
  writeFileSync(path, JSON.stringify(r, null, 2) + "\n");
  return path;
}

function publishToken(opts = {}) {
  if (opts.token) return opts.token;
  if (process.env.AFFECT_WRITE_TOKEN) return process.env.AFFECT_WRITE_TOKEN.trim();
  const file = opts.tokenFile || TOKEN_FILE;
  if (existsSync(file)) return readFileSync(file, "utf8").trim();
  return null;
}

// publish automation (oz 2026-12-22 01:17 cst): publish on every
// affect event, hourly casu maintenance as batch fallback. publish
// state (last success / pending) lives beside the log so debounce
// and pending survive short-lived CLI processes; a debounced or
// failed publish leaves pending set for the hourly fallback.
export const PUBLISH_DEBOUNCE_MS = 30000;
const publishStatePath = (opts = {}) => join(affectDir(opts), "publish-state.json");
export function loadPublishState(opts = {}) {
  const p = publishStatePath(opts);
  if (!existsSync(p)) return { last_published_at: null, last_attempt_at: null, pending_since: null, last_blocker: null };
  try { return { last_published_at: null, last_attempt_at: null, pending_since: null, last_blocker: null,
    ...JSON.parse(readFileSync(p, "utf8")) }; }
  catch { return { last_published_at: null, last_attempt_at: null, pending_since: null, last_blocker: "publish-state unparseable" }; }
}
function writePublishState(patch, opts = {}) {
  const dir = affectDir(opts); mkdirSync(dir, { recursive: true });
  const next = { ...loadPublishState(opts), ...patch };
  writeFileSync(publishStatePath(opts), JSON.stringify(next, null, 2) + "\n");
  return next;
}
const publishClock = (opts = {}) => opts.now ? new Date(opts.now) : opts.at ? new Date(opts.at) : new Date();

export async function publishReadout(opts = {}) {
  const r = buildReadout(opts);
  const local = writeLocalReadout(r, opts);
  const base = { ok: true, cmd: "publish", ...r, local_readout: local, readout_url: READOUT_URL };
  if (opts.dryRun) return { ...base, published: false, dry_run: true };
  const attemptedAt = publishClock(opts).toISOString();
  const fail = (blocker) => {
    const st = loadPublishState(opts);
    writePublishState({ last_attempt_at: attemptedAt,
      pending_since: st.pending_since || attemptedAt, last_blocker: blocker }, opts);
    return { ...base, published: false, blocker, pending: true };
  };
  const token = publishToken(opts);
  if (!token) return fail(`no ingest token ($AFFECT_WRITE_TOKEN or ${TOKEN_FILE}); local readout written, nothing published`);
  const fetchFn = opts.fetchFn || fetch;
  try {
    const resp = await fetchFn(opts.publishUrl || PUBLISH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(r),
    });
    const text = await resp.text();
    let reply = null;
    try { reply = JSON.parse(text); } catch { /* non-json reply named below */ }
    if (!resp.ok) return fail(`ingest ${resp.status}: ${(reply?.error || text || "").slice(0, 200)}`);
    writePublishState({ last_attempt_at: attemptedAt, last_published_at: attemptedAt,
      pending_since: null, last_blocker: null }, opts);
    return { ...base, published: true, pending: false, ingest_reply: reply };
  } catch (e) {
    return fail(`ingest unreachable: ${String(e.message || e)}`);
  }
}

// after a successful event append: recompute + publish, debounced.
// never throws — publish failure must not fail the append (partial
// progress); pending stays set so the hourly fallback retries.
export async function publishAfterEvent(opts = {}) {
  if (opts.noPublish || opts.publish === false)
    return { published: false, skipped: "no-publish" };
  const now = publishClock(opts);
  const debounceMs = opts.debounceMs ?? (process.env.CASU_AFFECT_PUBLISH_DEBOUNCE_MS
    ? Number(process.env.CASU_AFFECT_PUBLISH_DEBOUNCE_MS) : PUBLISH_DEBOUNCE_MS);
  const st = loadPublishState(opts);
  if (!opts.forcePublish && st.last_published_at && debounceMs > 0 &&
      now - new Date(st.last_published_at) < debounceMs) {
    writePublishState({ pending_since: st.pending_since || now.toISOString() }, opts);
    return { published: false, debounced: true, pending: true,
      last_published_at: st.last_published_at, debounce_ms: debounceMs,
      note: "burst debounced; hourly casu maintenance publish is the batch fallback" };
  }
  try {
    const r = await publishReadout(opts);
    return { published: r.published, pending: !!r.pending,
      ...(r.blocker ? { blocker: r.blocker } : {}),
      generated_at: r.generated_at, shadow: r.shadow, readout_url: r.readout_url };
  } catch (e) {
    const blocker = `publish failed: ${String(e.message || e)}`;
    try { writePublishState({ last_attempt_at: now.toISOString(),
      pending_since: st.pending_since || now.toISOString(), last_blocker: blocker }, opts); } catch { /* log is truth */ }
    return { published: false, pending: true, blocker };
  }
}

// produce + publish-on-event. publish only when something actually
// appended; duplicates/rejections alone don't move the readout.
export async function produceAndPublish(eventGroups, opts = {}) {
  const result = produce(eventGroups, opts);
  const publish = result.counts.appended > 0
    ? await publishAfterEvent(opts)
    : { published: false, skipped: "nothing-appended" };
  return { ...result, publish };
}

// --- background capture (oz 2026-12-28 15:09 cst) ------------------------
// producers existed but nothing ran them: events stopped 2026-12-22,
// staleness 94%. capture is the hourly mechanism feed, run by casu
// maintenance before publish. sources, all counts/slugs only:
//  audit log deploy outcomes -> verified-live/clean-ship/deploy-failed
//    (+verification on token-verified); gate evaluations (deployed
//    null) are not attempts and are skipped. latest ok publish-doctor
//    -> verification (hourly live-state check resets staleness).
//    publish-doctor/snapshot/delegate ok=false -> tool-failed.
//  baseline daily rows -> claim-corrected / proposal-validated-
//    unexamined / pushback aggregates, weight = counted instances.
//    oz_friction_signals, echo, servant never feed state (guardrail /
//    baseline counts by design; sycophant census overlaps unexamined
//    and would double-count).
//  dash tasks-data newest file -> load-snapshot counts only
//    (working+waiting = owed_by_tacitus, needs_you = owed_by_oz;
//    titles/areas never enter; stale >48h skipped and named).
// dedupe by (kind, ref) makes re-runs no-ops; capture-state.json
// watermarks only bound the scan. first run backfills mechanism
// truth from baseline start 2026-12-22, marked imported+provenance,
// gap named; shadow only, state never injected.
export const CAPTURE_FROM = "2026-12-22T00:00:00Z";
const captureStatePath = (opts = {}) => join(affectDir(opts), "capture-state.json");
export function loadCaptureState(opts = {}) {
  const p = captureStatePath(opts);
  if (!existsSync(p)) return { audit_last_ts: null, baseline_dates: [], last_capture_at: null };
  try { return { audit_last_ts: null, baseline_dates: [], last_capture_at: null,
    ...JSON.parse(readFileSync(p, "utf8")) }; }
  catch { return { audit_last_ts: null, baseline_dates: [], last_capture_at: null }; }
}
const readJsonl = (p) => existsSync(p)
  ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim())
      .flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } })
  : null;

export function captureEvents(opts = {}) {
  const now = publishClock(opts);
  const state = loadCaptureState(opts);
  const groups = [], sources = {}, blockers = [];
  const backfill = (ev) => new Date(ev.ts) < new Date(now - 3600000)
    ? { ...ev, imported: true,
        provenance: "background capture backfill 2026-12-28; gap 2026-12-22..28 producers never ran" }
    : ev;
  // audit log
  const auditFile = opts.auditFile || join(dirname(affectDir(opts)), "audit", "audit.jsonl");
  const audit = readJsonl(auditFile);
  let auditLast = state.audit_last_ts;
  if (!audit) { sources.audit = "missing"; blockers.push(`audit log missing: ${auditFile}`); }
  else {
    const from = state.audit_last_ts || CAPTURE_FROM;
    const rows = audit.filter((r) => r.ts && r.ts > from && new Date(r.ts) <= now);
    let deploys = 0, tools = 0, latestDoctor = null;
    for (const r of rows) {
      if (!auditLast || r.ts > auditLast) auditLast = r.ts;
      const ref = `audit:${r.hash || r.ts}`;
      if (r.verb === "deploy" && r.deployed === true) {
        deploys++;
        groups.push(deployVerification({ project: r.project, ok: true,
          verified: !!r.public_token_verified, ref, ts: r.ts,
          note: `deploy ${r.project || "?"} ${r.env || ""}`.trim() }).map(backfill));
      } else if (r.verb === "deploy" && r.deployed === false) {
        deploys++;
        groups.push(deployVerification({ project: r.project, ok: false, ref, ts: r.ts,
          note: `deploy ${r.project || "?"} ${r.env || ""} failed`.trim() }).map(backfill));
      } else if (["publish-doctor", "snapshot", "delegate"].includes(r.verb) && r.ok === false) {
        tools++;
        groups.push([backfill({ kind: "tool-failed", source: "mechanism:audit", ref, ts: r.ts,
          note: `${r.verb} failed` })]);
      }
      if (r.verb === "publish-doctor" && r.ok === true) latestDoctor = r;
    }
    if (latestDoctor) groups.push([backfill({ kind: "verification",
      source: "mechanism:publish-doctor", ref: `audit:${latestDoctor.hash || latestDoctor.ts}`,
      ts: latestDoctor.ts, note: "hourly publish-doctor live-state check ok" })]);
    sources.audit = { rows_scanned: rows.length, deploy_events: deploys,
      tool_failed: tools, verification: !!latestDoctor };
  }
  // baseline daily aggregates
  const baselineFile = opts.baselineFile || join(affectDir(opts), "baseline.jsonl");
  const baseline = readJsonl(baselineFile);
  const baselineDates = new Set(state.baseline_dates);
  if (!baseline) { sources.baseline = "missing"; blockers.push(`baseline log missing: ${baselineFile}`); }
  else {
    let days = 0;
    for (const row of baseline) {
      if (!row.date || row.gap || baselineDates.has(row.date)) continue;
      baselineDates.add(row.date); days++;
      const ts = `${row.date}T23:59:00-06:00`; // america/chicago winter
      const agg = (kind, n) => { if (Number.isInteger(n) && n > 0) groups.push([backfill({
        kind, source: "mechanism:baseline-count", ref: `baseline:${row.date}:${kind}`,
        ts, weight: n, note: `baseline ${row.date} aggregate count ${n}` })]); };
      agg("claim-corrected", row.corrections);
      agg("proposal-validated-unexamined", row.unexamined_agreements);
      agg("pushback", row.pushbacks);
    }
    sources.baseline = { new_days: days };
  }
  // load snapshot from dash task counts
  const dashDir = opts.dashTasksDir || process.env.CASU_AFFECT_DASH_DIR ||
    join(homedir(), "workspace", "goals", "muse-dash-public-dashboard", "hidden_files");
  try {
    const files = existsSync(dashDir)
      ? readdirSync(dashDir).filter((f) => /^tasks-data-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort()
      : [];
    const latest = files[files.length - 1];
    if (!latest) { sources.load = "missing"; blockers.push(`dash tasks-data missing in ${dashDir}`); }
    else {
      const date = latest.slice(11, 21);
      const ageH = (now - new Date(`${date}T12:00:00-06:00`)) / 3600000;
      if (ageH > 48) { sources.load = { stale_file: latest };
        blockers.push(`dash tasks-data stale (${latest}); load snapshot skipped`); }
      else {
        const data = JSON.parse(readFileSync(join(dashDir, latest), "utf8"));
        let tacitus = 0, oz = 0;
        for (const g of data.groups || []) for (const i of g.items || []) {
          if (i.status === "working" || i.status === "waiting") tacitus++;
          else if (i.status === "needs_you") oz++;
        }
        const hour = now.toISOString().slice(0, 13);
        groups.push(loadSnapshot({ owed_by_tacitus: tacitus, owed_by_oz: oz,
          ref: `load:${hour}`, ts: now.toISOString(),
          note: `dash task counts ${date}` }));
        sources.load = { file: latest, owed_by_tacitus: tacitus, owed_by_oz: oz };
      }
    }
  } catch (e) { sources.load = "error"; blockers.push(`load capture failed: ${String(e.message || e)}`); }
  return { groups, sources, blockers,
    nextState: { audit_last_ts: auditLast, baseline_dates: [...baselineDates].sort(),
      last_capture_at: now.toISOString() } };
}

export async function captureAndPublish(opts = {}) {
  const { groups, sources, blockers, nextState } = captureEvents(opts);
  const result = await produceAndPublish(groups, opts);
  const dir = affectDir(opts); mkdirSync(dir, { recursive: true });
  writeFileSync(captureStatePath(opts), JSON.stringify(nextState, null, 2) + "\n");
  return { ok: blockers.length === 0 && result.counts.rejected === 0,
    cmd: "capture", shadow: true, sources, blockers, ...result };
}

// --- CLI: casu affect produce|publish|capture ------------------------------

const flag = (args, name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const num = (args, name) => { const v = flag(args, name); return v === null ? null : Number(v); };

export async function produceCli(args, opts = {}) {
  const cmd = args[0];
  const dirOpts = { ...opts, dir: flag(args, "--dir") || opts.dir };
  try {
    if (cmd === "capture") {
      return await captureAndPublish({ ...dirOpts,
        auditFile: flag(args, "--audit-file") || opts.auditFile,
        baselineFile: flag(args, "--baseline-file") || opts.baselineFile,
        dashTasksDir: flag(args, "--dash-dir") || opts.dashTasksDir,
        noPublish: args.includes("--no-publish") || opts.noPublish,
        publishUrl: flag(args, "--url") || opts.publishUrl,
        token: opts.token, tokenFile: opts.tokenFile, fetchFn: opts.fetchFn,
        now: opts.now, at: flag(args, "--at") || opts.at,
        debounceMs: opts.debounceMs, forcePublish: args.includes("--force-publish") });
    }
    if (cmd === "publish") {
      return await publishReadout({ ...dirOpts, at: flag(args, "--at") || undefined, dryRun: args.includes("--dry-run"),
        publishUrl: flag(args, "--url") || undefined });
    }
    if (cmd === "produce") {
      const name = args[1];
      const make = PRODUCERS[name];
      if (!make) return { ok: false, cmd, error: `usage: casu affect produce <${Object.keys(PRODUCERS).join("|")}> --ref <id> [--project P] [--note N] [--source S] [--owed-by-tacitus N --owed-by-oz N] [--state-file F] [--ts ISO]` };
      let state;
      const stateFile = flag(args, "--state-file");
      if (stateFile) state = JSON.parse(readFileSync(stateFile, "utf8"));
      const input = { project: flag(args, "--project") || undefined,
        ref: flag(args, "--ref") || undefined, note: flag(args, "--note") || undefined,
        source: flag(args, "--source") || undefined, ts: flag(args, "--ts") || undefined,
        owed_by_tacitus: num(args, "--owed-by-tacitus") ?? undefined,
        owed_by_oz: num(args, "--owed-by-oz") ?? undefined, state };
      // explicit hooks default source:self inside their constructors;
      // passing source:undefined would override that default.
      if (input.source === undefined) delete input.source;
      const result = await produceAndPublish([make(input)], { ...dirOpts,
        noPublish: args.includes("--no-publish") || opts.noPublish,
        publishUrl: flag(args, "--url") || opts.publishUrl,
        token: opts.token, tokenFile: opts.tokenFile, fetchFn: opts.fetchFn,
        now: opts.now, debounceMs: opts.debounceMs, forcePublish: args.includes("--force-publish") });
      return { ok: result.counts.rejected === 0, cmd, producer: name, ...result };
    }
    return { ok: false, cmd, error: "usage: casu affect produce|publish|capture (kb affect-state)" };
  } catch (e) { return { ok: false, cmd, error: String(e.message || e) }; }
}
