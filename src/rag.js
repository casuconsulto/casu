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
 * verbs: index|search|related|node|bootstrap|propose|doctor.
 * scope: default private (local cli/agent use); --scope public returns
 * zero private/internal nodes, no titles/counts of them.
 */
import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync, statSync } from "node:fs";
import { join, dirname, resolve, relative, basename } from "node:path";
import { homedir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

export const EMBED_MODEL = "gemini-embedding-001";
export const STATUS_WEIGHT = { current: 1, ephemeral: 0.7, draft: 0.6, superseded: 0.35, archived: 0.3, excluded: 0.2 };
export const ORIGIN_WEIGHT = { oz: 1, joint: 0.9, external: 0.8, legacy: 0.75, tacitus: 0.7 };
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
  const corpus = raw.corpus === "wiki" || raw.corpus === "living-wiki" ? "living-wiki" : "casu";
  const legacyId = raw.legacy_id || (raw.id && /^[a-z][\w-]*:/.test(raw.id) && !raw.id.startsWith("wiki:") && !raw.id.startsWith("casu:") ? raw.id : null);
  let id = String(raw.id || "");
  if (corpus === "living-wiki") id = normalizeWikiId(id);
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
      origin: ["oz", "tacitus", "joint", "external", "legacy"].includes(prov.origin) ? prov.origin : "legacy",
      source: prov.source || raw.source_path || null,
      genesis: prov.genesis || null,
      ...(prov.date ? { date: String(prov.date) } : {}),
    },
    topics, relations, aliases,
    created: raw.created ? String(raw.created) : prov.date ? String(prov.date) : null,
    updated: raw.updated ? String(raw.updated) : raw.last_verified ? String(raw.last_verified) : prov.date ? String(prov.date) : null,
    fields: { ...(raw.fields || {}), ...(legacyId ? { legacy_id: legacyId } : {}) },
    body: String(raw.body || "").trim(),
    source_path: raw.source_path || null,
    source_commit: raw.source_commit || null,
  };
  node.content_hash = hashText(JSON.stringify({ ...node, source_commit: null }));
  return node;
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
      id, corpus: "casu", kind, title: data.title || titleOf(body, id),
      summary: data.summary || firstPara(body),
      visibility: data.visibility, status: data.status || "current",
      provenance: { origin: /^provenance:\s*oz\b/m.test(body) ? "oz" : "joint",
        source: rel, genesis: "committed-file" },
      topics: data.topics || [], relations: data.relations || [], aliases: data.aliases || [],
      body, source_path: rel, source_commit: head,
      fields: { uncommitted: dirty.has(rel), ...extra },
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
    if (nodes.length > nodeBefore) { nodes.at(-1).relations = rels; nodes.at(-1).content_hash = hashText(JSON.stringify({ ...nodes.at(-1), source_commit: null, content_hash: null })); }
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
          summary: [p.type, p.tier, p.canonical_host, p.preview_host, p.notes].filter(Boolean).join(" · ").slice(0, 320),
          visibility: "public", status: "current",
          provenance: { origin: "joint", source: registryPath, genesis: "registry" },
          body: [`project ${name}`, `canonical: ${p.canonical_host || "none"}`,
            `preview: ${p.preview_host || "none"}`, `source_dir: ${p.source_dir || "unknown"}`,
            p.notes || ""].join("\n"),
          source_path: registryPath, source_commit: head,
          fields: { canonical_host: p.canonical_host || null, preview_host: p.preview_host || null,
            source_dir: p.source_dir || null, preview_mode: p.preview_mode || null },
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
  for (const f of listMd(nodesDir)) {
    const text = readMd(nodesDir, f); if (text === null) continue;
    const { data, body } = parseFrontmatter(text);
    const rel = `wiki/nodes/${f}`;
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

/** default index path: CASU_RAG_INDEX or ~/.cache/casu/rag-index.json. */
export function indexPath(opts = {}) {
  return resolve(expandHome(opts.indexPath || process.env.CASU_RAG_INDEX ||
    join(homedir(), ".cache/casu/rag-index.json")));
}

/**
 * default embedder: env GEMINI_API_KEY/CASU_EMBED_API_KEY direct fetch,
 * else scripts/embed-gemini.py (dynamic_credentials surrogate). throws
 * with a secret-free reason on failure; caller labels unavailable.
 */
export async function defaultEmbedder(texts, opts = {}) {
  const key = process.env.CASU_EMBED_API_KEY || process.env.GEMINI_API_KEY;
  if (key) {
    const vectors = [];
    for (const text of texts) {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${EMBED_MODEL}:embedContent`,
        { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({ model: `models/${EMBED_MODEL}`,
            content: { parts: [{ text }] }, outputDimensionality: 256 }) });
      if (!res.ok) throw new Error(`gemini embedContent http ${res.status}`);
      const data = await res.json();
      if (!data.embedding?.values) throw new Error("gemini embedContent: no embedding.values");
      vectors.push(data.embedding.values);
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
  const casu = collectCasu(opts), wiki = collectWiki(opts);
  const nodes = [...casu.nodes, ...wiki.nodes];
  const chunks = nodes.flatMap((n) => chunkNode(n));
  const path = indexPath(opts);
  let prev = null;
  if (existsSync(path)) { try { prev = JSON.parse(readFileSync(path, "utf8")); } catch { prev = null; } }
  const prevVectors = new Map();
  for (const c of prev?.chunks || []) if (c.vector) prevVectors.set(c.hash, c.vector);
  let embeddings = { status: "unavailable", reason: "disabled (--no-embed)", model: EMBED_MODEL, embedded: 0, reused: 0 };
  if (opts.embed !== false) {
    const need = chunks.filter((c) => !prevVectors.has(c.hash));
    for (const c of chunks) if (prevVectors.has(c.hash)) c.vector = prevVectors.get(c.hash);
    embeddings.reused = chunks.length - need.length;
    try {
      if (need.length) {
        const embedder = opts.embedder || defaultEmbedder;
        const BATCH = 32;
        for (let i = 0; i < need.length; i += BATCH) {
          const slice = need.slice(i, i + BATCH);
          const { vectors } = await embedder(slice.map((c) => c.text.slice(0, 8000)));
          slice.forEach((c, j) => { c.vector = vectors[j]; });
        }
      }
      embeddings = { status: "ok", model: EMBED_MODEL, embedded: need.length, reused: embeddings.reused };
    } catch (e) {
      for (const c of chunks) if (!prevVectors.has(c.hash)) delete c.vector;
      embeddings = { status: "unavailable", reason: String(e.message || e).slice(0, 300),
        model: EMBED_MODEL, embedded: 0, reused: embeddings.reused };
    }
  } else {
    for (const c of chunks) if (prevVectors.has(c.hash)) { c.vector = prevVectors.get(c.hash); embeddings.reused++; }
    if (embeddings.reused) embeddings = { status: "reused-only", reason: "--no-embed; prior vectors reused by hash",
      model: EMBED_MODEL, embedded: 0, reused: embeddings.reused };
  }
  const index = {
    meta: { version: 1, indexed_at: new Date().toISOString(), embeddings,
      source_commits: { casu: casu.head, "living-wiki": wiki.head },
      casu_root: casu.root, wiki_dir: wiki.wikiDir, wiki_present: wiki.present,
      counts: { nodes: nodes.length, chunks: chunks.length,
        casu: casu.nodes.length, wiki: wiki.nodes.length, registry_projects: casu.registryProjects } },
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

function resultRow(node, score, why, index, stale) {
  return { id: node.id, corpus: node.corpus, kind: node.kind, title: node.title,
    summary: node.summary, visibility: node.visibility, status: node.status,
    provenance: node.provenance, score: Number(score.toFixed(4)), why,
    source_path: node.source_path, source_commit: node.source_commit,
    indexed_at: index?.meta.indexed_at || null, stale: stale.stale,
    ...(stale.warnings.length ? { stale_warnings: stale.warnings } : {}),
    ...(node.fields.uncommitted ? { uncommitted: true } : {}) };
}

/**
 * search: BM25 + graph-neighbor boost + semantic (when vectors +
 * embedder available). ranking relevance x status x provenance.
 * superseded only with replacement attached (and in scope).
 */
export async function search(index, query, opts = {}) {
  const scope = opts.scope || "private", limit = opts.limit || 10;
  const stale = staleness(index, opts);
  const nodes = index.nodes.filter((n) => inScope(n, scope) && corpusOk(n, opts.corpus));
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
      const { vectors } = await embedder([String(query)]);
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
  const rows = [];
  for (const [id, hit] of scores) {
    const n = byId.get(id); if (!n || !visible.has(id)) continue;
    const weighted = hit.score * (STATUS_WEIGHT[n.status] ?? 0.5) * (ORIGIN_WEIGHT[n.provenance.origin] ?? 0.7);
    const row = resultRow(n, weighted, hit.why, index, stale);
    if (n.status === "superseded") {
      const rep = replacementFor(n, index.nodes, map);
      if (!rep || !inScope(rep, scope)) continue; // never bare superseded
      row.replacement = { id: rep.id, title: rep.title, status: rep.status, summary: rep.summary };
      row.why = [...row.why, "superseded: replacement attached"];
    }
    rows.push(row);
  }
  rows.sort((a, b) => b.score - a.score);
  return { query, corpus: opts.corpus || "both", scope, semantic,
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
  const rows = [...hits.values()]
    .map(({ node: n, score, why }) => resultRow(n,
      score * (STATUS_WEIGHT[n.status] ?? 0.5) * (ORIGIN_WEIGHT[n.provenance.origin] ?? 0.7), why, index, stale))
    .sort((a, b) => b.score - a.score).slice(0, limit);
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
  const out = { ...node, relations: node.relations.map((r) => rel(r, "out")), incoming,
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
      proposed_id: "wiki:topic/recovery-health-schedule", visibility: "private",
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
 * propose: routed candidates from recent ~/memory daily files +
 * MEMORY.md headings not already nodes in either corpus. proposes
 * only; never writes either corpus. excluded headings recorded with
 * reasons. opts: {cadence, memoryDir, memoryFile, wikiDir, casuRoot,
 * nodes, write, outDir, now}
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
 * near-duplicate topics. scope private (local audit view).
 */
export async function ragDoctor(index, opts = {}) {
  const flags = [];
  const flag = (kind, node, detail) => flags.push({ kind, node: node || null, detail,
    deadline: kind === "private-reachable-from-public" ? "immediate" : "preview: generous; review at promotion" });
  const stale = staleness(index, opts);
  if (!index) flag("index-stale", null, "no index; run casu rag index");
  else for (const w of stale.warnings) flag("index-stale", null, w);
  if (index?.meta.embeddings?.status === "unavailable")
    flag("embeddings-unavailable", null, index.meta.embeddings.reason || "unknown");
  const nodes = index?.nodes || [];
  const map = aliasMap(nodes);
  const incoming = new Set();
  for (const n of nodes) for (const r of n.relations) { const t = map.get(r.to); if (t) incoming.add(t.id); }
  for (const n of nodes) {
    for (const r of n.relations) if (!map.get(r.to))
      flag("dangling-relation", n.id, `${r.verb} -> ${r.to} resolves to nothing`);
    for (const t of n.topics) if (!map.get(t))
      flag("dangling-relation", n.id, `topic ${t} has no topic node (ephemeral-first: create or merge)`);
    const structural = ["kb-topic", "spec", "doc", "index", "project", "workpath"].includes(n.kind);
    if (!structural && !n.relations.length && !n.topics.length && !incoming.has(n.id))
      flag("orphan", n.id, "no relations, no topics, nothing points at it");
    const synthesized = n.fields.synthesized || ["synthesized", "generated", "synthesis"].includes(n.provenance.genesis) ||
      (n.corpus === "living-wiki" && n.provenance.origin === "tacitus" && !n.fields.raw);
    const hasSource = (n.provenance.source && n.provenance.source !== n.source_path) ||
      n.relations.some((r) => ["derived-from", "evidence", "evidence-for", "about", "composed-of", "mirrors"].includes(r.verb));
    if (synthesized && !hasSource)
      flag("synthesized-without-source", n.id, "synthesized/tacitus-origin node with no raw source or dated conversation pointer");
    if (n.visibility === "public")
      for (const r of n.relations) { const t = map.get(r.to);
        if (t && t.visibility !== "public")
          flag("private-reachable-from-public", n.id, `public node edge ${r.verb} -> ${t.visibility} ${t.id}; public rendering must not traverse/count it`); }
  }
  // public-scope leak self-test: search must return zero non-public
  if (index) {
    const probe = await search(index, "the", { ...opts, scope: "public", limit: 50, embed: false });
    for (const r of probe.results) if (r.visibility !== "public")
      flag("private-reachable-from-public", r.id, "public-scope search returned non-public node");
  }
  const topics = nodes.filter((n) => n.kind === "topic");
  const topicTokens = new Map();
  for (const n of nodes) for (const t of n.topics) topicTokens.set(t, (topicTokens.get(t) || 0) + 1);
  const topicIds = [...new Set([...topics.map((n) => n.id), ...topicTokens.keys()])];
  for (let i = 0; i < topicIds.length; i++) for (let j = i + 1; j < topicIds.length; j++) {
    const a = new Set(slug(topicIds[i].split("/").pop()).split("-"));
    const b = new Set(slug(topicIds[j].split("/").pop()).split("-"));
    const inter = [...a].filter((x) => b.has(x)).length;
    const jaccard = inter / new Set([...a, ...b]).size;
    if (jaccard >= 0.5 && a.size && b.size)
      flag("near-duplicate-topic", topicIds[i], `near-duplicate of ${topicIds[j]} (jaccard ${jaccard.toFixed(2)}); merge candidate`);
  }
  const counts = {};
  for (const f of flags) counts[f.kind] = (counts[f.kind] || 0) + 1;
  return { indexed_at: index?.meta.indexed_at || null, stale: stale.stale,
    nodes: nodes.length, counts, flags };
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
    return n && inScope(n, scope) ? { id: n.id, title: n.title, summary: n.summary } : null; };
  const rules = ["casu:kb/process", "casu:kb/rag", "casu:docs/rag-living-wiki-spec"]
    .map(pick).filter(Boolean);
  const task = [opts.topic, ...(opts.task || [])].filter(Boolean).join(" ");
  const relevant = task ? (await search(index, task, { ...opts, scope, limit: opts.limit || 8 })).results : [];
  const openQuestions = index.nodes
    .filter((n) => n.kind === "question" && inScope(n, scope) && n.status !== "superseded")
    .map((n) => ({ id: n.id, title: n.title, summary: n.summary, status: n.status, visibility: n.visibility }));
  const counts = { nodes: index.meta.counts.nodes, casu: index.meta.counts.casu,
    wiki: scope === "public" ? index.nodes.filter((n) => n.corpus === "living-wiki" && n.visibility === "public").length
      : index.meta.counts.wiki,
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
    lines.push(`casu rag index: ${out.counts.nodes} nodes (${out.counts.casu} casu, ${out.counts.wiki} wiki, ${out.counts.registry_projects} registry projects), ${out.counts.chunks} chunks`);
    lines.push(`  embeddings: ${out.embeddings.status}${out.embeddings.reason ? ` (${out.embeddings.reason})` : ""} model=${out.embeddings.model} embedded=${out.embeddings.embedded} reused=${out.embeddings.reused}`);
    lines.push(`  indexed_at=${out.indexed_at} casu=${out.source_commits.casu?.slice(0, 8)} wiki=${out.source_commits["living-wiki"]?.slice(0, 8)} -> ${out.index_path}`);
  } else if (sub === "search" || sub === "related") {
    lines.push(`casu rag ${sub}${out.query ? ` "${out.query}"` : ` ${out.id}`}: ${out.count} result(s) scope=${out.scope}${out.semantic ? ` semantic=${out.semantic}` : ""} indexed_at=${out.indexed_at}${staleNote}`);
    for (const r of out.results) {
      lines.push(`  [${r.score}] ${r.id} (${r.corpus}/${r.kind}/${r.visibility}/${r.status}, ${r.provenance.origin}) ${r.title}`);
      if (r.summary) lines.push(`      ${r.summary.slice(0, 160)}`);
      lines.push(`      why: ${r.why.join("; ")}${r.uncommitted ? " [uncommitted]" : ""}`);
      if (r.replacement) lines.push(`      superseded -> replacement ${r.replacement.id}: ${r.replacement.title}`);
    }
  } else if (sub === "node") {
    lines.push(`${out.id} (${out.corpus}/${out.kind}/${out.visibility}/${out.status}) ${out.title}`);
    if (out.delta) lines.push(`  delta: ${out.delta.resolved_from} -> ${out.delta.canonical}: ${out.delta.note}`);
    lines.push(`  summary: ${out.summary}`);
    lines.push(`  provenance: ${JSON.stringify(out.provenance)} source=${out.source_path}@${out.source_commit?.slice(0, 8)} indexed_at=${out.indexed_at}${staleNote}`);
    for (const r of out.relations) lines.push(`  -> ${r.verb} ${r.to}${r.title ? ` (${r.title})` : r.dangling ? " [dangling]" : ""}`);
    for (const r of out.incoming || []) lines.push(`  <- ${r.verb} ${r.to}${r.title ? ` (${r.title})` : ""}`);
    if (out.replacement) lines.push(`  superseded -> replacement ${out.replacement.id}: ${out.replacement.title}`);
    lines.push("", out.body);
  } else if (sub === "bootstrap") {
    lines.push(`casu rag bootstrap scope=${out.scope} indexed_at=${out.indexed_at} embeddings=${out.embeddings.status}${staleNote}`);
    lines.push("rules:"); for (const r of out.rules) lines.push(`  ${r.id}: ${r.summary.slice(0, 200)}`);
    lines.push(`active fronts: ${JSON.stringify(out.active_fronts.counts)} — ${out.active_fronts.note}`);
    if (out.relevant.length) { lines.push(`relevant${out.task ? ` to "${out.task}"` : ""}:`);
      for (const r of out.relevant) lines.push(`  [${r.score}] ${r.id} (${r.visibility}/${r.status}) ${r.title} — why: ${r.why.join("; ")}`); }
    lines.push("open questions:");
    for (const q of out.open_questions) lines.push(`  ${q.id} (${q.status}/${q.visibility}): ${q.title}`);
    if (!out.open_questions.length) lines.push("  none in scope");
  } else if (sub === "propose") {
    lines.push(`casu rag propose ${out.cadence} ${out.date}: ${out.count} candidate(s) from ${out.sources.join(", ")}; wiki not written${out.candidate_file ? ` -> ${out.candidate_file}` : ""}`);
    for (const c of out.candidates.slice(0, 30)) lines.push(`  ${c.proposed_id} [${c.corpus}/${c.recommendation}] — ${c.title} (${basename(c.provenance.source)}): ${c.justification}`);
    if (out.excluded?.length) lines.push(`  excluded ${out.excluded.length}: ${out.excluded.map((e) => e.title).join("; ")}`);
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
    if (["--corpus", "--scope", "--limit", "--topic", "--cadence"].includes(rest[i])) { i++; continue; }
    if (rest[i].startsWith("--")) continue;
    positional.push(rest[i]);
  }
  const common = { ...opts, scope: flag("--scope") || undefined,
    corpus: flag("--corpus") || undefined,
    limit: flag("--limit") ? Number(flag("--limit")) : undefined };
  if (common.scope && !["public", "internal", "private"].includes(common.scope))
    return { error: `--scope must be public|internal|private` };
  if (sub === "index") {
    const index = await buildIndex({ ...opts, embed: !rest.includes("--no-embed") });
    return { ...index.meta, index_path: index.meta.index_path || indexPath(opts) };
  }
  if (sub === "propose")
    return propose({ ...opts, cadence: flag("--cadence") || "daily", write: !opts.json });
  const index = loadIndex(opts) || await buildIndex({ ...opts, embed: false, write: false });
  const ephemeral = !loadIndex(opts);
  const note = ephemeral ? { index_note: "no index file; built in-memory BM25-only, run casu rag index" } : {};
  if (sub === "search") {
    if (!positional.length) return { error: "usage: casu rag search <query> [--corpus casu|wiki|both] [--scope public|internal|private] [--limit N]" };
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
  return { error: "usage: casu rag index [--no-embed] | search <query> [--corpus casu|wiki|both] [--scope public|internal|private] [--limit N] | related <id> | node <id> | bootstrap [--topic X] [task...] [--scope ...] | propose --cadence daily|weekly|monthly | doctor [--json]" };
}
