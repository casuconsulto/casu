import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { buildExport, writeExport, verifyManifest, importManifest,
  publicLeakCheck, formatExportMd, cloneUrl } from "../src/export.js";

function gitInitAll(pairs) {
  const script = pairs.map(([dir, remote]) =>
    `git init -q -b main ${dir} && git -C ${dir} config user.email t@t && ` +
    `git -C ${dir} config user.name t && git -C ${dir} remote add origin ${remote} && ` +
    `git -C ${dir} add -A && git -C ${dir} commit -qm fixture`).join(" && ");
  execFileSync("bash", ["-c", script]);
}

function fixture() {
  const base = mkdtempSync(join(tmpdir(), "casu-export-"));
  const casu = join(base, "casu"), wiki = join(base, "living-wiki"), reg = join(base, "deploy-budget");
  mkdirSync(join(casu, "kb"), { recursive: true });
  mkdirSync(join(casu, "docs"), { recursive: true });
  mkdirSync(join(wiki, "wiki", "nodes"), { recursive: true });
  mkdirSync(join(wiki, "raw"), { recursive: true });
  mkdirSync(reg, { recursive: true });
  writeFileSync(join(casu, "index.md"), "# casu\n\nroot index.\n");
  writeFileSync(join(casu, "kb", "deploy.md"), "# deploy\n\nprovenance: oz.\n\ndriver routes.\n");
  writeFileSync(join(casu, "kb", "rag.md"), "# rag\n\ntwo corpora.\n");
  writeFileSync(join(casu, "docs", "spec.md"), "# spec\n\nshape.\n");
  writeFileSync(join(wiki, "wiki", "nodes", "secret.md"),
    "---\nid: note:secret-thing\ntype: note\ntitle: zqxprivate title\nsummary: zqxprivate summary.\nvisibility: private\nstatus: current\nprovenance: {origin: oz, genesis: report, date: 2026-12-18}\n---\n\nzqxprivate body only here.\n");
  writeFileSync(join(wiki, "wiki", "nodes", "topic-x.md"),
    "---\nid: topic:x\ntype: topic\ntitle: x topic\nsummary: public-ish topic.\nvisibility: public\nstatus: current\nprovenance: {origin: oz, genesis: de-novo, date: 2026-12-17}\n---\n\nx body.\n");
  writeFileSync(join(wiki, "raw", "input.md"), "# raw input\n\nzqxraw private input.\n");
  writeFileSync(join(reg, "registry.json"), JSON.stringify({
    _meta: { manifest_version: 1 },
    projects: { alpha: { type: "static", tier: "preview-only", source_dir: "~/workspace/alpha" } },
  }, null, 2));
  gitInitAll([[casu, "https://github.com/casuconsulto/casu.git"],
    [wiki, "git@github.com:casuconsulto/living-wiki.git"],
    [reg, "https://github.com/casuconsulto/deploy-budget.git"]]);
  const opts = { casuRoot: casu, wikiDir: wiki, registryPath: join(reg, "registry.json"),
    indexPath: join(base, "no-index.json"),
    workpaths: { "export-import": { purpose: "map not dump", steps: ["casu export"], route: "vm", verification: "dry-run clean", rollback: "none" } } };
  return { base, casu, wiki, reg, opts };
}

describe("casu export manifest", () => {
  test("shape: map not dump, hashes+pointers, schema, rebuild, counts", () => {
    const { opts, wiki } = fixture();
    const m = buildExport(opts);
    expect(m.kind).toBe("casu-export");
    expect(m.classification).toBe("private");
    expect(m.contains_content).toBe(false);
    expect(m.counts.wiki_nodes).toBe(3); // 2 nodes + raw
    expect(m.counts.registry_projects).toBe(1);
    expect(m.schema.embeddings).toMatchObject({ provider: "gemini", model: "gemini-embedding-001", output_dimensionality: 256 });
    expect(m.schema.node_schema.fields).toContain("provenance{origin,source,genesis,date?}");
    expect(m.provenance_rules.join(" ")).toContain("files + git are truth");
    const steps = m.rebuild.steps.join("\n");
    expect(steps).toContain("git clone https://github.com/casuconsulto/living-wiki.git");
    expect(steps).toContain("casu rag index");
    expect(steps).toContain("casu import <manifest>");
    const wikiStore = m.stores.find((s) => s.id === "living-wiki");
    expect(wikiStore.source.remote).toBe("https://github.com/casuconsulto/living-wiki.git"); // ssh normalized
    expect(wikiStore.source.head).toHaveLength(40);
    const secret = wikiStore.files.find((f) => f.node_id === "wiki:note/secret-thing");
    expect(secret.visibility).toBe("private");
    expect(secret.sha256).toBe(createHash("sha256")
      .update(readFileSync(join(wiki, "wiki/nodes/secret.md"))).digest("hex"));
    expect(secret.content_hash).toHaveLength(64);
    // no titles/summaries/bodies anywhere, private or otherwise
    const text = JSON.stringify(m) + formatExportMd(m);
    for (const tok of ["zqxprivate", "zqxraw", "x topic", "driver routes"])
      expect(text).not.toContain(tok);
    expect(m.verify.manifest_digest).toHaveLength(64);
    expect(cloneUrl("git@github.com:a/b.git")).toBe("https://github.com/a/b.git");
  });

  test("public scope: wiki withheld, zero private ids/counts, leak check", () => {
    const { opts } = fixture();
    const m = buildExport({ ...opts, scope: "public" });
    expect(m.classification).toBe("public");
    expect(m.counts.wiki_nodes).toBeUndefined();
    const text = JSON.stringify(m);
    for (const tok of ["zqxprivate", "secret-thing", "wiki:topic/x", "wiki:note/"])
      expect(text).not.toContain(tok);
    expect(m.stores.find((s) => s.id === "living-wiki").withheld).toBe(true);
    expect(publicLeakCheck(m, ["zqxprivate"])).toEqual([]);
    // tampered public manifest is caught
    const bad = JSON.parse(text);
    bad.stores[0].files.push({ path: "x.md", node_id: "wiki:note/secret-thing", visibility: "private" });
    expect(publicLeakCheck(bad, ["zqxprivate"]).length).toBeGreaterThan(0);
    const bad2 = JSON.parse(text); bad2.note = "zqxprivate title";
    expect(publicLeakCheck(bad2, ["zqxprivate"]).length).toBeGreaterThan(0);
  });

  test("writeExport: dated private dir 0600, retention, refused in public repo", () => {
    const { base, casu, opts } = fixture();
    const exportsDir = join(base, "exports");
    for (const d of ["2026-11-01", "2026-11-08", "2026-11-15"])
      mkdirSync(join(exportsDir, d), { recursive: true });
    const out = writeExport({ ...opts, exportsDir, now: "2026-12-20T12:00:00Z", retain: 2 });
    expect(out.ok).toBe(true);
    expect(out.manifest).toBe(join(exportsDir, "2026-12-20", "casu-export.json"));
    expect(existsSync(out.summary)).toBe(true);
    expect(readFileSync(out.summary, "utf8")).toContain("classification: **private**");
    expect(existsSync(join(exportsDir, "2026-11-01"))).toBe(false); // pruned to newest 2
    expect(existsSync(join(exportsDir, "2026-11-15"))).toBe(true);
    const refused = writeExport({ ...opts, out: join(casu, "export.json") });
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain("refusing private export inside public casu repo");
    const pub = writeExport({ ...opts, scope: "public", out: join(casu, "export-public.json") });
    expect(pub.ok).toBe(true);
  });
});

describe("casu import", () => {
  test("round-trip dry-run clean; tamper flags diverged; apply refuses private divergence", async () => {
    const { opts, wiki } = fixture();
    const m = buildExport(opts);
    const clean = await importManifest(m, opts);
    expect(clean.mode).toBe("dry-run");
    expect(clean.clean).toBe(true);
    expect(clean.digest_ok).toBe(true);
    expect(clean.stores.every((s) => s.status === "clean")).toBe(true);

    writeFileSync(join(wiki, "wiki/nodes/secret.md"), "tampered\n");
    const dirty = await importManifest(m, opts);
    expect(dirty.clean).toBe(false);
    const ws = dirty.stores.find((s) => s.id === "living-wiki");
    expect(ws.status).toBe("diverged");
    expect(ws.diverged_private).toBe(true);
    expect(ws.files.diverged[0].path).toBe("wiki/nodes/secret.md");
    expect(JSON.stringify(dirty)).not.toContain("zqxprivate"); // never print private content

    let reindexed = false;
    const refused = await importManifest(m, { ...opts, apply: true,
      reindex: async () => { reindexed = true; return {}; } });
    expect(refused.ok).toBe(false);
    expect(refused.refused).toBe(true);
    expect(reindexed).toBe(false);
  });

  test("tampered manifest digest refused", async () => {
    const { opts } = fixture();
    const m = buildExport(opts);
    m.counts.nodes = 999;
    const out = await importManifest(m, opts);
    expect(out.ok).toBe(false);
    expect(out.digest_ok).toBe(false);
    expect(out.error).toContain("digest mismatch");
  });

  test("missing store: dry-run plans clone; apply clones (injected runner) + reindexes", async () => {
    const { base, wiki, opts } = fixture();
    const m = buildExport(opts);
    const target = join(base, "restored-wiki");
    const dry = verifyManifest(m, { ...opts, wikiDir: target });
    const ws = dry.stores.find((s) => s.id === "living-wiki");
    expect(ws.status).toBe("missing");
    expect(dry.plan.join("\n")).toContain("clone https://github.com/casuconsulto/living-wiki.git");

    const calls = [];
    const run = (cmd, args) => {
      calls.push([cmd, ...args].join(" "));
      if (args[0] === "clone") cpSync(wiki, args[2], { recursive: true });
      return { ok: true, stdout: "", error: null };
    };
    const applied = await importManifest(m, { ...opts, wikiDir: target, apply: true, run,
      reindex: async () => ({ counts: { nodes: 1 }, embeddings: { status: "unavailable" } }),
      ragDoctorFn: async () => ({ nodes: 1, stale: false, flag_counts: {} }) });
    expect(applied.ok).toBe(true);
    expect(applied.clean).toBe(true);
    expect(calls.some((c) => c.startsWith("git clone https://github.com/casuconsulto/living-wiki.git"))).toBe(true);
    expect(applied.executed.map((e) => e.step)).toContain("casu rag index");
    rmSync(target, { recursive: true, force: true });
  });

  test("extra files reported as drift, not clean", async () => {
    const { opts, casu } = fixture();
    const m = buildExport(opts);
    writeFileSync(join(casu, "kb", "new-topic.md"), "# new\n\nadded after export.\n");
    const out = verifyManifest(m, opts);
    const cs = out.stores.find((s) => s.id === "casu");
    expect(cs.extra).toContain("kb/new-topic.md");
    expect(cs.status).toBe("drifted");
    expect(out.clean).toBe(false);
  });
});
