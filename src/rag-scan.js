/**
 * rag scan/propose (spec: specs/rag-scan-propose.md, slice 1
 * 2026-12-31). portable semantic candidate surfacing:
 *   scan <body>     llm recall layer over normalized units
 *                   {id,date,text,source,type}; hypotheses cite
 *                   unit ids; writes only a cache artifact.
 *   propose --scan  deterministic evidence pack per hypothesis;
 *                   validator drops invented citations; dedupe
 *                   vs existing nodes + recorded exclusions.
 * judge/promote stays social. neither layer writes a corpus.
 * caps below are inference constants, not owner law.
 */
import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { join, dirname, resolve, basename } from "node:path";
import { homedir } from "node:os";
import { slug, expandHome, hashText, embedKeys, ragConfig,
  loadExclusions, collectWiki, collectCasu, candidateSlug } from "./rag.js";

export const SCAN_PROMPT_VERSION = 2;
export const SCAN_PROMPT_VERSIONS = [1, 2];
export const SCAN_DEFAULT_MODEL = "gemini-2.5-flash";
export const SCAN_DEFAULT_TYPES = ["preference", "boundary", "correction", "decision", "fact"];
export const SCAN_DEFAULT_SALIENCE = ["high", "medium"];
/** inference cap: characters of unit text per llm request. */
export const SCAN_CHUNK_CHARS = 60000;
/**
 * inference threshold: propose-side canon score at/above which
 * a hypothesis flags likely-update. calibrated 2026-12-31 on
 * the slice-1 smoke artifact (55 hypotheses vs promoted
 * canon): gold restatements scored 0.28-0.67, unrelated
 * hypotheses mostly <0.22. tunable, not owner law.
 */
export const SCAN_CANON_THRESHOLD = 0.25;

/** prompt ships with the code, not the corpus root. */
export const scanPromptPath = (opts = {}) => opts.promptFile ||
  join(dirname(new URL(import.meta.url).pathname), "..", "prompts",
    `rag-scan-v${opts.promptVersion ?? SCAN_PROMPT_VERSION}.md`);
export const watermarkPath = (opts = {}) => resolve(expandHome(opts.watermarkFile ||
  join(homedir(), ".cache/casu/rag-scan-watermarks.json")));

export function loadWatermarks(opts = {}) {
  try { return JSON.parse(readFileSync(watermarkPath(opts), "utf8")) || {}; }
  catch { return {}; }
}
function saveWatermark(body, until, opts = {}) {
  const all = loadWatermarks(opts);
  if (all[body] && all[body] >= until) return all[body];
  all[body] = until;
  const file = watermarkPath(opts);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(all, null, 2) + "\n");
  return until;
}

/** scan model/provider/prompt: flag/opts > env > rag.json scan{} > default. */
export function scanConfig(opts = {}) {
  const cfg = ragConfig(opts);
  const file = cfg.scan || {};
  const promptVersion = Number(opts.promptVersion ??
    process.env.CASU_RAG_SCAN_PROMPT_VERSION ?? file.promptVersion ??
    SCAN_PROMPT_VERSION);
  const canonThreshold = Number(opts.canonThreshold ??
    process.env.CASU_RAG_CANON_THRESHOLD ?? file.canonThreshold ??
    SCAN_CANON_THRESHOLD);
  return {
    provider: opts.provider || process.env.CASU_RAG_SCAN_PROVIDER || file.provider || "gemini",
    model: opts.model || process.env.CASU_RAG_SCAN_MODEL || file.model || SCAN_DEFAULT_MODEL,
    promptVersion,
    canonThreshold,
  };
}

/**
 * compact canon index for scan prompts + propose dedupe:
 * primary wiki/kb nodes only (no twins, raw, index, docs).
 * opts.nodes injects a fixture set in tests.
 */
export function collectCanon(opts = {}) {
  const nodes = opts.nodes || [...collectWiki(opts).nodes,
    ...collectCasu({ ...opts, registry: false, workpaths: {} }).nodes];
  return nodes.filter((n) =>
    /^(wiki:(method|topic|position)\/|casu:kb\/)/.test(n.id));
}

/**
 * memory body adapter: typed claim bullets from
 * <memoryDir>/YYYY-MM-DD.md. opts: {memoryDir, since, until,
 * sinceExclusive, types, salience, limit}
 */
export function collectMemoryUnits(opts = {}) {
  const memoryDir = resolve(expandHome(opts.memoryDir ||
    process.env.CASU_MEMORY_DIR || join(homedir(), "memory")));
  const types = new Set(opts.types || SCAN_DEFAULT_TYPES);
  const salience = new Set(opts.salience || SCAN_DEFAULT_SALIENCE);
  const units = []; const seen = new Set();
  let files = [];
  try {
    files = readdirSync(memoryDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f)).sort();
  } catch { return { units, sources: [] }; }
  const sources = [];
  for (const f of files) {
    const date = f.slice(0, 10);
    if (opts.since && (opts.sinceExclusive ? date <= opts.since : date < opts.since)) continue;
    if (opts.until && date > opts.until) continue;
    sources.push(f);
    const lines = readFileSync(join(memoryDir, f), "utf8").split("\n");
    let cur = null;
    const flush = () => {
      if (!cur) return;
      if (types.has(cur.type) && salience.has(cur.salience) && !seen.has(cur.id)) {
        seen.add(cur.id); units.push(cur);
      }
      cur = null;
    };
    for (const line of lines) {
      const m = /^- \[([a-z]+)\|([a-z]+)\]\s+(.*)$/.exec(line);
      if (m) {
        flush();
        cur = { id: null, date, type: m[1], salience: m[2],
          text: m[3].trim(), source: join(memoryDir, f) };
        continue;
      }
      const sub = cur && /^\s+- (claim|quote|supersedes|sources):\s*(.*)$/.exec(line);
      if (sub) {
        if (sub[1] === "claim") cur.id = sub[2].trim();
        else if (sub[1] === "sources") cur.sources = sub[2].trim();
        else cur[sub[1]] = sub[2].trim();
      }
    }
    flush();
  }
  for (const u of units) if (!u.id) u.id = `hash:${hashText(u.date + u.text).slice(0, 16)}`;
  return { units: opts.limit ? units.slice(0, opts.limit) : units, sources };
}

/** body adapter dispatch table; unknown body fails loud. */
export const BODY_ADAPTERS = {
  memory: collectMemoryUnits,
  // specced, later slices: markdown, chat-export, stdin
};

export function collectBody(body, opts = {}) {
  const adapter = BODY_ADAPTERS[body];
  if (!adapter)
    return { error: `unknown scan body "${body}" (known: ${Object.keys(BODY_ADAPTERS).join(", ")}; markdown/chat-export/stdin are specced, not built)` };
  return adapter(opts);
}

export function buildScanPrompt(promptText, units, exclusions = [], canon = []) {
  const rejected = exclusions.map((e) => e.proposed_id).filter(Boolean);
  return promptText +
    (rejected.length ? `\n\nalready-rejected candidate ids (do not re-hypothesize):\n${rejected.join("\n")}\n` : "") +
    (canon.length ? `\nexisting canon nodes (id — title); restatements/extensions of these are relation "update" with update_target set to the exact id:\n${canon.map((n) => `${n.id} — ${n.title}`).join("\n")}\n` : "") +
    `\n\nunits (${units.length}):\n` +
    units.map((u) => JSON.stringify({ id: u.id, date: u.date, type: u.type,
      salience: u.salience, text: u.text })).join("\n") + "\n";
}

/** parse llm hypothesis json; tolerates code fences / prose wrap. */
export function parseHypotheses(text) {
  const raw = String(text || "").replace(/```(?:json)?/g, "").trim();
  const start = raw.search(/[{[]/);
  if (start < 0) throw new Error("scan llm output: no json found");
  let data;
  try { data = JSON.parse(raw.slice(start)); }
  catch {
    const end = Math.max(raw.lastIndexOf("}"), raw.lastIndexOf("]"));
    data = JSON.parse(raw.slice(start, end + 1));
  }
  const list = Array.isArray(data) ? data : data.hypotheses;
  if (!Array.isArray(list)) throw new Error("scan llm output: hypotheses array missing");
  return list;
}

const CORPORA = new Set(["living-wiki", "casu"]);
const KINDS = new Set(["method", "topic", "position", "kb-topic"]);
const RECOMMENDATIONS = new Set(["promote", "defer", "oz-explicit"]);
const RELATIONS = new Set(["new", "update"]);

/**
 * deterministic calibration guard (prompt v2 asks; this
 * enforces): classes that are never plain promote, whatever
 * the model said. inference patterns, labeled as such.
 */
const OZ_EXPLICIT_PATTERNS = [
  // recovery in the personal sense only — "disaster recovery"
  // and "recovery phrase" are infrastructure, not this class
  /\b(recovery (journey|meeting|program|practice|boundaries|open book)|sobriety|sober|relapse|craving|addiction)\b/i,
  /\b(health|medication|sleep|insomnia|diagnosis|therapy|therapist)\b/i,
  /\b(sharing boundar|disclosure tier|who may see|network sharing)\w*/i,
  /\b(pentest\w*|bug bount\w*|north star)\b/i,
];

const STOPWORDS = new Set(("the a an and or of to in is are be as at on for with not no it its " +
  "this that from by oz tacitus casu wiki kb method topic position").split(" "));
/** light stemming: tables/table, sets/set must token-match. */
const stem = (t) => t.length > 3 && t.endsWith("s") && !t.endsWith("ss")
  ? t.slice(0, -1) : t;
export const tokenSet = (s) => new Set(
  (String(s || "").toLowerCase().replace(/[-_/]/g, " ").match(/[a-z0-9]+/g) || [])
    .filter((t) => !STOPWORDS.has(t)).map(stem));
const dice = (a, b) => {
  if (!a.size || !b.size) return 0;
  const ov = [...a].filter((t) => b.has(t)).length;
  return 2 * ov / (a.size + b.size);
};
const cosine = (a, b) => {
  if (!a.size || !b.size) return 0;
  const ov = [...a].filter((t) => b.has(t)).length;
  return ov / Math.sqrt(a.size * b.size);
};

/**
 * cross-chunk merge: cluster hypotheses that make the same
 * claim under different slugs. same proposed_id, or strong
 * title/claim token similarity, or heavy cited-unit overlap
 * with moderate similarity. union-find, citations unioned,
 * most-conservative recommendation wins
 * (oz-explicit > defer > promote). inference thresholds.
 */
export function mergeHypotheses(hypotheses) {
  const n = hypotheses.length;
  const parent = hypotheses.map((_, i) => i);
  const find = (i) => parent[i] === i ? i : (parent[i] = find(parent[i]));
  const union = (a, b) => { parent[find(a)] = find(b); };
  const titleTok = hypotheses.map((h) =>
    tokenSet(`${h.title} ${h.proposed_id.split("/").pop()}`));
  const claimTok = hypotheses.map((h) => tokenSet(`${h.title} ${h.claim}`));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = hypotheses[i], b = hypotheses[j];
    if (a.proposed_id === b.proposed_id) { union(i, j); continue; }
    const shared = a.unit_ids.filter((id) => b.unit_ids.includes(id)).length;
    const unitOverlap = shared / Math.min(a.unit_ids.length, b.unit_ids.length);
    const titleSim = dice(titleTok[i], titleTok[j]);
    const claimSim = cosine(claimTok[i], claimTok[j]);
    // combined threshold calibrated on the v2 smoke batch:
    // true duplicate pairs scored 0.32-0.41 combined, unrelated
    // pairs mostly <0.23 (inference constants)
    if (titleSim >= 0.6 || claimSim >= 0.55 ||
        (0.5 * titleSim + 0.5 * claimSim >= 0.32 && titleSim >= 0.25) ||
        (unitOverlap >= 0.5 && (titleSim >= 0.3 || claimSim >= 0.3)))
      union(i, j);
  }
  const clusters = new Map();
  hypotheses.forEach((h, i) => {
    const root = find(i);
    if (!clusters.has(root)) clusters.set(root, []);
    clusters.get(root).push(h);
  });
  const rank = { promote: 0, defer: 1, "oz-explicit": 2 };
  const merged = [...clusters.values()].map((cluster) => {
    if (cluster.length === 1) return cluster[0];
    const base = [...cluster].sort((x, y) =>
      y.unit_ids.length - x.unit_ids.length ||
      y.claim.length - x.claim.length)[0];
    const recommendation = cluster
      .map((h) => h.recommendation)
      .sort((x, y) => rank[y] - rank[x])[0];
    const update = cluster.find((h) => h.relation === "update" && h.update_target);
    return { ...base,
      recommendation,
      relation: update ? "update" : base.relation,
      update_target: update ? update.update_target : base.update_target,
      unit_ids: [...new Set(cluster.flatMap((h) => h.unit_ids))],
      merged_from: cluster.filter((h) => h !== base).map((h) => h.proposed_id),
    };
  });
  return { hypotheses: merged, merges_collapsed: n - merged.length };
}

/**
 * validate + normalize hypotheses against scanned unit ids.
 * opts.requireCalibration (prompt v2 artifacts): recommendation
 * + recommendation_reason + relation are required fields;
 * missing calibration drops the hypothesis with reason.
 */
export function validateHypotheses(list, units, opts = {}) {
  const unitIds = new Set(units.map((u) => u.id));
  const kept = []; const dropped = [];
  for (const h of list || []) {
    const title = String(h?.title || "").trim();
    const cited = Array.isArray(h?.unit_ids) ? h.unit_ids.map(String) : [];
    if (!title || !cited.length) {
      dropped.push({ reason: "missing title or citations", hypothesis: h }); continue;
    }
    const invented = cited.filter((id) => !unitIds.has(id));
    if (invented.length) {
      dropped.push({ reason: `invented citation(s): ${invented.join(", ")}`, hypothesis: h });
      continue;
    }
    if (opts.requireCalibration &&
        (!RECOMMENDATIONS.has(h.recommendation) ||
         !String(h.recommendation_reason || "").trim() ||
         !RELATIONS.has(h.relation))) {
      dropped.push({ reason: "missing calibration fields (recommendation/recommendation_reason/relation)",
        hypothesis: h });
      continue;
    }
    const corpus = CORPORA.has(h.corpus) ? h.corpus : "living-wiki";
    const kind = KINDS.has(h.kind) ? h.kind : (corpus === "casu" ? "kb-topic" : "topic");
    const tail = slug(String(h.proposed_id || "").split("/").pop() || candidateSlug(title));
    const proposed_id = corpus === "casu" ? `casu:kb/${tail}` : `wiki:${kind}/${tail}`;
    const claim = String(h.claim || "").trim();
    const unit_ids = [...new Set(cited)];
    let recommendation = RECOMMENDATIONS.has(h.recommendation)
      ? h.recommendation : "defer";
    const adjustments = [];
    if (recommendation === "promote" &&
        OZ_EXPLICIT_PATTERNS.some((re) => re.test(`${title} ${claim}`))) {
      recommendation = "oz-explicit";
      adjustments.push("promote->oz-explicit: sensitive class (recovery/health/sharing/north-star)");
    }
    const exceptional = String(h.exceptional_durability || "").trim();
    if (recommendation === "promote" && unit_ids.length === 1 && !exceptional) {
      recommendation = "defer";
      adjustments.push("promote->defer: single-unit without exceptional_durability");
    }
    kept.push({ proposed_id, title, corpus, kind,
      visibility: h.visibility === "public" && corpus === "casu" ? "public" : "private",
      recommendation,
      recommendation_reason: String(h.recommendation_reason || "").trim(),
      relation: RELATIONS.has(h.relation) ? h.relation : "new",
      update_target: h.update_target ? String(h.update_target) : null,
      ...(exceptional ? { exceptional_durability: exceptional } : {}),
      ...(adjustments.length ? { calibration_adjustments: adjustments } : {}),
      claim,
      why_durable: String(h.why_durable || "").trim(),
      unit_ids });
  }
  const { hypotheses, merges_collapsed } = mergeHypotheses(kept);
  return { hypotheses, dropped, merges_collapsed };
}

/**
 * default scan llm: gemini generateContent over the existing key
 * pool, rotating on 429/401/403 like the embedder. secret-free
 * errors. injectable via opts.llm for tests/other providers.
 */
export async function geminiScanLlm(prompt, opts = {}) {
  const { model } = scanConfig(opts);
  const keys = embedKeys(opts);
  if (!keys.length)
    throw new Error("scan: no gemini keys (env GEMINI_API_KEY(S) or ~/.config/casu/gemini-keys.txt)");
  const doFetch = opts.fetch || fetch;
  const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  let lastStatus = 0;
  for (let pass = 0; pass < 3; pass++) {
  for (let tried = 0; tried < keys.length; tried++) {
    const res = await doFetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      { method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": keys[tried] },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, responseMimeType: "application/json" } }) });
    if (res.ok) {
      const data = await res.json();
      const text = (data.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || "").join("");
      if (!text) throw new Error("scan llm: empty response");
      return { text, model, usage: data.usageMetadata || null };
    }
    lastStatus = res.status;
    // 404 is per-key model availability in this pool (verified
    // 2026-12-31: some keys 404 a model others serve), rotate too.
    // 503 is transient upstream; rotate, then one backoff pass.
    if (![429, 401, 403, 404, 503].includes(res.status))
      throw new Error(`scan llm http ${res.status}`);
  }
  // 503 waves outlast one 5s backoff (verified 2026-12-31
  // smoke: 4/7 chunks lost); escalate 5s -> 15s across passes
  if (pass < 2 && [429, 503].includes(lastStatus)) await sleep(5000 * (pass + 1) + (pass ? 5000 : 0));
  else break;
  }
  throw new Error(`scan llm http ${lastStatus} (key rotation exhausted)`);
}

function chunkUnits(units, budget = SCAN_CHUNK_CHARS) {
  const chunks = []; let cur = []; let chars = 0;
  for (const u of units) {
    const n = u.text.length + 80;
    if (cur.length && chars + n > budget) { chunks.push(cur); cur = []; chars = 0; }
    cur.push(u); chars += n;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

/**
 * scan a body. opts: {since, until, full, dryRun, out, write,
 * types, salience, limit, llm, provider, model, memoryDir,
 * exclusions, watermarkFile, noWatermark, now, chunkChars}
 */
export async function scan(body, opts = {}) {
  if (!body) return { error: "usage: casu rag scan <body> [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--full] [--dry-run] [--out file] [--prompt-version N]" };
  const { provider, model, promptVersion } = scanConfig(opts);
  if (!opts.promptFile && !SCAN_PROMPT_VERSIONS.includes(promptVersion))
    return { error: `scan prompt version ${promptVersion} unknown (known: ${SCAN_PROMPT_VERSIONS.join(", ")})` };
  if (provider !== "gemini" && !opts.llm)
    return { error: `scan provider "${provider}" not built (gemini only in slice 1; harness adapter specced)` };
  const today = (opts.now ? new Date(opts.now) : new Date()).toISOString().slice(0, 10);
  const watermark = loadWatermarks(opts)[body] || null;
  const since = opts.since || (!opts.full && watermark) || null;
  const until = opts.until || today;
  const collected = collectBody(body, { ...opts, since, until,
    sinceExclusive: Boolean(!opts.since && !opts.full && watermark) });
  if (collected.error) return collected;
  const units = collected.units;
  const chars = units.reduce((n, u) => n + u.text.length, 0);
  const window = { since, until, watermark_before: watermark, full: Boolean(opts.full) };
  const promptPath = scanPromptPath({ ...opts, promptVersion });
  const promptText = readFileSync(promptPath, "utf8");
  const canon = promptVersion >= 2 ? collectCanon(opts) : [];
  if (opts.dryRun) {
    const chunks = chunkUnits(units, opts.chunkChars).length;
    const overhead = (promptText.length +
      canon.reduce((n, c) => n + c.id.length + c.title.length + 4, 0)) * chunks;
    const tokenEstimate = Math.ceil((chars + overhead) / 4);
    return { dry_run: true, sent: false, body, window, provider, model,
      prompt_version: promptVersion, canon_count: canon.length,
      unit_count: units.length, sources: collected.sources,
      chars, token_estimate: tokenEstimate,
      chunks,
      corpora_written: false,
      human_summary: `casu rag scan ${body} --dry-run: ${units.length} unit(s) ${since || "beginning"}..${until}, ~${tokenEstimate} tokens in ${chunks} chunk(s), provider=${provider} model=${model} prompt=v${promptVersion} canon=${canon.length}; nothing sent` };
  }
  const exclusions = loadExclusions(opts);
  const llm = opts.llm || ((prompt) => geminiScanLlm(prompt, opts));
  const chunks = chunkUnits(units, opts.chunkChars);
  const raw = []; const failures = []; let usedModel = model;
  const usage = { prompt_tokens: 0, output_tokens: 0, total_tokens: 0, calls: 0 };
  for (let i = 0; i < chunks.length; i++) {
    try {
      const out = await llm(buildScanPrompt(promptText, chunks[i], exclusions, canon),
        { chunk: i, total: chunks.length, body, window });
      const text = typeof out === "string" ? out : out.text;
      if (out?.model) usedModel = out.model;
      if (out?.usage) {
        usage.calls++;
        usage.prompt_tokens += out.usage.promptTokenCount || 0;
        usage.output_tokens += out.usage.candidatesTokenCount || 0;
        usage.total_tokens += out.usage.totalTokenCount || 0;
      }
      raw.push(...parseHypotheses(text));
    } catch (e) {
      failures.push({ chunk: i, units: chunks[i].length, error: String(e.message || e) });
    }
  }
  if (chunks.length && failures.length === chunks.length)
    return { error: `scan failed on all ${chunks.length} chunk(s): ${failures[0].error}`,
      failures, corpora_written: false };
  const { hypotheses, dropped, merges_collapsed } = validateHypotheses(raw, units,
    { requireCalibration: promptVersion >= 2 });
  const recommendation_counts = { promote: 0, defer: 0, "oz-explicit": 0 };
  for (const h of hypotheses) recommendation_counts[h.recommendation]++;
  const artifact = { version: 1, body, window,
    generated_at: new Date().toISOString(), provider, model: usedModel,
    prompt: { path: promptPath, version: promptVersion,
      sha256: hashText(promptText) },
    canon_count: canon.length,
    unit_count: units.length, sources: collected.sources, units, usage,
    raw_hypothesis_count: raw.length, merges_collapsed,
    recommendation_counts,
    hypotheses, dropped, failures, corpora_written: false };
  if (opts.write !== false) {
    const out = resolve(expandHome(opts.out ||
      join(homedir(), `.cache/casu/scan-${body}-${until}.json`)));
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(artifact, null, 2) + "\n");
    artifact.scan_file = out;
  }
  if (!opts.full && !opts.noWatermark)
    artifact.watermark_after = saveWatermark(body, until, opts);
  artifact.human_summary =
    `casu rag scan ${body} ${since || "beginning"}..${until}: ${units.length} unit(s), ` +
    `${hypotheses.length} hypothesis(es) (${recommendation_counts.promote} promote, ` +
    `${recommendation_counts.defer} defer, ${recommendation_counts["oz-explicit"]} oz-explicit; ` +
    `${merges_collapsed} merge(s) collapsed), ${dropped.length} dropped` +
    `${failures.length ? `, ${failures.length} chunk failure(s)` : ""} ` +
    `provider=${provider} model=${usedModel} prompt=v${promptVersion}; corpora not written` +
    `${artifact.scan_file ? ` -> ${artifact.scan_file}` : ""}\n` +
    hypotheses.map((h) => `  ${h.proposed_id} [${h.corpus}/${h.recommendation}${h.relation === "update" ? ` update->${h.update_target}` : ""}] ${h.title} (${h.unit_ids.length} unit(s))`).join("\n");
  return artifact;
}

/**
 * canon score for a hypothesis vs an existing node: weighted
 * title/slug dice + claim-vs-summary cosine. inference
 * weights (0.65/0.35), calibrated with SCAN_CANON_THRESHOLD.
 */
export function canonScore(h, node) {
  const hTitle = tokenSet(`${h.title} ${h.proposed_id.split("/").pop()}`);
  const nTitle = tokenSet(`${node.title} ${node.id.split("/").pop()} ${(node.aliases || []).join(" ")}`);
  const query = tokenSet(`${h.title} ${h.claim}`);
  const nodeAll = tokenSet(`${node.title} ${node.summary || ""} ${node.id}`);
  const overlap = [...query].filter((t) => nodeAll.has(t)).length;
  return { score: 0.65 * dice(hTitle, nTitle) + 0.35 * cosine(query, nodeAll),
    overlap };
}

/**
 * propose --scan: deterministic evidence pack. input is a scan
 * artifact path or object. opts: {out, write, nodes, exclusions,
 * casuRoot, wikiDir, nearest, canonThreshold}
 * status: excluded | already-node | likely-update | new.
 * likely-update = scan marked relation update with a real
 * canon target, or best canon score >= threshold.
 */
export function proposeFromScan(input, opts = {}) {
  let artifact = input; let scanFile = null;
  if (typeof input === "string") {
    scanFile = resolve(expandHome(input));
    try { artifact = JSON.parse(readFileSync(scanFile, "utf8")); }
    catch (e) { return { error: `propose --scan: cannot read ${input}: ${e.message}` }; }
  }
  if (!artifact || !Array.isArray(artifact.units) || !Array.isArray(artifact.hypotheses))
    return { error: "propose --scan: artifact needs units[] + hypotheses[] (run casu rag scan first)" };
  const unitsById = new Map(artifact.units.map((u) => [u.id, u]));
  const { hypotheses, dropped, merges_collapsed } = validateHypotheses(
    artifact.hypotheses, artifact.units,
    { requireCalibration: (artifact.prompt?.version || 1) >= 2 });
  const nodes = collectCanon(opts);
  const { canonThreshold } = scanConfig(opts);
  const existingIds = new Set(nodes.map((n) => n.id));
  const existingSlugs = new Set();
  for (const n of nodes) {
    existingSlugs.add(slug(n.title));
    existingSlugs.add(slug(n.id.split("/").pop()));
    for (const a of n.aliases || []) existingSlugs.add(slug(a));
  }
  const recorded = new Map(loadExclusions(opts).map((e) => [e.proposed_id, e]));
  const candidates = hypotheses.map((h) => {
    const cited = h.unit_ids.map((id) => unitsById.get(id)).filter(Boolean);
    const nearest = nodes
      .map((n) => ({ id: n.id, title: n.title, ...canonScore(h, n) }))
      .filter((n) => n.score > 0)
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      .slice(0, opts.nearest || 3)
      .map((n) => ({ ...n, score: Math.round(n.score * 1000) / 1000 }));
    const best = nearest[0] || null;
    const rec = recorded.get(h.proposed_id);
    const scanUpdate = h.relation === "update" && h.update_target &&
      existingIds.has(h.update_target) ? h.update_target : null;
    const status = rec ? "excluded"
      : (existingIds.has(h.proposed_id) ||
         existingSlugs.has(slug(h.proposed_id.split("/").pop()))) ? "already-node"
      : (scanUpdate || (best && best.score >= canonThreshold))
        ? "likely-update"
      : "new";
    const canon_match = status === "likely-update"
      ? { target: scanUpdate || best.id,
          score: best && best.id === (scanUpdate || best.id) ? best.score
            : (nearest.find((n) => n.id === scanUpdate)?.score ?? null),
          via: scanUpdate ? "scan relation" : "canon score",
          threshold: canonThreshold }
      : null;
    return { ...h, status,
      ...(rec ? { exclusion: rec } : {}),
      ...(canon_match ? { canon_match } : {}),
      recurrence: { units: cited.length,
        dates: [...new Set(cited.map((u) => u.date))].sort(),
        sources: [...new Set(cited.map((u) => basename(u.source || "")))] },
      nearest_existing: nearest, cited_units: cited };
  });
  const counts = { new: 0, "likely-update": 0, "already-node": 0, excluded: 0 };
  for (const c of candidates) counts[c.status]++;
  const recommendation_counts = { promote: 0, defer: 0, "oz-explicit": 0 };
  for (const c of candidates) recommendation_counts[c.recommendation]++;
  const pack = { pack: true, body: artifact.body, window: artifact.window,
    generated_at: new Date().toISOString(), scan_file: scanFile,
    model: artifact.model, prompt: artifact.prompt,
    canon_threshold: canonThreshold,
    merges_collapsed: (artifact.merges_collapsed || 0) + merges_collapsed,
    counts, recommendation_counts,
    dropped_count: dropped.length, dropped,
    candidates, corpora_written: false,
    action: "judge reviews: promote / skip (casu rag exclude) / defer; never auto-written" };
  if (opts.out || (opts.write !== false && scanFile)) {
    const out = resolve(expandHome(opts.out ||
      scanFile.replace(/\.json$/, "") + "-pack.md"));
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, renderPackMarkdown(pack));
    pack.pack_file = out;
  }
  pack.human_summary =
    `casu rag propose --scan ${scanFile ? basename(scanFile) : "(object)"}: ` +
    `${counts.new} new, ${counts["likely-update"]} likely-update, ` +
    `${counts["already-node"]} already-node, ` +
    `${counts.excluded} excluded, ${dropped.length} dropped; corpora not written` +
    `${pack.pack_file ? ` -> ${pack.pack_file}` : ""}\n` +
    candidates.map((c) => `  [${c.status}] ${c.proposed_id} [${c.corpus}/${c.recommendation}] ${c.title} (${c.recurrence.units} unit(s), ${c.recurrence.dates.length} date(s))${c.canon_match ? ` canon->${c.canon_match.target} score=${c.canon_match.score} via ${c.canon_match.via}` : ""}`).join("\n");
  return pack;
}

export function renderPackMarkdown(pack) {
  const lines = [
    `# rag candidate evidence pack — ${pack.body} ${pack.window?.since || "beginning"}..${pack.window?.until || ""}`,
    "",
    `proposes only; promotion is reviewed with the corpus owner. neither corpus written.`,
    `scan model: ${pack.model || "unknown"}; prompt v${pack.prompt?.version || "?"} ${pack.prompt?.sha256?.slice(0, 12) || ""}`,
    `counts: ${JSON.stringify(pack.counts)}; recommendations: ${JSON.stringify(pack.recommendation_counts || {})}; merges collapsed: ${pack.merges_collapsed || 0}; canon threshold: ${pack.canon_threshold ?? "?"}; dropped: ${pack.dropped_count}`,
    "",
  ];
  for (const c of pack.candidates) {
    lines.push(`## [${c.status}] ${c.title}`, "",
      `- proposed_id: ${c.proposed_id}`,
      `- corpus: ${c.corpus} / ${c.kind} / ${c.visibility}`,
      `- recommendation: ${c.recommendation}${c.recommendation_reason ? ` — ${c.recommendation_reason}` : ""}`,
      `- relation: ${c.relation || "new"}${c.update_target ? ` -> ${c.update_target}` : ""}`,
      ...(c.canon_match ? [`- canon match: ${c.canon_match.target} score=${c.canon_match.score} via ${c.canon_match.via} (threshold ${c.canon_match.threshold})`] : []),
      ...(c.merged_from?.length ? [`- merged from: ${c.merged_from.join(", ")}`] : []),
      ...(c.calibration_adjustments?.length ? [`- calibration adjustments: ${c.calibration_adjustments.join("; ")}`] : []),
      `- claim: ${c.claim}`,
      `- why durable: ${c.why_durable}`,
      `- recurrence: ${c.recurrence.units} unit(s), dates ${c.recurrence.dates.join(", ")}`,
      `- nearest existing: ${c.nearest_existing.map((n) => `${n.id} (score ${n.score}, overlap ${n.overlap})`).join("; ") || "none"}`,
      ...(c.exclusion ? [`- recorded exclusion: ${c.exclusion.by || ""} ${c.exclusion.date || ""} ${c.exclusion.reason || ""}`] : []),
      "", "cited units:", "");
    for (const u of c.cited_units)
      lines.push(`- [${u.type}|${u.salience}] ${u.date} \`${u.id}\` (${basename(u.source || "")}): ${u.text}`);
    lines.push("");
  }
  if (pack.dropped?.length) {
    lines.push("## dropped by validator", "");
    for (const d of pack.dropped)
      lines.push(`- ${d.reason}: ${d.hypothesis?.title || d.hypothesis?.proposed_id || "(untitled)"}`);
    lines.push("");
  }
  return lines.join("\n");
}
