/** limits registry (infra seed 3, spec infra-limits-interface):
 * every bound the system enforces or nags on, documented with
 * rationale, browsable. registry is an index mirroring the owning
 * system's value, never a second config store: doctor flags
 * registry != live where live is readable; unreadable named.
 * browse only — changeRoute describes the owner's write path,
 * this module never writes. */
import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { OUTPUT_CAP_BYTES, MINIMAL_CAP_BYTES, SHORT_MAX, MINIMAL_MIN, MINIMAL_MAX, AGENTS_FLAG_BYTES, AGENTS_HARD_BYTES } from "./conventions.js";
import { README_INTERVAL_DAYS } from "./readme-freshness.js";
import { ERRORS_RETENTION_DAYS, ERRORS_MAX_FINGERPRINTS, ERRORS_INTAKE_RATE_PER_MIN } from "./errors.js";
import { QUEUE_AGING_STALE_DAYS } from "./queue.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const doctorAstBlockDays = () => {
  try {
    const f = JSON.parse(readFileSync(join(ROOT, "snapshots/doctor-ast-baseline.json"), "utf8"));
    return f.meta?.block_new_after_business_days ?? null;
  } catch { return null; }
};

/** entry: {id, owner, value, unit, rationale, source,
 * configurable, changeRoute, live?(): number|null}
 * live() returns the owning system's current value where readable
 * without a network/seam; null = unreadable, named never assumed. */
export const LIMITS = [
  { id: "conventions-output-cap", owner: "conventions", value: 2048, unit: "bytes",
    rationale: "surfacing must fit subagent brief budgets; cap forces short forms to stay short, omission named by count",
    source: "src/conventions.js OUTPUT_CAP_BYTES", configurable: false,
    changeRoute: "edit-route: code edit + conventions tests", live: () => OUTPUT_CAP_BYTES },
  { id: "conventions-minimal-cap", owner: "conventions", value: 8192, unit: "bytes",
    rationale: "minimal forms carry mechanism+exception (thinness fix); 8192 fits full task-type sets (4096 dropped ~1/3), oz ruling 2026-12-28",
    source: "src/conventions.js MINIMAL_CAP_BYTES", configurable: false,
    changeRoute: "edit-route: code edit + conventions tests", live: () => MINIMAL_CAP_BYTES },
  { id: "conventions-short-max", owner: "conventions", value: 240, unit: "chars",
    rationale: "one-liner budget; longer means mechanism belongs in minimal/kb form",
    source: "src/conventions.js SHORT_MAX", configurable: false,
    changeRoute: "edit-route: code edit + doctor length check", live: () => SHORT_MAX },
  { id: "conventions-minimal-min", owner: "conventions", value: 200, unit: "chars",
    rationale: "below this a minimal form is a short form wearing a label; mechanism cannot fit",
    source: "src/conventions.js MINIMAL_MIN", configurable: false,
    changeRoute: "edit-route: code edit + doctor length check", live: () => MINIMAL_MIN },
  { id: "conventions-minimal-max", owner: "conventions", value: 450, unit: "chars",
    rationale: "above this minimal stops fitting ~9 per block and becomes kb prose",
    source: "src/conventions.js MINIMAL_MAX", configurable: false,
    changeRoute: "edit-route: code edit + doctor length check", live: () => MINIMAL_MAX },
  { id: "agents-md-flag", owner: "conventions", value: 30720, unit: "bytes",
    rationale: "core-only AGENTS.md; flag before it regrows into the rule store casu exists to replace",
    source: "src/conventions.js AGENTS_FLAG_BYTES", configurable: false,
    changeRoute: "edit-route: oz ruling + code edit", live: () => AGENTS_FLAG_BYTES },
  { id: "agents-md-hard", owner: "conventions", value: 40960, unit: "bytes",
    rationale: "hard look threshold; past this the core flip has failed and rules move back to kb",
    source: "src/conventions.js AGENTS_HARD_BYTES", configurable: false,
    changeRoute: "edit-route: oz ruling + code edit", live: () => AGENTS_HARD_BYTES },
  { id: "doctor-ast-block-new-after", owner: "doctor-ast", value: 5, unit: "business days",
    rationale: "one business week of nag before block-new; period is for noticing/deciding, fix itself is minutes",
    source: "snapshots/doctor-ast-baseline.json meta.block_new_after_business_days", configurable: false,
    changeRoute: "edit-route: baseline meta edit, oz ruling", live: doctorAstBlockDays },
  { id: "readme-freshness-interval", owner: "doctor", value: 30, unit: "days",
    rationale: "readme untouched a month is presumed stale against code that moves weekly",
    source: "src/readme-freshness.js README_INTERVAL_DAYS", configurable: false,
    changeRoute: "edit-route: code edit", live: () => README_INTERVAL_DAYS },
  { id: "tx-output-tail", owner: "transactions", value: 500, unit: "chars",
    rationale: "tx record carries hash+summary+tail inline, full output content-addressed aside; tail sized to identify failure",
    source: "src/transactions.js outputTail slice (not exported)", configurable: false,
    changeRoute: "edit-route: code edit", live: null },
  { id: "panel-max-live-ssh-default", owner: "panel-settings", value: 3, unit: "grants",
    rationale: "fresh node starts with 3 live ssh grants; small blast radius, raisable per node in settings",
    source: "src/panel.js AGENT_SETTINGS_GROUPS max_live_ssh.default", configurable: true,
    changeRoute: "edit-route: panel settings save per node (bounds 1-8)", live: null },
  { id: "panel-queue-max-queued-default", owner: "panel-settings", value: 8, unit: "proposals",
    rationale: "bounded queue default; overflow named, tenant isolation over unbounded backlog",
    source: "src/panel.js AGENT_SETTINGS_GROUPS queue_max_queued.default", configurable: true,
    changeRoute: "edit-route: panel settings save per node (bounds 1-64)", live: null },
  { id: "panel-ssh-ttl-max-bound", owner: "panel-settings", value: 604800, unit: "seconds",
    rationale: "panel-side sanity ceiling on ssh grant ttl (7 days); relay/agent remains final validator",
    source: "src/panel.js AGENT_SETTINGS_GROUPS ssh_ttl_max_seconds.max", configurable: true,
    changeRoute: "edit-route: panel settings save per node within bound; bound itself code edit", live: null },
  { id: "panel-proposal-expiry-bound", owner: "panel-settings", value: 86400, unit: "seconds",
    rationale: "signable proposal expiry ceiling (1 day); stale approvals must not stay signable",
    source: "src/panel.js AGENT_SETTINGS_GROUPS proposal_expiry_seconds.max", configurable: true,
    changeRoute: "edit-route: panel settings save per node within bound; bound itself code edit", live: null },
  { id: "one-business-week", owner: "process", value: 5, unit: "business days",
    rationale: "deadline unit system-wide replacing 14-day proposals; mon-fri count, weekends skip, 5-7 calendar days",
    source: "kb/conventions-process.md + conventions entry one-business-week", configurable: false,
    changeRoute: "edit-route: oz ruling", live: null },
  { id: "response-queue-archive-age", owner: "response-queue", value: 30, unit: "days untouched",
    rationale: "weekly sweep proposes archive at 30 days untouched with no thoughts recorded; oz ratifies or spares",
    source: "weekly-async-meeting cron body", configurable: false,
    changeRoute: "edit-route: oz ruling + cron body edit", live: null },
  { id: "delegate-fetch-breaker-threshold", owner: "delegate-fetch", value: 3, unit: "wall failures",
    rationale: "wall is a strong signal not a blip; lower than delegate job pattern 5, per-source memory across jobs",
    source: "delegate-fetch fetch_service/config.py breaker_threshold + breaker.py", configurable: true,
    changeRoute: "edit-route: delegate-fetch config breaker_threshold + service restart", live: null },
  { id: "delegate-fetch-breaker-pause", owner: "delegate-fetch", value: 1800, unit: "seconds",
    rationale: "open breaker pause 30m, doubles per opening; retry storm against dead source is the shadow",
    source: "delegate-fetch fetch_service/breaker.py pause_secs", configurable: false,
    changeRoute: "edit-route: code edit breaker.py defaults + tests", live: null },
  { id: "delegate-fetch-breaker-pause-cap", owner: "delegate-fetch", value: 14400, unit: "seconds",
    rationale: "pause doubling caps at 4h, then one half-open probe; success resets streak",
    source: "delegate-fetch fetch_service/breaker.py pause_cap_secs", configurable: false,
    changeRoute: "edit-route: code edit breaker.py defaults + tests", live: null },
  { id: "errors-retention-days", owner: "errors", value: 90, unit: "days",
    rationale: "fingerprints unseen 90d are history, not signal; retention verb prunes dry-run first",
    source: "src/errors.js ERRORS_RETENTION_DAYS", configurable: false,
    changeRoute: "edit-route: code edit + errors tests", live: () => ERRORS_RETENTION_DAYS },
  { id: "errors-max-fingerprints", owner: "errors", value: 1000, unit: "fingerprints",
    rationale: "store bound; retention keeps most-recent 1000, overflow named in prune report",
    source: "src/errors.js ERRORS_MAX_FINGERPRINTS", configurable: false,
    changeRoute: "edit-route: code edit + errors tests", live: () => ERRORS_MAX_FINGERPRINTS },
  { id: "errors-intake-rate", owner: "errors", value: 60, unit: "reports/min/surface",
    rationale: "http intake rate bound per surface; producer loop must not flood central store",
    source: "src/errors.js ERRORS_INTAKE_RATE_PER_MIN", configurable: false,
    changeRoute: "edit-route: code edit + server tests", live: () => ERRORS_INTAKE_RATE_PER_MIN },
  { id: "queue-aging-stale-days", owner: "queue", value: 14, unit: "days idle",
    rationale: "item idle two weeks surfaces stale in aging/standup; parked/held still labeled distinct",
    source: "src/queue.js QUEUE_AGING_STALE_DAYS", configurable: false,
    changeRoute: "edit-route: code edit + queue tests", live: () => QUEUE_AGING_STALE_DAYS },
];

export function validateLimits(entries = LIMITS) {
  const seen = new Set(); const flags = [];
  for (const e of entries) {
    for (const k of ["id", "owner", "value", "unit", "rationale", "source", "configurable", "changeRoute"])
      if (e[k] === undefined || e[k] === "") flags.push({ kind: "limit-entry-invalid", detail: `${e.id || "?"}: missing ${k}` });
    if (seen.has(e.id)) flags.push({ kind: "limit-entry-duplicate", detail: e.id });
    seen.add(e.id);
  }
  return flags;
}

/** rows with live value + drift state. opts.liveValues {id: value}
 * lets callers that already hold the owner module (panel) supply
 * readable values without limits importing its consumers. */
export function listLimits({ owner = null, liveValues = {} } = {}) {
  return LIMITS.filter((e) => !owner || e.owner === owner).map((e) => {
    const live = e.id in liveValues ? liveValues[e.id] : (e.live ? e.live() : null);
    const { live: _drop, ...rest } = e;
    return { ...rest, live, drift: live === null ? "unreadable" : live === e.value ? "ok" : "drift" };
  });
}

/** doctor flags: invalid entries + registry/live drift. */
export function limitsDebt(opts = {}) {
  const rows = listLimits(opts);
  const flags = [...validateLimits()];
  for (const r of rows)
    if (r.drift === "drift")
      flags.push({ kind: "limit-drift", detail: `${r.id}: registry ${r.value} ${r.unit} != live ${r.live} (${r.source})` });
  return { entries: rows.length, drift: rows.filter((r) => r.drift === "drift").length,
    unreadable: rows.filter((r) => r.drift === "unreadable").length, flags };
}

export function formatLimits(rows) {
  const lines = [`casu limits (${rows.length} entries, browse only):`];
  for (const r of rows)
    lines.push(`- ${r.id} [${r.owner}] ${r.value} ${r.unit}${r.configurable ? " configurable" : ""} live=${r.live ?? "unreadable"} ${r.drift === "drift" ? "▲ drift" : r.drift === "ok" ? "●" : "▸"} — ${r.rationale} (source: ${r.source}; change: ${r.changeRoute})`);
  return lines.join("\n");
}

/** breaker state rows for doctor/infra: thresholds from registry,
 * live state supplied by caller probe (delegate list breakers);
 * absent probe = state unreadable, named never assumed closed. */
export function breakerState(probed = null) {
  const rows = LIMITS.filter((e) => e.id.includes("breaker")).map((e) => ({
    id: e.id, owner: e.owner, threshold: e.value, unit: e.unit, editRoute: e.changeRoute }));
  return { breakers: rows, state: probed ?? "unreadable (no probe supplied)",
    open: Array.isArray(probed) ? probed.filter((b) => b.state === "open") : [] };
}
