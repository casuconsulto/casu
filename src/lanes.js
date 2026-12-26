/**
 * lanes: lane status briefs (spec lane-status-relay, slice 1).
 * side chats publish small machine-readable briefs to casu so main
 * chat reads state instead of being state. storage is the versioned
 * record snapshots/lane-briefs.json (registry tables first, per spec
 * open-question default; stub verb namespace `casu lane` either way).
 * slice 1: schema + storage + one-call write/read + census seed.
 * census query (slice 2) and relay queue (slice 3) build on this.
 * pinned chats (cad/pems, lifelog, dashboard) and the peer chat are
 * excluded by construction: validation refuses them, reads filter
 * them even if a hand edit sneaks one in.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const LANE_BRIEFS_REL = "snapshots/lane-briefs.json";
export const EXCLUDED_LANES = ["cad-pems", "cad", "pems", "lifelog", "dashboard", "peer", "obi", "jett"];
export const CURRENT_WORK_MAX = 140;
export const STALE_AFTER_HOURS = 24 * 7;

const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** brief validation. pure. errors name the field. */
export function validateBrief(b) {
  const errors = [];
  if (!b || typeof b !== "object") return { ok: false, errors: ["brief must be an object"] };
  if (!b.lane_id || slug(b.lane_id) !== b.lane_id) errors.push("lane_id: required slug");
  else if (EXCLUDED_LANES.includes(b.lane_id)) errors.push(`lane_id: ${b.lane_id} is excluded (pinned/peer)`);
  if (!Array.isArray(b.property_ids) || b.property_ids.some((p) => typeof p !== "string" || !p.trim()))
    errors.push("property_ids: array of non-empty strings required");
  if (typeof b.current_work !== "string" || !b.current_work.trim())
    errors.push("current_work: required, one line");
  else if (b.current_work.includes("\n") || b.current_work.length > CURRENT_WORK_MAX)
    errors.push(`current_work: one line, max ${CURRENT_WORK_MAX} chars (got ${b.current_work.length})`);
  if (!Array.isArray(b.blocked_on)) errors.push("blocked_on: array required");
  else for (const [i, x] of b.blocked_on.entries()) {
    if (!x?.who || typeof x.who !== "string" || !x.who.trim())
      errors.push(`blocked_on[${i}].who: required (who is it blocked on)`);
    if (!x?.what || typeof x.what !== "string" || !x.what.trim())
      errors.push(`blocked_on[${i}].what: required`);
  }
  if (!Array.isArray(b.pending_oz) || b.pending_oz.some((p) => typeof p !== "string" || !p.trim()))
    errors.push("pending_oz: array of decision strings required");
  if (!b.last_touched || Number.isNaN(Date.parse(b.last_touched)))
    errors.push("last_touched: iso date required");
  if (!b.updated_by || typeof b.updated_by !== "string" || !b.updated_by.trim())
    errors.push("updated_by: required");
  return { ok: errors.length === 0, errors };
}

/** normalize a brief input into stored shape (defaults empty lists). */
export function normalizeBrief(input, now = new Date()) {
  return {
    lane_id: slug(input.lane_id),
    property_ids: [...new Set((input.property_ids || []).map((p) => String(p).trim()).filter(Boolean))],
    current_work: String(input.current_work || "").trim(),
    blocked_on: (input.blocked_on || []).map((x) => ({ who: String(x.who || "").trim(), what: String(x.what || "").trim() })),
    pending_oz: [...new Set((input.pending_oz || []).map((p) => String(p).trim()).filter(Boolean))],
    last_touched: input.last_touched || now.toISOString(),
    updated_by: String(input.updated_by || input.lane_id || "").trim(),
    ...(input.seed ? { seed: true, seed_source: input.seed_source || null } : {}),
  };
}

/** age/stale annotation. seed briefs are stale from birth until touched. */
export function annotateBrief(b, now = new Date()) {
  const ageMs = now - Date.parse(b.last_touched);
  const age_hours = Math.max(0, Math.round(ageMs / 360000) / 10);
  return { ...b, age_hours, stale: Boolean(b.seed) || age_hours > STALE_AFTER_HOURS };
}

export function briefsPath(opts = {}) {
  return opts.file || process.env.CASU_LANE_BRIEFS ||
    join(dirname(fileURLToPath(import.meta.url)), "..", LANE_BRIEFS_REL);
}

/** load the record; missing file = empty store, never an error. */
export function loadBriefs(opts = {}) {
  const file = briefsPath(opts);
  if (!existsSync(file)) return { version: 1, briefs: [] };
  const doc = JSON.parse(readFileSync(file, "utf8"));
  const briefs = (Array.isArray(doc) ? doc : doc.briefs || [])
    .filter((b) => !EXCLUDED_LANES.includes(b?.lane_id));
  return { version: doc.version || 1, seeded_at: doc.seeded_at || null,
    seed_source: doc.seed_source || null, briefs };
}

export function saveBriefs(store, opts = {}) {
  const file = briefsPath(opts);
  mkdirSync(dirname(file), { recursive: true });
  const briefs = [...store.briefs].sort((a, b) => a.lane_id.localeCompare(b.lane_id));
  writeFileSync(file, JSON.stringify({ version: 1,
    ...(store.seeded_at ? { seeded_at: store.seeded_at, seed_source: store.seed_source } : {}),
    briefs }, null, 2) + "\n");
  return file;
}

/** one-call upsert. touching a seed brief clears its seed flag. */
export function setBrief(input, opts = {}) {
  const now = opts.now || new Date();
  const store = loadBriefs(opts);
  const prior = store.briefs.find((b) => b.lane_id === slug(input.lane_id));
  const merged = normalizeBrief({
    property_ids: prior?.property_ids, blocked_on: prior?.blocked_on,
    pending_oz: prior?.pending_oz, ...input,
    last_touched: input.last_touched || now.toISOString(),
    seed: false,
  }, now);
  const v = validateBrief(merged);
  if (!v.ok) return { ok: false, errors: v.errors };
  store.briefs = [...store.briefs.filter((b) => b.lane_id !== merged.lane_id), merged];
  const file = saveBriefs(store, opts);
  return { ok: true, brief: annotateBrief(merged, now), file };
}

const flagVals = (args, name) => {
  const out = [];
  for (let i = 0; i < args.length; i++) if (args[i] === name && args[i + 1]) out.push(args[++i]);
  return out;
};
const flagVal = (args, name) => flagVals(args, name)[0] || null;

/** casu lane list|show <id>|set <id> --work <line> [--blocked who:what]
 *  [--pending <decision>] [--properties a,b] [--by <who>] [--clear-blocked]
 *  [--clear-pending]. one call writes a brief. */
export function laneCli(args = [], opts = {}) {
  const now = opts.now || new Date();
  const cmd = args[0] || "list";
  if (cmd === "list") {
    const briefs = loadBriefs(opts).briefs.map((b) => annotateBrief(b, now))
      .sort((a, b) => a.lane_id.localeCompare(b.lane_id));
    return { ok: true, cmd, count: briefs.length,
      stale_count: briefs.filter((b) => b.stale).length, briefs };
  }
  if (cmd === "show") {
    const id = slug(args[1]);
    const b = loadBriefs(opts).briefs.find((x) => x.lane_id === id);
    return b ? { ok: true, cmd, brief: annotateBrief(b, now) }
      : { ok: false, cmd, error: `no brief for lane ${id || "(none)"} — unknown, not idle` };
  }
  if (cmd === "set") {
    const id = slug(args[1]);
    const blocked = flagVals(args, "--blocked").map((s) => {
      const i = s.indexOf(":");
      return i > 0 ? { who: s.slice(0, i), what: s.slice(i + 1) } : { who: "", what: s };
    });
    const input = { lane_id: id, current_work: flagVal(args, "--work") || "",
      updated_by: flagVal(args, "--by") || id };
    const props = flagVal(args, "--properties");
    if (props) input.property_ids = props.split(",").map((s) => s.trim()).filter(Boolean);
    if (args.includes("--clear-blocked")) input.blocked_on = [];
    else if (blocked.length) input.blocked_on = blocked;
    const pending = flagVals(args, "--pending");
    if (args.includes("--clear-pending")) input.pending_oz = [];
    else if (pending.length) input.pending_oz = pending;
    const r = setBrief(input, { ...opts, now });
    return r.ok ? { ok: true, cmd, brief: r.brief }
      : { ok: false, cmd, error: r.errors.join("; "), errors: r.errors };
  }
  return { ok: false, cmd, error: "usage: casu lane list|show <lane_id>|set <lane_id> --work <one line> [--blocked who:what] [--pending <decision>] [--properties a,b] [--by <who>] [--clear-blocked] [--clear-pending]" };
}

export function formatLane(out) {
  if (!out.ok) return `casu lane: ${out.error}`;
  if (out.cmd === "list") {
    const lines = [`casu lane: ${out.count} brief(s), ${out.stale_count} stale`];
    for (const b of out.briefs)
      lines.push(`  ${b.stale ? "▲ stale" : "●"} ${b.lane_id} (${b.age_hours}h${b.seed ? ", seed" : ""}) ${b.current_work}` +
        (b.blocked_on.length ? ` | blocked: ${b.blocked_on.map((x) => `${x.who}: ${x.what}`).join("; ")}` : "") +
        (b.pending_oz.length ? ` | pending oz: ${b.pending_oz.join("; ")}` : ""));
    return lines.join("\n");
  }
  const b = out.brief;
  return `casu lane ${b.lane_id}: ${b.current_work} (touched ${b.last_touched} by ${b.updated_by}${b.stale ? ", stale" : ""})`;
}
