/**
 * decisions: decisions database slice (spec
 * window-rotation-embedding-archive, oz build go 2026-12-31).
 * canonical current rulings, one current record per subject;
 * superseded versions rotate verbatim to a provenance archive.
 * resolved-state by construction: ordinary query reads current
 * only, superseded collapsed to count + drill-down pointer.
 *
 * store: decisions/store.json in repo (git export is the store;
 * atomic write via tmp+rename). CASU_DECISIONS_STORE overrides
 * for tests. taxonomy is a controlled versioned vocabulary with
 * aliases; new nodes are explicit logged additions, never free
 * tags. candidate-vs-ruling gate: only ratified decisions enter
 * as current; ambiguous subject matches and foreign-instance or
 * out-of-scope writes land in the candidate queue, never silent
 * overwrite or duplicate. write authority scoped +
 * instance-sovereign: oz/tacitus sovereign in this instance,
 * scoped writers supersede within their scope only.
 *
 * backfill slice one: conventions registry + AGENTS.md/SOUL.md
 * core. kb/memory unmined; layer-0 no-decision answers name
 * unmined surfaces (unknown, not empty). miss log classifies
 * oz reminders not-stored / not-surfaced / not-followed.
 */
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { ENTRIES, TASK_TYPES } from "./conventions.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const STORE_REL = "decisions/store.json";
export const INSTANCE = "casu-oz";
export const SOVEREIGN = ["oz", "tacitus"];
export const MISS_CLASSES = ["not-stored", "not-surfaced", "not-followed"];
export const LINK_CONFIDENCE_FLOOR = 0.8;
const AMBIGUOUS_OVERLAP = 0.6;

const TAXONOMY_SEED = {
  "principle/core": { class: "principle", aliases: ["core", "bootstrap"] },
  "principle/privacy": { class: "principle", aliases: ["privacy"] },
  "principle/communication": { class: "principle", aliases: ["comms", "register"] },
  "procedural/process": { class: "procedural", aliases: ["process", "direction"] },
  "procedural/code": { class: "procedural", aliases: ["code"] },
  "procedural/deploy": { class: "procedural", aliases: ["deploy", "ship"] },
  "procedural/git-ssh": { class: "procedural", aliases: ["git", "ssh"] },
  "procedural/ui": { class: "procedural", aliases: ["ui", "deck"] },
  "procedural/auth": { class: "procedural", aliases: ["auth", "passkey"] },
  "procedural/audio": { class: "procedural", aliases: ["audio"] },
  "procedural/pet": { class: "procedural", aliases: ["pet"] },
  "procedural/conventions": { class: "procedural", aliases: ["conventions"] },
};

export function emptyStore() {
  return {
    version: 1,
    instance: INSTANCE,
    revision: 0,
    taxonomy: { version: 1, nodes: structuredClone(TAXONOMY_SEED), additions: [] },
    surfaces: {
      conventions: { backfilled: false, count: 0, at: null },
      "agents-core": { backfilled: false, count: 0, at: null },
      "soul-core": { backfilled: false, count: 0, at: null },
      kb: { backfilled: false, count: 0, at: null },
      memory: { backfilled: false, count: 0, at: null },
    },
    decisions: [],
    archive: [],
    candidates: [],
    misses: [],
    exclusions: [],
  };
}

export function storePath(opts = {}) {
  return opts.store || process.env.CASU_DECISIONS_STORE || join(ROOT, STORE_REL);
}

export function loadStore(opts = {}) {
  const file = storePath(opts);
  if (!existsSync(file)) return { store: emptyStore(), file, existed: false };
  const store = JSON.parse(readFileSync(file, "utf8"));
  return { store, file, existed: true };
}

export function saveStore(store, opts = {}) {
  const file = storePath(opts);
  store.revision += 1;
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(store, null, 2) + "\n");
  renameSync(tmp, file);
  return file;
}

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-")
  .replace(/^-+|-+$/g, "").slice(0, 80) || "unnamed";
const tokens = (s) => new Set(String(s).toLowerCase().match(/[a-z0-9]+/g) || []);
function overlap(a, b) {
  const ta = tokens(a), tb = tokens(b);
  if (!ta.size || !tb.size) return 0;
  let hit = 0;
  for (const t of ta) if (tb.has(t)) hit++;
  return hit / Math.min(ta.size, tb.size);
}

export function resolveTaxonomy(store, path) {
  if (!path) return null;
  if (store.taxonomy.nodes[path]) return path;
  for (const [node, meta] of Object.entries(store.taxonomy.nodes))
    if ((meta.aliases || []).includes(path)) return node;
  return null;
}

function authority(store, { principal, principalScope, instance, scope }) {
  if (instance && instance !== store.instance)
    return { ok: false, reason: `foreign instance ${instance}: candidate only, never silently current here` };
  if (SOVEREIGN.includes(principal)) return { ok: true, sovereign: true };
  if (!principal) return { ok: false, reason: "principal required (--by)" };
  if (!principalScope)
    return { ok: false, reason: `scoped writer ${principal} needs --principal-scope` };
  if (scope === principalScope || scope.startsWith(`${principalScope}/`) ||
      scope.startsWith(`${principalScope}:`))
    return { ok: true, sovereign: false };
  return { ok: false, reason: `scope ${scope} outside writer scope ${principalScope}` };
}

function nearMatches(store, input) {
  return store.decisions
    .filter((d) => d.subject_key !== input.subject_key)
    .map((d) => ({ id: d.id, subject_key: d.subject_key,
      score: Math.max(overlap(input.subject_key, d.subject_key),
        overlap(input.statement, d.statement)) }))
    .filter((m) => m.score >= AMBIGUOUS_OVERLAP)
    .sort((a, b) => b.score - a.score);
}

function toCandidate(store, input, reason, now) {
  const cand = {
    candidate_id: `cand-${createHash("sha256")
      .update(JSON.stringify([input.subject_key, input.statement, now.toISOString()]))
      .digest("hex").slice(0, 12)}`,
    ...input, status: "candidate", reason,
    queued_at: now.toISOString(),
  };
  store.candidates.push(cand);
  return { ok: true, outcome: "candidate", candidate: cand, reason };
}

/** check before write: exact subject + near matches + taxonomy. */
export function checkDecision(store, input) {
  const exact = store.decisions.find((d) => d.subject_key === input.subject_key) || null;
  return {
    ok: true, cmd: "check", subject_key: input.subject_key,
    exists: !!exact, exact,
    near: nearMatches(store, input),
    taxonomy: resolveTaxonomy(store, input.taxonomy),
    taxonomy_known: !!resolveTaxonomy(store, input.taxonomy),
    unmined_surfaces: unminedSurfaces(store),
  };
}

export function unminedSurfaces(store) {
  return Object.entries(store.surfaces)
    .filter(([, s]) => !s.backfilled).map(([name]) => name);
}

/**
 * write a ruling. gates, in order: taxonomy known (else loud
 * reject), authority (foreign/out-of-scope -> candidate),
 * ratified (else candidate), exact subject exists (must use
 * supersede; write never silently overwrites), ambiguous near
 * match (candidate queue). only then current.
 */
export function writeDecision(store, input, auth = {}, { now = new Date() } = {}) {
  const taxonomy = resolveTaxonomy(store, input.taxonomy);
  if (!taxonomy)
    return { ok: false, error: `unknown taxonomy path: ${input.taxonomy} (controlled vocabulary; casu decisions taxonomy add <path> --class principle|procedural)` };
  if (!input.subject_key || !input.statement)
    return { ok: false, error: "subject_key and statement required" };
  const rec = {
    id: `dec-${slug(input.subject_key)}`,
    subject_key: input.subject_key,
    taxonomy,
    class: store.taxonomy.nodes[taxonomy].class,
    scope: input.scope || "global",
    statement: input.statement,
    decided_by: input.decided_by || auth.principal || null,
    decided_at: input.decided_at || now.toISOString(),
    source: input.source || null,
    rationale: input.rationale || null,
    status: "current",
    instance: store.instance,
    version: 1,
    supersedes: [],
    link_confidence: input.link_confidence ?? 1,
    task_types: input.task_types || [],
    strength: input.strength || null,
  };
  const gate = authority(store, { ...auth, scope: rec.scope });
  if (!gate.ok) return toCandidate(store, rec, gate.reason, now);
  if (input.ratified !== true)
    return toCandidate(store, rec, "not ratified: candidate-vs-ruling gate (proposal/thinking-aloud never silently promoted)", now);
  const exact = store.decisions.find((d) => d.subject_key === rec.subject_key);
  if (exact)
    return { ok: false, error: `subject exists: ${exact.id} v${exact.version} — use casu decisions supersede, write never silently overwrites`, existing: exact };
  const near = nearMatches(store, rec);
  if (near.length && !input.force_new_subject)
    return toCandidate(store, rec,
      `ambiguous subject match: near ${near.map((m) => `${m.subject_key} (${m.score.toFixed(2)})`).join(", ")} — adjudicate, never silent duplicate`, now);
  store.decisions.push(rec);
  return { ok: true, outcome: "current", decision: rec };
}

/** supersede: old version verbatim to archive with validity span,
 * current updates in place, links both ways. */
export function supersedeDecision(store, subjectKey, input, auth = {}, { now = new Date() } = {}) {
  const idx = store.decisions.findIndex((d) => d.subject_key === subjectKey || d.id === subjectKey);
  if (idx < 0) return { ok: false, error: `no current decision for subject: ${subjectKey}` };
  const old = store.decisions[idx];
  const gate = authority(store, { ...auth, scope: old.scope });
  if (!gate.ok) return toCandidate(store,
    { ...old, statement: input.statement, decided_by: auth.principal || null },
    `supersede refused: ${gate.reason}`, now);
  if (input.ratified !== true)
    return toCandidate(store,
      { ...old, statement: input.statement, decided_by: auth.principal || null },
      "supersede not ratified: candidate-vs-ruling gate", now);
  const archived = {
    ...old, status: "superseded",
    valid_from: old.decided_at, valid_to: now.toISOString(),
    superseded_by: `${old.id}@v${old.version + 1}`,
  };
  store.archive.push(archived);
  const next = {
    ...old,
    statement: input.statement,
    decided_by: input.decided_by || auth.principal || old.decided_by,
    decided_at: input.decided_at || now.toISOString(),
    source: input.source ?? old.source,
    rationale: input.rationale ?? old.rationale,
    taxonomy: input.taxonomy ? resolveTaxonomy(store, input.taxonomy) || old.taxonomy : old.taxonomy,
    version: old.version + 1,
    supersedes: [...old.supersedes, `${old.id}@v${old.version}`],
    link_confidence: input.link_confidence ?? 1,
  };
  next.class = store.taxonomy.nodes[next.taxonomy]?.class || next.class;
  store.decisions[idx] = next;
  return { ok: true, outcome: "superseded", decision: next, archived };
}

function supersededCount(store, d) {
  return store.archive.filter((a) => a.id === d.id).length;
}

/**
 * resolved-state query: current only, superseded collapsed to
 * count + provenance pointer. exceptions surface the chain:
 * history/provenance, as-of, unresolved contradiction (same
 * subject, multiple current), low-confidence supersession link.
 * no hits names unmined surfaces: unknown, not empty.
 */
export function queryDecisions(store, q = {}) {
  const taxonomy = q.taxonomy ? resolveTaxonomy(store, q.taxonomy) : null;
  if (q.taxonomy && !taxonomy)
    return { ok: false, error: `unknown taxonomy path: ${q.taxonomy}` };
  let rows = store.decisions.filter((d) =>
    (!taxonomy || d.taxonomy === taxonomy || d.taxonomy.startsWith(`${taxonomy}/`)) &&
    (!q.scope || d.scope === q.scope || d.scope === "global") &&
    (!q.task_type || (d.task_types || []).includes(q.task_type)) &&
    (!q.subject || d.subject_key === q.subject || d.id === q.subject) &&
    (!q.text || overlap(q.text, `${d.subject_key} ${d.statement}`) > 0 &&
      q.text.toLowerCase().split(/\s+/).every((w) =>
        `${d.subject_key} ${d.statement}`.toLowerCase().includes(w))));
  const unmined = unminedSurfaces(store);
  if (q.as_of) {
    const at = new Date(q.as_of).toISOString();
    const ids = new Set(rows.map((d) => d.id));
    const past = store.archive.filter((a) => ids.has(a.id) &&
      a.valid_from <= at && at < a.valid_to);
    const currentThen = rows.filter((d) => d.decided_at <= at &&
      !past.some((a) => a.id === d.id));
    return { ok: true, cmd: "query", mode: "as-of", as_of: at,
      results: [...past, ...currentThen].map((d) => ({ ...d, as_of: at })),
      unmined_surfaces: unmined };
  }
  const bySubject = new Map();
  for (const d of rows) bySubject.set(d.subject_key,
    [...(bySubject.get(d.subject_key) || []), d]);
  const results = rows.map((d) => {
    const count = supersededCount(store, d);
    const conflict = bySubject.get(d.subject_key).length > 1;
    const uncertain = count > 0 && (d.link_confidence ?? 1) < LINK_CONFIDENCE_FLOOR;
    const base = { ...d, superseded_count: count,
      provenance_pointer: count ? `casu decisions provenance ${d.subject_key}` : null };
    if (conflict) base.conflict = "unresolved contradiction: multiple current records for subject, surface both, never silently pick";
    if (uncertain) base.uncertain = true;
    if (q.history || uncertain)
      base.chain = store.archive.filter((a) => a.id === d.id);
    return base;
  });
  return {
    ok: true, cmd: "query", mode: q.history ? "history" : "resolved",
    found: results.length > 0, results,
    ...(results.length ? {} : {
      answer: unmined.length
        ? `no decision found in backfilled surfaces; unknown, not empty — unmined: ${unmined.join(", ")}`
        : "no decision found; all surfaces backfilled, this is empty",
    }),
    unmined_surfaces: unmined,
    layer: 0,
  };
}

export function provenance(store, subjectKey) {
  const current = store.decisions.find((d) =>
    d.subject_key === subjectKey || d.id === subjectKey) || null;
  const chain = store.archive.filter((a) =>
    a.subject_key === subjectKey || a.id === subjectKey);
  if (!current && !chain.length)
    return { ok: false, error: `no decision or archive for subject: ${subjectKey}`,
      unmined_surfaces: unminedSurfaces(store) };
  return { ok: true, cmd: "provenance", subject_key: subjectKey,
    current, chain, versions: chain.length + (current ? 1 : 0) };
}

export function promoteCandidate(store, candidateId, auth = {}, { now = new Date() } = {}) {
  const i = store.candidates.findIndex((c) => c.candidate_id === candidateId);
  if (i < 0) return { ok: false, error: `unknown candidate: ${candidateId}` };
  const cand = store.candidates[i];
  const gate = authority(store, { ...auth, scope: cand.scope || "global" });
  if (!gate.ok) return { ok: false, error: `promote refused: ${gate.reason}` };
  const { candidate_id, status, reason, queued_at, ...input } = cand;
  const exact = store.decisions.find((d) => d.subject_key === input.subject_key);
  const r = exact
    ? supersedeDecision(store, input.subject_key,
        { ...input, ratified: true }, auth, { now })
    : writeDecision(store, { ...input, ratified: true, force_new_subject: true },
        auth, { now });
  if (r.ok && r.outcome !== "candidate") store.candidates.splice(i, 1);
  return { ...r, promoted_from: candidateId };
}

export function logMiss(store, { decision_id = null, subject_key = null,
  class: cls, note = null, surfaced = null }, { now = new Date() } = {}) {
  if (!MISS_CLASSES.includes(cls))
    return { ok: false, error: `miss class must be one of ${MISS_CLASSES.join("|")}` };
  const rec = { ts: now.toISOString(), decision_id, subject_key,
    class: cls, surfaced, note };
  store.misses.push(rec);
  return { ok: true, cmd: "miss", record: rec,
    counts: missCounts(store) };
}

export function missCounts(store) {
  const counts = Object.fromEntries(MISS_CLASSES.map((c) => [c, 0]));
  for (const m of store.misses) counts[m.class] = (counts[m.class] || 0) + 1;
  return { total: store.misses.length, ...counts };
}

export function addTaxonomyNode(store, path, cls, aliases = [], { now = new Date(), by = null } = {}) {
  if (!["principle", "procedural"].includes(cls))
    return { ok: false, error: "class must be principle|procedural" };
  if (store.taxonomy.nodes[path])
    return { ok: false, error: `taxonomy node exists: ${path}` };
  store.taxonomy.nodes[path] = { class: cls, aliases };
  store.taxonomy.version += 1;
  store.taxonomy.additions.push({ path, class: cls, aliases, by,
    at: now.toISOString(), version: store.taxonomy.version });
  return { ok: true, cmd: "taxonomy-add", path,
    version: store.taxonomy.version };
}

const KB_TAXONOMY = {
  "kb/conventions-deploy.md": "procedural/deploy",
  "kb/conventions-git-ssh.md": "procedural/git-ssh",
  "kb/conventions-ui.md": "procedural/ui",
  "kb/conventions-process.md": "procedural/process",
  "kb/mockup-wording.md": "procedural/ui",
  "kb/visual-standards.md": "procedural/ui",
  "kb/laziness.md": "procedural/code",
};

function coreBullets(text) {
  const out = [];
  let cur = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("- ")) { if (cur) out.push(cur); cur = line.slice(2).trim(); }
    else if (cur && line.trim() && !line.startsWith("#")) cur += ` ${line.trim()}`;
    else if (cur && !line.trim()) { out.push(cur); cur = null; }
  }
  if (cur) out.push(cur);
  return out.filter((b) => b.length > 20);
}

function coreSubject(surface, bullet, seen) {
  const bold = bullet.match(/\*\*([^*]+)\*\*/);
  const lead = (bold ? bold[1] : bullet.split(/[.:]/)[0]).trim();
  const baseKey = `core:${surface}:${slug(lead).slice(0, 48)}`;
  let key = baseKey, n = 2;
  // reuse existing subject when statement matches (idempotent
  // re-backfill); suffix only for distinct bullets colliding.
  while (seen.has(key)) key = `${baseKey}-${n++}`;
  seen.add(key);
  return key;
}

/** surface statements as backfill inputs, read-only. shared by
 * backfill (ingest) and review (drift check) so both compare
 * against exactly the same surface shape. */
export function surfaceInputs({ agentsPath = join(homedir(), "AGENTS.md"),
  soulPath = join(homedir(), "SOUL.md"), now = new Date() } = {}) {
  const inputs = [], missing = [];
  const taskTypesOf = (id) => Object.entries(TASK_TYPES)
    .filter(([, ids]) => ids.includes(id)).map(([t]) => t);
  for (const e of ENTRIES) {
    inputs.push({ surface: "conventions", input: {
      subject_key: `convention:${e.id}`,
      taxonomy: KB_TAXONOMY[e.kb] || "procedural/conventions",
      scope: "global",
      statement: e.minimal || e.short,
      decided_by: /^oz/.test(e.provenance) ? "oz" : "tacitus-inference",
      decided_at: now.toISOString(),
      source: `casu ${e.kb}#${e.anchor}`,
      rationale: `conventions registry entry ${e.id} (${e.strength}); provenance: ${e.provenance}`,
      ratified: /^oz/.test(e.provenance),
      force_new_subject: true,
      task_types: taskTypesOf(e.id),
      strength: e.strength,
    } });
  }
  for (const [surface, path] of [["agents-core", agentsPath], ["soul-core", soulPath]]) {
    if (!existsSync(path)) { missing.push({ surface, path }); continue; }
    const seen = new Set();
    for (const bullet of coreBullets(readFileSync(path, "utf8"))) {
      inputs.push({ surface, input: {
        subject_key: coreSubject(surface === "agents-core" ? "agents" : "soul", bullet, seen),
        taxonomy: "principle/core",
        scope: "global",
        statement: bullet,
        decided_by: "oz",
        decided_at: now.toISOString(),
        source: path.replace(homedir(), "~"),
        rationale: "bootstrap core backfill slice one (character/principles, always true before everything)",
        ratified: true,
        force_new_subject: true,
      } });
    }
  }
  return { inputs, missing };
}

/**
 * backfill slice one: conventions registry + AGENTS/SOUL core.
 * idempotent: same subject + same statement skips; changed
 * statement queues a candidate (drift), never silent overwrite.
 * inference-provenance conventions queue as candidates
 * (candidate-vs-ruling gate). marks surfaces backfilled.
 */
export function backfill(store, { agentsPath = join(homedir(), "AGENTS.md"),
  soulPath = join(homedir(), "SOUL.md"), now = new Date() } = {}) {
  const report = { conventions: { added: 0, skipped: 0, candidates: 0 },
    "agents-core": { added: 0, skipped: 0, candidates: 0 },
    "soul-core": { added: 0, skipped: 0, candidates: 0 } };
  const ingest = (surface, input) => {
    const exact = store.decisions.find((d) => d.subject_key === input.subject_key);
    if (exact && exact.statement === input.statement) { report[surface].skipped++; return; }
    if (isExcluded(store, candidateKey(input.subject_key, input.statement), now)) {
      report[surface].excluded = (report[surface].excluded || 0) + 1; return; }
    if (exact) {
      toCandidate(store, { ...input, id: exact.id, instance: store.instance,
        version: exact.version, status: "candidate", supersedes: [] },
        "backfill drift: surface statement differs from current record", now);
      report[surface].candidates++; return;
    }
    const r = writeDecision(store, input, { principal: "tacitus" }, { now });
    if (r.outcome === "current") report[surface].added++;
    else report[surface].candidates++;
  };
  const { inputs, missing } = surfaceInputs({ agentsPath, soulPath, now });
  for (const m of missing) report[m.surface].missing = m.path;
  for (const { surface, input } of inputs) ingest(surface, input);
  for (const surface of Object.keys(report)) {
    if (report[surface].missing) continue;
    store.surfaces[surface] = { backfilled: true,
      count: report[surface].added + report[surface].skipped,
      at: now.toISOString() };
  }
  return { ok: true, cmd: "backfill", report,
    current_total: store.decisions.length,
    candidates_total: store.candidates.length,
    unmined_surfaces: unminedSurfaces(store) };
}

/**
 * kb/memory mining (oz, 2026-12-31): deterministic extractor
 * over kb/*.md + MEMORY.md + memory/topics/*.md. explicit
 * ruling markers only; proposals, open calls, and unchosen
 * options are excluded by marker, never queued as rulings.
 * everything mined lands in the candidate queue only — nothing
 * promoted without oz adjudication. privacy hard line: this
 * repo is public, so recovery/health/other-people material is
 * excluded entirely (private sections and files skipped whole,
 * keyword classifier on the rest) and counted by class without
 * content. dedupe: exact/high-overlap vs current or queued
 * candidates skips; ambiguous overlap queues labeled.
 */
const MINE_STRONG = [
  /\boz (chose|decided|ruled|ratified|settled|directed|picked|called)\b/i,
  /\bratified\b/i,
  /\bstanding (rule|call|decision)\b/i,
  /\(oz[ ,]+20\d\d-\d\d-\d\d/i,
  /\boz ruling\b/i,
  /\bchosen (20\d\d|by oz)\b/i,
  /\bsupersedes\b/i,
];
const MINE_EXCLUDE = [
  /\bpropos(al|ed|es)\b/i, /\bcandidate\b/i, /\bunchosen\b/i,
  /\bnot (yet )?(decided|ratified|settled)\b/i, /\bopen (call|question)\b/i,
  /\boz'?s call\b/i, /\bpending\b/i, /\bowed\b/i, /\bmaybe\b/i,
  /\bconsider(ing)?\b/i, /\bthinking aloud\b/i, /\bif oz\b/i,
];
const PRIVATE_CLASSES = {
  recovery: /\b(sober|sobriety|recovery|iop|sponsor|relapse|craving|meth|nicotine|using years|alumni meeting|aa meeting|step work|steps? \d)\b/i,
  health: /\b(health|medical|clinic|insurance|apnea|diagnos\w*|medication|depression|anxiety|sleep apnea|doctor|hospital|therapy|counselor)\b/i,
  people: /\b(daughter|mother|roommate|jail|prison|sister|brother|wife|husband|girlfriend|boyfriend|ex-wife)\b/i,
  secret: /\b(password|api[_ -]?key|secret|token|credential)s?\s*[:=]/i,
};
const PRIVATE_FILE = /(people|network|health|recovery|oz-life|profile)/i;
const PRIVATE_SECTION = /(recovery|health|people|schedule — private|private)/i;

function mineTaxonomy(text) {
  const t = text.toLowerCase();
  if (/\b(privacy|private|never leaves|disclosure)\b/.test(t)) return "principle/privacy";
  if (/\b(lowercase|send|draft|register|tone|message|reply)\b/.test(t)) return "principle/communication";
  if (/\b(deploy|prod|preview|canonical|flip|ship)\b/.test(t)) return "procedural/deploy";
  if (/\b(git|ssh|commit|push|branch|merge)\b/.test(t)) return "procedural/git-ssh";
  if (/\b(auth|passkey|login|session|passwordless)\b/.test(t)) return "procedural/auth";
  if (/\b(ui|theme|palette|font|layout|dashboard|panel)\b/.test(t)) return "procedural/ui";
  if (/\b(audio|music|song|guitar|mix)\b/.test(t)) return "procedural/audio";
  if (/\b(pet|cat|glitch-cat)\b/.test(t)) return "procedural/pet";
  if (/\b(code|rust|javascript|bun|python|go|test|build)\b/.test(t)) return "procedural/code";
  return "procedural/process";
}

function mineUnits(text) {
  // bullets with continuations + standalone paragraphs, with
  // heading context for private-section skipping.
  const units = [];
  let heading = "", cur = null;
  const flush = () => { if (cur) units.push({ heading, text: cur }); cur = null; };
  for (const line of text.split("\n")) {
    if (line.startsWith("#")) { flush(); heading = line.replace(/^#+\s*/, ""); continue; }
    if (/^\s*[-*] /.test(line)) { flush(); cur = line.replace(/^\s*[-*] /, "").trim(); }
    else if (cur && line.trim()) cur += ` ${line.trim()}`;
    else if (!line.trim()) flush();
    else if (!cur && line.trim().length > 40) cur = line.trim();
  }
  flush();
  return units;
}

export function extractMined(text, { surface, source }) {
  const found = [], excludedPrivate = {};
  let scanned = 0;
  for (const { heading, text: unit } of mineUnits(text)) {
    scanned++;
    if (PRIVATE_SECTION.test(heading)) {
      excludedPrivate.section = (excludedPrivate.section || 0) + 1; continue;
    }
    if (!MINE_STRONG.some((p) => p.test(unit))) continue;
    if (MINE_EXCLUDE.some((p) => p.test(unit))) continue;
    let priv = null;
    for (const [cls, p] of Object.entries(PRIVATE_CLASSES))
      if (p.test(unit)) { priv = cls; break; }
    if (priv) { excludedPrivate[priv] = (excludedPrivate[priv] || 0) + 1; continue; }
    const date = unit.match(/20\d\d-\d\d-\d\d/)?.[0] || null;
    const statement = unit.replace(/\s+/g, " ").slice(0, 600);
    const lead = statement.split(/[.:;]/)[0];
    found.push({
      subject_key: `mine:${surface}:${slug(source.split("/").pop().replace(/\.md$/, ""))}:${slug(lead).slice(0, 48)}`,
      taxonomy: mineTaxonomy(unit),
      scope: "global",
      statement,
      decided_by: /\boz\b/i.test(unit) ? "oz" : "tacitus-inference",
      decided_at: date ? `${date}T00:00:00.000Z` : null,
      source,
      rationale: `mined candidate (${surface}); adjudication required, candidate-vs-ruling gate`,
      confidence: /\boz (chose|decided|ruled|ratified|settled|directed|picked)\b/i.test(unit) ? 0.9 : 0.7,
      ratified: false,
    });
  }
  return { found, scanned, excludedPrivate };
}

export function mineDecisions(store, { kbDir = join(ROOT, "kb"),
  memoryPaths = [join(homedir(), "MEMORY.md"),
    ...((() => { try {
      return readdirSync(join(homedir(), "memory", "topics"))
        .filter((f) => f.endsWith(".md")).sort()
        .map((f) => join(homedir(), "memory", "topics", f));
    } catch { return []; } })())],
  now = new Date() } = {}) {
  const report = {};
  const runSurface = (surface, files) => {
    const r = { files: 0, scanned: 0, queued: 0, deduped: 0,
      ambiguous: 0, excluded_recorded: 0, excluded_private: {} };
    for (const file of files) {
      if (!existsSync(file)) continue;
      if (surface === "memory" && PRIVATE_FILE.test(file.split("/").pop())) {
        r.excluded_private.file = (r.excluded_private.file || 0) + 1; continue;
      }
      r.files++;
      const source = surface === "kb"
        ? `casu kb/${file.split("/").pop()}`
        : file.replace(homedir(), "~");
      const { found, scanned, excludedPrivate } =
        extractMined(readFileSync(file, "utf8"), { surface, source });
      r.scanned += scanned;
      for (const [k, v] of Object.entries(excludedPrivate))
        r.excluded_private[k] = (r.excluded_private[k] || 0) + v;
      for (const input of found) {
        if (isExcluded(store, candidateKey(input.subject_key, input.statement), now)) {
          r.excluded_recorded++; continue;
        }
        const dupCurrent = store.decisions.some((d) =>
          d.statement === input.statement ||
          overlap(input.statement, d.statement) >= 0.85);
        const dupCand = store.candidates.some((c) =>
          c.statement === input.statement);
        if (dupCurrent || dupCand) { r.deduped++; continue; }
        const near = nearMatches(store, input);
        const rec = { id: `dec-${slug(input.subject_key)}`,
          ...input, class: store.taxonomy.nodes[input.taxonomy].class,
          status: "candidate", instance: store.instance, version: 1,
          supersedes: [], link_confidence: input.confidence,
          task_types: [], strength: null };
        toCandidate(store, rec,
          near.length
            ? `mined candidate; ambiguous near ${near.slice(0, 3).map((m) => `${m.subject_key} (${m.score.toFixed(2)})`).join(", ")} — adjudicate`
            : "mined candidate; adjudication required, never silently current",
          now);
        if (near.length) r.ambiguous++;
        r.queued++;
      }
    }
    store.surfaces[surface] = { backfilled: true, count: r.queued,
      at: now.toISOString(), scanned: r.scanned, files: r.files,
      deduped: r.deduped, excluded_private: r.excluded_private };
    report[surface] = r;
  };
  let kbFiles = [];
  try {
    kbFiles = readdirSync(kbDir)
      .filter((f) => f.endsWith(".md") && f !== "index.md" &&
        !/^cloudzy-wave0-backup/.test(f))
      .sort().map((f) => join(kbDir, f));
  } catch { /* missing kb dir: surface stays unmined below */ }
  if (kbFiles.length) runSurface("kb", kbFiles);
  runSurface("memory", memoryPaths);
  return { ok: true, cmd: "mine", report,
    current_total: store.decisions.length,
    candidates_total: store.candidates.length,
    unmined_surfaces: unminedSurfaces(store) };
}

/** recorded exclusions: reject (permanent) / defer (until date)
 * adjudications, keyed by review item key, so excluded items do
 * not resurface in later review batches or backfill re-runs. */
export const stmtHash = (s) => createHash("sha256")
  .update(String(s)).digest("hex").slice(0, 12);
export const candidateKey = (subject, statement) =>
  `candidate:${subject}:${stmtHash(statement)}`;

export function recordExclusion(store, { key, action, by = null,
  reason = null, days = null }, { now = new Date() } = {}) {
  if (!key) return { ok: false, error: "exclusion key required" };
  if (!["reject", "defer"].includes(action))
    return { ok: false, error: "exclusion action must be reject|defer" };
  store.exclusions = store.exclusions || [];
  const until = action === "defer"
    ? new Date(now.getTime() + (days ?? 7) * 86400000).toISOString() : null;
  const rec = { key, action, by, reason, at: now.toISOString(), until };
  store.exclusions = store.exclusions.filter((e) => e.key !== key);
  store.exclusions.push(rec);
  return { ok: true, cmd: action === "defer" ? "defer" : "exclude",
    exclusion: rec };
}

export function isExcluded(store, key, now = new Date()) {
  return (store.exclusions || []).some((e) => e.key === key &&
    (e.action === "reject" || !e.until || e.until > now.toISOString()));
}

export const REVIEW_CADENCES = ["daily", "weekly", "monthly"];

/**
 * regular decisions review (oz, 2026-12-31: daily/weekly/monthly
 * like wiki candidates). read-only: never promotes, supersedes,
 * or retires; adjudication is reject/defer/promote/supersede as
 * separate explicit acts. daily: candidate queue, drift vs
 * backfill sources, contradictions, low-confidence links, miss
 * counts. weekly adds staleness + dead scope. monthly adds
 * taxonomy audit, backfill coverage, miss trend, supersession
 * chain sanity. excluded items suppressed and counted; zero
 * items is an explicit zero line with counts checked, never
 * silence.
 */
export function reviewDecisions(store, { cadence = "daily",
  now = new Date(), staleDays = 90, agentsPath, soulPath,
  workspaceDir = join(homedir(), "workspace") } = {}) {
  if (!REVIEW_CADENCES.includes(cadence))
    return { ok: false, error: `cadence must be ${REVIEW_CADENCES.join("|")}` };
  const items = [];
  const add = (kind, key, subject_key, detail, extra = {}) =>
    items.push({ kind, key, subject_key, detail, ...extra });

  for (const c of store.candidates)
    add("candidate", candidateKey(c.subject_key, c.statement),
      c.subject_key, c.reason, { candidate_id: c.candidate_id,
        queued_at: c.queued_at, statement: c.statement });

  const { inputs, missing } = surfaceInputs({ agentsPath, soulPath, now });
  let driftChecked = 0;
  for (const { surface, input } of inputs) {
    const exact = store.decisions.find((d) => d.subject_key === input.subject_key);
    if (!exact) continue;
    driftChecked++;
    if (exact.statement !== input.statement)
      add("drift", `drift:${input.subject_key}:${stmtHash(input.statement)}`,
        input.subject_key,
        `${surface} surface statement differs from current v${exact.version}`,
        { surface, current_statement: exact.statement,
          surface_statement: input.statement });
  }

  const bySubject = new Map();
  for (const d of store.decisions)
    bySubject.set(d.subject_key, [...(bySubject.get(d.subject_key) || []), d]);
  for (const [subject, rows] of bySubject)
    if (rows.length > 1)
      add("contradiction", `contradiction:${subject}:${rows.length}`, subject,
        `${rows.length} current records, unresolved — adjudicate, never silently pick`,
        { versions: rows.map((d) => d.version) });

  for (const d of store.decisions) {
    const archived = supersededCount(store, d);
    if (archived > 0 && (d.link_confidence ?? 1) < LINK_CONFIDENCE_FLOOR)
      add("low-confidence-link", `low-confidence:${d.subject_key}:v${d.version}`,
        d.subject_key,
        `supersession link confidence ${d.link_confidence} below ${LINK_CONFIDENCE_FLOOR}`,
        { link_confidence: d.link_confidence, superseded_count: archived });
  }

  const sections = { misses: missCounts(store) };

  if (cadence !== "daily") {
    const cutoff = now.getTime() - staleDays * 86400000;
    for (const d of store.decisions) {
      if (new Date(d.decided_at).getTime() < cutoff)
        add("stale", `stale:${d.subject_key}:v${d.version}`, d.subject_key,
          `decided ${d.decided_at}, untouched past ${staleDays}d — still applies?`,
          { decided_at: d.decided_at, scope: d.scope });
      const m = String(d.scope).match(/^(?:project:)?([a-z0-9][a-z0-9._-]*)(?:\/|:|$)/);
      if (d.scope !== "global" && m &&
          (d.scope.startsWith("project:") || d.scope.includes("/")) &&
          !existsSync(join(workspaceDir, m[1])))
        add("dead-scope", `dead-scope:${d.subject_key}:${d.scope}`,
          d.subject_key,
          `scope ${d.scope}: no workspace dir ${m[1]} (heuristic, verify)`,
          { scope: d.scope });
    }
  }

  if (cadence === "monthly") {
    const taxIssues = [];
    const aliasSeen = new Map();
    for (const [node, meta] of Object.entries(store.taxonomy.nodes)) {
      const used = store.decisions.filter((d) => d.taxonomy === node).length;
      if (!used) taxIssues.push({ node, issue: "empty node, no current decisions" });
      for (const a of meta.aliases || []) {
        if (aliasSeen.has(a))
          taxIssues.push({ node, issue: `alias ${a} also on ${aliasSeen.get(a)}` });
        aliasSeen.set(a, node);
      }
    }
    for (const d of store.decisions) {
      const meta = store.taxonomy.nodes[d.taxonomy];
      if (!meta) taxIssues.push({ node: d.taxonomy,
        issue: `${d.subject_key}: taxonomy node missing` });
      else if (meta.class !== d.class) taxIssues.push({ node: d.taxonomy,
        issue: `${d.subject_key}: class ${d.class} != node class ${meta.class}` });
    }
    for (const t of taxIssues)
      add("taxonomy", `taxonomy:${t.node}:${stmtHash(t.issue)}`, null,
        `${t.node}: ${t.issue}`, { node: t.node });

    sections.coverage = {
      surfaces: store.surfaces,
      unmined_surfaces: unminedSurfaces(store),
      current: store.decisions.length,
      drift_checked: driftChecked,
      missing_sources: missing,
    };

    const day = 86400000, t = now.getTime();
    const windowCounts = (from, to) => {
      const c = Object.fromEntries(MISS_CLASSES.map((k) => [k, 0]));
      let total = 0;
      for (const m of store.misses) {
        const ts = new Date(m.ts).getTime();
        if (ts >= from && ts < to) { c[m.class] = (c[m.class] || 0) + 1; total++; }
      }
      return { total, ...c };
    };
    sections.miss_trend = {
      last_30d: windowCounts(t - 30 * day, t + 1),
      prior_30d: windowCounts(t - 60 * day, t - 30 * day),
    };

    const chainIssues = [];
    const currentIds = new Set(store.decisions.map((d) => d.id));
    const byId = new Map();
    for (const a of store.archive)
      byId.set(a.id, [...(byId.get(a.id) || []), a]);
    for (const [id, rows] of byId) {
      const sorted = [...rows].sort((a, b) => a.version - b.version);
      if (!currentIds.has(id))
        chainIssues.push(`${id}: archived versions but no current record (orphan)`);
      sorted.forEach((a, i) => {
        if (a.version !== i + 1)
          chainIssues.push(`${id}: version gap at v${a.version}, expected v${i + 1}`);
        if (a.superseded_by !== `${id}@v${a.version + 1}`)
          chainIssues.push(`${id} v${a.version}: superseded_by ${a.superseded_by} != ${id}@v${a.version + 1}`);
        if (!(a.valid_from < a.valid_to))
          chainIssues.push(`${id} v${a.version}: validity span inverted/empty`);
        const next = sorted[i + 1];
        if (next && a.valid_to > next.valid_from)
          chainIssues.push(`${id} v${a.version}: validity overlaps v${next.version}`);
      });
      const cur = store.decisions.find((d) => d.id === id);
      if (cur && cur.version !== sorted.length + 1)
        chainIssues.push(`${id}: current v${cur.version}, archive holds ${sorted.length} (expected current v${sorted.length + 1})`);
      if (cur) for (const ref of cur.supersedes || [])
        if (!rows.some((a) => `${a.id}@v${a.version}` === ref))
          chainIssues.push(`${id}: supersedes ref ${ref} not in archive`);
    }
    for (const issue of chainIssues)
      add("chain", `chain:${stmtHash(issue)}`, null, issue);
    sections.chain_checked = { archived: store.archive.length,
      chains: byId.size, issues: chainIssues.length };
  }

  const visible = items.filter((i) => !isExcluded(store, i.key, now));
  const checked = {
    current: store.decisions.length,
    candidates: store.candidates.length,
    archived: store.archive.length,
    drift_checked: driftChecked,
    misses: store.misses.length,
    exclusions: (store.exclusions || []).length,
  };
  return { ok: true, cmd: "review", cadence, at: now.toISOString(),
    items: visible, item_count: visible.length,
    suppressed_excluded: items.length - visible.length,
    checked, sections,
    ...(visible.length ? {} : { zero:
      `0 items — checked ${checked.current} current, ${checked.candidates} candidates, ` +
      `${checked.drift_checked} surface statements, ${checked.archived} archived; ` +
      `nothing needs adjudication` }) };
}

export function renderDecisions(store) {
  const rev = createHash("sha256")
    .update(JSON.stringify(store.decisions)).digest("hex").slice(0, 12);
  const lines = ["# decisions — rendered view",
    "",
    `<!-- generated-from casu decisions store revision ${store.revision} hash ${rev}; hand-edit is drift, write the ruling to the db and re-render -->`,
    "",
    `instance ${store.instance}; ${store.decisions.length} current, ` +
    `${store.archive.length} superseded archived, ${store.candidates.length} candidates queued.`,
    `unmined surfaces: ${unminedSurfaces(store).join(", ") || "none"}.`,
    ""];
  const byTax = new Map();
  for (const d of store.decisions)
    byTax.set(d.taxonomy, [...(byTax.get(d.taxonomy) || []), d]);
  for (const tax of [...byTax.keys()].sort()) {
    lines.push(`## ${tax}`, "");
    for (const d of byTax.get(tax).sort((a, b) => a.subject_key.localeCompare(b.subject_key)))
      lines.push(`- **${d.subject_key}** (v${d.version}, ${d.scope}, by ${d.decided_by}): ${d.statement}`);
    lines.push("");
  }
  return lines.join("\n");
}

export function decisionsDoctor(store) {
  const flags = [];
  const subjects = new Map();
  for (const d of store.decisions) {
    subjects.set(d.subject_key, (subjects.get(d.subject_key) || 0) + 1);
    if (!store.taxonomy.nodes[d.taxonomy])
      flags.push({ kind: "decision-taxonomy-unknown", detail: `${d.id}: ${d.taxonomy}` });
    if (!d.decided_by || !d.source)
      flags.push({ kind: "decision-provenance-thin", detail: d.id });
  }
  for (const [s, n] of subjects)
    if (n > 1) flags.push({ kind: "decision-subject-duplicate", detail: `${s} x${n}` });
  return { ok: flags.length === 0, cmd: "doctor",
    current: store.decisions.length, archived: store.archive.length,
    candidates: store.candidates.length, misses: missCounts(store),
    taxonomy_version: store.taxonomy.version,
    surfaces: store.surfaces, unmined_surfaces: unminedSurfaces(store),
    flags };
}

function parseFlags(args) {
  const flags = {}, pos = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) {
      const key = a.slice(2).replace(/-/g, "_");
      if (["ratified", "force_new_subject", "history", "dry_run"].includes(key))
        flags[key] = true;
      else flags[key] = args[++i];
    } else pos.push(a);
  }
  return { flags, pos };
}

const SUBCOMMANDS = {
  check: (store, { flags, pos }) => checkDecision(store, {
    subject_key: pos[0], statement: flags.statement || pos.slice(1).join(" "),
    taxonomy: flags.taxonomy }),
  write: (store, { flags, pos }) => writeDecision(store, {
    subject_key: pos[0], statement: flags.statement || pos.slice(1).join(" "),
    taxonomy: flags.taxonomy, scope: flags.scope,
    decided_by: flags.by, source: flags.source, rationale: flags.rationale,
    ratified: !!flags.ratified, force_new_subject: !!flags.force_new_subject },
    { principal: flags.by, principalScope: flags.principal_scope,
      instance: flags.instance }),
  supersede: (store, { flags, pos }) => supersedeDecision(store, pos[0], {
    statement: flags.statement || pos.slice(1).join(" "),
    taxonomy: flags.taxonomy, source: flags.source,
    rationale: flags.rationale, ratified: !!flags.ratified,
    link_confidence: flags.link_confidence ? Number(flags.link_confidence) : undefined },
    { principal: flags.by, principalScope: flags.principal_scope,
      instance: flags.instance }),
  query: (store, { flags, pos }) => queryDecisions(store, {
    text: flags.text || pos.join(" ") || null, taxonomy: flags.taxonomy,
    scope: flags.scope, task_type: flags.task_type, subject: flags.subject,
    history: !!flags.history, as_of: flags.as_of }),
  provenance: (store, { pos }) => provenance(store, pos[0]),
  candidates: (store) => ({ ok: true, cmd: "candidates",
    count: store.candidates.length, candidates: store.candidates }),
  promote: (store, { flags, pos }) => promoteCandidate(store, pos[0],
    { principal: flags.by, principalScope: flags.principal_scope,
      instance: flags.instance }),
  reject: (store, { flags, pos }) => {
    const i = store.candidates.findIndex((c) => c.candidate_id === pos[0]);
    if (i < 0) return { ok: false, error: `unknown candidate: ${pos[0]}` };
    const [gone] = store.candidates.splice(i, 1);
    const ex = recordExclusion(store, {
      key: candidateKey(gone.subject_key, gone.statement),
      action: "reject", by: flags.by, reason: flags.reason });
    return { ok: true, cmd: "reject", rejected: gone.candidate_id,
      subject_key: gone.subject_key, exclusion: ex.exclusion };
  },
  defer: (store, { flags, pos }) => {
    let key = pos[0];
    const cand = store.candidates.find((c) => c.candidate_id === pos[0]);
    if (cand) key = candidateKey(cand.subject_key, cand.statement);
    return recordExclusion(store, { key, action: "defer",
      by: flags.by, reason: flags.reason,
      days: flags.days ? Number(flags.days) : null });
  },
  review: (store, { flags }) => reviewDecisions(store, {
    cadence: flags.cadence || "daily",
    staleDays: flags.stale_days ? Number(flags.stale_days) : undefined,
    agentsPath: flags.agents, soulPath: flags.soul }),
  miss: (store, { flags, pos }) => logMiss(store, {
    decision_id: flags.decision || null,
    subject_key: flags.subject || pos[0] || null,
    class: flags.class, note: flags.note || null,
    surfaced: flags.surfaced === "yes" ? true
      : flags.surfaced === "no" ? false : null }),
  misses: (store) => ({ ok: true, cmd: "misses",
    counts: missCounts(store), misses: store.misses }),
  taxonomy: (store, { flags, pos }) => pos[0] === "add"
    ? addTaxonomyNode(store, pos[1], flags.class,
        flags.aliases ? flags.aliases.split(",") : [], { by: flags.by })
    : { ok: true, cmd: "taxonomy", version: store.taxonomy.version,
        nodes: store.taxonomy.nodes, additions: store.taxonomy.additions },
  backfill: (store, { flags }) => backfill(store, {
    agentsPath: flags.agents, soulPath: flags.soul }),
  mine: (store, { flags }) => mineDecisions(store, {
    ...(flags.kb_dir ? { kbDir: flags.kb_dir } : {}),
    ...(flags.memory ? { memoryPaths: flags.memory.split(",") } : {}) }),
  render: (store, _a, opts) => {
    const text = renderDecisions(store);
    if (!opts.dryRun) {
      const file = join(dirname(storePath(opts)), "rendered.md");
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
      return { ok: true, cmd: "render", file, bytes: Buffer.byteLength(text) };
    }
    return { ok: true, cmd: "render", text };
  },
  doctor: (store) => decisionsDoctor(store),
};

const READ_ONLY = new Set(["check", "query", "provenance", "candidates",
  "misses", "doctor", "review"]);

/** cli: casu decisions check|write|supersede|query|provenance|
 * candidates|promote|reject|defer|review|miss|misses|taxonomy|
 * backfill|render|doctor. review is read-only; reject/defer
 * record exclusions so items do not resurface. */
export function decisionsCli(args = [], opts = {}) {
  const [head, ...rest] = args;
  if (!head || !SUBCOMMANDS[head])
    return { ok: false, cmd: "usage",
      error: `usage: casu decisions ${Object.keys(SUBCOMMANDS).join("|")} ... (kb decisions)` };
  const { store } = loadStore(opts);
  const parsed = parseFlags(rest);
  if (head === "backfill" && parsed.flags.agents === undefined)
    delete parsed.flags.agents;
  if (head === "backfill" && parsed.flags.soul === undefined)
    delete parsed.flags.soul;
  const out = SUBCOMMANDS[head](store, parsed,
    { ...opts, dryRun: !!parsed.flags.dry_run });
  const mutates = !READ_ONLY.has(head) &&
    !(head === "taxonomy" && parsed.pos[0] !== "add") &&
    !(head === "render" && parsed.flags.dry_run);
  if (mutates && out.ok !== false) saveStore(store, opts);
  return { cmd: head, ...out };
}

export function formatDecisions(r) {
  if (r.ok === false) return `casu decisions: ${r.error}`;
  if (r.cmd === "query") {
    if (!r.found && r.mode === "resolved")
      return `casu decisions query (layer 0): ${r.answer}`;
    const lines = [`casu decisions query (${r.mode}, layer 0): ${r.results.length} result(s)`];
    for (const d of r.results) {
      lines.push(`- [${d.taxonomy}] ${d.subject_key} v${d.version} (${d.scope}, by ${d.decided_by}, ${d.decided_at}): ${d.statement}`);
      if (d.superseded_count)
        lines.push(`  superseded x${d.superseded_count} collapsed — drill-down: ${d.provenance_pointer}`);
      if (d.conflict) lines.push(`  ▲ ${d.conflict}`);
      if (d.uncertain) lines.push("  ▲ low-confidence supersession link: chain shown, labeled uncertain");
      for (const a of d.chain || [])
        lines.push(`  was v${a.version} (${a.valid_from}..${a.valid_to}): ${a.statement}`);
    }
    if (r.unmined_surfaces?.length)
      lines.push(`  unmined surfaces (unknown, not empty): ${r.unmined_surfaces.join(", ")}`);
    return lines.join("\n");
  }
  if (r.cmd === "check")
    return [`casu decisions check ${r.subject_key}: exists=${r.exists} taxonomy=${r.taxonomy || "unknown"}`,
      ...r.near.map((m) => `  near: ${m.subject_key} (${m.score.toFixed(2)}) — ambiguous, write would queue candidate`),
      r.unmined_surfaces.length ? `  unmined: ${r.unmined_surfaces.join(", ")}` : ""]
      .filter(Boolean).join("\n");
  if (r.cmd === "write" || r.cmd === "supersede" || r.cmd === "promote")
    return r.outcome === "candidate"
      ? `candidate queued ${r.candidate.candidate_id}: ${r.reason}`
      : `${r.outcome}: ${r.decision.id} v${r.decision.version} ${r.decision.subject_key}`;
  if (r.cmd === "provenance")
    return [`casu decisions provenance ${r.subject_key}: ${r.versions} version(s)`,
      ...r.chain.map((a) => `  v${a.version} ${a.valid_from}..${a.valid_to} by ${a.decided_by}: ${a.statement}`),
      r.current ? `  v${r.current.version} current since ${r.current.decided_at} by ${r.current.decided_by}: ${r.current.statement}` : ""]
      .filter(Boolean).join("\n");
  if (r.cmd === "candidates")
    return [`casu decisions candidates: ${r.count}`,
      ...r.candidates.map((c) => `  ${c.candidate_id} ${c.subject_key}: ${c.reason}`)].join("\n");
  if (r.cmd === "backfill")
    return [`casu decisions backfill: current=${r.current_total} candidates=${r.candidates_total}`,
      ...Object.entries(r.report).map(([s, v]) =>
        `  ${s}: +${v.added} skipped=${v.skipped} candidates=${v.candidates}${v.missing ? ` missing=${v.missing}` : ""}`),
      `  unmined: ${r.unmined_surfaces.join(", ") || "none"}`].join("\n");
  if (r.cmd === "mine")
    return [`casu decisions mine: current=${r.current_total} candidates=${r.candidates_total}`,
      ...Object.entries(r.report).map(([s, v]) =>
        `  ${s}: files=${v.files} scanned=${v.scanned} queued=${v.queued} deduped=${v.deduped} ambiguous=${v.ambiguous} excluded_private=${JSON.stringify(v.excluded_private)}`),
      `  unmined: ${r.unmined_surfaces.join(", ") || "none"}`].join("\n");
  if (r.cmd === "doctor")
    return [`casu decisions doctor: ${r.current} current, ${r.archived} archived, ${r.candidates} candidates, misses=${r.misses.total} ${JSON.stringify(r.misses)}`,
      `  taxonomy v${r.taxonomy_version}; unmined: ${r.unmined_surfaces.join(", ") || "none"}`,
      ...r.flags.map((f) => `  ▲ ${f.kind}: ${f.detail}`),
      r.flags.length ? "" : "  ● store clean"].filter(Boolean).join("\n");
  if (r.cmd === "review") {
    const lines = [`casu decisions review (${r.cadence}): ${r.item_count} item(s)` +
      (r.suppressed_excluded ? `, ${r.suppressed_excluded} excluded suppressed` : "")];
    if (r.zero) lines.push(`  ● ${r.zero}`);
    const byKind = new Map();
    for (const i of r.items) byKind.set(i.kind, [...(byKind.get(i.kind) || []), i]);
    for (const [kind, rows] of byKind) {
      lines.push(`  ${kind} (${rows.length}):`);
      for (const i of rows)
        lines.push(`    ▲ ${i.subject_key || ""} ${i.detail} [key ${i.key}]`);
    }
    lines.push(`  misses: ${JSON.stringify(r.sections.misses)}`);
    if (r.sections.coverage)
      lines.push(`  coverage: unmined=${r.sections.coverage.unmined_surfaces.join(",") || "none"} current=${r.sections.coverage.current}`);
    if (r.sections.miss_trend)
      lines.push(`  miss trend: last30=${r.sections.miss_trend.last_30d.total} prior30=${r.sections.miss_trend.prior_30d.total}`);
    lines.push("  adjudicate: promote|reject|defer <key> / supersede — review itself changes nothing");
    return lines.join("\n");
  }
  if (r.cmd === "defer")
    return `deferred until ${r.exclusion.until}: ${r.exclusion.key}`;
  if (r.cmd === "reject")
    return `rejected ${r.rejected} ${r.subject_key}; exclusion recorded, will not resurface`;
  if (r.cmd === "miss")
    return `miss logged: ${r.record.class} ${r.record.subject_key || r.record.decision_id || ""} counts=${JSON.stringify(r.counts)}`;
  if (r.cmd === "render") return r.text || `rendered ${r.bytes}b -> ${r.file}`;
  return JSON.stringify(r, null, 2);
}
