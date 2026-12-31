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

export const SCAN_PROMPT_VERSION = 1;
export const SCAN_DEFAULT_MODEL = "gemini-2.5-flash";
export const SCAN_DEFAULT_TYPES = ["preference", "boundary", "correction", "decision", "fact"];
export const SCAN_DEFAULT_SALIENCE = ["high", "medium"];
/** inference cap: characters of unit text per llm request. */
export const SCAN_CHUNK_CHARS = 60000;

/** prompt ships with the code, not the corpus root. */
export const scanPromptPath = (opts = {}) => opts.promptFile ||
  join(dirname(new URL(import.meta.url).pathname), "..", "prompts",
    `rag-scan-v${SCAN_PROMPT_VERSION}.md`);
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

/** scan model/provider: flag/opts > env > rag.json scan{} > default. */
export function scanConfig(opts = {}) {
  const cfg = ragConfig(opts);
  const file = cfg.scan || {};
  return {
    provider: opts.provider || process.env.CASU_RAG_SCAN_PROVIDER || file.provider || "gemini",
    model: opts.model || process.env.CASU_RAG_SCAN_MODEL || file.model || SCAN_DEFAULT_MODEL,
  };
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

export function buildScanPrompt(promptText, units, exclusions = []) {
  const rejected = exclusions.map((e) => e.proposed_id).filter(Boolean);
  return promptText +
    (rejected.length ? `\n\nalready-rejected candidate ids (do not re-hypothesize):\n${rejected.join("\n")}\n` : "") +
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

/** validate + normalize hypotheses against scanned unit ids. */
export function validateHypotheses(list, units) {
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
    const corpus = CORPORA.has(h.corpus) ? h.corpus : "living-wiki";
    const kind = KINDS.has(h.kind) ? h.kind : (corpus === "casu" ? "kb-topic" : "topic");
    const tail = slug(String(h.proposed_id || "").split("/").pop() || candidateSlug(title));
    const proposed_id = corpus === "casu" ? `casu:kb/${tail}` : `wiki:${kind}/${tail}`;
    kept.push({ proposed_id, title, corpus, kind,
      visibility: h.visibility === "public" && corpus === "casu" ? "public" : "private",
      recommendation: RECOMMENDATIONS.has(h.recommendation) ? h.recommendation : "defer",
      claim: String(h.claim || "").trim(),
      why_durable: String(h.why_durable || "").trim(),
      unit_ids: [...new Set(cited)] });
  }
  // merge duplicates by proposed_id, citations union
  const merged = new Map();
  for (const h of kept) {
    const prev = merged.get(h.proposed_id);
    if (prev) prev.unit_ids = [...new Set([...prev.unit_ids, ...h.unit_ids])];
    else merged.set(h.proposed_id, h);
  }
  return { hypotheses: [...merged.values()], dropped };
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
  for (let pass = 0; pass < 2; pass++) {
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
  if (pass === 0 && [429, 503].includes(lastStatus)) await sleep(5000);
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
  if (!body) return { error: "usage: casu rag scan <body> [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--full] [--dry-run] [--out file]" };
  const { provider, model } = scanConfig(opts);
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
  if (opts.dryRun) {
    return { dry_run: true, sent: false, body, window, provider, model,
      unit_count: units.length, sources: collected.sources,
      chars, token_estimate: Math.ceil(chars / 4),
      chunks: chunkUnits(units, opts.chunkChars).length,
      corpora_written: false,
      human_summary: `casu rag scan ${body} --dry-run: ${units.length} unit(s) ${since || "beginning"}..${until}, ~${Math.ceil(chars / 4)} tokens in ${chunkUnits(units, opts.chunkChars).length} chunk(s), provider=${provider} model=${model}; nothing sent` };
  }
  const promptText = readFileSync(scanPromptPath(opts), "utf8");
  const exclusions = loadExclusions(opts);
  const llm = opts.llm || ((prompt) => geminiScanLlm(prompt, opts));
  const chunks = chunkUnits(units, opts.chunkChars);
  const raw = []; const failures = []; let usedModel = model;
  const usage = { prompt_tokens: 0, output_tokens: 0, total_tokens: 0, calls: 0 };
  for (let i = 0; i < chunks.length; i++) {
    try {
      const out = await llm(buildScanPrompt(promptText, chunks[i], exclusions),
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
  const { hypotheses, dropped } = validateHypotheses(raw, units);
  const artifact = { version: 1, body, window,
    generated_at: new Date().toISOString(), provider, model: usedModel,
    prompt: { path: scanPromptPath(opts), version: SCAN_PROMPT_VERSION,
      sha256: hashText(promptText) },
    unit_count: units.length, sources: collected.sources, units, usage,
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
    `${hypotheses.length} hypothesis(es), ${dropped.length} dropped` +
    `${failures.length ? `, ${failures.length} chunk failure(s)` : ""} ` +
    `provider=${provider} model=${usedModel}; corpora not written` +
    `${artifact.scan_file ? ` -> ${artifact.scan_file}` : ""}\n` +
    hypotheses.map((h) => `  ${h.proposed_id} [${h.corpus}/${h.recommendation}] ${h.title} (${h.unit_ids.length} unit(s))`).join("\n");
  return artifact;
}

const tokenSet = (s) => new Set(String(s || "").toLowerCase()
  .match(/[a-z0-9][a-z0-9-]+/g) || []);

/**
 * propose --scan: deterministic evidence pack. input is a scan
 * artifact path or object. opts: {out, write, nodes, exclusions,
 * casuRoot, wikiDir, nearest}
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
  const { hypotheses, dropped } = validateHypotheses(artifact.hypotheses, artifact.units);
  const nodes = opts.nodes || [...collectWiki(opts).nodes,
    ...collectCasu({ ...opts, registry: false, workpaths: {} }).nodes];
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
    const query = tokenSet(`${h.title} ${h.claim}`);
    const nearest = nodes
      .map((n) => {
        const nt = tokenSet(`${n.title} ${n.summary || ""} ${n.id}`);
        const overlap = [...query].filter((t) => nt.has(t)).length;
        return { id: n.id, title: n.title, overlap };
      })
      .filter((n) => n.overlap > 0)
      .sort((a, b) => b.overlap - a.overlap || a.id.localeCompare(b.id))
      .slice(0, opts.nearest || 3);
    const rec = recorded.get(h.proposed_id);
    const status = rec ? "excluded"
      : (existingIds.has(h.proposed_id) ||
         existingSlugs.has(slug(h.proposed_id.split("/").pop()))) ? "already-node"
      : "proposed";
    return { ...h, status,
      ...(rec ? { exclusion: rec } : {}),
      recurrence: { units: cited.length,
        dates: [...new Set(cited.map((u) => u.date))].sort(),
        sources: [...new Set(cited.map((u) => basename(u.source || "")))] },
      nearest_existing: nearest, cited_units: cited };
  });
  const counts = { proposed: 0, "already-node": 0, excluded: 0 };
  for (const c of candidates) counts[c.status]++;
  const pack = { pack: true, body: artifact.body, window: artifact.window,
    generated_at: new Date().toISOString(), scan_file: scanFile,
    model: artifact.model, prompt: artifact.prompt,
    counts, dropped_count: dropped.length, dropped,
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
    `${counts.proposed} proposed, ${counts["already-node"]} already-node, ` +
    `${counts.excluded} excluded, ${dropped.length} dropped; corpora not written` +
    `${pack.pack_file ? ` -> ${pack.pack_file}` : ""}\n` +
    candidates.map((c) => `  [${c.status}] ${c.proposed_id} [${c.corpus}/${c.recommendation}] ${c.title} (${c.recurrence.units} unit(s), ${c.recurrence.dates.length} date(s))`).join("\n");
  return pack;
}

export function renderPackMarkdown(pack) {
  const lines = [
    `# rag candidate evidence pack — ${pack.body} ${pack.window?.since || "beginning"}..${pack.window?.until || ""}`,
    "",
    `proposes only; promotion is reviewed with the corpus owner. neither corpus written.`,
    `scan model: ${pack.model || "unknown"}; prompt v${pack.prompt?.version || "?"} ${pack.prompt?.sha256?.slice(0, 12) || ""}`,
    `counts: ${JSON.stringify(pack.counts)}; dropped: ${pack.dropped_count}`,
    "",
  ];
  for (const c of pack.candidates) {
    lines.push(`## [${c.status}] ${c.title}`, "",
      `- proposed_id: ${c.proposed_id}`,
      `- corpus: ${c.corpus} / ${c.kind} / ${c.visibility}`,
      `- recommendation: ${c.recommendation}`,
      `- claim: ${c.claim}`,
      `- why durable: ${c.why_durable}`,
      `- recurrence: ${c.recurrence.units} unit(s), dates ${c.recurrence.dates.join(", ")}`,
      `- nearest existing: ${c.nearest_existing.map((n) => `${n.id} (${n.overlap})`).join("; ") || "none"}`,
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
