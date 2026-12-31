/**
 * rag: casu rag v1 (oz go 2026-12-20, docs/rag-living-wiki-spec.md).
 * two corpora one engine: casu corpus mechanical from committed files
 * (kb/docs/index.md/workpaths/registry projects, public by default) +
 * living wiki corpus (wiki/nodes/*.md yaml frontmatter + raw/, private
 * by default). core schema normalize, chunking (summary + heading
 * sections), BM25 + graph neighbors always, api embeddings additive
 * (gemini gemini-embedding-001 via scripts/embed-gemini.py surrogate or
 * GEMINI_API_KEY/CASU_EMBED_API_KEY direct). disposable json index,
 * incremental by content hash, staleness vs HEAD warned in results.
 * verbs: index|search|related|node|bootstrap|scan|propose|exclude|exclusions|doctor.
 * scan/propose evidence pack live in src/rag-scan.js (spec
 * specs/rag-scan-propose.md); propose --cadence is the legacy
 * heading scan, kept until its jobs are rewired.
 * scope: default private (local cli/agent use); --scope public returns
 * zero private/internal nodes, no titles/counts of them.
 * provenance twins (oz 2026-12-20): rationale ranks, provenance labels.
 * every node with recorded provenance carries a twin in the provenance
 * namespace (casu:kb/x -> casu:provenance/kb/x, wiki:topic/x ->
 * wiki:provenance/topic/x): explicit twin documents (kb/provenance/,
 * wiki/provenance/) indexed as file truth, index-derived twins
 * synthesized from the node provenance stub where no document exists
 * yet. twins inherit visibility (never more visible than the parent),
 * are excluded from default search + embeddings (provenance is a
 * separate visit, not rationale), and surface via label/filter/flag:
 * provenance_label on every result, --provenance filter,
 * --include-twins/--twins-only, unratified-inferred flag. provenance
 * origin is NOT a ranking multiplier; status weight stays.
 */
import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync, appendFileSync, statSync } from "node:fs";
import { join, dirname, resolve, relative, basename } from "node:path";
import { homedir } from "node:os";
import { execFileSync, spawnSync, spawn } from "node:child_process";
import { sshArgs, resolveHost } from "./ssh.js";
import { createHash } from "node:crypto";
import { envOf, hostOf, projectEnvironments } from "./registry.js";

export const EMBED_MODEL = "gemini-embedding-001";
/** vector-space version: model + task pairing + dims. reuse across versions is mixing spaces. */
export const EMBED_SPACE = "gemini-embedding-001/retrieval-task/256";
export const STATUS_WEIGHT = { current: 1, ephemeral: 0.7, draft: 0.6, superseded: 0.35, archived: 0.3, excluded: 0.2 };
/** source-tier weight (spec memory-retrieval-ranking slice 1): canonical
 * sources outrank restatements. registry project (state) > spec body
 * (design) > kb topic (process) > workpath > doc/topic/note > index >
 * raw source. explicit fields.source_tier (number) overrides. */
export const SOURCE_TIER = { project: 1.15, spec: 1.12, "kb-topic": 1.1, workpath: 1.05,
  doc: 1, topic: 1, decision: 1, note: 0.95, index: 0.85, "raw-source": 0.7, provenance: 0.6 };
export function sourceTier(node) {
  const t = Number(node?.fields?.source_tier);
  return Number.isFinite(t) && t > 0 ? t : (SOURCE_TIER[node?.kind] ?? 1);
}
/** valid-until instant for a node, or null. date-only = through that day utc. */
export function validUntil(node) {
  const v = node?.fields?.valid_until || node?.fields?.["valid-until"] || node?.fields?.expires;
  if (!v) return null;
  const t = /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? Date.parse(`${v}T23:59:59.999Z`) : Date.parse(v);
  return Number.isNaN(t) ? null : t;
}
export const isExpired = (node, now = new Date()) => {
  const t = validUntil(node); return t !== null && now > t;
};
/** recency tiebreak only: at most +5%, decaying over ~180d, so a fresh
 * restatement never outranks the canonical record it restates (tier
 * gaps are larger). unknown date = neutral. */
export function recencyFactor(node, now = new Date()) {
  const t = Date.parse(node?.updated || node?.created || "");
  if (Number.isNaN(t)) return 1;
  const ageDays = Math.max(0, (now - t) / 86400000);
  return 1 + 0.05 * Math.exp(-ageDays / 180);
}
/** truth-status first: relevance x status x tier x recency, and
 * superseded/expired demoted below ANY active match (sort class),
 * labeled with replacement / valid-until in the row. */
export function rankScore(node, relevance, now = new Date()) {
  return relevance * (STATUS_WEIGHT[node.status] ?? 0.5) * sourceTier(node) * recencyFactor(node, now);
}
export const demoted = (row) => row.status === "superseded" || row.expired ? 1 : 0;
export const rankCompare = (a, b) => demoted(a) - demoted(b) || b.score - a.score || a.id.localeCompare(b.id);
/** provenance origins seen in corpus (synthesis = agent-synthesized from recorded material). label/filter vocabulary, never a ranking weight. */
export const PROVENANCE_ORIGINS = ["oz", "tacitus", "joint", "external", "legacy", "synthesis"];
export const VIS_RANK = { public: 0, internal: 1, private: 2 };
const LEGACY_STATUS = { verified: "current", settled: "current", active: "current", recorded: "current",
  proposed: "ephemeral", unresolved: "ephemeral", current: "current", ephemeral: "ephemeral",
  superseded: "superseded", draft: "draft", archived: "archived", excluded: "excluded" };

/** slugify a token for ids/aliases. */
export function slug(s) {
  return String(s || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "untitled";
}
/** sha256 hex of a string. */
export function hashText(s) { return createHash("sha256").update(String(s)).digest("hex"); }
/** expand leading ~/ . */
export function expandHome(p) { return p?.startsWith("~/") ? join(homedir(), p.slice(2)) : p; }

/** map legacy wiki status to core status. */
export function mapStatus(s, fallback = "current") { return LEGACY_STATUS[String(s || "").toLowerCase()] || fallback; }

/** normalize a legacy wiki id (topic:provenance) to namespaced slug (wiki:topic/provenance). */
export function normalizeWikiId(id) {
  const s = String(id || "").trim();
  if (s.startsWith("wiki:")) return s;
  const m = /^([a-z][\w-]*):(.+)$/.exec(s);
  if (m) return `wiki:${slug(m[1])}/${slug(m[2])}`;
  return `wiki:${slug(s)}`;
}

/** yaml-subset frontmatter parser: scalars, inline [lists]/{maps}, block lists/maps nested by indent (seed schema). */
export function parseFrontmatter(text) {
  if (!text.startsWith("---\n") && !text.startsWith("---\r\n")) return { data: {}, body: text };
  const end = text.indexOf("\n---", 3);
  if (end < 0) return { data: {}, body: text };
  const raw = text.slice(text.indexOf("\n") + 1, end);
  const body = text.slice(end + 4).replace(/^\r?\n/, "");
  const scalar = (v) => {
    v = String(v).trim();
    if (v.startsWith("[") && v.endsWith("]"))
      return v.slice(1, -1).split(",").map((x) => scalar(x)).filter((x) => x !== "");
    if (v.startsWith("{") && v.endsWith("}")) {
      const o = {};
      for (const part of v.slice(1, -1).split(/,(?![^[]*\])/)) {
        const c = part.indexOf(":"); if (c > 0) o[part.slice(0, c).trim()] = scalar(part.slice(c + 1));
      }
      return o;
    }
    if (/^(true|false)$/.test(v)) return v === "true";
    if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
    return v.replace(/^["']|["']$/g, "");
  };
  const lines = raw.split("\n").filter((l) => l.trim() && !l.trim().startsWith("#"))
    .map((l) => ({ indent: l.length - l.trimStart().length, text: l.trim() }));
  let i = 0;
  const continuation = (indent) => { // folded plain-scalar lines deeper than the key
    const parts = [];
    while (i < lines.length && lines[i].indent > indent && !lines[i].text.startsWith("- ")) {
      parts.push(lines[i].text); i++;
    }
    return parts.length ? " " + parts.join(" ") : "";
  };
  const parseBlock = (indent) => {
    if (i >= lines.length) return null;
    if (lines[i].text.startsWith("- ") || lines[i].text === "-") {
      const items = [];
      while (i < lines.length && lines[i].indent === indent && lines[i].text.startsWith("-")) {
        const first = lines[i].text.replace(/^-\s*/, ""); i++;
        if (/^[\w-]+:(\s|$)/.test(first) && !first.startsWith("{")) {
          const o = {}; const c = first.indexOf(":");
          const k = first.slice(0, c).trim(), v = first.slice(c + 1).trim();
          o[k] = v ? scalar(v + continuation(indent + 2)) : (i < lines.length && lines[i].indent > indent ? parseBlock(lines[i].indent) : null);
          while (i < lines.length && lines[i].indent > indent && /^[\w-]+:(\s|$)/.test(lines[i].text)) {
            const mm = /^([\w-]+):\s*(.*)$/.exec(lines[i].text); i++;
            o[mm[1]] = mm[2].trim() ? scalar(mm[2] + continuation(lines[i - 1].indent))
              : (i < lines.length && lines[i].indent > indent + 2 ? parseBlock(lines[i].indent)
                : i < lines.length && lines[i].text.startsWith("-") ? parseBlock(lines[i].indent) : null);
          }
          items.push(o);
        } else items.push(scalar(first));
      }
      return items;
    }
    const o = {};
    while (i < lines.length && lines[i].indent === indent && /^[\w-]+:(\s|$)/.test(lines[i].text)) {
      const mm = /^([\w-]+):\s*(.*)$/.exec(lines[i].text); i++;
      if (mm[2].trim()) o[mm[1]] = scalar(mm[2] + continuation(indent));
      else if (i < lines.length && lines[i].indent > indent) o[mm[1]] = parseBlock(lines[i].indent);
      else if (i < lines.length && lines[i].indent === indent && lines[i].text.startsWith("-"))
        o[mm[1]] = parseBlock(indent);
      else o[mm[1]] = null;
    }
    return o;
  };
  const data = parseBlock(0) || {};
  return { data: Array.isArray(data) ? {} : data, body };
}

/**
 * normalize any raw node into the core schema. pure, exported for tests.
 * raw: {id, corpus, kind/type, title, summary, visibility, status,
 * provenance, topics, relations, aliases, created, updated, fields,
 * body, source_path, source_commit, legacy_id}
 */
export function normalizeNode(raw) {
  const corpus = raw.corpus === "wiki" || raw.corpus === "living-wiki" ? "living-wiki"
    : raw.corpus === "docs" ? "docs" : "casu";
  const legacyId = raw.legacy_id || (raw.id && /^[a-z][\w-]*:/.test(raw.id) && !raw.id.startsWith("wiki:") && !raw.id.startsWith("casu:") ? raw.id : null);
  let id = String(raw.id || "");
  if (corpus === "living-wiki") id = normalizeWikiId(id);
  else if (corpus === "docs") { if (!id.startsWith("docs:")) id = `docs:${id.replace(/^\/+/, "")}`; }
  else if (!id.startsWith("casu:")) id = `casu:${id.replace(/^\/+/, "")}`;
  const prov = raw.provenance && typeof raw.provenance === "object" ? raw.provenance : {};
  const aliases = [...new Set([...(raw.aliases || []).map(String), ...(legacyId ? [legacyId] : [])])];
  const relations = (raw.relations || []).map((r) => ({
    verb: slug(r.verb || r.type || "related"),
    to: corpus === "living-wiki" && !String(r.to).startsWith("casu:") ? normalizeWikiId(r.to) : String(r.to),
    ...(r.note ? { note: String(r.note) } : {}),
  })).filter((r) => r.to && r.to !== id);
  const topics = [...new Set((raw.topics || []).map((t) =>
    corpus === "living-wiki" && !String(t).startsWith("casu:") ? normalizeWikiId(t) : String(t)))];
  const node = {
    id, corpus,
    kind: slug(raw.kind || raw.type || "note"),
    title: String(raw.title || id),
    summary: String(raw.summary || "").replace(/\s+/g, " ").trim(),
    visibility: ["public", "internal", "private"].includes(raw.visibility) ? raw.visibility
      : corpus === "living-wiki" ? "private" : "public",
    status: mapStatus(raw.status, raw.status_fallback || "current"),
    provenance: {
      origin: PROVENANCE_ORIGINS.includes(prov.origin) ? prov.origin : "legacy",
      source: prov.source || raw.source_path || null,
      genesis: prov.genesis || null,
      ...(prov.date ? { date: String(prov.date) } : {}),
      ...(prov.ratified !== undefined ? { ratified: prov.ratified === true } : {}),
      ...(prov.ratification ? { ratification: String(prov.ratification) } : {}),
    },
    topics, relations, aliases,
    created: raw.created ? String(raw.created) : prov.date ? String(prov.date) : null,
    updated: raw.updated ? String(raw.updated) : raw.last_verified ? String(raw.last_verified) : prov.date ? String(prov.date) : null,
    fields: { ...(raw.fields || {}), ...(legacyId ? { legacy_id: legacyId } : {}),
      ...(raw.valid_until ? { valid_until: String(raw.valid_until) } : {}),
      ...(raw.source_tier !== undefined ? { source_tier: raw.source_tier } : {}) },
    body: String(raw.body || "").trim(),
    source_path: raw.source_path || null,
    source_commit: raw.source_commit || null,
  };
  node.content_hash = hashText(JSON.stringify({ ...node, source_commit: null }));
  return node;
}

/** true when node is a provenance twin (explicit document or index-derived). */
export function isProvenanceTwin(node) {
  return node?.kind === "provenance" || Boolean(node?.fields?.twin_of);
}

/** twin id for a node id: casu:kb/x -> casu:provenance/kb/x, wiki:topic/x -> wiki:provenance/topic/x. */
export function twinIdFor(id) {
  const m = /^([a-z][\w-]*):(.+)$/.exec(String(id || ""));
  if (!m || m[2].startsWith("provenance/")) return null;
  return `${m[1]}:provenance/${m[2]}`;
}

/**
 * recorded provenance worth a twin. raw-source slots carry none (oz
 * 2026-12-20: absence of a twin is itself the statement); a bare
 * defaulted legacy origin with no source/genesis/date records nothing.
 */
export function hasRecordedProvenance(node) {
  if (!node || isProvenanceTwin(node)) return false;
  if (node.kind === "raw-source" || node.fields?.raw) return false;
  const p = node.provenance || {};
  return Boolean(p.source || p.genesis || p.date || (p.origin && p.origin !== "legacy"));
}

/**
 * unratified inferred flag (label/flag only, never ranking): explicit
 * markers (fields/provenance ratified:false, unratified*, ratification
 * text), tacitus-inferred material still ephemeral/draft (promotion to
 * current is the reviewed/ratified act), or an explicit twin verdict
 * line awaiting ratification (propagated at index time into
 * fields.unratified_inferred).
 */
export function isUnratifiedInferred(node) {
  if (!node) return false;
  const f = node.fields || {}, p = node.provenance || {};
  if (f.ratified === true || p.ratified === true) return false;
  if (f.unratified_inferred === true || f.unratified === true || p.ratified === false) return true;
  if (/unratified|awaiting (oz )?ratification/i.test(String(f.ratification || p.ratification || ""))) return true;
  const inferred = p.origin === "tacitus" || ["inferred", "proposal"].includes(p.genesis) || f.inferred === true;
  return inferred && ["ephemeral", "draft"].includes(node.status);
}

/** provenance a row labels/filters by: a twin carries its parent's provenance. */
export function carriedProvenance(node) {
  return node?.fields?.carries_provenance || node?.provenance || {};
}

/** result label: origin (+ genesis when distinct) (+ unratified-inferred flag). */
export function provenanceLabel(node) {
  const p = carriedProvenance(node);
  const parts = [p.origin || "legacy"];
  if (p.genesis && p.genesis !== p.origin) parts.push(p.genesis);
  if (isUnratifiedInferred(node)) parts.push("unratified-inferred");
  return parts.join(" · ");
}

export const PROVENANCE_FILTERS = [...PROVENANCE_ORIGINS, "unratified-inferred", "inferred",
  "explicit-twin", "derived-twin"];
/** provenance filter match: comma list is OR. tokens validated by caller/cli. */
export function provenanceMatches(node, filter) {
  if (!filter) return true;
  const p = carriedProvenance(node);
  return String(filter).split(",").map((s) => s.trim()).filter(Boolean).some((tok) => {
    if (tok === "unratified-inferred") return isUnratifiedInferred(node);
    if (tok === "inferred") return isUnratifiedInferred(node) || p.origin === "tacitus" ||
      ["inferred", "proposal", "synthesis"].includes(p.genesis) || p.origin === "synthesis";
    if (tok === "explicit-twin") return isProvenanceTwin(node) && !node.fields?.synthesized_twin;
    if (tok === "derived-twin") return Boolean(node.fields?.synthesized_twin);
    return p.origin === tok;
  });
}

function rehash(node) {
  node.content_hash = hashText(JSON.stringify({ ...node, source_commit: null, content_hash: null }));
}

/**
 * attach provenance twins to a collected node list (index build step).
 * explicit twin documents win; missing twins are index-derived from
 * the node provenance stub + claims/evidence pointers, labeled
 * synthesized_twin (derived, disposable, no invented evidence).
 * twins inherit visibility as a ceiling: never more visible than the
 * parent, whatever the twin document declares. explicit twin verdict
 * lines awaiting ratification propagate the flag to the parent.
 * returns {nodes, explicit, synthesized, collisions}.
 */
export function attachProvenanceTwins(input) {
  const nodes = [...input];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const twinByParent = new Map();
  let explicit = 0, synthesized = 0, collisions = 0;
  for (const twin of nodes.filter(isProvenanceTwin)) {
    const parentId = twin.fields.twin_of ||
      nodes.find((n) => n.fields?.provenance_twin === twin.id)?.id ||
      twin.relations.find((r) => r.verb === "about")?.to;
    const parent = parentId ? byId.get(parentId) : null;
    twin.fields = { ...twin.fields, explicit_twin: true,
      ...(parent ? { twin_of: parent.id, carries_provenance: parent.provenance } : {}) };
    if (parent) {
      twinByParent.set(parent.id, twin);
      // inherit visibility: ceiling is the parent's, more-private twin stays more private
      if (VIS_RANK[twin.visibility] < VIS_RANK[parent.visibility]) twin.visibility = parent.visibility;
      if (!twin.relations.some((r) => r.verb === "about" && r.to === parent.id))
        twin.relations = [...twin.relations, { verb: "about", to: parent.id }];
      parent.fields = { ...parent.fields, provenance_twin: twin.id };
      const verdictAwaiting = twin.body.split("\n").some((l) =>
        /verdict:/i.test(l) && /awaiting (oz )?ratification|unratified/i.test(l) && !/ratified by oz/i.test(l));
      if (verdictAwaiting && parent.fields.ratified !== true) {
        parent.fields.unratified_inferred = true;
        parent.fields.unratified_source = twin.id;
        twin.fields.unratified_inferred = true;
      }
      rehash(parent);
    }
    rehash(twin);
    explicit++;
  }
  for (const parent of [...nodes]) {
    if (!hasRecordedProvenance(parent) || twinByParent.has(parent.id)) continue;
    const id = twinIdFor(parent.id);
    if (!id) continue;
    if (byId.has(id)) { collisions++; continue; }
    const p = parent.provenance;
    const claims = Array.isArray(parent.fields.claims) ? parent.fields.claims : [];
    const evidence = parent.relations.filter((r) =>
      ["derived-from", "evidence", "evidence-for", "about", "composed-of", "mirrors"].includes(r.verb));
    const body = [
      `provenance twin for ${parent.id} (index-derived from the node provenance stub; no explicit twin document yet — derived at index time, disposable, evidence not invented).`,
      "",
      `- origin: ${p.origin}`,
      ...(p.genesis ? [`- genesis: ${p.genesis}`] : []),
      ...(p.source ? [`- source: ${p.source}`] : []),
      ...(p.date ? [`- date: ${p.date}`] : []),
      `- node status: ${parent.status}; visibility: ${parent.visibility} (inherited)`,
      ...(isUnratifiedInferred(parent) ? ["- flag: unratified-inferred — tacitus-inferred material awaiting oz ratification"] : []),
      ...(claims.length ? ["", "## claims", ...claims.map((c) => `- ${c.id || "claim"}: ${c.text || ""}`)] : []),
      ...(evidence.length ? ["", "## evidence pointers", ...evidence.map((r) => `- ${r.verb} ${r.to}`)] : []),
    ].join("\n");
    const twin = normalizeNode({
      id, corpus: parent.corpus, kind: "provenance",
      title: `provenance: ${parent.title}`,
      summary: `origin, genesis, and evidence pointers for ${parent.id} (${provenanceLabel(parent)}).`,
      visibility: parent.visibility, status: "current",
      provenance: { ...p },
      relations: [{ verb: "about", to: parent.id }],
      created: parent.created, updated: parent.updated,
      body, source_path: parent.source_path, source_commit: parent.source_commit,
      fields: { twin_of: parent.id, synthesized_twin: true,
        twin_source: "index-derived-from-node-provenance-stub",
        carries_provenance: p, twin_of_status: parent.status,
        ...(parent.fields.uncommitted ? { uncommitted: true } : {}),
        ...(claims.length ? { claims } : {}),
        ...(isUnratifiedInferred(parent) ? { unratified_inferred: true } : {}) },
    });
    nodes.push(twin); byId.set(twin.id, twin); twinByParent.set(parent.id, twin);
    parent.fields = { ...parent.fields, provenance_twin: twin.id };
    rehash(parent);
    synthesized++;
  }
  return { nodes, explicit, synthesized, collisions, twinByParent };
}

/** chunk a node: summary chunk + heading sections (fixed-window fallback for long raw). */
export function chunkNode(node) {
  const chunks = [{ node_id: node.id, kind: "summary", heading: node.title,
    text: `${node.title}\n${node.summary}\n${node.aliases.join(" ")} ${node.topics.join(" ")}`.trim() }];
  const sections = [];
  let cur = { heading: node.title, lines: [] };
  for (const line of node.body.split("\n")) {
    const h = /^#{1,4}\s+(.*)$/.exec(line);
    if (h && cur.lines.join("").trim()) { sections.push(cur); cur = { heading: h[1].trim(), lines: [] }; }
    else if (h) cur.heading = h[1].trim();
    else cur.lines.push(line);
  }
  if (cur.lines.join("").trim()) sections.push(cur);
  for (const s of sections) {
    const text = s.lines.join("\n").trim();
    if (text.length <= 2400) chunks.push({ node_id: node.id, kind: "section", heading: s.heading, text: `${s.heading}\n${text}` });
    else for (let i = 0; i < text.length; i += 2000)
      chunks.push({ node_id: node.id, kind: "section", heading: s.heading, text: `${s.heading}\n${text.slice(i, i + 2000)}` });
  }
  return chunks.map((c) => ({ ...c, hash: hashText(c.text) }));
}

/** tokenize for BM25: lowercase alnum tokens, ids kept whole too. */
export function tokenize(s) {
  const lower = String(s || "").toLowerCase();
  const toks = lower.match(/[a-z0-9][a-z0-9_-]*/g) || [];
  const ids = lower.match(/[a-z]+:[a-z0-9/_-]+/g) || [];
  return [...toks, ...ids];
}

/** BM25 score chunks against query. returns Map chunkIndex -> {score, terms}. */
export function bm25(chunks, query) {
  const q = [...new Set(tokenize(query))];
  const docs = chunks.map((c) => tokenize(`${c.heading} ${c.text}`));
  const N = docs.length || 1;
  const avg = docs.reduce((a, d) => a + d.length, 0) / N || 1;
  const df = new Map();
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) || 0) + 1);
  const out = new Map();
  docs.forEach((d, idx) => {
    const tf = new Map();
    for (const t of d) tf.set(t, (tf.get(t) || 0) + 1);
    let score = 0; const terms = [];
    for (const t of q) {
      const f = tf.get(t) || 0; if (!f) continue;
      const idf = Math.log(1 + (N - (df.get(t) || 0) + 0.5) / ((df.get(t) || 0) + 0.5));
      score += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * d.length / avg));
      terms.push(t);
    }
    if (score > 0) out.set(idx, { score, terms });
  });
  return out;
}

/** cosine similarity, 0 on shape mismatch. */
export function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** git HEAD + dirty path set for a repo dir; nulls when not a repo. */
export function gitHead(dir) {
  if (!dir || !existsSync(dir)) return { head: null, dirty: new Set() };
  let probe = dir, isRepo = false;
  for (let i = 0; i < 6; i++) { if (existsSync(join(probe, ".git"))) { isRepo = true; break; } const up = dirname(probe); if (up === probe) break; probe = up; }
  if (!isRepo) return { head: null, dirty: new Set() };
  const git = (args) => { try { return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };
  const head = git(["rev-parse", "HEAD"]);
  const dirty = new Set();
  const st = git(["status", "--porcelain"]);
  if (st) for (const line of st.split("\n")) if (line.length > 3) dirty.add(line.slice(3).trim().replace(/^"|"$/g, ""));
  return { head: head || null, dirty };
}

function firstPara(body) {
  for (const block of body.split(/\n\s*\n/)) {
    const t = block.replace(/^#.*$/gm, "").replace(/\s+/g, " ").trim();
    if (t && !t.startsWith("provenance:")) return t.slice(0, 320);
  }
  return "";
}
function titleOf(body, fallback) {
  const m = /^#\s+(.*)$/m.exec(body);
  return m ? m[1].trim() : fallback;
}
function readMd(dir, file) { try { return readFileSync(join(dir, file), "utf8"); } catch { return null; } }
function listMd(dir) { try { return readdirSync(dir).filter((f) => f.endsWith(".md")).sort(); } catch { return []; } }

/**
 * collect casu corpus nodes mechanically from committed files:
 * kb/*.md, docs/*.md, index.md files, workpaths (opts.workpaths),
 * registry projects (opts.registryPath / CASU_REGISTRY).
 */
export function collectCasu(opts = {}) {
  const root = resolve(expandHome(opts.casuRoot || process.env.CASU_ROOT || join(dirname(new URL(import.meta.url).pathname), "..")));
  const { head, dirty } = gitHead(root);
  const nodes = [];
  const mk = (rel, id, kind, text, extra = {}) => {
    const { data, body } = parseFrontmatter(text);
    nodes.push(normalizeNode({
      // frontmatter id/provenance stub wins when declared (node/twin shape);
      // mechanical provenance only for files without a stub.
      id: data.id?.startsWith("casu:") ? data.id : id, corpus: "casu", kind,
      title: data.title || titleOf(body, id),
      summary: data.summary || firstPara(body),
      visibility: data.visibility, status: data.status || "current",
      provenance: data.provenance
        ? { ...data.provenance, source: data.provenance.source || rel }
        : { origin: /^provenance:\s*oz\b/m.test(body) ? "oz" : "joint",
            source: rel, genesis: "committed-file" },
      topics: data.topics || [], relations: data.relations || [], aliases: data.aliases || [],
      created: data.created, updated: data.updated,
      valid_until: data.valid_until || data["valid-until"] || data.expires,
      source_tier: data.source_tier,
      body, source_path: rel, source_commit: head,
      fields: { uncommitted: dirty.has(rel), ...(data.fields || {}), ...extra },
    }));
  };
  const kbFiles = listMd(join(root, "kb"));
  const kbNames = kbFiles.filter((f) => f !== "index.md").map((f) => f.replace(/\.md$/, ""));
  for (const f of kbFiles) {
    const text = readMd(join(root, "kb"), f); if (text === null) continue;
    const name = f.replace(/\.md$/, "");
    const rels = kbNames.filter((n) => n !== name && new RegExp(`\\bkb[/ ]${n}\\b|\\bexplain ${n}\\b`).test(text))
      .map((n) => ({ verb: "related", to: `casu:kb/${n}` }));
    const nodeBefore = nodes.length;
    mk(`kb/${f}`, f === "index.md" ? "casu:index/kb" : `casu:kb/${name}`,
      f === "index.md" ? "index" : "kb-topic", text);
    if (nodes.length > nodeBefore) {
      const n = nodes.at(-1);
      const seen = new Set(n.relations.map((r) => `${r.verb} ${r.to}`));
      n.relations = [...n.relations, ...rels.filter((r) => !seen.has(`${r.verb} ${r.to}`))];
      rehash(n);
    }
  }
  // explicit provenance twin documents (kb/provenance/<slug>.md)
  for (const f of listMd(join(root, "kb", "provenance"))) {
    const text = readMd(join(root, "kb", "provenance"), f); if (text === null) continue;
    const name = f.replace(/\.md$/, "");
    mk(`kb/provenance/${f}`, f === "index.md" ? "casu:index/kb-provenance" : `casu:provenance/kb/${name}`,
      f === "index.md" ? "index" : "provenance", text);
  }
  for (const f of listMd(join(root, "docs"))) {
    const text = readMd(join(root, "docs"), f); if (text === null) continue;
    const name = f.replace(/\.md$/, "");
    mk(`docs/${f}`, name === "index" ? "casu:index/docs" : `casu:docs/${name}`,
      name === "index" ? "index" : /spec/.test(name) ? "spec" : "doc", text);
  }
  for (const dir of ["", "src", "tests", "scripts", "server", "audit", "assets", "examples"]) {
    const rel = dir ? `${dir}/index.md` : "index.md";
    if (dir === "" || dir === "src" || true) {
      const text = readMd(root, rel); if (text === null) continue;
      if (nodes.some((n) => n.source_path === rel)) continue;
      mk(rel, `casu:index/${dir || "root"}`, "index", text);
    }
  }
  for (const [name, wp] of Object.entries(opts.workpaths || {})) {
    nodes.push(normalizeNode({
      id: `casu:workpath/${slug(name)}`, corpus: "casu", kind: "workpath", title: `workpath ${name}`,
      summary: wp.purpose || "", visibility: "public", status: "current",
      provenance: { origin: "joint", source: "src/casu.js WORKPATHS", genesis: "committed-file" },
      body: [wp.purpose, ...(wp.steps || []).map((s, i) => `${i + 1}. ${s}`),
        `route: ${wp.route || ""}`, `verification: ${wp.verification || ""}`,
        `rollback: ${wp.rollback || ""}`].join("\n"),
      source_path: "src/casu.js", source_commit: head, fields: { workpath: wp },
    }));
  }
  const registryPath = expandHome(opts.registryPath || process.env.CASU_REGISTRY ||
    join(homedir(), "workspace/deploy-budget/registry.json"));
  let registryProjects = 0;
  if (opts.registry !== false && existsSync(registryPath)) {
    try {
      const reg = JSON.parse(readFileSync(registryPath, "utf8"));
      for (const [name, p] of Object.entries(reg.projects || {})) {
        registryProjects++;
        nodes.push(normalizeNode({
          id: `casu:project/${slug(name)}`, corpus: "casu", kind: "project", title: name,
          summary: [hostOf(name, p, "prod"), hostOf(name, p, "preview"), p.notes].filter(Boolean).join(" · ").slice(0, 320),
          visibility: "public", status: "current",
          provenance: { origin: "joint", source: registryPath, genesis: "registry" },
          body: [`project ${name}`, `canonical: ${hostOf(name, p, "prod") || "none"}`,
            `preview: ${hostOf(name, p, "preview") || "none"}`, `source_dir: ${p.source_dir || "unknown"}`,
            `components: ${(p.components || []).map((c) => c.name).join(", ")}`,
            `addresses: ${projectEnvironments(name, p).map((e) => e.id).join(", ")}`,
            p.notes || ""].join("\n"),
          source_path: registryPath, source_commit: head,
          fields: { canonical_host: hostOf(name, p, "prod"),
            preview_host: hostOf(name, p, "preview"),
            source_dir: p.source_dir || null,
            preview_mode: envOf(name, p, "preview")?.mode || null,
            components: (p.components || []).map((c) => c.name) },
        }));
      }
    } catch { /* registry unreadable: corpus still builds, doctor/bootstrap note counts */ }
  }
  return { nodes, root, head, registryProjects };
}

/**
 * collect living wiki corpus: <wikiDir>/wiki/nodes/*.md (yaml
 * frontmatter) + raw/ (wikiDir/raw or wikiDir/wiki/raw) if present.
 * wikiDir override: opts.wikiDir / CASU_WIKI_DIR.
 */
export function collectWiki(opts = {}) {
  const wikiDir = resolve(expandHome(opts.wikiDir || process.env.CASU_WIKI_DIR ||
    join(homedir(), "workspace/living-wiki")));
  const { head, dirty } = gitHead(wikiDir);
  const nodes = [];
  const nodesDir = join(wikiDir, "wiki", "nodes");
  // nodes + explicit provenance twin documents (wiki/provenance/*.md)
  for (const sub of ["nodes", "provenance"]) for (const f of listMd(join(wikiDir, "wiki", sub))) {
    if (sub === "provenance" && f === "index.md") continue;
    const text = readMd(join(wikiDir, "wiki", sub), f); if (text === null) continue;
    const { data, body } = parseFrontmatter(text);
    const rel = `wiki/${sub}/${f}`;
    const relations = [...(data.relations || [])];
    for (const ev of data.evidence || []) if (ev && ev.source)
      relations.push({ verb: "evidence", to: ev.source, note: ev.stance || undefined });
    const known = new Set(["id", "type", "kind", "title", "summary", "visibility", "status", "corpus",
      "topics", "relations", "aliases", "provenance", "evidence", "canonical", "accessed", "last_verified",
      "created", "updated", "fields"]);
    const fields = { uncommitted: dirty.has(rel), ...(data.fields || {}) };
    for (const [k, v] of Object.entries(data)) if (!known.has(k)) fields[k] = v;
    if (data.evidence) fields.evidence = data.evidence;
    if (data.canonical) fields.canonical = data.canonical;
    nodes.push(normalizeNode({
      id: data.id || f.replace(/\.md$/, ""), corpus: "living-wiki",
      kind: data.type || data.kind || "note", title: data.title, summary: data.summary || firstPara(body),
      visibility: data.visibility, status: data.status, status_fallback: "ephemeral",
      provenance: { ...(data.provenance || {}), source: data.provenance?.source || data.canonical || rel },
      topics: data.topics || [], relations, aliases: data.aliases || [],
      created: data.created || data.provenance?.date,
      updated: data.updated || data.last_verified || data.provenance?.date,
      valid_until: data.valid_until || data["valid-until"] || data.expires,
      source_tier: data.source_tier,
      legacy_id: data.fields?.legacy_id,
      fields, body, source_path: rel, source_commit: head,
    }));
  }
  for (const rawRel of ["raw", "wiki/raw"]) {
    const rawDir = join(wikiDir, rawRel);
    if (!existsSync(rawDir)) continue;
    for (const f of listMd(rawDir)) {
      if (f.toLowerCase() === "readme.md") continue; // slot instructions, not raw input
      const text = readMd(rawDir, f); if (text === null) continue;
      const { data, body } = parseFrontmatter(text);
      nodes.push(normalizeNode({
        id: data.id || `raw:${f.replace(/\.md$/, "")}`, corpus: "living-wiki", kind: "raw-source",
        title: data.title || titleOf(body, f), summary: data.summary || firstPara(body),
        visibility: data.visibility || "private", status: data.status || "current",
        provenance: { origin: data.provenance?.origin || "oz", source: `${rawRel}/${f}`, genesis: "raw-input" },
        topics: data.topics || [], relations: data.relations || [], aliases: data.aliases || [],
        body, source_path: `${rawRel}/${f}`, source_commit: head,
        fields: { uncommitted: dirty.has(`${rawRel}/${f}`), raw: true },
      }));
    }
  }
  return { nodes, wikiDir, head, present: existsSync(nodesDir) };
}


/**
 * collect site-docs corpus (oz 2026-12-28): docs-site/content/prose
 * chapters recursively. public by default (published site copy);
 * scope split: frontmatter visibility: internal|private, or an
 * internal/ path segment, marks internal. generated/*.json and
 * wiki.json excluded (generated dupes / living-wiki corpus owns it).
 * docsDir override: opts.docsDir / CASU_DOCS_DIR.
 */
export function collectDocs(opts = {}) {
  const docsDir = resolve(expandHome(opts.docsDir || process.env.CASU_DOCS_DIR ||
    join(homedir(), "workspace/docs-site/content")));
  const proseDir = join(docsDir, "prose");
  const { head, dirty } = gitHead(docsDir);
  const nodes = [];
  const walk = (dir, rel) => {
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(join(dir, e.name), r);
      else if (e.name.endsWith(".md")) {
        const text = readMd(dir, e.name); if (text === null) continue;
        const { data, body } = parseFrontmatter(text);
        const visibility = ["public", "internal", "private"].includes(data.visibility || data.scope)
          ? (data.visibility || data.scope)
          : r.split("/").includes("internal") ? "internal" : "public";
        const idPath = r.replace(/\.md$/, "").split("/").map(slug).join("/");
        nodes.push(normalizeNode({
          id: `docs:${idPath}`, corpus: "docs", kind: "doc",
          title: data.title || titleOf(body, r), summary: data.summary || firstPara(body),
          visibility, status: data.status || "current",
          provenance: { origin: "joint", source: `docs-site/content/prose/${r}`, genesis: "site-docs" },
          topics: data.topics || [], aliases: data.aliases || [],
          created: data.created, updated: data.updated,
          body, source_path: `prose/${r}`, source_commit: head,
          fields: { uncommitted: dirty.has(`content/prose/${r}`) },
        }));
      }
    }
  };
  walk(proseDir, "");
  return { nodes, docsDir, head, present: existsSync(proseDir) };
}

/** default index path: CASU_RAG_INDEX or ~/.cache/casu/rag-index.json. */
export function indexPath(opts = {}) {
  return resolve(expandHome(opts.indexPath || process.env.CASU_RAG_INDEX ||
    join(homedir(), ".cache/casu/rag-index.json")));
}

/**
 * embedders. harness-client mode (oz 2026-12-21): when
 * opts.harnessUrl / CASU_EMBED_HARNESS_URL is set, defaultEmbedder
 * tries the 343 harness POST /v1/embeddings first (openai-shaped
 * {input, model, provider?, role, dimensions} ->
 * {data:[{index, embedding}], model, usage}; bearer auth when
 * CASU_EMBED_HARNESS_TOKEN set), model pinned to
 * opts.harnessModel / CASU_EMBED_HARNESS_MODEL / EMBED_MODEL and
 * verified against the returned model — never silently substituted,
 * a mismatch is a harness failure. any harness failure falls back to
 * the existing direct path unchanged: env CASU_EMBED_API_KEY/
 * GEMINI_API_KEY(S) direct fetch, else scripts/embed-gemini.py
 * (dynamic_credentials surrogate). CASU_EMBED_SHADOW_LOG, when set,
 * appends counts-only jsonl per harness-mode call
 * {ts, route, texts, vectors, dimensions, model, ok} — never text
 * content, titles, or keys. throws with a secret-free reason when
 * every route fails; caller labels unavailable.
 */
/** standing rag embed config: ~/.config/casu/rag.json (env/opts override).
 * {harnessUrl, harnessSshHost, harnessTokenFile, shadowLog, rerank}.
 * hook/hourly runs have no env plumbing, so standing config lives in a
 * file; absent file = direct pool path exactly as before. */
export function ragConfig(opts = {}) {
  let file = {};
  const path = opts.configFile || process.env.CASU_RAG_CONFIG ||
    join(homedir(), ".config/casu/rag.json");
  try { if (existsSync(path)) file = JSON.parse(readFileSync(path, "utf8")); } catch { file = {}; }
  const cfg = { ...file, ...opts };
  if (!cfg.harnessUrl && process.env.CASU_EMBED_HARNESS_URL) cfg.harnessUrl = process.env.CASU_EMBED_HARNESS_URL;
  if (!cfg.harnessToken && process.env.CASU_EMBED_HARNESS_TOKEN) cfg.harnessToken = process.env.CASU_EMBED_HARNESS_TOKEN;
  if (!cfg.harnessToken && cfg.harnessTokenFile) {
    try { cfg.harnessToken = readFileSync(expandHome(cfg.harnessTokenFile), "utf8").trim(); } catch { /* no token file: harness will 401, fallback covers */ }
  }
  if (!cfg.shadowLog && process.env.CASU_EMBED_SHADOW_LOG) cfg.shadowLog = process.env.CASU_EMBED_SHADOW_LOG;
  return cfg;
}

let tunnelReady = null;
/** harness is loopback-only on cloudzy; the api relay route does not
 * expose /v1/embeddings yet. standing transport = ssh tunnel to the
 * harness loopback, spawned on demand, health-checked, reused while
 * alive. failure throws -> caller falls back to direct pool. */
export async function ensureHarnessUrl(cfg) {
  if (cfg.harnessUrl) return cfg.harnessUrl;
  if (!cfg.harnessSshHost) return null;
  const port = cfg.harnessTunnelPort || 18085;
  const base = `http://127.0.0.1:${port}`;
  const healthy = async () => {
    try { const r = await (cfg.fetch || fetch)(`${base}/health`, { signal: AbortSignal.timeout(1500) }); return r.ok; }
    catch { return false; }
  };
  if (await healthy()) return base;
  if (!tunnelReady) {
    tunnelReady = (async () => {
      const host = resolveHost(cfg.harnessSshHost);
      const args = sshArgs(host, []);
      // sshArgs ends with target; insert tunnel flags before it
      const target = args.pop();
      const child = spawn("ssh", [...args, "-N", "-o", "ExitOnForwardFailure=yes",
        "-o", "ServerAliveInterval=30", "-L", `127.0.0.1:${port}:127.0.0.1:8085`, target],
        { detached: true, stdio: "ignore" });
      child.unref();
      for (let i = 0; i < 40; i++) {
        if (await healthy()) return base;
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error("harness ssh tunnel did not come up");
    })().catch((e) => { tunnelReady = null; throw e; });
  }
  return tunnelReady;
}

export function embedKeys(opts = {}) {
  if (opts.keys) return [...new Set(opts.keys.filter(Boolean))];
  const keys = [
    process.env.CASU_EMBED_API_KEY, process.env.GEMINI_API_KEY,
    ...(process.env.GEMINI_API_KEYS || "").split(/[\s,]+/),
  ];
  // keydrop pool: oz sends keys encrypted in bulk (2026-12-21), they
  // land one per line in a 600 file the hourly/hook runs can read
  // without env plumbing. CASU_EMBED_KEYS_FILE overrides the path.
  const file = opts.keysFile || process.env.CASU_EMBED_KEYS_FILE ||
    join(homedir(), ".config/casu/gemini-keys.txt");
  try {
    if (existsSync(file))
      keys.push(...readFileSync(file, "utf8")
        .split("\n").filter((l) => !l.trim().startsWith("#")).join("\n")
        .split(/[\s,]+/).filter(Boolean));
  } catch { /* unreadable pool file = no pool, surrogate route */ }
  return [...new Set(keys.filter(Boolean))];
}

/** counts-only shadow log append (best-effort; never content/keys). */
function shadowLog(opts, entry) {
  const file = opts.shadowLog || process.env.CASU_EMBED_SHADOW_LOG;
  if (!file) return;
  try {
    const path = resolve(expandHome(file));
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + "\n");
  } catch { /* shadow logging must never break embedding */ }
}

/**
 * harness embedder: POST <harnessUrl>/v1/embeddings (a harnessUrl
 * already ending /v1 or /v1/embeddings is honored as-is). throws on
 * any failure — http, shape, dimension, or model-pin mismatch — so
 * the caller can fall back; reasons are secret-free.
 */
async function harnessEmbedder(texts, opts, pin) {
  const cfg = ragConfig(opts);
  const harnessUrl = await ensureHarnessUrl(cfg);
  if (!harnessUrl) throw new Error("harness route not configured");
  const base = String(harnessUrl).replace(/\/+$/, "");
  const url = base.endsWith("/v1/embeddings") ? base
    : base.endsWith("/v1") ? `${base}/embeddings` : `${base}/v1/embeddings`;
  const provider = cfg.harnessProvider || process.env.CASU_EMBED_HARNESS_PROVIDER;
  const token = cfg.harnessToken;
  const dimensions = opts.dimensions || 256;
  const doFetch = opts.fetch || fetch;
  const res = await doFetch(url, { method: "POST",
    headers: { "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ input: texts, model: pin,
      ...(provider ? { provider } : {}),
      role: opts.role || "document", dimensions }) });
  if (!res.ok) throw new Error(`harness embeddings http ${res.status}`);
  const data = await res.json();
  if (data.model !== pin)
    throw new Error(`harness embeddings model mismatch: pinned ${pin}, got ${data.model || "none"}`);
  const rows = Array.isArray(data.data) ? [...data.data].sort((a, b) => a.index - b.index) : [];
  const vectors = rows.map((r) => r.embedding);
  if (vectors.length !== texts.length || !vectors.every((v) => Array.isArray(v) && v.length === dimensions))
    throw new Error("harness embeddings: missing/short/wrong-dimension vectors");
  return { vectors, model: pin };
}

export async function defaultEmbedder(texts, opts = {}) {
  const cfg = ragConfig(opts);
  if (!cfg.harnessUrl && !cfg.harnessSshHost) return directEmbedder(texts, opts);
  opts = cfg;
  const pin = opts.harnessModel || process.env.CASU_EMBED_HARNESS_MODEL || EMBED_MODEL;
  const dimensions = opts.dimensions || 256;
  try {
    const out = await harnessEmbedder(texts, opts, pin);
    shadowLog(opts, { route: "harness", texts: texts.length,
      vectors: out.vectors.length, dimensions, model: pin, ok: true });
    return out;
  } catch {
    shadowLog(opts, { route: "harness", texts: texts.length,
      vectors: 0, dimensions, model: pin, ok: false });
  }
  try {
    const out = await directEmbedder(texts, opts);
    shadowLog(opts, { route: "fallback", texts: texts.length,
      vectors: out.vectors.length,
      dimensions: out.vectors[0]?.length || dimensions,
      model: out.model || EMBED_MODEL, ok: true });
    return out;
  } catch (e) {
    shadowLog(opts, { route: "fallback", texts: texts.length,
      vectors: 0, dimensions, model: EMBED_MODEL, ok: false });
    throw e;
  }
}

/** harness rerank (cohere via pool). throws on any failure; search
 * labels rerank unavailable and keeps fusion order. never faked. */
export async function harnessRerank(query, documents, opts = {}) {
  const cfg = ragConfig(opts);
  const harnessUrl = await ensureHarnessUrl(cfg);
  if (!harnessUrl) throw new Error("harness route not configured");
  const base = String(harnessUrl).replace(/\/+$/, "");
  const url = base.endsWith("/v1") ? `${base}/rerank` : `${base}/v1/rerank`;
  const res = await (cfg.fetch || fetch)(url, { method: "POST",
    headers: { "Content-Type": "application/json",
      ...(cfg.harnessToken ? { Authorization: `Bearer ${cfg.harnessToken}` } : {}) },
    body: JSON.stringify({ query, documents, top_n: documents.length }) });
  if (!res.ok) throw new Error(`harness rerank http ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data.results) || data.results.length !== documents.length)
    throw new Error("harness rerank: missing/short results");
  return { results: data.results, model: data.model || "unknown" };
}

async function directEmbedder(texts, opts = {}) {
  // direct-fetch keys: CASU_EMBED_API_KEY, GEMINI_API_KEY,
  // GEMINI_API_KEYS (comma/whitespace separated, oz has several),
  // plus the keydrop pool file (see embedKeys).
  // rotate to next key on 429 (or dead-key 401/403) before any
  // backoff; backoff only after every key 429s in one cycle.
  // key material/counts never logged or thrown.
  const keys = embedKeys(opts);
  if (keys.length) {
    // batchEmbedContents 25/batch + 429 backoff, mirroring
    // scripts/embed-gemini.py: one request per text burns quota
    // (oz 2026-12-21). retry-after header wins, capped 120s.
    const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const doFetch = opts.fetch || fetch;
    const vectors = [];
    let keyIdx = 0;
    for (let i = 0; i < texts.length; i += 25) {
      const part = texts.slice(i, i + 25);
      let done = false;
      for (let attempt = 0; !done; attempt++) {
        let lastStatus = 0, retryAfter = 0;
        for (let tried = 0; tried < keys.length; tried++) {
          const res = await doFetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${EMBED_MODEL}:batchEmbedContents`,
            { method: "POST",
              headers: { "Content-Type": "application/json", "x-goog-api-key": keys[keyIdx] },
              body: JSON.stringify({ requests: part.map((text) => ({
                model: `models/${EMBED_MODEL}`,
                content: { parts: [{ text }] }, outputDimensionality: 256,
                taskType: opts.role === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT" })) }) });
          if (res.ok) {
            const data = await res.json();
            const got = (data.embeddings || []).map((e) => e.values);
            if (got.length !== part.length || !got.every(Boolean))
              throw new Error("gemini batchEmbedContents: missing/short embeddings");
            vectors.push(...got);
            done = true;
            break;
          }
          lastStatus = res.status;
          if (res.status === 429) {
            const ra = Number(res.headers?.get?.("retry-after"));
            if (Number.isFinite(ra) && ra > 0) retryAfter = Math.min(ra, 120);
          }
          if (![429, 401, 403].includes(res.status))
            throw new Error(`gemini batchEmbedContents http ${res.status}`);
          keyIdx = (keyIdx + 1) % keys.length; // rotate before backoff
        }
        if (done) break;
        if (lastStatus === 429 && attempt < 3) {
          await sleep((retryAfter || 20 * (attempt + 1)) * 1000);
          continue;
        }
        throw new Error(
          `gemini batchEmbedContents http ${lastStatus} (key rotation exhausted)`);
      }
    }
    return { vectors, model: EMBED_MODEL };
  }
  const script = join(dirname(new URL(import.meta.url).pathname), "..", "scripts", "embed-gemini.py");
  const r = spawnSync("python3", [script], { input: JSON.stringify({ texts }),
    encoding: "utf8", timeout: opts.timeout || 300000, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Error(`embed helper spawn failed: ${r.error.message}`);
  let data; try { data = JSON.parse(r.stdout || ""); } catch { throw new Error(`embed helper bad output: ${(r.stderr || r.stdout || "").slice(0, 300)}`); }
  if (data.error) throw new Error(`embed helper: ${String(data.error).slice(0, 300)}`);
  if (!Array.isArray(data.vectors) || data.vectors.length !== texts.length)
    throw new Error("embed helper: vector count mismatch");
  return { vectors: data.vectors, model: data.model || EMBED_MODEL };
}

/**
 * build index over both corpora. incremental: chunk vectors reused by
 * chunk content hash from previous index. embedding failure never
 * blocks: index builds BM25-only, meta.embeddings labeled unavailable.
 * opts: {casuRoot, wikiDir, registryPath, workpaths, indexPath,
 * embed:false, embedder: async texts->{vectors,model}, write:true}
 */
export async function buildIndex(opts = {}) {
  const casu = collectCasu(opts), wiki = collectWiki(opts), docs = collectDocs(opts);
  const twins = attachProvenanceTwins([...casu.nodes, ...wiki.nodes, ...docs.nodes]);
  const nodes = twins.nodes;
  const twinIds = new Set(nodes.filter(isProvenanceTwin).map((n) => n.id));
  // twin chunks are keyword/id searchable on explicit request, never
  // embedded: embeddings serve rationale retrieval, provenance is a
  // label/filter/separate visit (and twin evidence text stays local).
  const chunks = nodes.flatMap((n) => chunkNode(n)
    .map((c) => twinIds.has(n.id) ? { ...c, twin: true } : c));
  const embeddable = chunks.filter((c) => !c.twin);
  const path = indexPath(opts);
  let prev = null;
  if (existsSync(path)) { try { prev = JSON.parse(readFileSync(path, "utf8")); } catch { prev = null; } }
  const prevVectors = new Map();
  // reuse only within the same vector space: model/task/dims change
  // invalidates every stored vector (mixing spaces silently corrupts
  // cosine). legacy indexes without a space stamp re-embed once.
  const prevSpaceOk = prev?.meta?.embeddings?.space === EMBED_SPACE;
  if (prevSpaceOk) for (const c of prev?.chunks || []) if (c.vector) prevVectors.set(c.hash, c.vector);
  let embeddings = { status: "unavailable", reason: "disabled (--no-embed)", model: EMBED_MODEL, space: EMBED_SPACE, embedded: 0, reused: 0, twins_excluded: chunks.length - embeddable.length };
  if (opts.embed !== false) {
    const need = embeddable.filter((c) => !prevVectors.has(c.hash));
    for (const c of embeddable) if (prevVectors.has(c.hash)) c.vector = prevVectors.get(c.hash);
    embeddings.reused = embeddable.length - need.length;
    let embedded = 0;
    try {
      if (need.length) {
        const embedder = opts.embedder || defaultEmbedder;
        const BATCH = 32;
        for (let i = 0; i < need.length; i += BATCH) {
          const slice = need.slice(i, i + BATCH);
          const { vectors } = await embedder(slice.map((c) => c.text.slice(0, 8000)), { role: "document" });
          slice.forEach((c, j) => { c.vector = vectors[j]; });
          embedded += slice.length;
        }
      }
      embeddings = { status: "ok", model: EMBED_MODEL, space: EMBED_SPACE, embedded, reused: embeddings.reused, twins_excluded: chunks.length - embeddable.length };
    } catch (e) {
      // keep succeeded slices: deleting them re-burns quota next run
      // re-embedding work already paid for (oz 2026-12-21).
      embeddings = { status: embedded ? "partial" : "unavailable",
        reason: String(e.message || e).slice(0, 300),
        model: EMBED_MODEL, space: EMBED_SPACE, embedded, reused: embeddings.reused, twins_excluded: chunks.length - embeddable.length };
    }
  } else {
    for (const c of embeddable) if (prevVectors.has(c.hash)) { c.vector = prevVectors.get(c.hash); embeddings.reused++; }
    if (embeddings.reused) embeddings = { status: "reused-only", reason: "--no-embed; prior vectors reused by hash",
      model: EMBED_MODEL, space: EMBED_SPACE, embedded: 0, reused: embeddings.reused, twins_excluded: chunks.length - embeddable.length };
  }
  const index = {
    meta: { version: 1, indexed_at: new Date().toISOString(), embeddings,
      source_commits: { casu: casu.head, "living-wiki": wiki.head, docs: docs.head },
      casu_root: casu.root, wiki_dir: wiki.wikiDir, wiki_present: wiki.present, docs_dir: docs.docsDir, docs_present: docs.present,
      counts: { nodes: nodes.length,
        primary: nodes.filter((n) => !isProvenanceTwin(n)).length,
        twins: twinIds.size, explicit_twins: twins.explicit,
        synthesized_twins: twins.synthesized, twin_collisions: twins.collisions,
        chunks: chunks.length, primary_chunks: embeddable.length,
        casu: nodes.filter((n) => n.corpus === "casu").length,
        wiki: nodes.filter((n) => n.corpus === "living-wiki").length,
        docs: nodes.filter((n) => n.corpus === "docs").length,
        docs_primary: docs.nodes.length,
        docs_public: docs.nodes.filter((n) => n.visibility === "public").length,
        docs_internal: docs.nodes.filter((n) => n.visibility === "internal").length,
        casu_primary: casu.nodes.filter((n) => !isProvenanceTwin(n)).length,
        wiki_primary: wiki.nodes.filter((n) => !isProvenanceTwin(n)).length,
        registry_projects: casu.registryProjects } },
    nodes, chunks,
  };
  if (opts.write !== false) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(index));
    index.meta.index_path = path;
  }
  return index;
}

/** load index from disk; null when absent/corrupt. */
export function loadIndex(opts = {}) {
  const path = indexPath(opts);
  if (!existsSync(path)) return null;
  try { const idx = JSON.parse(readFileSync(path, "utf8")); idx.meta.index_path = path; return idx; }
  catch { return null; }
}

/** staleness vs current HEADs. returns {stale, warnings[]}. */
export function staleness(index, opts = {}) {
  const warnings = [];
  if (!index) return { stale: true, warnings: ["no index; run casu rag index"] };
  const casuHead = gitHead(opts.casuRoot ? resolve(expandHome(opts.casuRoot)) : index.meta.casu_root).head;
  const wikiHead = gitHead(opts.wikiDir ? resolve(expandHome(opts.wikiDir)) : index.meta.wiki_dir).head;
  if (casuHead && index.meta.source_commits.casu && casuHead !== index.meta.source_commits.casu)
    warnings.push(`index stale: casu HEAD ${casuHead.slice(0, 8)} != indexed ${index.meta.source_commits.casu.slice(0, 8)}; run casu rag index`);
  if (wikiHead && index.meta.source_commits["living-wiki"] && wikiHead !== index.meta.source_commits["living-wiki"])
    warnings.push(`index stale: living-wiki HEAD ${wikiHead.slice(0, 8)} != indexed ${index.meta.source_commits["living-wiki"].slice(0, 8)}; run casu rag index`);
  return { stale: warnings.length > 0, warnings };
}

/** scope gate: public sees public only, internal +internal, private all. */
export function inScope(node, scope = "private") {
  return VIS_RANK[node.visibility] <= (VIS_RANK[scope] ?? 2);
}
function corpusOk(node, corpus) {
  if (!corpus || corpus === "both") return true;
  return corpus === "wiki" ? node.corpus === "living-wiki" : node.corpus === corpus;
}

/** alias/legacy resolution map: id, legacy_id, aliases (+slug forms) -> node. */
export function aliasMap(nodes) {
  const map = new Map();
  for (const n of nodes) {
    map.set(n.id, n);
    for (const a of n.aliases) { if (!map.has(a)) map.set(a, n); if (!map.has(slug(a))) map.set(slug(a), n); }
    if (n.fields.legacy_id && !map.has(n.fields.legacy_id)) map.set(n.fields.legacy_id, n);
  }
  return map;
}

/** replacement node for a superseded node, or null. */
export function replacementFor(node, nodes, map) {
  for (const r of node.relations) if (r.verb === "superseded-by") return map.get(r.to) || null;
  if (node.fields.superseded_by) return map.get(normalizeWikiId(node.fields.superseded_by)) || map.get(node.fields.superseded_by) || null;
  for (const n of nodes) for (const r of n.relations)
    if (r.verb === "supersedes" && (map.get(r.to)?.id === node.id)) return n;
  return null;
}

/** parent id -> twin node, from an index node list. */
export function twinMap(nodes) {
  const map = new Map();
  for (const n of nodes) if (isProvenanceTwin(n) && n.fields.twin_of) map.set(n.fields.twin_of, n);
  return map;
}

function resultRow(node, score, why, index, stale, scope = "private", twins = null, now = new Date()) {
  const twin = isProvenanceTwin(node) ? node : twins?.get(node.id);
  return { id: node.id, corpus: node.corpus, kind: node.kind, title: node.title,
    summary: node.summary, visibility: node.visibility, status: node.status,
    provenance: node.provenance, provenance_label: provenanceLabel(node),
    unratified_inferred: isUnratifiedInferred(node),
    // twin pointer only when the twin itself is in scope (no existence leak)
    provenance_twin: twin && inScope(twin, scope) ? twin.id : null,
    ...(isProvenanceTwin(node) ? { is_provenance_twin: true, twin_of: node.fields.twin_of || null,
      synthesized_twin: Boolean(node.fields.synthesized_twin) } : {}),
    score: Number(score.toFixed(4)), why,
    source_tier: sourceTier(node), updated: node.updated || null,
    ...(validUntil(node) !== null ? { valid_until: node.fields.valid_until || node.fields["valid-until"] || node.fields.expires,
      expired: isExpired(node, now) } : { expired: false }),
    source_path: node.source_path, source_commit: node.source_commit,
    indexed_at: index?.meta.indexed_at || null, stale: stale.stale,
    ...(stale.warnings.length ? { stale_warnings: stale.warnings } : {}),
    ...(node.fields.uncommitted ? { uncommitted: true } : {}) };
}

/**
 * search: BM25 + graph-neighbor boost + semantic (when vectors +
 * embedder available). ranking relevance x status; provenance is
 * label/filter/flag, never a multiplier. opts.provenance filters,
 * opts.includeTwins/opts.twinsOnly surface provenance twins.
 * superseded only with replacement attached (and in scope).
 */
export async function search(index, query, opts = {}) {
  const scope = opts.scope || "private", limit = opts.limit || 10;
  if (opts.provenance) {
    const bad = String(opts.provenance).split(",").map((s) => s.trim())
      .filter((t) => t && !PROVENANCE_FILTERS.includes(t));
    if (bad.length) return { error: `--provenance must be ${PROVENANCE_FILTERS.join("|")} (comma list = or)` };
  }
  const stale = staleness(index, opts);
  // twins excluded by default: rationale search returns nodes labeled
  // with provenance + twin pointer; twins are a separate visit
  // (--include-twins / --twins-only for provenance-seeking queries).
  const nodes = index.nodes.filter((n) => inScope(n, scope) && corpusOk(n, opts.corpus) &&
    (opts.twinsOnly ? isProvenanceTwin(n) : opts.includeTwins || !isProvenanceTwin(n)));
  const visible = new Set(nodes.map((n) => n.id));
  const chunks = index.chunks.filter((c) => visible.has(c.node_id));
  const byId = new Map(index.nodes.map((n) => [n.id, n]));
  const scores = new Map(); // id -> {score, why[]}
  const add = (id, s, why) => {
    const cur = scores.get(id) || { score: 0, why: [] };
    cur.score += s; if (why && !cur.why.includes(why)) cur.why.push(why); scores.set(id, cur);
  };
  const bm = bm25(chunks, query);
  const bestChunk = new Map();
  for (const [idx, hit] of bm) {
    const c = chunks[idx];
    const cur = bestChunk.get(c.node_id);
    if (!cur || hit.score > cur.score) bestChunk.set(c.node_id, { ...hit, chunk: c });
  }
  for (const [id, hit] of bestChunk)
    add(id, hit.score, `bm25 terms:${hit.terms.join(",")} chunk:${hit.chunk.kind}/${hit.chunk.heading}`);
  // exact id/alias/title match boost (identifiers must work model-free)
  const q = String(query).trim().toLowerCase();
  for (const n of nodes) {
    if (n.id.toLowerCase() === q || n.aliases.some((a) => a.toLowerCase() === q)) add(n.id, 10, "exact id/alias");
    else if (n.title.toLowerCase().includes(q) && q.length > 2) add(n.id, 2, "title match");
  }
  // semantic, additive; failure labeled, never faked
  let semantic = "unavailable: no vectors in index";
  const vecChunks = chunks.filter((c) => c.vector);
  if (vecChunks.length && opts.embed !== false) {
    try {
      const embedder = opts.embedder || defaultEmbedder;
      const { vectors } = await embedder([String(query)], { role: "query" });
      const qv = vectors[0];
      const best = new Map();
      for (const c of vecChunks) {
        const sim = cosine(qv, c.vector);
        if (sim > (best.get(c.node_id)?.sim ?? -1)) best.set(c.node_id, { sim, chunk: c });
      }
      for (const [id, hit] of best) if (hit.sim > 0.25)
        add(id, hit.sim * 6, `semantic sim:${hit.sim.toFixed(3)} chunk:${hit.chunk.kind}/${hit.chunk.heading}`);
      semantic = `ok (${EMBED_MODEL}, ${vecChunks.length} vectors)`;
    } catch (e) { semantic = `unavailable: ${String(e.message || e).slice(0, 200)}`; }
  }
  // graph neighbors of top hits get a small boost (edges always on)
  const seedIds = [...scores.entries()].sort((a, b) => b[1].score - a[1].score).slice(0, 5).map(([id]) => id);
  for (const id of seedIds) {
    const n = byId.get(id); if (!n) continue;
    for (const r of n.relations) if (visible.has(r.to) && r.to !== id)
      add(r.to, 0.4, `graph ${r.verb} from ${id}`);
    for (const m of nodes) if (m.id !== id && m.relations.some((r) => r.to === id))
      add(m.id, 0.4, `graph edge to ${id}`);
  }
  const map = aliasMap(index.nodes);
  const twins = twinMap(index.nodes);
  const rows = [];
  for (const [id, hit] of scores) {
    const n = byId.get(id); if (!n || !visible.has(id)) continue;
    if (!provenanceMatches(n, opts.provenance)) continue; // filter, not weight: scores unchanged
    // rationale ranks: relevance x status x source-tier x recency
    // (spec memory-retrieval-ranking slice 1). provenance origin is a
    // label/filter/flag, never a multiplier (oz 2026-12-20).
    const now = opts.now || new Date();
    const row = resultRow(n, rankScore(n, hit.score, now), hit.why, index, stale, scope, twins, now);
    if (row.expired) row.why = [...row.why, `expired: valid-until ${row.valid_until}`];
    if (n.status === "superseded") {
      const rep = replacementFor(n, index.nodes, map);
      if (!rep || !inScope(rep, scope)) continue; // never bare superseded
      row.replacement = { id: rep.id, title: rep.title, status: rep.status, summary: rep.summary };
      row.why = [...row.why, "superseded: replacement attached"];
    }
    rows.push(row);
  }
  rows.sort(rankCompare);
  // rerank top candidates through harness when configured (oz
  // 2026-12-22: get the embedding routing working end to end).
  // fusion order is the fallback; rerank failure labeled, never faked.
  let rerank = "not configured";
  const cfg = ragConfig(opts);
  if ((opts.rerank ?? cfg.rerank) && rows.length > 1 && opts.embed !== false) {
    const top = rows.slice(0, Math.max(limit, 20));
    try {
      const rr = opts.reranker || harnessRerank;
      const { results, model } = await rr(String(query),
        top.map((r) => `${r.title}\n${r.summary || ""}`.slice(0, 2000)), opts);
      const order = new Map(results.map((h) => [h.index, h.relevance_score]));
      top.forEach((r, i) => { r.rerank_score = order.get(i); r.why = [...r.why, `rerank ${model} ${Number(order.get(i)).toFixed(3)}`]; });
      top.sort((a, b) => demoted(a) - demoted(b) || (b.rerank_score ?? -1) - (a.rerank_score ?? -1));
      rows.splice(0, top.length, ...top);
      rows.sort((a, b) => demoted(a) - demoted(b)); // stable: demotion survives rerank
      rerank = `ok (${model}, top ${top.length})`;
    } catch (e) { rerank = `unavailable: ${String(e.message || e).slice(0, 160)}`; }
  }
  return { query, corpus: opts.corpus || "both", scope, semantic, rerank,
    ...(opts.provenance ? { provenance_filter: opts.provenance } : {}),
    ...(opts.includeTwins ? { include_twins: true } : {}),
    ...(opts.twinsOnly ? { twins_only: true } : {}),
    indexed_at: index.meta.indexed_at, source_commits: index.meta.source_commits,
    stale: stale.stale, ...(stale.warnings.length ? { stale_warnings: stale.warnings } : {}),
    count: Math.min(limit, rows.length), results: rows.slice(0, limit) };
}

/** related: graph neighbors (out/in/shared topics) + semantic/BM25 neighbors. */
export async function related(index, id, opts = {}) {
  const scope = opts.scope || "private", limit = opts.limit || 10;
  const map = aliasMap(index.nodes);
  const node = map.get(id) || map.get(normalizeWikiId(id)) || map.get(slug(id));
  if (!node) return { error: `unknown node ${id}` };
  if (!inScope(node, scope)) return { error: `unknown node ${id}` }; // no existence leak across scope
  const stale = staleness(index, opts);
  const visible = index.nodes.filter((n) => inScope(n, scope));
  const byId = new Map(visible.map((n) => [n.id, n]));
  const hits = new Map();
  const add = (n, s, why) => { if (!n || n.id === node.id) return;
    const cur = hits.get(n.id) || { node: n, score: 0, why: [] };
    cur.score += s; if (!cur.why.includes(why)) cur.why.push(why); hits.set(n.id, cur); };
  for (const r of node.relations) add(byId.get(map.get(r.to)?.id), 3, `edge ${r.verb} ->`);
  for (const n of visible) for (const r of n.relations)
    if (map.get(r.to)?.id === node.id) add(n, 3, `edge <- ${r.verb}`);
  for (const n of visible) {
    const shared = n.topics.filter((t) => node.topics.includes(t));
    if (shared.length) add(n, shared.length, `shared topics ${shared.join(",")}`);
    if (n.kind === "topic" && node.topics.includes(n.id)) add(n, 2, "topic of node");
    if (node.kind === "topic" && n.topics.includes(node.id)) add(n, 2, "node in topic");
  }
  const found = await search(index, `${node.title} ${node.summary}`, { ...opts, scope, limit: limit + 5 });
  for (const r of found.results) add(byId.get(r.id), Math.min(r.score, 4) * 0.5, `similar: ${r.why.join("; ")}`);
  const twins = twinMap(index.nodes);
  const rows = [...hits.values()]
    .filter(({ node: n }) => provenanceMatches(n, opts.provenance))
    .map(({ node: n, score, why }) => resultRow(n,
      rankScore(n, score, opts.now || new Date()), why, index, stale, scope, twins, opts.now || new Date()))
    .sort(rankCompare).slice(0, limit);
  return { id: node.id, resolved_from: id !== node.id ? id : undefined, scope,
    indexed_at: index.meta.indexed_at, stale: stale.stale,
    ...(stale.warnings.length ? { stale_warnings: stale.warnings } : {}),
    count: rows.length, results: rows };
}

/** node: full node + relations resolved + provenance; alias delta note. */
export function getNode(index, id, opts = {}) {
  const scope = opts.scope || "private";
  const map = aliasMap(index.nodes);
  const node = map.get(id) || map.get(normalizeWikiId(id)) || map.get(slug(id));
  if (!node || !inScope(node, scope)) return { error: `unknown node ${id}` };
  const stale = staleness(index, opts);
  const rel = (r, dir) => { const t = map.get(r.to);
    return { verb: r.verb, dir, to: t ? t.id : r.to,
      ...(t && inScope(t, scope) ? { title: t.title, status: t.status, visibility: t.visibility }
        : t ? { title: null, note: "target outside scope" } : { dangling: true }) }; };
  const incoming = [];
  for (const n of index.nodes) for (const r of n.relations)
    if (map.get(r.to)?.id === node.id && inScope(n, scope)) incoming.push(rel({ verb: r.verb, to: n.id }, "in"));
  const twin = isProvenanceTwin(node) ? node : twinMap(index.nodes).get(node.id);
  const twinVisible = twin && inScope(twin, scope);
  const fields = { ...node.fields };
  if (!twinVisible) { delete fields.provenance_twin; delete fields.unratified_source; }
  const out = { ...node, fields, relations: node.relations.map((r) => rel(r, "out")), incoming,
    provenance_label: provenanceLabel(node),
    unratified_inferred: isUnratifiedInferred(node),
    provenance_twin: twinVisible ? twin.id : null,
    ...(isProvenanceTwin(node) ? { is_provenance_twin: true, twin_of: node.fields.twin_of || null,
      synthesized_twin: Boolean(node.fields.synthesized_twin) } : {}),
    indexed_at: index.meta.indexed_at, stale: stale.stale,
    ...(stale.warnings.length ? { stale_warnings: stale.warnings } : {}) };
  if (id !== node.id) out.delta = { resolved_from: id, canonical: node.id,
    note: node.fields.delta || "alias/legacy id resolves to canonical slug; old slug retained as alias, never reused for a different node (caps no-path-reuse)" };
  if (node.status === "superseded") {
    const rep = replacementFor(node, index.nodes, map);
    out.replacement = rep && inScope(rep, scope)
      ? { id: rep.id, title: rep.title, status: rep.status, summary: rep.summary } : null;
  }
  return out;
}

/**
 * corpus routing (oz 2026-12-20 14:31 cst): casu corpus = operational
 * memory (work: infra, processes, project state); living wiki =
 * memory about oz + the working relationship (friend). every
 * candidate carries corpus + justification; structural headings,
 * mirrors/containers, and single-run logs are excluded with reasons
 * recorded, never silently dropped or proposed as nodes.
 */
const STRUCTURAL_HEADINGS = new Set(["people", "how-we-work", "detail-files",
  "projects-map", "current-fronts", "preferences-open-loops", "oz",
  "tacitus", "preferences", "open-loops", "current-fronts-verify-live-chronology-in-detail-files"]);
const OPERATIONAL = /\b(vercel|deploy|canonical|infra|server|dns|registry|driver|caddy|pipeline|ci\/cd|panel|embed|doctor|blog daily|blog-daily|lessons pass|casu|preview|prod|hosting|ssh|secrets|environments?|workpath|migration|cloudzy|ec2)\b/i;
const METHOD = /\b(confabulations?|proposal evaluation|token goblin|provenance|method|audit|experiment-settled)\b/i;
const RECOVERY = /\b(recovery|health|schedule|sober|sobriety|nicotine|battery|cads?|check-in)\b/i;

/** candidate slug: keep hyphenated words whole (hip-hop, not hip); drop parentheticals + trailing date segments. */
export function candidateSlug(title) {
  const head = String(title).replace(/\([^)]*\)/g, " ").split(/\s[—–]\s|:\s/)[0]
    .replace(/\b(dec|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov)\s+\d{1,2}.*$/i, "")
    .replace(/\b\d{4}-\d{2}-\d{2}.*$/, "").replace(/\b\d{1,2}:\d{2}.*$/, "");
  return slug(head);
}

/**
 * route one candidate heading to a corpus with justification.
 * pure heuristic; promotion is still reviewed with oz.
 * returns {corpus, kind, proposed_id, visibility, recommendation,
 * justification} recommendation: promote|exclude|oz-explicit.
 */
export function routeCandidate(title, summary = "", source = "") {
  const t = String(title), s = candidateSlug(t);
  const text = `${t} ${summary}`;
  const base = { slug: s };
  if (/verified extraction|demoted from|run sirun/i.test(t) ||
      /^memory flush/i.test(t) || /^mirror[: ]/i.test(t) ||
      STRUCTURAL_HEADINGS.has(s) || /^current-fronts/.test(s) ||
      /^(detail in|full pages\/index|open with)/i.test(String(summary).trim()))
    return { ...base, corpus: null, kind: null, proposed_id: null, visibility: null,
      recommendation: "exclude",
      justification: "structural heading / mirror / container: contents already live in memory files or mirror nodes; a node would be a pointer to a pointer" };
  if (/\bwatchdog\b|\bci\b.*\brun\b|evening follow-up|ingest watchdog|timings ci|follow-up —/i.test(t))
    return { ...base, corpus: null, kind: null, proposed_id: null, visibility: null,
      recommendation: "exclude",
      justification: "single-run operational log: counts/state stale on arrival; project presence already in registry/kb" };
  if (/cad-pems|cad\/pems|check-in/i.test(t))
    return { ...base, corpus: null, kind: null, proposed_id: null, visibility: null,
      recommendation: "exclude",
      justification: "single private check-in: belongs in the battery api, not either corpus" };
  if (RECOVERY.test(t) && /recovery|health|sober|nicotine/i.test(t))
    return { ...base, corpus: "living-wiki", kind: "topic",
      proposed_id: `wiki:topic/${s}`, visibility: "private",
      recommendation: "oz-explicit",
      justification: "oz's life/health material: living wiki (friend), private; promotion only on oz's explicit say-so, other people's names/business minimized" };
  if (/blog daily|blog-daily|lessons pass/i.test(t))
    return { ...base, corpus: "casu", kind: "kb-topic", proposed_id: "casu:kb/blog",
      visibility: "public", recommendation: "promote",
      justification: "recurring operational practice (daily generation, lessons committed before publish, rider gate) = casu work memory; the autonomy-grant relationship aspect is provenance/cross-link to wiki identity, not the node's home" };
  if (/vercel/i.test(t))
    return { ...base, corpus: "casu", kind: "kb-topic", proposed_id: "casu:kb/vercel-exit",
      visibility: "public", recommendation: "promote",
      justification: "infra inflection / operational history: casu corpus (work); everything after it (driver process, casu) traces back here" };
  if (METHOD.test(t))
    return { ...base, corpus: "living-wiki", kind: "method",
      proposed_id: `wiki:method/${s}`, visibility: "private", recommendation: "promote",
      justification: "how oz+tacitus think/work together: living wiki method node (friend), not operational state" };
  if (OPERATIONAL.test(t))
    return { ...base, corpus: "casu", kind: "kb-topic", proposed_id: `casu:kb/${s}`,
      visibility: "public", recommendation: "promote",
      justification: "operational memory (infra/process/project state): casu corpus (work), public by default, no private material" };
  return { ...base, corpus: "living-wiki", kind: "topic", proposed_id: `wiki:topic/${s}`,
    visibility: "private", recommendation: "promote",
    justification: "oz / life / working-relationship material: living wiki (friend), private by default" };
}

/**
 * recorded exclusions (oz 2026-12-29: "record exclusions so they
 * don't repeat"): rejected candidates persisted in
 * <casuRoot>/rag-exclusions.json, read by propose() so a reviewed
 * rejection is never re-proposed. record via
 * `casu rag exclude <proposed_id> --reason "..."`.
 * opts: {casuRoot, exclusionsFile, exclusions (array override, tests)}
 */
export function exclusionsPath(opts = {}) {
  if (opts.exclusionsFile) return resolve(expandHome(opts.exclusionsFile));
  const root = resolve(expandHome(opts.casuRoot || process.env.CASU_ROOT ||
    join(dirname(new URL(import.meta.url).pathname), "..")));
  return join(root, "rag-exclusions.json");
}
export function loadExclusions(opts = {}) {
  if (Array.isArray(opts.exclusions)) return opts.exclusions;
  try {
    const parsed = JSON.parse(readFileSync(exclusionsPath(opts), "utf8"));
    const list = Array.isArray(parsed) ? parsed : parsed.exclusions;
    return Array.isArray(list) ? list.filter((e) => e?.proposed_id) : [];
  } catch { return []; }
}
export function recordExclusion(opts = {}, entry = {}) {
  const proposed_id = String(entry.proposed_id || "").trim();
  if (!proposed_id) return { error: "usage: casu rag exclude <proposed_id> [--reason \"...\"] [--by oz]" };
  const file = exclusionsPath(opts);
  let doc = { version: 1, exclusions: [] };
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    doc = Array.isArray(parsed) ? { version: 1, exclusions: parsed } : parsed;
    if (!Array.isArray(doc.exclusions)) doc.exclusions = [];
  } catch { /* first exclusion creates the file */ }
  const existing = doc.exclusions.find((e) => e.proposed_id === proposed_id);
  if (existing) return { recorded: false, already: true, exclusion: existing, file,
    count: doc.exclusions.length };
  const exclusion = { proposed_id,
    reason: String(entry.reason || "excluded on review").trim(),
    by: String(entry.by || "oz").trim(),
    date: entry.date || new Date().toISOString().slice(0, 10) };
  doc.exclusions.push(exclusion);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(doc, null, 2) + "\n");
  return { recorded: true, exclusion, file, count: doc.exclusions.length };
}

/**
 * propose: routed candidates from recent ~/memory daily files +
 * MEMORY.md headings not already nodes in either corpus. proposes
 * only; never writes either corpus. excluded headings recorded with
 * reasons; recorded exclusions (rag-exclusions.json) never
 * re-proposed. opts: {cadence, memoryDir, memoryFile, wikiDir,
 * casuRoot, exclusionsFile, exclusions, nodes, write, outDir, now}
 */
export function propose(opts = {}) {
  const cadence = ["daily", "weekly", "monthly"].includes(opts.cadence) ? opts.cadence : "daily";
  const days = { daily: 1, weekly: 7, monthly: 30 }[cadence];
  const memoryDir = resolve(expandHome(opts.memoryDir || process.env.CASU_MEMORY_DIR || join(homedir(), "memory")));
  const memoryFile = resolve(expandHome(opts.memoryFile || join(homedir(), "MEMORY.md")));
  const now = opts.now ? new Date(opts.now) : new Date();
  const cutoff = new Date(now.getTime() - days * 86400000);
  const existing = new Set();
  const existingNodes = opts.nodes || [...collectWiki(opts).nodes,
    ...collectCasu({ ...opts, registry: false, workpaths: {} }).nodes];
  for (const n of existingNodes) { existing.add(slug(n.title)); existing.add(slug(n.id.split("/").pop()));
    existing.add(candidateSlug(n.title));
    for (const a of n.aliases) existing.add(slug(a)); }
  const sources = [];
  try {
    for (const f of readdirSync(memoryDir).filter((x) => /^\d{4}-\d{2}-\d{2}\.md$/.test(x)).sort()) {
      if (new Date(f.slice(0, 10)) >= new Date(cutoff.toISOString().slice(0, 10)))
        sources.push(join(memoryDir, f));
    }
  } catch { /* no memory dir: candidates from MEMORY.md only */ }
  if (existsSync(memoryFile)) sources.push(memoryFile);
  const recorded = new Map(loadExclusions(opts).map((e) => [e.proposed_id, e]));
  const seen = new Set(); const candidates = []; const excluded = [];
  for (const file of sources) {
    let text; try { text = readFileSync(file, "utf8"); } catch { continue; }
    const lines = text.split("\n");
    lines.forEach((line, i) => {
      const m = /^#{2,3}\s+(.+)$/.exec(line); if (!m) return;
      const title = m[1].trim().replace(/\s+/g, " ");
      const excerpt = lines.slice(i + 1, i + 4).join(" ").replace(/\s+/g, " ").trim().slice(0, 240);
      const route = routeCandidate(title, excerpt, file);
      const s = route.slug;
      if (!s || s.length < 3 || seen.has(s)) return;
      seen.add(s);
      if (route.recommendation === "exclude") {
        excluded.push({ title, source: file, recommendation: "exclude", justification: route.justification });
        return;
      }
      if (seen.has(route.proposed_id)) return; // merged candidates (blog daily + lessons pass -> one node)
      seen.add(route.proposed_id);
      const rec = recorded.get(route.proposed_id);
      if (rec) {
        excluded.push({ title, source: file, proposed_id: route.proposed_id,
          recommendation: "exclude", recorded: true,
          justification: `recorded exclusion (${rec.by || "oz"} ${rec.date || ""}): ${rec.reason || "excluded on review"}`.trim() });
        return;
      }
      if (existing.has(s) || existing.has(slug(title)) ||
          existingNodes.some((n) => n.id === route.proposed_id)) return;
      candidates.push({ proposed_id: route.proposed_id, corpus: route.corpus, kind: route.kind,
        title, status: "ephemeral", visibility: route.visibility, summary: excerpt,
        recommendation: route.recommendation, justification: route.justification,
        provenance: { origin: "tacitus", source: file, genesis: "candidate-proposal" },
        cadence, action: "review with oz: include / exclude / defer (never auto-written)" });
    });
  }
  const date = now.toISOString().slice(0, 10);
  const out = { cadence, date, sources: sources.map((s) => basename(s)),
    count: candidates.length, candidates,
    excluded_count: excluded.length, excluded,
    wiki_written: false, corpora_written: false };
  if (opts.write) {
    const dir = resolve(expandHome(opts.outDir || join(homedir(), ".cache/casu")));
    mkdirSync(dir, { recursive: true });
    out.candidate_file = join(dir, `candidates-${cadence}-${date}.md`);
    writeFileSync(out.candidate_file,
      `# rag candidates ${cadence} ${date}\n\nproposes only; promotion is reviewed with oz. neither corpus written.\n` +
      `routing (oz 2026-12-20): casu = operational memory (work); living wiki = oz + working relationship (friend).\n\n` +
      candidates.map((c) => `## ${c.title}\n\n- proposed_id: ${c.proposed_id}\n- corpus: ${c.corpus}\n- recommendation: ${c.recommendation}\n- justification: ${c.justification}\n- source: ${c.provenance.source}\n- summary: ${c.summary}\n`).join("\n") +
      (excluded.length ? `\n## excluded (recorded, not proposed)\n\n` +
        excluded.map((e) => `- ${e.title} — ${e.justification} (${basename(e.source)})`).join("\n") + "\n" : ""));
  }
  return out;
}

/**
 * doctor: rag flags — index-stale, orphan, dangling-relation,
 * private-reachable-from-public, synthesized-without-source,
 * near-duplicate topics, missing-provenance-twin,
 * twin-visibility-mismatch. scope private (local audit view).
 */
export async function ragDoctor(index, opts = {}) {
  const flags = [];
  const flag = (kind, node, detail) => flags.push({ kind, node: node || null, detail,
    deadline: ["private-reachable-from-public", "twin-visibility-mismatch"].includes(kind)
      ? "immediate" : "preview: generous; review at promotion" });
  const stale = staleness(index, opts);
  if (!index) flag("index-stale", null, "no index; run casu rag index");
  else for (const w of stale.warnings) flag("index-stale", null, w);
  if (index?.meta.embeddings?.status === "unavailable")
    flag("embeddings-unavailable", null, index.meta.embeddings.reason || "unknown");
  if (index?.meta.embeddings?.status === "partial")
    flag("embeddings-partial", null,
      `${index.meta.embeddings.embedded} embedded before failure: ${index.meta.embeddings.reason || "unknown"}`);
  const nodes = index?.nodes || [];
  const map = aliasMap(nodes);
  const twins = twinMap(nodes);
  const incoming = new Set();
  for (const n of nodes) for (const r of n.relations) { const t = map.get(r.to); if (t) incoming.add(t.id); }
  for (const n of nodes) {
    for (const r of n.relations) if (!map.get(r.to))
      flag("dangling-relation", n.id, `${r.verb} -> ${r.to} resolves to nothing`);
    // bare topic labels are tags, not node references; only id-shaped
    // topics can dangle.
    for (const t of n.topics) if (String(t).includes(":") && !map.get(t))
      flag("dangling-relation", n.id, `topic ${t} has no topic node (ephemeral-first: create or merge)`);
    const structural = ["kb-topic", "kb", "spec", "doc", "index", "project", "workpath", "provenance"].includes(n.kind);
    if (!structural && !n.relations.length && !n.topics.length && !incoming.has(n.id))
      flag("orphan", n.id, "no relations, no topics, nothing points at it");
    if (hasRecordedProvenance(n) && !twins.has(n.id))
      flag("missing-provenance-twin", n.id, "node with recorded provenance has no provenance twin in index; reindex");
    if (isProvenanceTwin(n)) {
      const parent = n.fields.twin_of ? map.get(n.fields.twin_of) : null;
      if (n.fields.twin_of && !parent &&
          !n.relations.some((r) => r.verb === "about" && r.to === n.fields.twin_of))
        flag("dangling-relation", n.id, `twin_of -> ${n.fields.twin_of} resolves to nothing`);
      if (parent && VIS_RANK[n.visibility] < VIS_RANK[parent.visibility])
        flag("twin-visibility-mismatch", n.id,
          `twin ${n.visibility} more visible than parent ${parent.visibility} ${parent.id}; twins inherit visibility`);
    }
    const synthesized = !isProvenanceTwin(n) && (n.fields.synthesized ||
      ["synthesized", "generated", "synthesis"].includes(n.provenance.genesis) ||
      (n.corpus === "living-wiki" && n.provenance.origin === "tacitus" && !n.fields.raw));
    // an explicit twin document is the provenance record: it counts as
    // source. an index-derived twin does not (it only restates the stub).
    const explicitTwin = twins.get(n.id) && !twins.get(n.id).fields.synthesized_twin;
    const hasSource = explicitTwin || (n.provenance.source && n.provenance.source !== n.source_path) ||
      n.relations.some((r) => ["derived-from", "evidence", "evidence-for", "about", "composed-of", "mirrors"].includes(r.verb));
    if (synthesized && !hasSource)
      flag("synthesized-without-source", n.id, "synthesized/tacitus-origin node with no raw source, dated conversation pointer, or explicit provenance twin");
    if (n.visibility === "public")
      for (const r of n.relations) { const t = map.get(r.to);
        if (t && t.visibility !== "public")
          flag("private-reachable-from-public", n.id, `public node edge ${r.verb} -> ${t.visibility} ${t.id}; public rendering must not traverse/count it`); }
  }
  // public-scope leak self-test: search must return zero non-public,
  // twins included (twins inherit visibility, counts are returned-only)
  if (index) {
    for (const extra of [{}, { includeTwins: true }, { twinsOnly: true }]) {
      const probe = await search(index, "the", { ...opts, ...extra, scope: "public", limit: 50, embed: false });
      for (const r of probe.results) if (r.visibility !== "public")
        flag("private-reachable-from-public", r.id, "public-scope search returned non-public node");
    }
  }
  const topics = nodes.filter((n) => n.kind === "topic");
  const topicTokens = new Map();
  for (const n of nodes) for (const t of n.topics)
    if (String(t).includes(":")) topicTokens.set(t, (topicTokens.get(t) || 0) + 1);
  const topicIds = [...new Set([...topics.map((n) => n.id), ...topicTokens.keys()])];
  for (let i = 0; i < topicIds.length; i++) for (let j = i + 1; j < topicIds.length; j++) {
    // same namespace only: casu:topic/x vs wiki:topic/x are different
    // corpora, not duplicates; bare labels never enter this set.
    if (topicIds[i].split("/")[0] !== topicIds[j].split("/")[0]) continue;
    const a = new Set(slug(topicIds[i].split("/").pop()).split("-"));
    const b = new Set(slug(topicIds[j].split("/").pop()).split("-"));
    const inter = [...a].filter((x) => b.has(x)).length;
    const jaccard = inter / new Set([...a, ...b]).size;
    // subset naming (living-wiki vs living-wiki-origin) is parent/child,
    // not a duplicate; only non-subset overlap is a merge candidate.
    const subset = inter === Math.min(a.size, b.size);
    if (jaccard >= 0.5 && a.size && b.size && !subset)
      flag("near-duplicate-topic", topicIds[i], `near-duplicate of ${topicIds[j]} (jaccard ${jaccard.toFixed(2)}); merge candidate`);
  }
  const counts = {};
  for (const f of flags) counts[f.kind] = (counts[f.kind] || 0) + 1;
  const cfg = ragConfig(opts);
  return { indexed_at: index?.meta.indexed_at || null, stale: stale.stale,
    nodes: nodes.length, counts, flags,
    embeddings: { ...(index?.meta.embeddings || {}),
      route: cfg.harnessUrl ? "harness-url" : cfg.harnessSshHost ? `harness-ssh-tunnel:${cfg.harnessSshHost}` : "direct-pool",
      rerank_configured: Boolean(cfg.rerank) } };
}

/**
 * bootstrap: new-chat cold start — current rules, active fronts,
 * relevant nodes for task/topic, open questions. concise, agent-facing.
 * default scope private; --scope public strips wiki private entirely.
 */
export async function bootstrap(index, opts = {}) {
  const scope = opts.scope || "private";
  const stale = staleness(index, opts);
  const byId = new Map(index.nodes.map((n) => [n.id, n]));
  const pick = (id) => { const n = byId.get(id);
    return n && inScope(n, scope) ? { id: n.id, title: n.title, summary: n.summary,
      provenance_label: provenanceLabel(n), unratified_inferred: isUnratifiedInferred(n) } : null; };
  const rules = ["casu:kb/process", "casu:kb/rag", "casu:docs/rag-living-wiki-spec"]
    .map(pick).filter(Boolean);
  const task = [opts.topic, ...(opts.task || [])].filter(Boolean).join(" ");
  const relevant = task ? (await search(index, task, { ...opts, scope, limit: opts.limit || 8 })).results : [];
  const openQuestions = index.nodes
    .filter((n) => n.kind === "question" && inScope(n, scope) && n.status !== "superseded")
    .map((n) => ({ id: n.id, title: n.title, summary: n.summary, status: n.status, visibility: n.visibility,
      provenance_label: provenanceLabel(n), unratified_inferred: isUnratifiedInferred(n) }));
  // counts are scope-visible only: public bootstrap must not reveal
  // private/internal node or twin counts, even arithmetically.
  const visibleNodes = index.nodes.filter((n) => inScope(n, scope));
  const counts = { nodes: visibleNodes.length,
    primary: visibleNodes.filter((n) => !isProvenanceTwin(n)).length,
    twins: visibleNodes.filter(isProvenanceTwin).length,
    casu: visibleNodes.filter((n) => n.corpus === "casu").length,
    wiki: visibleNodes.filter((n) => n.corpus === "living-wiki").length,
    registry_projects: index.meta.counts.registry_projects };
  return { scope, topic: opts.topic || null, task: task || null,
    indexed_at: index.meta.indexed_at, source_commits: index.meta.source_commits,
    stale: stale.stale, ...(stale.warnings.length ? { stale_warnings: stale.warnings } : {}),
    embeddings: index.meta.embeddings,
    rules, active_fronts: { counts,
      note: "doctor debt: run casu doctor / casu rag doctor (not recomputed in bootstrap)" },
    relevant, open_questions: openQuestions };
}

/** human summary rendering for cli verbs. */
export function formatRag(sub, out) {
  if (out.error) return `casu rag ${sub}: ${out.error}`;
  const lines = [];
  const staleNote = out.stale_warnings?.length ? `\n  ⚠ ${out.stale_warnings.join("\n  ⚠ ")}` : "";
  if (sub === "index") {
    lines.push(`casu rag index: ${out.counts.nodes} nodes (${out.counts.primary} primary + ${out.counts.twins} provenance twins [${out.counts.explicit_twins} explicit, ${out.counts.synthesized_twins} index-derived]; ${out.counts.casu} casu, ${out.counts.wiki} wiki, ${out.counts.registry_projects} registry projects), ${out.counts.chunks} chunks`);
    lines.push(`  embeddings: ${out.embeddings.status}${out.embeddings.reason ? ` (${out.embeddings.reason})` : ""} model=${out.embeddings.model} embedded=${out.embeddings.embedded} reused=${out.embeddings.reused} twins_excluded=${out.embeddings.twins_excluded ?? 0}`);
    lines.push(`  indexed_at=${out.indexed_at} casu=${out.source_commits.casu?.slice(0, 8)} wiki=${out.source_commits["living-wiki"]?.slice(0, 8)} -> ${out.index_path}`);
  } else if (sub === "search" || sub === "related") {
    lines.push(`casu rag ${sub}${out.query ? ` "${out.query}"` : ` ${out.id}`}: ${out.count} result(s) scope=${out.scope}${out.semantic ? ` semantic=${out.semantic}` : ""}${out.rerank ? ` rerank=${out.rerank}` : ""} indexed_at=${out.indexed_at}${staleNote}`);
    for (const r of out.results) {
      lines.push(`  [${r.score}] ${r.id} (${r.corpus}/${r.kind}/${r.visibility}/${r.status}) [provenance: ${r.provenance_label}]${r.unratified_inferred ? " ⚠ unratified-inferred" : ""} ${r.title}`);
      if (r.summary) lines.push(`      ${r.summary.slice(0, 160)}`);
      lines.push(`      why: ${r.why.join("; ")}${r.uncommitted ? " [uncommitted]" : ""}${r.provenance_twin && !r.is_provenance_twin ? ` twin: ${r.provenance_twin}` : ""}${r.is_provenance_twin ? ` twin_of: ${r.twin_of}${r.synthesized_twin ? " (index-derived)" : " (explicit)"}` : ""}`);
      if (r.expired) lines.push(`      expired: valid-until ${r.valid_until}`);
      if (r.replacement) lines.push(`      superseded -> replacement ${r.replacement.id}: ${r.replacement.title}`);
    }
  } else if (sub === "node") {
    lines.push(`${out.id} (${out.corpus}/${out.kind}/${out.visibility}/${out.status}) ${out.title}`);
    if (out.delta) lines.push(`  delta: ${out.delta.resolved_from} -> ${out.delta.canonical}: ${out.delta.note}`);
    lines.push(`  summary: ${out.summary}`);
    lines.push(`  provenance: [${out.provenance_label}]${out.unratified_inferred ? " ⚠ unratified-inferred" : ""} ${JSON.stringify(out.provenance)} twin=${out.provenance_twin || "none"} source=${out.source_path}@${out.source_commit?.slice(0, 8)} indexed_at=${out.indexed_at}${staleNote}`);
    for (const r of out.relations) lines.push(`  -> ${r.verb} ${r.to}${r.title ? ` (${r.title})` : r.dangling ? " [dangling]" : ""}`);
    for (const r of out.incoming || []) lines.push(`  <- ${r.verb} ${r.to}${r.title ? ` (${r.title})` : ""}`);
    if (out.replacement) lines.push(`  superseded -> replacement ${out.replacement.id}: ${out.replacement.title}`);
    lines.push("", out.body);
  } else if (sub === "bootstrap") {
    lines.push(`casu rag bootstrap scope=${out.scope} indexed_at=${out.indexed_at} embeddings=${out.embeddings.status}${staleNote}`);
    lines.push("rules:"); for (const r of out.rules) lines.push(`  ${r.id}: ${r.summary.slice(0, 200)}`);
    lines.push(`active fronts: ${JSON.stringify(out.active_fronts.counts)} — ${out.active_fronts.note}`);
    if (out.relevant.length) { lines.push(`relevant${out.task ? ` to "${out.task}"` : ""}:`);
      for (const r of out.relevant) lines.push(`  [${r.score}] ${r.id} (${r.visibility}/${r.status}) [provenance: ${r.provenance_label}]${r.unratified_inferred ? " ⚠ unratified-inferred" : ""} ${r.title} — why: ${r.why.join("; ")}`); }
    lines.push("open questions:");
    for (const q of out.open_questions) lines.push(`  ${q.id} (${q.status}/${q.visibility}) [provenance: ${q.provenance_label}]${q.unratified_inferred ? " ⚠ unratified-inferred" : ""}: ${q.title}`);
    if (!out.open_questions.length) lines.push("  none in scope");
  } else if (sub === "scan" || (sub === "propose" && out.pack)) {
    lines.push(out.human_summary || JSON.stringify(out, null, 2));
  } else if (sub === "propose") {
    lines.push(`casu rag propose ${out.cadence} ${out.date}: ${out.count} candidate(s) from ${out.sources.join(", ")}; wiki not written${out.candidate_file ? ` -> ${out.candidate_file}` : ""}`);
    for (const c of out.candidates.slice(0, 30)) lines.push(`  ${c.proposed_id} [${c.corpus}/${c.recommendation}] — ${c.title} (${basename(c.provenance.source)}): ${c.justification}`);
    if (out.excluded?.length) lines.push(`  excluded ${out.excluded.length}: ${out.excluded.map((e) => e.title).join("; ")}`);
  } else if (sub === "exclude") {
    lines.push(out.already
      ? `casu rag exclude: ${out.exclusion.proposed_id} already recorded (${out.exclusion.by} ${out.exclusion.date}: ${out.exclusion.reason})`
      : `casu rag exclude: recorded ${out.exclusion.proposed_id} (${out.exclusion.by} ${out.exclusion.date}: ${out.exclusion.reason}) -> ${out.file}; propose will not re-surface it`);
  } else if (sub === "exclusions") {
    lines.push(`casu rag exclusions: ${out.count} recorded -> ${out.file}`);
    for (const e of out.exclusions) lines.push(`  ${e.proposed_id} (${e.by || "oz"} ${e.date || ""}): ${e.reason || ""}`);
  } else if (sub === "doctor") {
    lines.push(`casu rag doctor: ${out.nodes} nodes indexed_at=${out.indexed_at} stale=${out.stale} flags=${JSON.stringify(out.counts)}`);
    for (const f of out.flags) lines.push(`  ${f.kind} ${f.node || ""}: ${f.detail} (${f.deadline})`);
  } else lines.push(JSON.stringify(out, null, 2));
  return lines.join("\n");
}

/**
 * cli dispatch for `casu rag <sub> ...`. opts carry workpaths +
 * test overrides. returns plain object; casu.js renders json/human.
 */
export async function ragCli(args, opts = {}) {
  const [sub, ...rest] = args;
  const flag = (name) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : null; };
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    if (["--corpus", "--scope", "--limit", "--topic", "--cadence", "--provenance", "--reason", "--by",
      "--since", "--until", "--out", "--model", "--provider", "--types", "--salience", "--scan",
      "--prompt-version", "--canon-threshold"].includes(rest[i])) { i++; continue; }
    if (rest[i].startsWith("--")) continue;
    positional.push(rest[i]);
  }
  const common = { ...opts, scope: flag("--scope") || undefined,
    corpus: flag("--corpus") || undefined,
    provenance: flag("--provenance") || undefined,
    includeTwins: rest.includes("--include-twins") || undefined,
    twinsOnly: rest.includes("--twins-only") || undefined,
    limit: flag("--limit") ? Number(flag("--limit")) : undefined };
  if (common.scope && !["public", "internal", "private"].includes(common.scope))
    return { error: `--scope must be public|internal|private` };
  if (common.provenance && common.provenance.split(",").map((s) => s.trim())
      .some((t) => t && !PROVENANCE_FILTERS.includes(t)))
    return { error: `--provenance must be ${PROVENANCE_FILTERS.join("|")} (comma list = or)` };
  if (sub === "index") {
    const index = await buildIndex({ ...opts, embed: !rest.includes("--no-embed") });
    return { ...index.meta, index_path: index.meta.index_path || indexPath(opts) };
  }
  if (sub === "scan") {
    const { scan } = await import("./rag-scan.js");
    const list = (name) => flag(name) ? flag(name).split(",").map((s) => s.trim()).filter(Boolean) : undefined;
    return scan(positional[0], { ...opts,
      since: flag("--since") || undefined, until: flag("--until") || undefined,
      full: rest.includes("--full") || undefined,
      dryRun: rest.includes("--dry-run") || undefined,
      noWatermark: rest.includes("--no-watermark") || undefined,
      out: flag("--out") || undefined,
      model: flag("--model") || undefined,
      provider: flag("--provider") || undefined,
      promptVersion: flag("--prompt-version") ? Number(flag("--prompt-version")) : undefined,
      types: list("--types"), salience: list("--salience"),
      limit: flag("--limit") ? Number(flag("--limit")) : undefined });
  }
  if (sub === "propose" && flag("--scan")) {
    const { proposeFromScan } = await import("./rag-scan.js");
    return proposeFromScan(flag("--scan"), { ...opts,
      canonThreshold: flag("--canon-threshold") ? Number(flag("--canon-threshold")) : undefined,
      out: flag("--out") || undefined });
  }
  if (sub === "propose")
    return propose({ ...opts, cadence: flag("--cadence") || "daily", write: !opts.json });
  if (sub === "exclude")
    return recordExclusion(opts, { proposed_id: positional[0],
      reason: flag("--reason") || undefined, by: flag("--by") || undefined });
  if (sub === "exclusions")
    return { exclusions: loadExclusions(opts), file: exclusionsPath(opts),
      count: loadExclusions(opts).length };
  const index = loadIndex(opts) || await buildIndex({ ...opts, embed: false, write: false });
  const ephemeral = !loadIndex(opts);
  const note = ephemeral ? { index_note: "no index file; built in-memory BM25-only, run casu rag index" } : {};
  if (sub === "search") {
    if (!positional.length) return { error: "usage: casu rag search <query> [--corpus casu|wiki|docs|both] [--scope public|internal|private] [--provenance oz|tacitus|joint|external|legacy|synthesis|unratified-inferred|inferred|explicit-twin|derived-twin] [--include-twins|--twins-only] [--limit N]" };
    return { ...await search(index, positional.join(" "), common), ...note };
  }
  if (sub === "related") {
    if (!positional.length) return { error: "usage: casu rag related <id>" };
    return { ...await related(index, positional[0], common), ...note };
  }
  if (sub === "node") {
    if (!positional.length) return { error: "usage: casu rag node <id>" };
    return { ...getNode(index, positional[0], common), ...note };
  }
  if (sub === "bootstrap")
    return { ...await bootstrap(index, { ...common, topic: flag("--topic") || undefined, task: positional }), ...note };
  if (sub === "doctor") return { ...await ragDoctor(index, common), ...note };
  return { error: "usage: casu rag index [--no-embed] | search <query> [--corpus casu|wiki|docs|both] [--scope public|internal|private] [--provenance <origin|unratified-inferred|...>] [--include-twins|--twins-only] [--limit N] | related <id> [--provenance ...] | node <id> | bootstrap [--topic X] [task...] [--scope ...] | scan <body> [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--full] [--dry-run] [--out file] [--model m] [--provider p] [--prompt-version N] | propose --cadence daily|weekly|monthly | propose --scan <file> [--out file] [--canon-threshold X] | exclude <proposed_id> [--reason <text>] | exclusions | doctor [--json]" };
}
