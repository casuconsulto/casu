#!/usr/bin/env bun
/**
 * seed lane briefs from the 2026-12-26 pending census + routing table
 * (spec lane-status-relay slice 1). seed briefs are dated, labeled
 * seed, stale from birth until a lane touches them with `casu lane set`.
 * re-running replaces only seed briefs; lane-touched briefs survive.
 * usage: bun scripts/seed-lane-briefs.js [--census <path>] [--routing <path>] [--out <path>]
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { loadBriefs, saveBriefs, validateBrief, EXCLUDED_LANES } from "../src/lanes.js";

const arg = (n, d) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d; };
const censusPath = arg("--census", join(homedir(), "workspace/pending-census-2026-12-26.md"));
const routingPath = arg("--routing", join(homedir(), "workspace/side-chats/routing.md"));
const out = arg("--out", null);
const SEEDED_AT = "2026-12-26T09:47:00.000Z"; // census 2026-12-26 03:47 cst
const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

// lane -> property ids from the routing table (first column; parenthetical
// registry ids when present, else the lane name itself)
const properties = new Map();
for (const line of readFileSync(routingPath, "utf8").split("\n")) {
  const m = /^\|\s*([^|]+?)\s*\|/.exec(line);
  if (!m || /property|---/.test(m[1])) continue;
  const cell = m[1].trim();
  const paren = /\(([^)]+)\)/.exec(cell);
  const name = slug(cell.replace(/\([^)]*\)/g, "").split("/")[0]);
  const ids = paren && !/deck only|split|duplicate|archived/.test(paren[1])
    ? paren[1].split(/[,+]/).map((s) => slug(s.replace(/feedback surface|surface/g, ""))).filter(Boolean)
    : [name];
  if (name) properties.set(name, ids);
}
const ALIAS = { "infrastructure-ci": "infrastructure", "la-playa": "la-playa-tunes",
  "lisa-letters": "lisa-letters", "daily-blogs": "blog", "affect": "affect-state",
  "hal": "hal-dll-re", "docs-wiki": "docs-wiki", "mockup-ux": "mockup-ux" };

// census bullets: "- lane: work — status — importance" under section heads
const briefs = new Map();
let section = "";
for (const line of readFileSync(censusPath, "utf8").split("\n")) {
  if (line.startsWith("## ")) { section = line.slice(3).trim().toLowerCase(); continue; }
  const m = /^- ([^:]{2,40}): (.+)$/.exec(line.trim());
  if (!m) continue;
  const laneRaw = m[1].trim();
  if (laneRaw.includes("/") && !/la\.|docs/.test(laneRaw)) continue; // multi-lane lines: no single owner
  const lane_id = ALIAS[slug(laneRaw)] || slug(laneRaw);
  if (EXCLUDED_LANES.includes(lane_id)) continue;
  const work = m[2].replace(/\s+—\s+(running|high|med|low|med\/low).*$/, "").trim().slice(0, 140);
  const b = briefs.get(lane_id) || { lane_id,
    property_ids: properties.get(lane_id) || [lane_id],
    current_work: work, blocked_on: [], pending_oz: [],
    last_touched: SEEDED_AT, updated_by: "census-seed", seed: true,
    seed_source: "pending-census-2026-12-26" };
  if (section.startsWith("blocked on oz")) b.pending_oz.push(work);
  else if (section.startsWith("blocked on tacitus")) b.blocked_on.push({ who: "tacitus", what: work });
  else if (section.startsWith("owed device")) b.blocked_on.push({ who: "oz-device", what: work });
  briefs.set(lane_id, b);
}

const store = loadBriefs(out ? { file: out } : {});
const touched = store.briefs.filter((b) => !b.seed);
const touchedIds = new Set(touched.map((b) => b.lane_id));
const seeded = [...briefs.values()].filter((b) => !touchedIds.has(b.lane_id));
for (const b of seeded) {
  const v = validateBrief(b);
  if (!v.ok) { console.error(`seed ${b.lane_id}: ${v.errors.join("; ")}`); process.exit(1); }
}
const file = saveBriefs({ seeded_at: SEEDED_AT, seed_source: "pending-census-2026-12-26",
  briefs: [...touched, ...seeded] }, out ? { file: out } : {});
console.log(`seeded ${seeded.length} lane brief(s), kept ${touched.length} lane-touched -> ${file}`);
