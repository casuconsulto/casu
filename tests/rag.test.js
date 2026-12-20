import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeNode, normalizeWikiId, mapStatus, parseFrontmatter, chunkNode,
  buildIndex, search, related, getNode, propose, routeCandidate, candidateSlug, ragDoctor, bootstrap, hashText } from "../src/rag.js";

function fixture() {
  const base = mkdtempSync(join(tmpdir(), "casu-rag-"));
  const casu = join(base, "casu"), wiki = join(base, "wiki"), memory = join(base, "memory");
  mkdirSync(join(casu, "kb"), { recursive: true });
  mkdirSync(join(casu, "docs"), { recursive: true });
  mkdirSync(join(wiki, "wiki", "nodes"), { recursive: true });
  mkdirSync(memory, { recursive: true });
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
  writeFileSync(join(memory, "2026-12-20.md"),
    "# daily\n\n## brand new pattern\n\nsomething recurring worth a node.\n\n## provenance\n\nalready a wiki node, skip.\n");
  writeFileSync(join(base, "MEMORY.md"), "# MEMORY.md\n\n## slow monthly theme\n\nlong arc material.\n");
  const opts = { casuRoot: casu, wikiDir: wiki, registry: false,
    indexPath: join(base, "rag-index.json"),
    workpaths: { "deploy-preview": { purpose: "deploy candidate to preview", steps: ["casu deploy x preview"], route: "driver", verification: "token", rollback: "redeploy" } } };
  return { base, casu, wiki, memory, opts };
}

const fakeEmbedder = (counter) => async (texts) => {
  if (counter) counter.texts += texts.length;
  return { model: "fake", vectors: texts.map((t) => {
    const v = new Array(8).fill(0);
    for (const tok of t.toLowerCase().match(/[a-z]+/g) || []) v[hashText(tok).charCodeAt(0) % 8] += 1;
    return v;
  }) };
};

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
    expect(index.meta.counts.wiki).toBe(8);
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
    expect(total).toBe(first.meta.counts.chunks);
    counter.texts = 0;
    const second = await buildIndex({ ...opts, embedder: fakeEmbedder(counter) });
    expect(counter.texts).toBe(0);
    expect(second.meta.embeddings.reused).toBe(second.meta.counts.chunks);
    writeFileSync(join(casu, "kb", "deploy.md"),
      "# deploy — driver routes\n\nprovenance: oz.\n\nchanged deploy content entirely new words.\n");
    counter.texts = 0;
    const third = await buildIndex({ ...opts, embedder: fakeEmbedder(counter) });
    expect(counter.texts).toBeGreaterThan(0);
    expect(counter.texts).toBeLessThan(third.meta.counts.chunks);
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
