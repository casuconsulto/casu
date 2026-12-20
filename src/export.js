/**
 * export/import: portable map + rebuild strategy for the agentic
 * knowledge store (oz 2026-12-20), NOT a data dump. `casu export`
 * writes a manifest (json + human md summary): stores/corpora map
 * (casu kb/docs/index/workpaths, registry projects, living wiki
 * nodes/raw), sources (repo remotes, local paths, branch, HEAD),
 * node schema, provenance rules, exact rebuild steps (clone, casu
 * rag index, gemini-embedding-001 dim 256, chunking), per-file
 * sha256 + node content hashes, counts. no node bodies, titles, or
 * summaries anywhere in the manifest — hashes + pointers only, so
 * restore verifies against the real sources in git.
 * classification: default scope private — manifest carries private
 * node ids + hashes, so it is marked private, written 0600 under
 * ~/.cache/casu/exports/<date>/, refused inside the public casu
 * repo, never committed. --scope public strips private/internal
 * material entirely (wiki store withheld: no ids, titles, or
 * counts) and runs a leak check before writing.
 * `casu import <manifest>` dry-run by default: verify hashes vs
 * present sources, report missing/diverged/extra, plan rebuild.
 * --apply clones missing repos, checks out manifest HEADs,
 * reindexes rag, runs rag doctor. diverged private material is
 * never overwritten without --force-diverged. private node content
 * is never printed. kb export-import.
 */
import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync, statSync, rmSync, chmodSync } from "node:fs";
import { join, dirname, resolve, relative, basename } from "node:path";
import { homedir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { collectCasu, collectWiki, hashText, expandHome, EMBED_MODEL, indexPath } from "./rag.js";

export const EXPORT_VERSION = 1;
export const NODE_FIELDS = ["id", "corpus", "kind", "title", "summary", "visibility",
  "status", "provenance{origin,source,genesis,date?}", "topics[]",
  "relations[{verb,to,note?}]", "aliases[]", "created", "updated", "fields{}",
  "body", "source_path", "source_commit", "content_hash"];
export const PROVENANCE_RULES = [
  "files + git are truth; the rag index is disposable and rebuildable, an index-only fact is a bug",
  "casu corpus = operational memory (work), public by default, mechanical from committed kb/docs/index/workpaths/registry",
  "living wiki = oz + working relationship (friend), private by default, repo casuconsulto/living-wiki is PRIVATE",
  "every node carries provenance{origin: oz|tacitus|joint|external|legacy, source, genesis}; synthesized nodes need a raw source or dated conversation pointer",
  "slug ids namespaced (casu:kb/<topic>, wiki:<kind>/<slug>); legacy ids retained as alias + fields.legacy_id, never reused for a different node",
  "status current>ephemeral>draft>superseded>archived>excluded; superseded is only ever returned with its replacement attached",
  "public scope returns zero private/internal nodes and no titles/counts of them; private material is published deliberately, node by node",
  "export manifest is a map, not a dump: ids + hashes + pointers only; private-scope manifests stay local/private, never in a public repo",
];

/** portable ~/ form for paths under home, else as-is. */
export function portablePath(p) {
  const abs = resolve(p), home = homedir();
  return abs === home ? "~" : abs.startsWith(home + "/") ? "~" + abs.slice(home.length) : abs;
}
function git(dir, args) {
  try { return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).trim() || null; }
  catch { return null; }
}
/** normalize a git remote to https clone url (ssh git@github.com:o/r -> https). */
export function cloneUrl(remote) {
  if (!remote) return null;
  const m = /^git@github\.com:(.+?)(?:\.git)?$/.exec(remote.trim());
  return m ? `https://github.com/${m[1]}.git` : remote.trim();
}
function repoSource(dir) {
  const present = existsSync(dir);
  const isRepo = present && existsSync(join(dir, ".git"));
  if (!isRepo) return { type: "git", local_path: portablePath(dir), present,
    remote: null, branch: null, head: null, dirty_count: null };
  // head/remote from .git files (no exec); one status call for branch+dirty
  let head = null, branch = null, remote = null;
  try {
    const headRef = readFileSync(join(dir, ".git", "HEAD"), "utf8").trim();
    const m = /^ref: refs\/heads\/(.+)$/.exec(headRef);
    if (m) { branch = m[1];
      try { head = readFileSync(join(dir, ".git", "refs", "heads", branch), "utf8").trim(); }
      catch { const packed = readFileSync(join(dir, ".git", "packed-refs"), "utf8");
        head = new RegExp(`^([0-9a-f]{40}) refs/heads/${branch}$`, "m").exec(packed)?.[1] || null; }
    } else head = headRef;
    const cfg = readFileSync(join(dir, ".git", "config"), "utf8");
    remote = cloneUrl(/\[remote "origin"\][^[]*?url = ([^\n]+)/s.exec(cfg)?.[1]?.trim());
  } catch { /* fall through to git below */ }
  if (!head) head = git(dir, ["rev-parse", "HEAD"]);
  if (!remote) remote = cloneUrl(git(dir, ["remote", "get-url", "origin"]));
  const status = git(dir, ["status", "--porcelain=v2", "--branch"]);
  let dirty = null;
  if (status !== null) { dirty = 0;
    for (const line of status.split("\n")) {
      if (line.startsWith("# branch.head ")) branch = branch || line.slice(14).trim();
      else if (line && !line.startsWith("#")) dirty++;
    } }
  return { type: "git", local_path: portablePath(dir), present, remote, branch, head, dirty_count: dirty };
}
function fileEntry(root, rel, node) {
  const abs = join(root, rel);
  let bytes = null, sha256 = null;
  try { const buf = readFileSync(abs); bytes = buf.length; sha256 = createHash("sha256").update(buf).digest("hex"); } catch { /* missing */ }
  return { path: rel, sha256, bytes,
    ...(node ? { node_id: node.id, kind: node.kind, visibility: node.visibility,
      status: node.status, content_hash: node.content_hash } : {}) };
}
function countsBy(items, key) {
  const out = {};
  for (const i of items) out[i[key]] = (out[i[key]] || 0) + 1;
  return out;
}
function storeCounts(files, nodes) {
  return { files: files.length, nodes: nodes.length,
    by_visibility: countsBy(nodes, "visibility"), by_kind: countsBy(nodes, "kind") };
}

/**
 * build the export manifest. opts: {scope: private|public, casuRoot,
 * wikiDir, registryPath, workpaths, now}. pure read; writes nothing.
 */
export function buildExport(opts = {}) {
  const scope = opts.scope === "public" ? "public" : "private";
  const casu = collectCasu(opts), wiki = collectWiki(opts);
  const registryPath = resolve(expandHome(opts.registryPath || process.env.CASU_REGISTRY ||
    join(homedir(), "workspace/deploy-budget/registry.json")));
  const registryDir = dirname(registryPath);
  const inScope = (n) => scope === "private" || n.visibility === "public";

  // casu store: kb/docs/index files + synthetic workpath nodes
  const casuFileNodes = casu.nodes.filter((n) => inScope(n) && n.kind !== "project" &&
    n.source_path && !n.source_path.startsWith("/") && n.kind !== "workpath");
  const seen = new Set();
  const casuFiles = [];
  for (const n of casuFileNodes) {
    if (seen.has(n.source_path)) continue;
    seen.add(n.source_path);
    casuFiles.push(fileEntry(casu.root, n.source_path, n));
  }
  casuFiles.sort((a, b) => a.path.localeCompare(b.path));
  const workpathNodes = casu.nodes.filter((n) => n.kind === "workpath" && inScope(n))
    .map((n) => ({ node_id: n.id, kind: n.kind, visibility: n.visibility, status: n.status,
      source_path: n.source_path, content_hash: n.content_hash }))
    .sort((a, b) => a.node_id.localeCompare(b.node_id));
  const casuSource = repoSource(casu.root);
  const casuStore = {
    id: "casu", corpus: "casu", classification: "public",
    description: "operational memory (work): kb topics, docs/specs, index.md files, workpaths from src/casu.js WORKPATHS",
    source: casuSource, roots: ["kb/*.md", "docs/*.md", "index.md", "*/index.md", "src/casu.js (WORKPATHS)"],
    counts: storeCounts(casuFiles, [...casuFileNodes, ...workpathNodes]),
    files: casuFiles, synthetic_nodes: workpathNodes,
    rebuild: [
      `git clone ${casuSource.remote || "https://github.com/casuconsulto/casu.git"} ${casuSource.local_path}`,
      `git -C ${casuSource.local_path} checkout ${casuSource.head || "<head>"}`,
      "bun test  # in casu repo; counts read, not conclusion alone",
    ],
  };

  // registry store: deploy-budget registry.json + project nodes
  const projectNodes = casu.nodes.filter((n) => n.kind === "project" && inScope(n))
    .map((n) => ({ node_id: n.id, kind: n.kind, visibility: n.visibility, status: n.status,
      content_hash: n.content_hash }))
    .sort((a, b) => a.node_id.localeCompare(b.node_id));
  const regSource = repoSource(registryDir);
  const registryStore = {
    id: "registry", corpus: "casu", classification: "public",
    description: "deployment registry manifests (deploy-budget registry.json, manifest_version 1); projects become casu:project/* nodes",
    source: { ...regSource, file: portablePath(registryPath) },
    roots: [basename(registryPath)],
    counts: storeCounts([fileEntry(registryDir, basename(registryPath), null)], projectNodes),
    files: [fileEntry(registryDir, basename(registryPath), null)],
    synthetic_nodes: projectNodes,
    rebuild: [
      `git clone ${regSource.remote || "https://github.com/casuconsulto/deploy-budget.git"} ${regSource.local_path}`,
      `git -C ${regSource.local_path} checkout ${regSource.head || "<head>"}`,
      "# registry.json is read by casu (CASU_REGISTRY override); never hand-reinvented",
    ],
  };

  // living wiki store: private. public scope withholds it entirely.
  let wikiStore;
  if (scope === "public") {
    wikiStore = { id: "living-wiki", corpus: "living-wiki", classification: "private",
      withheld: true,
      note: "private store exists; ids, titles, counts, hashes, and HEAD withheld from public-scope export. use a private-scope export (local only) for restore." };
  } else {
    const wikiNodes = wiki.nodes;
    const wikiFiles = [];
    const wseen = new Set();
    for (const n of wikiNodes) {
      if (!n.source_path || wseen.has(n.source_path)) continue;
      wseen.add(n.source_path);
      wikiFiles.push(fileEntry(wiki.wikiDir, n.source_path, n));
    }
    wikiFiles.sort((a, b) => a.path.localeCompare(b.path));
    const wikiSource = repoSource(wiki.wikiDir);
    wikiStore = {
      id: "living-wiki", corpus: "living-wiki", classification: "private",
      description: "memory about oz + the working relationship (friend): wiki/nodes/*.md yaml frontmatter + raw/ inputs. PRIVATE repo; manifest carries ids+hashes only, no titles/summaries/bodies",
      source: wikiSource, roots: ["wiki/nodes/*.md", "raw/*.md"],
      counts: storeCounts(wikiFiles, wikiNodes),
      files: wikiFiles, synthetic_nodes: [],
      rebuild: [
        `git clone ${wikiSource.remote || "https://github.com/casuconsulto/living-wiki.git"} ${wikiSource.local_path}  # PRIVATE repo: gh auth / ssh key with access required`,
        `git -C ${wikiSource.local_path} checkout ${wikiSource.head || "<head>"}`,
      ],
    };
  }

  // rag index snapshot: meta only, the index itself is disposable
  let indexMeta = null;
  try { indexMeta = JSON.parse(readFileSync(indexPath(opts), "utf8")).meta; } catch { /* no index yet */ }

  const stores = [casuStore, registryStore, wikiStore];
  const manifest = {
    kind: "casu-export", version: EXPORT_VERSION,
    exported_at: (opts.now ? new Date(opts.now) : new Date()).toISOString(),
    scope, classification: scope === "public" ? "public" : "private",
    classification_reason: scope === "public"
      ? "public scope: private/internal nodes stripped, wiki store withheld; leak-checked before write"
      : "contains private node ids + content hashes (no titles/summaries/bodies); keep local/private, never commit to a public repo",
    contains_content: false,
    strategy: "map + replication strategy, not a data dump: sources in git are truth; this manifest records where they live, at what commit, with what schema, and the exact commands to rebuild the derived index; hashes verify the restore",
    counts: {
      stores: stores.length,
      files: stores.reduce((a, s) => a + (s.counts?.files || 0), 0),
      nodes: stores.reduce((a, s) => a + (s.counts?.nodes || 0), 0),
      casu_nodes: casuStore.counts.nodes, registry_projects: registryStore.counts.nodes,
      ...(scope === "private" ? { wiki_nodes: wikiStore.counts.nodes } : {}),
    },
    schema: {
      node_schema: { version: 1, fields: NODE_FIELDS,
        visibility: ["public", "internal", "private"],
        status: ["current", "ephemeral", "draft", "superseded", "archived", "excluded"],
        provenance_origin: ["oz", "tacitus", "joint", "external", "legacy"],
        id_namespaces: ["casu:kb/<topic>", "casu:docs/<doc>", "casu:index/<where>",
          "casu:workpath/<name>", "casu:project/<name>", "wiki:<kind>/<slug>"] },
      chunking: { strategy: "summary chunk + heading sections; sections >2400 chars split into 2000-char windows",
        chunk_hash: "sha256 of chunk text; vectors reused incrementally by chunk hash" },
      embeddings: { provider: "gemini", model: EMBED_MODEL, output_dimensionality: 256,
        route: "scripts/embed-gemini.py (dynamic_credentials surrogate, provider custom.gemini) or direct fetch with GEMINI_API_KEY/CASU_EMBED_API_KEY; env names only, no secret values in manifest",
        failure_mode: "index still builds BM25-only, meta.embeddings labeled unavailable + reason, never faked" },
      retrieval: "BM25 + graph neighbors always on; semantic additive when vectors present; ranking relevance x status weight x provenance weight",
      index: { path: "~/.cache/casu/rag-index.json", disposable: true, version: 1,
        snapshot: indexMeta ? { indexed_at: indexMeta.indexed_at, counts: indexMeta.counts,
          embeddings: indexMeta.embeddings, source_commits: indexMeta.source_commits } : null },
    },
    provenance_rules: PROVENANCE_RULES,
    stores,
    rebuild: {
      prerequisites: ["bun", "git", "gh auth or ssh key with access to casuconsulto/living-wiki (private)",
        "gemini embeddings route: scripts/embed-gemini.py surrogate or GEMINI_API_KEY/CASU_EMBED_API_KEY (optional; BM25-only without)"],
      steps: [
        ...stores.flatMap((s) => s.rebuild || []),
        "casu rag index            # rebuild disposable index ~/.cache/casu/rag-index.json (embeddings gemini-embedding-001 dim 256; --no-embed for BM25-only)",
        "casu rag doctor           # flags: index-stale, dangling, orphan, private-reachable-from-public, synthesized-without-source",
        "casu import <manifest>    # dry-run verify hashes against restored sources; clean = restore proven",
        "casu doctor               # registry/doctor debt over restored registry",
      ],
    },
    verify: { hash_algorithm: "sha256", file_hash: "sha256 of raw file bytes",
      node_hash: "rag content_hash over normalized node (source_commit excluded)" },
  };
  manifest.verify.manifest_digest = manifestDigest(manifest);
  return manifest;
}

/** digest over the stable part of the manifest (tamper evidence). */
export function manifestDigest(manifest) {
  const { exported_at, verify, ...rest } = manifest;
  const { manifest_digest, ...verifyRest } = verify || {};
  return hashText(JSON.stringify({ ...rest, verify: verifyRest }));
}

/**
 * public-scope leak check: structural (any non-public visibility,
 * any wiki node id, classification) + forbidden strings (private
 * titles/body tokens the caller knows). returns leaks[]; empty=clean.
 */
export function publicLeakCheck(manifest, forbidden = []) {
  const leaks = [];
  if (manifest.classification !== "public") leaks.push(`classification is ${manifest.classification}, not public`);
  const text = JSON.stringify(manifest);
  for (const f of forbidden) if (f && text.includes(f)) leaks.push(`forbidden string present: ${String(f).slice(0, 40)}`);
  for (const store of manifest.stores || []) {
    for (const e of [...(store.files || []), ...(store.synthetic_nodes || [])]) {
      if (e.visibility && e.visibility !== "public")
        leaks.push(`${store.id}: non-public entry ${e.node_id || e.path} (${e.visibility})`);
      if (e.node_id?.startsWith("wiki:"))
        leaks.push(`${store.id}: wiki node id in public export: ${e.node_id}`);
    }
    if (store.id === "living-wiki" && (store.files?.length || store.counts))
      leaks.push("living-wiki store carries files/counts in public export");
  }
  return leaks;
}

/** human md summary. counts + pointers + rebuild only; no private ids/titles. */
export function formatExportMd(manifest) {
  const lines = [
    `# casu export — ${manifest.exported_at.slice(0, 10)}`,
    "",
    `classification: **${manifest.classification}** (${manifest.classification_reason})`,
    "",
    manifest.strategy + ".",
    "",
    "contains_content: false — no node bodies, titles, or summaries in this export; ids + sha256 hashes + source pointers only (json manifest).",
    "",
    "## stores",
    "",
  ];
  for (const s of manifest.stores) {
    if (s.withheld) { lines.push(`- ${s.id} [${s.classification}]: withheld from public scope — ${s.note}`); continue; }
    lines.push(`- ${s.id} [${s.classification}]: ${s.counts.files} files, ${s.counts.nodes} nodes ` +
      `(${Object.entries(s.counts.by_visibility).map(([k, v]) => `${k} ${v}`).join(", ")}) — ` +
      `${s.source.remote || "no remote"} @ ${(s.source.head || "no-head").slice(0, 12)} (${s.source.branch || "?"}) -> ${s.source.local_path}` +
      (s.source.dirty_count ? `, ${s.source.dirty_count} dirty path(s) at export` : ""));
  }
  lines.push("", "## schema + rebuild", "",
    `- node schema v${manifest.schema.node_schema.version}: ${manifest.schema.node_schema.fields.join(", ")}`,
    `- chunking: ${manifest.schema.chunking.strategy}`,
    `- embeddings: ${manifest.schema.embeddings.provider} ${manifest.schema.embeddings.model} dim ${manifest.schema.embeddings.output_dimensionality}; ${manifest.schema.embeddings.failure_mode}`,
    `- index: ${manifest.schema.index.path} (disposable)`,
    "", "prerequisites:", ...manifest.rebuild.prerequisites.map((p) => `- ${p}`),
    "", "rebuild steps:", ...manifest.rebuild.steps.map((s, i) => `${i + 1}. \`${s}\``),
    "", "## provenance rules", "", ...manifest.provenance_rules.map((r) => `- ${r}`),
    "", `manifest_digest: ${manifest.verify.manifest_digest}`, "");
  return lines.join("\n");
}

/** default export dir: ~/.cache/casu/exports/<yyyy-mm-dd>/ (private, local). */
export function defaultExportDir(opts = {}) {
  const date = (opts.now ? new Date(opts.now) : new Date()).toISOString().slice(0, 10);
  return join(expandHome(opts.exportsDir || process.env.CASU_EXPORTS_DIR ||
    join(homedir(), ".cache/casu/exports")), date);
}

/**
 * write manifest json + md. opts: {out (file.json or dir), retain,
 * exportsDir, now, ...buildExport opts}. private export refused
 * inside the casu repo (public). retention prunes dated dirs.
 */
export function writeExport(opts = {}) {
  const manifest = buildExport(opts);
  if (manifest.scope === "public") {
    const leaks = publicLeakCheck(manifest, opts.forbidden || []);
    if (leaks.length) return { ok: false, error: "public export leak check failed", leaks };
  }
  let dir, jsonPath;
  if (opts.out) {
    const out = resolve(expandHome(opts.out));
    if (out.endsWith(".json")) { jsonPath = out; dir = dirname(out); }
    else { dir = out; jsonPath = join(dir, "casu-export.json"); }
  } else { dir = defaultExportDir(opts); jsonPath = join(dir, "casu-export.json"); }
  const casuRoot = resolve(expandHome(opts.casuRoot || process.env.CASU_ROOT ||
    join(dirname(new URL(import.meta.url).pathname), "..")));
  if (manifest.classification === "private" &&
      (jsonPath === casuRoot || jsonPath.startsWith(casuRoot + "/")) && !opts.allowPublicPath)
    return { ok: false, error: `refusing private export inside public casu repo (${portablePath(jsonPath)}); ` +
      "private manifests stay local/private (~/.cache/casu/exports) — use --scope public or --allow-public-path" };
  const mdPath = jsonPath.replace(/\.json$/, ".md");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(jsonPath, JSON.stringify(manifest, null, 2) + "\n");
  writeFileSync(mdPath, formatExportMd(manifest));
  if (manifest.classification === "private") { chmodSync(jsonPath, 0o600); chmodSync(mdPath, 0o600); }
  let pruned = [];
  if (opts.retain) pruned = pruneExports(dirname(dir), opts.retain, dir);
  return { ok: true, classification: manifest.classification, scope: manifest.scope,
    exported_at: manifest.exported_at, counts: manifest.counts,
    manifest: jsonPath, summary: mdPath, manifest_digest: manifest.verify.manifest_digest,
    ...(pruned.length ? { pruned } : {}) };
}

/** keep newest `retain` dated export dirs under base; never delete `keepDir`. */
export function pruneExports(base, retain, keepDir) {
  let dirs = [];
  try { dirs = readdirSync(base).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort(); } catch { return []; }
  const excess = dirs.slice(0, Math.max(0, dirs.length - retain));
  const pruned = [];
  for (const d of excess) {
    const p = join(base, d);
    if (keepDir && resolve(p) === resolve(keepDir)) continue;
    rmSync(p, { recursive: true, force: true });
    pruned.push(p);
  }
  return pruned;
}

function storeTarget(store, opts) {
  if (store.id === "casu" && opts.casuRoot) return resolve(expandHome(opts.casuRoot));
  if (store.id === "living-wiki" && opts.wikiDir) return resolve(expandHome(opts.wikiDir));
  if (store.id === "registry" && opts.registryPath) return dirname(resolve(expandHome(opts.registryPath)));
  return resolve(expandHome(store.source?.local_path || ""));
}

/**
 * verify a manifest against present sources. opts: {casuRoot,
 * wikiDir, registryPath, workpaths}. report carries ids/paths and
 * hash prefixes only — never private content.
 */
export function verifyManifest(manifest, opts = {}) {
  const digestOk = manifest.verify?.manifest_digest === manifestDigest(manifest);
  const stores = [];
  for (const store of manifest.stores || []) {
    if (store.withheld) { stores.push({ id: store.id, withheld: true, status: "withheld" }); continue; }
    const target = storeTarget(store, opts);
    const present = existsSync(target);
    const src = present ? repoSource(target) : { head: null, dirty_count: null };
    const files = { ok: 0, missing: [], diverged: [] };
    for (const f of store.files || []) {
      const abs = join(target, f.path);
      if (!existsSync(abs)) { files.missing.push(f.path); continue; }
      const sha = createHash("sha256").update(readFileSync(abs)).digest("hex");
      if (sha === f.sha256) files.ok++;
      else files.diverged.push({ path: f.path, node_id: f.node_id || null,
        visibility: f.visibility || null,
        expected: (f.sha256 || "").slice(0, 12), actual: sha.slice(0, 12) });
    }
    // extra: current corpus files the manifest does not know
    let extra = [];
    if (present && (store.id === "casu" || store.id === "living-wiki")) {
      try {
        const cur = store.id === "casu"
          ? collectCasu({ ...opts, casuRoot: target }).nodes
          : collectWiki({ ...opts, wikiDir: target }).nodes;
        const known = new Set([...(store.files || []).map((f) => f.path),
          ...(store.synthetic_nodes || []).map((n) => n.source_path).filter(Boolean)]);
        extra = [...new Set(cur.filter((n) => n.kind !== "workpath" && n.kind !== "project")
          .map((n) => n.source_path)
          .filter((p) => p && !p.startsWith("/") && !known.has(p)))].sort();
      } catch { extra = []; }
    }
    const headMatch = store.source?.head ? src.head === store.source.head : null;
    // missing whole store = clone path, not divergence; diverged =
    // present store whose private files differ/are gone
    const divergedPrivate = present && (files.diverged.some((d) => d.visibility && d.visibility !== "public") ||
      (store.classification === "private" && (files.diverged.length > 0 || files.missing.length > 0)));
    const status = !present ? "missing"
      : files.missing.length || files.diverged.length ? "diverged"
      : extra.length || headMatch === false ? "drifted" : "clean";
    stores.push({ id: store.id, classification: store.classification, target: portablePath(target),
      present, head: src.head, manifest_head: store.source?.head || null, head_match: headMatch,
      dirty_count: src.dirty_count, files, extra, diverged_private: divergedPrivate, status });
  }
  const clean = digestOk && stores.every((s) => s.withheld || s.status === "clean");
  const plan = [];
  for (const s of stores) {
    if (s.withheld) { plan.push(`${s.id}: withheld in manifest; nothing to restore from this export`); continue; }
    const store = manifest.stores.find((x) => x.id === s.id);
    if (!s.present) plan.push(`${s.id}: clone ${store.source.remote} -> ${s.target}, checkout ${(store.source.head || "").slice(0, 12)}`);
    else if (s.status !== "clean") plan.push(`${s.id}: present but ${s.status} ` +
      `(missing ${s.files.missing.length}, diverged ${s.files.diverged.length}, extra ${s.extra.length}` +
      `${s.head_match === false ? ", HEAD differs" : ""}); checkout manifest HEAD only if clean or --force-diverged`);
    else plan.push(`${s.id}: present and clean at manifest HEAD`);
  }
  plan.push("reindex: casu rag index (gemini-embedding-001 dim 256; --no-embed BM25-only)",
    "doctor: casu rag doctor + casu doctor");
  return { ok: clean, clean, digest_ok: digestOk, classification: manifest.classification,
    exported_at: manifest.exported_at, stores, plan };
}

function defaultRun(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 300000 });
  return { ok: r.status === 0, stdout: (r.stdout || "").trim(),
    error: r.status === 0 ? null : `${cmd} ${args.join(" ")} exit ${r.status}: ${(r.stderr || "").trim().slice(0, 300)}` };
}

/**
 * import: dry-run by default. opts: {apply, forceDiverged, embed,
 * casuRoot, wikiDir, registryPath, workpaths, run (injectable),
 * reindex (injectable async), ragDoctorFn (injectable)}.
 * apply clones missing, checks out manifest HEADs (clean repos, or
 * diverged only with forceDiverged — tracked local changes in that
 * repo are discarded by checkout -f; untracked extras are left and
 * reported), then reindexes + rag doctor.
 */
export async function importManifest(manifest, opts = {}) {
  const before = verifyManifest(manifest, opts);
  if (!before.digest_ok)
    return { ok: false, mode: opts.apply ? "apply" : "dry-run",
      error: "manifest digest mismatch: manifest was modified after export; refusing", ...before };
  if (!opts.apply) return { ok: before.clean, mode: "dry-run", ...before };
  const divergedPrivate = before.stores.filter((s) => s.diverged_private);
  if (divergedPrivate.length && !opts.forceDiverged)
    return { ok: false, mode: "apply", refused: true,
      error: `refusing to overwrite diverged private material in ${divergedPrivate.map((s) => s.id).join(", ")}; ` +
        "inspect dry-run report, then re-run with --force-diverged to discard tracked local changes there",
      ...before };
  const run = opts.run || defaultRun;
  const executed = [];
  for (const s of before.stores) {
    if (s.withheld) continue;
    const store = manifest.stores.find((x) => x.id === s.id);
    const target = storeTarget(store, opts);
    if (!s.present) {
      if (!store.source.remote) return { ok: false, mode: "apply", executed,
        error: `${s.id}: missing and manifest has no remote to clone from`, ...before };
      mkdirSync(dirname(target), { recursive: true });
      const clone = run("git", ["clone", store.source.remote, target]);
      executed.push({ step: `clone ${s.id}`, ok: clone.ok, ...(clone.ok ? {} : { error: clone.error }) });
      if (!clone.ok) return { ok: false, mode: "apply", executed, error: clone.error, ...before };
    }
    if (store.source.head) {
      const cur = repoSource(target);
      if (cur.head !== store.source.head || s.status === "diverged") {
        const fetch = run("git", ["-C", target, "fetch", "origin"]);
        executed.push({ step: `fetch ${s.id}`, ok: fetch.ok, ...(fetch.ok ? {} : { error: fetch.error }) });
        const coArgs = ["-C", target, "checkout", ...(opts.forceDiverged ? ["-f"] : []), store.source.head];
        const co = run("git", coArgs);
        executed.push({ step: `checkout ${s.id} ${store.source.head.slice(0, 12)}${opts.forceDiverged ? " -f" : ""}`,
          ok: co.ok, ...(co.ok ? {} : { error: co.error }) });
        if (!co.ok) return { ok: false, mode: "apply", executed,
          error: `${s.id}: checkout failed (diverged local changes? --force-diverged discards tracked changes): ${co.error}`, ...before };
      }
    }
  }
  // rebuild derived index + doctor
  let reindex, doctor;
  if (opts.reindex) reindex = await opts.reindex();
  else {
    const { buildIndex, ragDoctor } = await import("./rag.js");
    const index = await buildIndex({ ...opts, embed: opts.embed !== false });
    reindex = { counts: index.meta.counts, embeddings: index.meta.embeddings,
      source_commits: index.meta.source_commits };
    const doc = await (opts.ragDoctorFn ? opts.ragDoctorFn(index) : ragDoctor(index, opts));
    doctor = { nodes: doc.nodes, stale: doc.stale, flag_counts: doc.counts };
  }
  if (opts.reindex && opts.ragDoctorFn) doctor = await opts.ragDoctorFn();
  executed.push({ step: "casu rag index", ok: true }, { step: "casu rag doctor", ok: true });
  const after = verifyManifest(manifest, opts);
  return { ok: after.clean, mode: "apply", executed, reindex, doctor,
    before: { clean: before.clean, stores: before.stores.map((s) => ({ id: s.id, status: s.status })) },
    ...after };
}

/** cli: export/import verbs. returns report object (summary only). */
export async function exportCli(args, opts = {}) {
  const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
  const shared = { ...opts,
    casuRoot: flag("--casu-dir") || opts.casuRoot,
    wikiDir: flag("--wiki-dir") || opts.wikiDir,
    registryPath: flag("--registry") || opts.registryPath };
  const verb = args[0];
  if (verb === "export") {
    return writeExport({ ...shared, scope: flag("--scope") || "private",
      out: flag("--out") || undefined,
      retain: flag("--retain") ? Number(flag("--retain")) : undefined,
      allowPublicPath: args.includes("--allow-public-path") });
  }
  if (verb === "import") {
    const path = args[1];
    if (!path || path.startsWith("--"))
      return { ok: false, error: "usage: casu import <manifest.json> [--apply] [--force-diverged] [--no-embed]" };
    let manifest;
    try { manifest = JSON.parse(readFileSync(resolve(expandHome(path)), "utf8")); }
    catch (e) { return { ok: false, error: `cannot read manifest ${path}: ${e.message}` }; }
    if (manifest.kind !== "casu-export")
      return { ok: false, error: `not a casu-export manifest (kind=${manifest.kind || "missing"})` };
    return importManifest(manifest, { ...shared, apply: args.includes("--apply"),
      forceDiverged: args.includes("--force-diverged"), embed: !args.includes("--no-embed") });
  }
  return { ok: false, error: "usage: casu export [--scope private|public] [--out <path>] [--retain N] | casu import <manifest> [--apply] [--force-diverged] [--no-embed]" };
}

/** human summary for export/import reports. ids/counts only. */
export function formatExport(verb, out) {
  if (out.error && !out.stores) return `casu ${verb}: ${out.error}`;
  if (verb === "export") {
    if (!out.ok) return `casu export: ${out.error}`;
    return `casu export: ${out.classification} manifest ${out.manifest}\n` +
      `  summary ${out.summary}\n  counts ${JSON.stringify(out.counts)} digest ${out.manifest_digest.slice(0, 12)}` +
      (out.pruned ? `\n  pruned ${out.pruned.length} old export dir(s)` : "");
  }
  const lines = [`casu import (${out.mode}): clean=${out.clean} digest_ok=${out.digest_ok}`];
  if (out.error) lines.push(`  ${out.error}`);
  for (const s of out.stores || []) {
    if (s.withheld) { lines.push(`  ${s.id}: withheld`); continue; }
    lines.push(`  ${s.id} [${s.classification}] ${s.status}: ok=${s.files.ok} ` +
      `missing=${s.files.missing.length} diverged=${s.files.diverged.length} extra=${s.extra.length} ` +
      `head_match=${s.head_match} target=${s.target}`);
    for (const d of s.files.diverged.slice(0, 10))
      lines.push(`    diverged ${d.path} expected ${d.expected} actual ${d.actual}`);
    for (const m of s.files.missing.slice(0, 10)) lines.push(`    missing ${m}`);
  }
  for (const e of out.executed || []) lines.push(`  executed: ${e.step} ok=${e.ok}${e.error ? " " + e.error : ""}`);
  if (out.reindex) lines.push(`  reindex counts=${JSON.stringify(out.reindex.counts)} embeddings=${out.reindex.embeddings?.status}`);
  if (out.doctor) lines.push(`  rag doctor nodes=${out.doctor.nodes} stale=${out.doctor.stale} flags=${JSON.stringify(out.doctor.flag_counts)}`);
  lines.push("  plan:", ...(out.plan || []).map((p) => `    - ${p}`));
  return lines.join("\n");
}
