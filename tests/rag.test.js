import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.CASU_RAG_CONFIG = "/nonexistent/casu-rag-test-config.json"; // isolate from standing ~/.config/casu/rag.json
import { normalizeNode, normalizeWikiId, mapStatus, parseFrontmatter, chunkNode,
  buildIndex, search, related, getNode, propose, routeCandidate, candidateSlug, ragDoctor, bootstrap, hashText,
  collectDocs, twinIdFor, isUnratifiedInferred, provenanceLabel, ragCli, attachProvenanceTwins, defaultEmbedder, embedKeys, ragConfig, EMBED_SPACE,
  loadExclusions, recordExclusion } from "../src/rag.js";

function fixture() {
  const base = mkdtempSync(join(tmpdir(), "casu-rag-"));
  const casu = join(base, "casu"), wiki = join(base, "wiki"), memory = join(base, "memory"), docs = join(base, "docs-site-content");
  mkdirSync(join(casu, "kb", "provenance"), { recursive: true });
  mkdirSync(join(casu, "docs"), { recursive: true });
  mkdirSync(join(wiki, "wiki", "nodes"), { recursive: true });
  mkdirSync(join(wiki, "wiki", "provenance"), { recursive: true });
  mkdirSync(memory, { recursive: true });
  mkdirSync(join(docs, "prose", "internal"), { recursive: true });
  writeFileSync(join(docs, "prose", "chapter.md"), "# zqxchapter public\n\nzqxchapter body text for docs corpus.\n");
  writeFileSync(join(docs, "prose", "internal", "ops.md"), "# zqxops internal\n\nzqxops internal body.\n");
  writeFileSync(join(docs, "prose", "marked.md"), "---\nvisibility: internal\n---\n\n# zqxmarked\n\nzqxmarked body.\n");
  writeFileSync(join(casu, "index.md"), "# casu\n\nroot index deploy provenance.\n");
  writeFileSync(join(casu, "kb", "deploy.md"),
    "# deploy — driver routes\n\nprovenance: oz 2026-12-19.\n\ndeploy through driver channels, preview gates, token verify.\n\n## rollback\n\nrollback redeploys previous bundle.\n");
  writeFileSync(join(casu, "kb", "process.md"),
    "# process\n\nprovenance: oz confirmed.\n\ndiscussion first, reconstruction, evaluation, implementation. kb deploy.\n");
  writeFileSync(join(casu, "kb", "rag.md"),
    "# rag\n\ntwo corpora one engine, embeddings api, privacy scope.\n");
  writeFileSync(join(casu, "docs", "rag-living-wiki-spec.md"),
    "# rag spec\n\nslug ids, ephemeral-first topics, superseded with replacement.\n");
  const node = (file, fm, body) =>
    writeFileSync(join(wiki, "wiki", "nodes", file), `---\n${fm}\n---\n\n${body}\n`);
  node("topic-provenance.md",
    "id: topic:provenance\ntype: topic\ntitle: provenance\nsummary: keeping oz material separate from ai material.\nvisibility: public\nstatus: active\naliases: [ai transparency]\nrelations:\n  - {type: related, to: topic:living-wiki}\nprovenance: {origin: oz, genesis: de-novo, date: 2026-12-17}",
    "provenance rider evidence record.");
  node("topic-living-wiki.md",
    "id: topic:living-wiki\ntype: topic\ntitle: living wiki\nsummary: structured rag about oz.\nvisibility: public\nstatus: active\nprovenance: {origin: oz, genesis: de-novo, date: 2026-12-17}",
    "files git truth disposable index.");
  node("secret.md",
    "id: note:secret-thing\ntype: note\ntitle: zqxprivate title\nsummary: zqxprivate summary token.\nvisibility: private\nstatus: proposed\ntopics: [topic:provenance]\nprovenance: {origin: oz, genesis: report, date: 2026-12-18}",
    "zqxprivate body only here.");
  node("internal.md",
    "id: source:internal-thing\ntype: source\ntitle: zqxinternal title\nsummary: zqxinternal summary.\nvisibility: internal\nstatus: recorded\ntopics: [topic:provenance]\nprovenance: {origin: oz, genesis: report, date: 2026-12-18}",
    "zqxinternal body.");
  node("old.md",
    "id: decision:old-route\ntype: decision\ntitle: old deploy route\nsummary: superseded deploy route decision.\nvisibility: public\nstatus: superseded\nrelations:\n  - {type: superseded-by, to: decision:new-route}\nprovenance: {origin: oz, genesis: decision, date: 2026-12-01}",
    "old route deploy.");
  node("new.md",
    "id: decision:new-route\ntype: decision\ntitle: new deploy route\nsummary: current deploy route decision.\nvisibility: public\nstatus: settled\nrelations:\n  - {type: supersedes, to: decision:old-route}\nprovenance: {origin: oz, genesis: decision, date: 2026-12-10}",
    "new route deploy driver.");
  node("dangling.md",
    "id: position:dangling\ntype: position\ntitle: dangling position\nsummary: points nowhere, synthesized.\nvisibility: public\nstatus: proposed\nrelations:\n  - {type: qualifies, to: claim:missing-thing}\nprovenance: {origin: tacitus, genesis: proposal, date: 2026-12-17}",
    "qualifies a missing claim.");
  node("question.md",
    "id: question:open-thing\ntype: question\ntitle: open thing?\nsummary: unresolved question.\nvisibility: public\nstatus: unresolved\ntopics: [topic:provenance]\nprovenance: {origin: tacitus, genesis: proposal, date: 2026-12-17}",
    "oz has not ratified.");
  // explicit provenance twin documents: casu kb/provenance + wiki/provenance
  writeFileSync(join(casu, "kb", "provenance", "deploy.md"),
    "---\nid: casu:provenance/kb/deploy\ncorpus: casu\nkind: provenance\ntitle: 'provenance: deploy'\nsummary: origin and evidence for casu:kb/deploy.\nvisibility: public\nstatus: current\nprovenance:\n  origin: joint\n  genesis: synthesis\n  date: '2026-12-20'\nrelations:\n- verb: about\n  to: casu:kb/deploy\nfields:\n  twin_of: casu:kb/deploy\n---\n\n# provenance: deploy\n\n- origin: oz\n- verdict: current.\n");
  writeFileSync(join(wiki, "wiki", "provenance", "topic-provenance.md"),
    "---\nid: wiki:provenance/topic/provenance\ncorpus: living-wiki\nkind: provenance\ntitle: 'provenance: provenance'\nsummary: origin and evidence for wiki:topic/provenance.\nvisibility: public\nstatus: current\nprovenance:\n  origin: joint\n  genesis: synthesis\n  date: '2026-12-20'\nrelations:\n- verb: about\n  to: wiki:topic/provenance\nfields:\n  twin_of: wiki:topic/provenance\n---\n\n# provenance: provenance\n\n- origin: oz\n- verdict: current.\n");
  writeFileSync(join(memory, "2026-12-20.md"),
    "# daily\n\n## brand new pattern\n\nsomething recurring worth a node.\n\n## provenance\n\nalready a wiki node, skip.\n");
  writeFileSync(join(base, "MEMORY.md"), "# MEMORY.md\n\n## slow monthly theme\n\nlong arc material.\n");
  const opts = { casuRoot: casu, wikiDir: wiki, docsDir: docs, registry: false,
    indexPath: join(base, "rag-index.json"),
    workpaths: { "deploy-preview": { purpose: "deploy candidate to preview", steps: ["casu deploy x preview"], route: "driver", verification: "token", rollback: "redeploy" } } };
  return { base, casu, wiki, memory, docs, opts };
}

const fakeEmbedder = (counter) => async (texts) => {
  if (counter) counter.texts += texts.length;
  return { model: "fake", vectors: texts.map((t) => {
    const v = new Array(8).fill(0);
    for (const tok of t.toLowerCase().match(/[a-z]+/g) || []) v[hashText(tok).charCodeAt(0) % 8] += 1;
    return v;
  }) };
};


const HARNESS_ENV = ["CASU_EMBED_HARNESS_URL", "CASU_EMBED_HARNESS_MODEL",
  "CASU_EMBED_HARNESS_PROVIDER", "CASU_EMBED_HARNESS_TOKEN", "CASU_EMBED_SHADOW_LOG"];
/** run fn with harness env exactly as given (no ambient leakage), restore after. */
const withHarnessEnv = async (env, fn) => {
  const saved = Object.fromEntries(HARNESS_ENV.map((k) => [k, process.env[k]]));
  for (const k of HARNESS_ENV) delete process.env[k];
  Object.assign(process.env, env);
  try { return await fn(); }
  finally {
    for (const k of HARNESS_ENV)
      if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  }
};
const vec256 = (v) => new Array(256).fill(v);

describe("casu rag schema", () => {
  test("legacy wiki id/status normalize, legacy preserved as alias+field", () => {
    expect(normalizeWikiId("topic:provenance")).toBe("wiki:topic/provenance");
    expect(mapStatus("verified")).toBe("current");
    expect(mapStatus("settled")).toBe("current");
    expect(mapStatus("active")).toBe("current");
    expect(mapStatus("recorded")).toBe("current");
    expect(mapStatus("proposed")).toBe("ephemeral");
    expect(mapStatus("unresolved")).toBe("ephemeral");
    const n = normalizeNode({ id: "topic:provenance", corpus: "living-wiki", type: "topic",
      title: "provenance", status: "active", aliases: ["ai transparency"],
      provenance: { origin: "oz", genesis: "de-novo", date: "2026-12-17" }, body: "x" });
    expect(n.id).toBe("wiki:topic/provenance");
    expect(n.status).toBe("current");
    expect(n.visibility).toBe("private"); // wiki default
    expect(n.aliases).toContain("topic:provenance");
    expect(n.fields.legacy_id).toBe("topic:provenance");
    expect(n.content_hash).toHaveLength(64);
    const c = normalizeNode({ id: "casu:kb/deploy", corpus: "casu", kind: "kb-topic", title: "deploy" });
    expect(c.visibility).toBe("public"); // casu default
  });
  test("frontmatter subset: inline lists/maps, block relation+evidence lists", () => {
    const { data, body } = parseFrontmatter(
      "---\nid: claim:x\ntopics: [topic:a, topic:b]\nprovenance: {origin: oz, date: 2026-12-17}\nevidence:\n  - source: source:y\n    stance: supports\nrelations:\n  - {type: qualifies, to: claim:z}\n---\n\nbody text\n");
    expect(data.topics).toEqual(["topic:a", "topic:b"]);
    expect(data.provenance.origin).toBe("oz");
    expect(data.evidence[0]).toEqual({ source: "source:y", stance: "supports" });
    expect(data.relations[0].to).toBe("claim:z");
    expect(body).toContain("body text");
  });
  test("frontmatter seed schema: nested provenance/fields, col-0 lists", () => {
    const { data } = parseFrontmatter(
      "---\nid: wiki:topic/provenance\nkind: topic\nvisibility: private\nstatus: current\nprovenance:\n  origin: oz\n  genesis: de-novo\n  date: '2026-12-17'\ntopics:\n- wiki:topic/living-wiki\nrelations:\n- verb: related\n  to: wiki:topic/essay-builder\naliases:\n- topic:provenance\nfields:\n  legacy_id: topic:provenance\n  evidence:\n  - source: wiki:source/x\n    stance: supports\n---\n\nbody\n");
    expect(data.provenance.origin).toBe("oz");
    expect(data.topics).toEqual(["wiki:topic/living-wiki"]);
    expect(data.relations[0]).toEqual({ verb: "related", to: "wiki:topic/essay-builder" });
    expect(data.aliases).toEqual(["topic:provenance"]);
    expect(data.fields.legacy_id).toBe("topic:provenance");
    expect(data.fields.evidence[0].stance).toBe("supports");
  });
  test("chunking: summary chunk + heading sections", () => {
    const n = normalizeNode({ id: "casu:kb/x", corpus: "casu", title: "x", summary: "sum",
      body: "intro words\n\n## second\n\nmore words" });
    const chunks = chunkNode(n);
    expect(chunks[0].kind).toBe("summary");
    expect(chunks.some((c) => c.heading === "second")).toBe(true);
    expect(chunks.every((c) => c.hash.length === 64)).toBe(true);
  });
});

describe("casu rag retrieval", () => {
  test("bm25 search finds casu+wiki, carries provenance/why/indexed_at", async () => {
    const { opts } = fixture();
    const index = await buildIndex({ ...opts, embed: false });
    expect(index.meta.embeddings.status).toBe("unavailable");
    expect(index.meta.counts.wiki_primary).toBe(8);
    expect(index.meta.counts.twins).toBe(index.meta.counts.primary); // twin per primary with provenance
    expect(index.meta.counts.explicit_twins).toBe(2);
    const out = await search(index, "deploy driver token", { embed: false });
    expect(out.results[0].id).toBe("casu:kb/deploy");
    expect(out.results[0].why.join(" ")).toContain("bm25");
    expect(out.results[0].provenance.origin).toBe("oz");
    expect(out.indexed_at).toBe(index.meta.indexed_at);
    const wikiOnly = await search(index, "provenance rider", { corpus: "wiki", embed: false });
    expect(wikiOnly.results.every((r) => r.corpus === "living-wiki")).toBe(true);
    expect(wikiOnly.results.map((r) => r.id)).toContain("wiki:topic/provenance");
  });
  test("privacy: public scope leaks zero private/internal, no titles/counts", async () => {
    const { opts } = fixture();
    const index = await buildIndex({ ...opts, embed: false });
    for (const q of ["zqxprivate", "zqxinternal", "provenance"]) {
      const out = await search(index, q, { scope: "public", embed: false, limit: 50 });
      expect(out.results.every((r) => r.visibility === "public")).toBe(true);
      expect(JSON.stringify(out.results)).not.toContain("zqxprivate"); // query echo excluded
      expect(JSON.stringify(out.results)).not.toContain("zqxinternal");
      expect(out.count).toBe(out.results.length);
    }
    const priv = await search(index, "zqxprivate", { scope: "private", embed: false });
    expect(priv.results.map((r) => r.id)).toContain("wiki:note/secret-thing");
    expect(getNode(index, "wiki:note/secret-thing", { scope: "public" }).error).toBeTruthy();
    expect(JSON.stringify(getNode(index, "wiki:topic/provenance", { scope: "public" })))
      .not.toContain("zqxprivate");
    const boot = await bootstrap(index, { scope: "public", task: ["zqxprivate"], embed: false });
    expect(JSON.stringify(boot.relevant)).not.toContain("zqxprivate");
    expect(JSON.stringify(boot.open_questions)).not.toContain("zqxinternal");
    expect(boot.active_fronts.counts.wiki).toBeLessThan(index.meta.counts.wiki);
  });
  test("alias resolution + delta note; related graph neighbors", async () => {
    const { opts } = fixture();
    const index = await buildIndex({ ...opts, embed: false });
    const n = getNode(index, "topic:provenance");
    expect(n.id).toBe("wiki:topic/provenance");
    expect(n.delta.resolved_from).toBe("topic:provenance");
    expect(getNode(index, "ai transparency").id).toBe("wiki:topic/provenance");
    const rel = await related(index, "topic:provenance", { embed: false });
    expect(rel.results.map((r) => r.id)).toContain("wiki:topic/living-wiki");
    expect(rel.results.some((r) => r.why.join(" ").includes("edge"))).toBe(true);
  });
  test("superseded returned only with replacement attached, down-ranked", async () => {
    const { opts } = fixture();
    const index = await buildIndex({ ...opts, embed: false });
    const out = await search(index, "deploy route decision", { embed: false, limit: 20 });
    const old = out.results.find((r) => r.id === "wiki:decision/old-route");
    expect(old).toBeTruthy();
    expect(old.replacement.id).toBe("wiki:decision/new-route");
    const cur = out.results.find((r) => r.id === "wiki:decision/new-route");
    expect(cur.score).toBeGreaterThan(old.score);
    expect(getNode(index, "decision:old-route").replacement.id).toBe("wiki:decision/new-route");
  });
  test("index incremental: hash reuse with fake embedder, no re-embed unchanged", async () => {
    const { opts, casu } = fixture();
    const counter = { texts: 0 };
    const first = await buildIndex({ ...opts, embedder: fakeEmbedder(counter) });
    expect(first.meta.embeddings.status).toBe("ok");
    const total = counter.texts;
    expect(total).toBe(first.meta.counts.primary_chunks); // twin chunks never embedded
    expect(first.meta.embeddings.twins_excluded).toBeGreaterThan(0);
    counter.texts = 0;
    const second = await buildIndex({ ...opts, embedder: fakeEmbedder(counter) });
    expect(counter.texts).toBe(0);
    expect(second.meta.embeddings.reused).toBe(second.meta.counts.primary_chunks);
    writeFileSync(join(casu, "kb", "deploy.md"),
      "# deploy — driver routes\n\nprovenance: oz.\n\nchanged deploy content entirely new words.\n");
    counter.texts = 0;
    const third = await buildIndex({ ...opts, embedder: fakeEmbedder(counter) });
    expect(counter.texts).toBeGreaterThan(0);
    expect(counter.texts).toBeLessThan(third.meta.counts.primary_chunks);
    const out = await search(third, "deploy", { embedder: fakeEmbedder(null) });
    expect(out.semantic).toContain("ok");
  });
  test("embedding failure: index still builds BM25-only, labeled unavailable", async () => {
    const { opts } = fixture();
    const index = await buildIndex({ ...opts,
      embedder: async () => { throw new Error("provider down"); } });
    expect(index.meta.embeddings.status).toBe("unavailable");
    expect(index.meta.embeddings.reason).toContain("provider down");
    const out = await search(index, "deploy", { embed: false });
    expect(out.results.length).toBeGreaterThan(0);
  });
  test("embedding partial failure: succeeded slices kept, reused next build", async () => {
    const { opts, casu } = fixture();
    // >32 embeddable chunks so buildIndex makes at least two slices
    for (let i = 0; i < 40; i++)
      writeFileSync(join(casu, "kb", `extra-${i}.md`),
        `# extra ${i}\n\nunique filler topic number ${i} with distinct words zqx${i}.\n`);
    let calls = 0;
    const flaky = async (texts) => {
      calls++;
      if (calls > 1) throw new Error("gemini http 429 quota");
      return fakeEmbedder(null)(texts);
    };
    const first = await buildIndex({ ...opts, embedder: flaky });
    expect(first.meta.counts.primary_chunks).toBeGreaterThan(32);
    expect(first.meta.embeddings.status).toBe("partial");
    expect(first.meta.embeddings.embedded).toBe(32);
    expect(first.meta.embeddings.reason).toContain("429");
    const kept = first.chunks.filter((c) => !c.twin && c.vector).length;
    expect(kept).toBe(32);
    // next build reuses the kept 32 by hash, embeds only the rest
    const counter = { texts: 0 };
    const second = await buildIndex({ ...opts, embedder: fakeEmbedder(counter) });
    expect(second.meta.embeddings.status).toBe("ok");
    // >=32: a duplicate-hash chunk can share a kept vector
    expect(second.meta.embeddings.reused).toBeGreaterThanOrEqual(32);
    expect(counter.texts).toBe(
      second.meta.counts.primary_chunks - second.meta.embeddings.reused);
  });
  test("direct embedder: rotates keys on 429 before backoff, secret-free", async () => {
    const seen = [], sleeps = [];
    const fakeFetch = async (url, init) => {
      const key = init.headers["x-goog-api-key"];
      seen.push(key);
      expect(url).toContain(":batchEmbedContents");
      if (key === "key-a")
        return { ok: false, status: 429,
          headers: { get: () => "30" }, json: async () => ({}) };
      const n = JSON.parse(init.body).requests.length;
      return { ok: true, status: 200, headers: { get: () => null },
        json: async () => ({ embeddings: Array.from({ length: n },
          () => ({ values: [0.1, 0.2] })) }) };
    };
    const out = await defaultEmbedder(["hello", "world"], {
      keys: ["key-a", "key-b"], fetch: fakeFetch,
      sleep: async (ms) => sleeps.push(ms) });
    expect(out.vectors.length).toBe(2);
    expect(seen).toEqual(["key-a", "key-b"]); // rotated, no retry on a
    expect(sleeps).toEqual([]); // rotation before backoff
    // all keys 429: backoff rounds, then rotation-exhausted, no key leak
    sleeps.length = 0;
    let err = null;
    try {
      await defaultEmbedder(["hello"], { keys: ["key-a", "key-b"],
        fetch: async () => ({ ok: false, status: 429,
          headers: { get: () => null }, json: async () => ({}) }),
        sleep: async (ms) => sleeps.push(ms) });
    } catch (e) { err = e; }
    expect(err.message).toContain("key rotation exhausted");
    expect(err.message).not.toContain("key-a");
    expect(sleeps).toEqual([20000, 40000, 60000]);
  });
  test("embedKeys: keydrop pool file merges, dedupes, skips comments", () => {
    const dir = mkdtempSync(join(tmpdir(), "casu-keys-"));
    const file = join(dir, "gemini-keys.txt");
    writeFileSync(file, "# pool\nkey-a\nkey-b, key-a\n\nkey-c\n");
    const saved = { ...process.env };
    delete process.env.CASU_EMBED_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEYS;
    try {
      expect(embedKeys({ keysFile: file })).toEqual(["key-a", "key-b", "key-c"]);
      // explicit keys win outright, pool file not consulted
      expect(embedKeys({ keys: ["only"], keysFile: file })).toEqual(["only"]);
      // missing pool file is empty, not an error
      expect(embedKeys({ keysFile: join(dir, "nope.txt") })).toEqual([]);
    } finally {
      for (const k of ["CASU_EMBED_API_KEY", "GEMINI_API_KEY", "GEMINI_API_KEYS"])
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
    }
  });
  test("harness embedder: success, request shape + model pin, counts-only shadow log", async () => {
    const dir = mkdtempSync(join(tmpdir(), "casu-harness-"));
    const shadow = join(dir, "shadow.jsonl");
    const calls = [];
    const fakeFetch = async (url, init) => {
      calls.push({ url, init });
      // rows deliberately out of order: index field decides
      return { ok: true, status: 200, headers: { get: () => null },
        json: async () => ({ model: "gemini-embedding-001",
          data: [{ index: 1, embedding: vec256(0.2) }, { index: 0, embedding: vec256(0.1) }],
          usage: { total_tokens: 3 } }) };
    };
    await withHarnessEnv({ CASU_EMBED_HARNESS_TOKEN: "tok-test" }, async () => {
      const out = await defaultEmbedder(["zqx secret title", "other text"], {
        harnessUrl: "http://harness.test", harnessProvider: "gemini",
        role: "query", keys: ["key-a"], fetch: fakeFetch, shadowLog: shadow });
      expect(out.model).toBe("gemini-embedding-001");
      expect(out.vectors.map((v) => v[0])).toEqual([0.1, 0.2]); // sorted by index
      expect(calls.length).toBe(1); // direct keys path never touched
      expect(calls[0].url).toBe("http://harness.test/v1/embeddings");
      expect(calls[0].init.method).toBe("POST");
      expect(calls[0].init.headers.Authorization).toBe("Bearer tok-test");
      expect(JSON.parse(calls[0].init.body)).toEqual({
        input: ["zqx secret title", "other text"], model: "gemini-embedding-001",
        provider: "gemini", role: "query", dimensions: 256 });
    });
    // explicit pin wins over the EMBED_MODEL default; provider omitted when unset
    const pinCalls = [];
    await withHarnessEnv({}, async () => {
      const out = await defaultEmbedder(["hello"], {
        harnessUrl: "http://harness.test/v1/", harnessModel: "custom-model-x",
        fetch: async (url, init) => { pinCalls.push({ url, init });
          return { ok: true, status: 200, headers: { get: () => null },
            json: async () => ({ model: "custom-model-x",
              data: [{ index: 0, embedding: vec256(0.3) }] }) }; } });
      expect(out.model).toBe("custom-model-x");
    });
    expect(pinCalls[0].url).toBe("http://harness.test/v1/embeddings");
    expect(JSON.parse(pinCalls[0].init.body)).toEqual({
      input: ["hello"], model: "custom-model-x", role: "document", dimensions: 256 });
    expect(pinCalls[0].init.headers.Authorization).toBeUndefined();
    const lines = readFileSync(shadow, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.length).toBe(1);
    expect(Object.keys(lines[0]).sort()).toEqual(
      ["dimensions", "model", "ok", "route", "texts", "ts", "vectors"]);
    expect(lines[0]).toMatchObject({ route: "harness", texts: 2, vectors: 2,
      dimensions: 256, model: "gemini-embedding-001", ok: true });
    expect(readFileSync(shadow, "utf8")).not.toContain("zqx");
    expect(readFileSync(shadow, "utf8")).not.toContain("key-a");
    expect(readFileSync(shadow, "utf8")).not.toContain("tok-test");
  });
  test("harness failure falls back to direct keys path unchanged", async () => {
    const dir = mkdtempSync(join(tmpdir(), "casu-harness-"));
    const shadow = join(dir, "shadow.jsonl");
    const urls = [];
    const fakeFetch = async (url, init) => {
      urls.push(url);
      if (url.startsWith("http://harness.test"))
        return { ok: false, status: 503, headers: { get: () => null }, json: async () => ({}) };
      expect(url).toContain(":batchEmbedContents");
      expect(init.headers["x-goog-api-key"]).toBe("key-a");
      const n = JSON.parse(init.body).requests.length;
      return { ok: true, status: 200, headers: { get: () => null },
        json: async () => ({ embeddings: Array.from({ length: n },
          () => ({ values: [0.5, 0.6] })) }) };
    };
    await withHarnessEnv({}, async () => {
      const out = await defaultEmbedder(["hello", "world"], {
        harnessUrl: "http://harness.test", keys: ["key-a"],
        fetch: fakeFetch, shadowLog: shadow });
      expect(out.model).toBe("gemini-embedding-001");
      expect(out.vectors).toEqual([[0.5, 0.6], [0.5, 0.6]]);
    });
    expect(urls).toEqual(["http://harness.test/v1/embeddings",
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents"]);
    const lines = readFileSync(shadow, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.map((l) => [l.route, l.ok])).toEqual([["harness", false], ["fallback", true]]);
    expect(lines[1]).toMatchObject({ texts: 2, vectors: 2, model: "gemini-embedding-001" });
    expect(readFileSync(shadow, "utf8")).not.toContain("hello");
    expect(readFileSync(shadow, "utf8")).not.toContain("key-a");
  });
  test("harness model mismatch is never substituted: falls back", async () => {
    const urls = [];
    const fakeFetch = async (url, init) => {
      urls.push(url);
      if (url.startsWith("http://harness.test"))
        return { ok: true, status: 200, headers: { get: () => null },
          json: async () => ({ model: "some-other-model",
            data: [{ index: 0, embedding: vec256(0.9) }] }) };
      return { ok: true, status: 200, headers: { get: () => null },
        json: async () => ({ embeddings: [{ values: [0.5, 0.6] }] }) };
    };
    await withHarnessEnv({}, async () => {
      const out = await defaultEmbedder(["hello"], {
        harnessUrl: "http://harness.test", keys: ["key-a"], fetch: fakeFetch });
      expect(out.vectors).toEqual([[0.5, 0.6]]); // direct path, not the 0.9 harness vector
      expect(out.model).toBe("gemini-embedding-001");
    });
    expect(urls.length).toBe(2);
    expect(urls[1]).toContain(":batchEmbedContents");
  });
});

describe("casu rag propose/doctor/bootstrap", () => {
  test("propose candidates, skips existing wiki nodes, never writes wiki", async () => {
    const { opts, wiki, memory, base } = fixture();
    const before = readdirSync(join(wiki, "wiki", "nodes")).sort()
      .map((f) => f + hashText(readFileSync(join(wiki, "wiki", "nodes", f), "utf8")));
    const out = propose({ ...opts, cadence: "daily", memoryDir: memory,
      memoryFile: join(base, "MEMORY.md"), now: "2026-12-20T12:00:00Z",
      write: true, outDir: join(base, "cache") });
    expect(out.wiki_written).toBe(false);
    expect(out.candidates.map((c) => c.title)).toContain("brand new pattern");
    expect(out.candidates.map((c) => c.title)).not.toContain("provenance");
    expect(readFileSync(out.candidate_file, "utf8")).toContain("brand new pattern");
    const after = readdirSync(join(wiki, "wiki", "nodes")).sort()
      .map((f) => f + hashText(readFileSync(join(wiki, "wiki", "nodes", f), "utf8")));
    expect(after).toEqual(before);
  });

  test("docs corpus: prose chapters, scope split, public excludes internal", async () => {
    const { opts, docs } = fixture();
    const collected = collectDocs({ docsDir: docs });
    expect(collected.nodes.length).toBe(3);
    expect(collected.nodes.filter((n) => n.visibility === "public").length).toBe(1);
    expect(collected.nodes.filter((n) => n.visibility === "internal").length).toBe(2);
    const index = await buildIndex({ ...opts, embed: false });
    expect(index.meta.counts.docs_primary).toBe(3);
    const pub = await search(index, "zqxchapter", { corpus: "docs", scope: "public", embed: false });
    expect(pub.results.map((r) => r.id)).toContain("docs:chapter");
    for (const q of ["zqxops", "zqxmarked"]) {
      const out = await search(index, q, { corpus: "docs", scope: "public", embed: false });
      expect(out.results.length).toBe(0);
      const internal = await search(index, q, { corpus: "docs", scope: "internal", embed: false });
      expect(internal.results.length).toBeGreaterThan(0);
    }
  });
  test("corpus routing: casu=work, wiki=friend, noise excluded", () => {
    expect(candidateSlug("hip-hop (2026-12-14-17; detail)")).toBe("hip-hop");
    const v = routeCandidate("vercel billing-disabled, canonicals box-direct (dec 16)");
    expect(v.corpus).toBe("casu"); expect(v.proposed_id).toBe("casu:kb/vercel-exit");
    expect(v.visibility).toBe("public"); expect(v.justification).toContain("operational");
    const b = routeCandidate("blog daily lessons pass — dec 15 entry");
    expect(b.corpus).toBe("casu"); expect(b.proposed_id).toBe("casu:kb/blog");
    expect(routeCandidate("blog daily — dec 14 entry published").proposed_id).toBe("casu:kb/blog");
    const h = routeCandidate("hip-hop (2026-12-14-17)");
    expect(h.corpus).toBe("living-wiki"); expect(h.proposed_id).toBe("wiki:topic/hip-hop");
    const c = routeCandidate("confabulations audit — experiment-settled items");
    expect(c.corpus).toBe("living-wiki"); expect(c.kind).toBe("method");
    const r = routeCandidate("recovery, health, schedule — private");
    expect(r.corpus).toBe("living-wiki"); expect(r.recommendation).toBe("oz-explicit");
    expect(r.visibility).toBe("private");
    for (const noise of ["people", "how we work", "detail files",
      "Memory flush — 2026-12-13", "audio-ransom ingest watchdog — 01:06 CST",
      "lyric-video timings ci (04:00 CST run)", "cad-pems evening follow-up — 22:12 CST"])
      expect(routeCandidate(noise).recommendation).toBe("exclude");
  });
  test("propose records excludes, routes candidates, dedupes merged", async () => {
    const { opts, memory, base } = fixture();
    writeFileSync(join(memory, "2026-12-20.md"),
      "# daily\n\n## vercel billing-disabled canonicals\n\nbox direct.\n\n## people\n\nindex.\n\n## blog daily — dec 14\n\nentry.\n\n## blog daily lessons pass — dec 15\n\nlesson.\n");
    const out = propose({ ...opts, cadence: "daily", memoryDir: memory,
      memoryFile: join(base, "MEMORY.md"), now: "2026-12-20T12:00:00Z", write: false });
    const ids = out.candidates.map((c) => c.proposed_id);
    expect(ids).toContain("casu:kb/vercel-exit");
    expect(ids.filter((i) => i === "casu:kb/blog").length).toBe(1);
    expect(out.candidates.every((c) => c.corpus && c.justification)).toBe(true);
    expect(out.excluded.map((e) => e.title)).toContain("people");
    expect(out.corpora_written).toBe(false);
  });
  test("recorded exclusions never re-propose (oz 2026-12-29)", async () => {
    const { opts, memory, base } = fixture();
    writeFileSync(join(memory, "2026-12-20.md"),
      "# daily\n\n## accounts\n\nprivate container.\n\n## casu hourly maintenance\n\nrun log.\n\n## brand new pattern\n\nkeep me.\n");
    const before = propose({ ...opts, cadence: "daily", memoryDir: memory,
      memoryFile: join(base, "MEMORY.md"), now: "2026-12-20T12:00:00Z", write: false });
    expect(before.candidates.map((c) => c.proposed_id)).toContain("wiki:topic/accounts");
    const rec = recordExclusion(opts, { proposed_id: "wiki:topic/accounts",
      reason: "private container heading", by: "oz", date: "2026-12-29" });
    expect(rec.recorded).toBe(true);
    expect(recordExclusion(opts, { proposed_id: "wiki:topic/accounts" }).already).toBe(true);
    recordExclusion(opts, { proposed_id: "casu:kb/casu-hourly-maintenance",
      reason: "run-log heading", by: "oz", date: "2026-12-29" });
    expect(loadExclusions(opts).length).toBe(2);
    const after = propose({ ...opts, cadence: "daily", memoryDir: memory,
      memoryFile: join(base, "MEMORY.md"), now: "2026-12-20T12:00:00Z", write: false });
    const ids = after.candidates.map((c) => c.proposed_id);
    expect(ids).not.toContain("wiki:topic/accounts");
    expect(ids).not.toContain("casu:kb/casu-hourly-maintenance");
    expect(ids).toContain("wiki:topic/brand-new-pattern");
    const recExcluded = after.excluded.filter((e) => e.recorded);
    expect(recExcluded.map((e) => e.proposed_id).sort())
      .toEqual(["casu:kb/casu-hourly-maintenance", "wiki:topic/accounts"]);
    expect(recExcluded[0].justification).toContain("recorded exclusion");
    const cli = await ragCli(["exclude", "wiki:topic/other", "--reason", "nope", "--by", "oz"], opts);
    expect(cli.recorded).toBe(true);
    const list = await ragCli(["exclusions"], opts);
    expect(list.count).toBe(3);
  });
  test("doctor flags dangling, synthesized-without-source, private-reachable", async () => {
    const { opts, wiki } = fixture();
    // public node pointing at private node = reachable-from-public surface
    writeFileSync(join(wiki, "wiki", "nodes", "leak.md"),
      "---\nid: topic:leak\ntype: topic\ntitle: leak topic\nsummary: public pointing private.\nvisibility: public\nstatus: active\nrelations:\n  - {type: related, to: note:secret-thing}\nprovenance: {origin: oz, genesis: de-novo, date: 2026-12-17}\n---\n\nleak.\n");
    const index = await buildIndex({ ...opts, embed: false });
    const doc = await ragDoctor(index, { ...opts, scope: undefined }); // undefined scope must not break public self-test
    const kinds = doc.flags.map((f) => `${f.kind}:${f.node}`);
    expect(kinds).toContain("dangling-relation:wiki:position/dangling");
    expect(kinds).toContain("synthesized-without-source:wiki:position/dangling");
    expect(kinds).toContain("private-reachable-from-public:wiki:topic/leak");
    expect(doc.counts["dangling-relation"]).toBeGreaterThan(0);
    expect(doc.flags.filter((f) => f.detail.includes("public-scope search"))).toEqual([]);
  });
  test("bootstrap: rules, fronts, relevant, open questions", async () => {
    const { opts } = fixture();
    const index = await buildIndex({ ...opts, embed: false });
    const boot = await bootstrap(index, { topic: "provenance", embed: false });
    expect(boot.rules.map((r) => r.id)).toContain("casu:kb/process");
    expect(boot.active_fronts.counts.nodes).toBe(index.meta.counts.nodes);
    expect(boot.relevant.length).toBeGreaterThan(0);
    expect(boot.open_questions.map((q) => q.id)).toContain("wiki:question/open-thing");
  });
});

describe("casu rag provenance twins (oz 2026-12-20: rationale ranks, provenance labels)", () => {
  test("twin ids + label + unratified-inferred definition", () => {
    expect(twinIdFor("casu:kb/deploy")).toBe("casu:provenance/kb/deploy");
    expect(twinIdFor("wiki:topic/aux")).toBe("wiki:provenance/topic/aux");
    expect(twinIdFor("wiki:provenance/topic/aux")).toBeNull();
    const inferred = normalizeNode({ id: "wiki:position/x", corpus: "living-wiki", title: "x",
      status: "ephemeral", provenance: { origin: "tacitus", genesis: "proposal" } });
    expect(isUnratifiedInferred(inferred)).toBe(true);
    expect(provenanceLabel(inferred)).toContain("unratified-inferred");
    const ratified = normalizeNode({ id: "wiki:position/y", corpus: "living-wiki", title: "y",
      status: "current", provenance: { origin: "tacitus", genesis: "proposal" } });
    expect(isUnratifiedInferred(ratified)).toBe(false); // promotion to current = ratified act
    const ozNode = normalizeNode({ id: "wiki:topic/z", corpus: "living-wiki", title: "z",
      status: "ephemeral", provenance: { origin: "oz", genesis: "de-novo" } });
    expect(isUnratifiedInferred(ozNode)).toBe(false);
  });
  test("every primary with provenance has a twin; explicit wins, derived labeled, visibility inherited", async () => {
    const { opts } = fixture();
    const index = await buildIndex({ ...opts, embed: false });
    const byId = new Map(index.nodes.map((n) => [n.id, n]));
    for (const n of index.nodes.filter((x) => x.kind !== "provenance")) {
      const twin = byId.get(n.fields.provenance_twin);
      expect(twin).toBeTruthy();
      expect(twin.kind).toBe("provenance");
      expect(twin.fields.twin_of).toBe(n.id);
      expect(twin.visibility).toBe(n.visibility); // inherit, incl. private secret + internal
    }
    const explicit = byId.get("casu:provenance/kb/deploy");
    expect(explicit.fields.explicit_twin).toBe(true);
    expect(explicit.fields.synthesized_twin).toBeUndefined();
    expect(index.nodes.filter((n) => n.id === "casu:provenance/kb/deploy").length).toBe(1);
    const derived = byId.get("wiki:provenance/note/secret-thing");
    expect(derived.fields.synthesized_twin).toBe(true);
    expect(derived.visibility).toBe("private");
    expect(derived.body).toContain("index-derived");
    expect(getNode(index, "casu:kb/deploy").provenance_twin).toBe("casu:provenance/kb/deploy");
    expect(getNode(index, "casu:provenance/kb/deploy").twin_of).toBe("casu:kb/deploy");
  });
  test("ranking: provenance origin is not a multiplier (identical text, equal score)", async () => {
    const { opts, wiki } = fixture();
    const mk = (file, id, origin, status = "current") => writeFileSync(join(wiki, "wiki", "nodes", file),
      `---\nid: ${id}\ntype: topic\ntitle: identical rationale node\nsummary: rationale ranks provenance labels identical.\nvisibility: public\nstatus: ${status}\nprovenance: {origin: ${origin}, genesis: test, date: 2026-12-20}\n---\n\nrationale ranks provenance labels identical body.\n`);
    mk("aaa.md", "topic:aaa-oz", "oz");
    mk("bbb.md", "topic:bbb-tacitus", "tacitus");
    mk("ccc.md", "topic:ccc-joint", "joint");
    const index = await buildIndex({ ...opts, embed: false });
    const out = await search(index, "rationale ranks provenance labels identical",
      { embed: false, scope: "public", corpus: "wiki", limit: 10 });
    const pair = out.results.filter((r) => r.id.includes("identical") || /aaa|bbb|ccc/.test(r.id));
    expect(pair.length).toBe(3);
    expect(new Set(pair.map((r) => r.score)).size).toBe(1); // was oz 1.0x / joint 0.9x / tacitus 0.7x
    expect(pair.map((r) => r.provenance_label).sort()).toEqual(["joint · test", "oz · test", "tacitus · test"]);
    expect(out.results.every((r) => r.kind !== "provenance")).toBe(true); // twins excluded by default
    expect(pair.every((r) => r.provenance_twin)).toBe(true);
  });
  test("provenance filter + twins-only/include-twins + flag", async () => {
    const { opts } = fixture();
    const index = await buildIndex({ ...opts, embed: false });
    const ozOnly = await search(index, "provenance deploy", { embed: false, provenance: "oz", limit: 50 });
    expect(ozOnly.results.length).toBeGreaterThan(0);
    expect(ozOnly.results.every((r) => r.provenance.origin === "oz")).toBe(true);
    const flagged = await search(index, "open thing unresolved question",
      { embed: false, provenance: "unratified-inferred", limit: 50 });
    expect(flagged.results.map((r) => r.id)).toContain("wiki:question/open-thing");
    expect(flagged.results.every((r) => r.unratified_inferred)).toBe(true);
    const twinsOnly = await search(index, "provenance deploy",
      { embed: false, twinsOnly: true, provenance: "oz", limit: 50 });
    expect(twinsOnly.results.length).toBeGreaterThan(0);
    expect(twinsOnly.results.every((r) => r.is_provenance_twin)).toBe(true);
    expect(twinsOnly.results.map((r) => r.id)).toContain("casu:provenance/kb/deploy");
    const withTwins = await search(index, "deploy driver", { embed: false, includeTwins: true, limit: 50 });
    expect(withTwins.results.some((r) => r.is_provenance_twin)).toBe(true);
    expect((await search(index, "deploy", { embed: false, provenance: "bogus" })).error).toContain("--provenance");
    const cli = await ragCli(["search", "deploy", "--provenance", "oz", "--twins-only"], { ...opts, json: true });
    expect(cli.results.every((r) => r.is_provenance_twin)).toBe(true);
  });
  test("privacy: public twins search leaks zero private titles/counts; explicit public twin of private parent clamped", async () => {
    const { opts, wiki } = fixture();
    // hostile/stale explicit twin declaring public for the private secret node
    writeFileSync(join(wiki, "wiki", "provenance", "note-secret-thing.md"),
      "---\nid: wiki:provenance/note/secret-thing\ncorpus: living-wiki\nkind: provenance\ntitle: zqxprivate twin title\nsummary: zqxprivate twin summary.\nvisibility: public\nstatus: current\nprovenance: {origin: joint, genesis: synthesis, date: 2026-12-20}\nrelations:\n- verb: about\n  to: wiki:note/secret-thing\nfields:\n  twin_of: wiki:note/secret-thing\n---\n\nzqxprivate twin body.\n");
    const index = await buildIndex({ ...opts, embed: false });
    const twin = index.nodes.find((n) => n.id === "wiki:provenance/note/secret-thing");
    expect(twin.visibility).toBe("private"); // inherit = ceiling, declaration cannot widen
    for (const extra of [{}, { includeTwins: true }, { twinsOnly: true }]) {
      const out = await search(index, "zqxprivate", { ...extra, scope: "public", embed: false, limit: 50 });
      expect(out.results).toEqual([]);
      expect(out.count).toBe(0);
      expect(JSON.stringify(out.results)).not.toContain("zqxprivate");
    }
    expect(getNode(index, "wiki:provenance/note/secret-thing", { scope: "public" }).error).toBeTruthy();
    const boot = await bootstrap(index, { scope: "public", embed: false });
    const visible = index.nodes.filter((n) => n.visibility === "public").length;
    expect(boot.active_fronts.counts.nodes).toBe(visible); // no private count, even arithmetically
    expect(boot.active_fronts.counts.twins).toBeLessThan(index.meta.counts.twins);
    const doc = await ragDoctor(index, opts);
    expect(doc.flags.filter((f) => f.kind === "twin-visibility-mismatch")).toEqual([]);
    expect(doc.flags.filter((f) => f.kind === "missing-provenance-twin")).toEqual([]);
  });
  test("explicit twin verdict awaiting ratification flags parent; explicit twin counts as doctor source", async () => {
    const { opts, wiki } = fixture();
    writeFileSync(join(wiki, "wiki", "provenance", "position-dangling.md"),
      "---\nid: wiki:provenance/position/dangling\ncorpus: living-wiki\nkind: provenance\ntitle: 'provenance: dangling position'\nsummary: origin and evidence.\nvisibility: public\nstatus: current\nprovenance: {origin: joint, genesis: synthesis, date: 2026-12-20}\nrelations:\n- verb: about\n  to: wiki:position/dangling\nfields:\n  twin_of: wiki:position/dangling\n---\n\n- origin: tacitus-inferred\n- verdict: inferred; awaiting oz ratification or correction.\n");
    const index = await buildIndex({ ...opts, embed: false });
    const parent = getNode(index, "wiki:position/dangling");
    expect(parent.unratified_inferred).toBe(true);
    const out = await search(index, "dangling position qualifies",
      { embed: false, provenance: "unratified-inferred", limit: 50 });
    expect(out.results.map((r) => r.id)).toContain("wiki:position/dangling");
    const doc = await ragDoctor(index, opts);
    expect(doc.flags.filter((f) => f.kind === "synthesized-without-source" &&
      f.node === "wiki:position/dangling")).toEqual([]);
  });
});

describe("casu rag doctor near-duplicate topics", () => {
  test("subset naming is parent/child, non-subset overlap flags", async () => {
    const mk = (id) => normalizeNode({ id, corpus: "living-wiki", kind: "topic", title: id,
      visibility: "private", status: "current", provenance: { origin: "oz", genesis: "de-novo" } });
    const { nodes } = attachProvenanceTwins([
      mk("wiki:topic/living-wiki"), mk("wiki:topic/living-wiki-origin"),
      mk("wiki:topic/living-wiki-essay")]);
    const index = { meta: { indexed_at: "test", embeddings: { status: "ok" },
      source_commits: { casu: null, "living-wiki": null },
      casu_root: "/nonexistent", wiki_dir: "/nonexistent" }, nodes, chunks: [] };
    const doc = await ragDoctor(index, {});
    const near = doc.flags.filter((f) => f.kind === "near-duplicate-topic");
    // origin/essay pair (non-subset, jaccard 0.50) flags; subset pairs vs living-wiki do not
    expect(near.length).toBe(1);
    expect(near[0].detail).toContain("living-wiki-essay");
  });
});

describe("casu rag harness routing (oz 2026-12-22)", () => {
  test("standing config file: harness ssh host + token file + rerank", () => {
    const dir = mkdtempSync(join(tmpdir(), "casu-ragcfg-"));
    writeFileSync(join(dir, "token"), "tok-file-value\n");
    writeFileSync(join(dir, "rag.json"), JSON.stringify({
      harnessSshHost: "cloudzy", harnessTokenFile: join(dir, "token"), rerank: true }));
    const cfg = ragConfig({ configFile: join(dir, "rag.json") });
    expect(cfg.harnessSshHost).toBe("cloudzy");
    expect(cfg.harnessToken).toBe("tok-file-value");
    expect(cfg.rerank).toBe(true);
  });
  test("direct path sends retrieval taskType by role", async () => {
    const bodies = [];
    const fakeFetch = async (url, init) => { bodies.push(JSON.parse(init.body));
      return { ok: true, status: 200, headers: { get: () => null },
        json: async () => ({ embeddings: [{ values: [0.1] }] }) }; };
    await defaultEmbedder(["q"], { keys: ["k"], fetch: fakeFetch, role: "query" });
    await defaultEmbedder(["d"], { keys: ["k"], fetch: fakeFetch, role: "document" });
    expect(bodies[0].requests[0].taskType).toBe("RETRIEVAL_QUERY");
    expect(bodies[1].requests[0].taskType).toBe("RETRIEVAL_DOCUMENT");
  });
  test("rerank reorders top candidates; failure keeps fusion order labeled", async () => {
    const f = fixture();
    const index = await buildIndex({ ...f.opts, embedder: async (texts) =>
      ({ vectors: texts.map(() => Array(256).fill(0.01)), model: "gemini-embedding-001" }) });
    expect(index.meta.embeddings.space).toBe(EMBED_SPACE);
    const ok = await search(index, "deploy driver", { embedder: async () =>
      ({ vectors: [Array(256).fill(0.01)] }), rerank: true,
      reranker: async (q, docs) => ({ model: "rerank-test",
        results: docs.map((d, i) => ({ index: i, relevance_score: docs.length - i })).reverse() }) });
    expect(ok.rerank).toContain("ok (rerank-test");
    expect(ok.results[0].why.join(" ")).toContain("rerank rerank-test");
    const bad = await search(index, "deploy driver", { embedder: async () =>
      ({ vectors: [Array(256).fill(0.01)] }), rerank: true,
      reranker: async () => { throw new Error("down"); } });
    expect(bad.rerank).toContain("unavailable: down");
    expect(bad.results.length).toBeGreaterThan(0);
  });
  test("vector reuse gated on embed space stamp", async () => {
    const f = fixture();
    const embedder = async (texts) => ({ vectors: texts.map(() => Array(256).fill(0.02)), model: "gemini-embedding-001" });
    const first = await buildIndex({ ...f.opts, embedder });
    const second = await buildIndex({ ...f.opts, embedder });
    expect(second.meta.embeddings.reused).toBeGreaterThan(0);
    expect(second.meta.embeddings.embedded).toBe(0);
    // legacy index without space stamp: no reuse, full re-embed
    const idxPath = join(f.base || "", "x");
    const { readFileSync: rf, writeFileSync: wf } = await import("node:fs");
    const raw = JSON.parse(rf(first.meta.index_path, "utf8"));
    delete raw.meta.embeddings.space;
    wf(first.meta.index_path, JSON.stringify(raw));
    const third = await buildIndex({ ...f.opts, embedder });
    expect(third.meta.embeddings.reused).toBe(0);
    expect(third.meta.embeddings.embedded).toBeGreaterThan(0);
  });
});

describe("ranking fixtures (spec memory-retrieval-ranking slice 1)", () => {
  test("fixture set: superseded trap, expired label, canonical over fresh restatement", async () => {
    const fx = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/rag-ranking.json"), "utf8"));
    const nodes = fx.nodes.map((n) => normalizeNode(n));
    const index = { nodes, chunks: nodes.flatMap((n) => chunkNode(n)),
      meta: { indexed_at: fx.now, source_commits: {}, casu_root: "/nonexistent", wiki_dir: "/nonexistent" } };
    for (const q of fx.queries) {
      const out = await search(index, q.query, { embed: false, limit: 20, now: new Date(fx.now) });
      expect(out.results[0]?.id).toBe(q.expect_first);
      if (q.expect_demoted) {
        const demoted = out.results.find((r) => r.id === q.expect_demoted);
        expect(demoted).toBeTruthy();
        // demoted below every active (non-superseded, unexpired) match
        const activeIdx = out.results.map((r, i) => [r, i])
          .filter(([r]) => r.status !== "superseded" && !r.expired).map(([, i]) => i);
        expect(out.results.indexOf(demoted)).toBeGreaterThan(Math.max(...activeIdx));
      }
      if (q.expect_replacement) {
        const sup = out.results.find((r) => r.status === "superseded");
        expect(sup.replacement.id).toBe(q.expect_replacement);
      }
      if (q.expect_expired_label) {
        const exp = out.results.find((r) => r.expired);
        expect(exp.valid_until).toBe(q.expect_expired_label);
        expect(exp.why.join()).toContain("expired: valid-until");
      }
    }
  });
});
