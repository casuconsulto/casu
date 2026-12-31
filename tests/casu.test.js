import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { inferType, inferTier, flagProject, doctor, status, explain, kbTopics, workpath, where, indexCheck, appendAudit, deadlineFor, repoSlug, loadDiscordFeeds, ROOT } from "../src/casu.js";
import { env, proj } from "./registry-fixture.js";

const registry = { path: "fixture", meta: { version: 2 }, projects: {
  dashboard: proj("dashboard", {
    prod: env("dashboard.casuconsulto.click"),
    preview: env("dashboard.preview.casuconsulto.click", { tenancy: "on-demand" }) },
    { source_dir: "~/workspace/casu" },
    { deploy_set: ["index.html", "vercel.json"] }),
  kinesys: proj("kinesys", {
    prod: env("kinesys.casuconsulto.click"),
    preview: env("ssr-host.preview.casuconsulto.click", { tenancy: "on-demand" }) },
    { source_dir: "/nonexistent-kinesys" }),
  previewonly: proj("previewonly", {
    preview: env("x.preview.casuconsulto.click", { tenancy: "on-demand" }) },
    { source_dir: "~/workspace/casu" }),
}};

test("infer type and tier", () => {
  expect(inferType("kinesys", {})).toBe("delegate-backed");
  expect(inferType("docs", {})).toBe("content");
  expect(inferTier("x", {})).toBe("preview-only");
  expect(inferTier("x", proj("x", { prod: env("x.casuconsulto.click") }))).toBe("personal-canonical");
});
test("explain kb topics incl git-enrollment", () => {
  expect(kbTopics()).toContain("git-enrollment");
  expect(explain("git-enrollment").text).toContain("gh repo create");
  expect(explain("nope").error).toContain("unknown topic");
  expect(explain().topics.length).toBeGreaterThanOrEqual(10);
});
test("workpaths incl git-enrollment through gh", () => {
  for (const n of ["deploy-preview", "kinetic-video", "new-project", "doctor-core", "git-enrollment"]) expect(workpath(n).steps.length).toBeGreaterThan(2);
  expect(workpath("git-enrollment").route).toContain("gh cli");
  expect(workpath("new-project").steps.join(" ")).toContain("git enrollment via gh");
});
test("doctor flags vercel, backend leak, debt ledger", () => {
  const r = doctor(registry, { git: false });
  expect(r.projects).toBe(3);
  expect(r.debt["vercel-residue"]).toBeGreaterThanOrEqual(1);
  expect(r.debt["backend-name-leak"]).toBe(1);
  expect(r.ledger[0].count).toBeGreaterThanOrEqual(r.ledger.at(-1).count);
});
test("doctor debt dedupes registry entries sharing one source_dir", () => {
  const dir = mkdtempSync(join(tmpdir(), "casu-shared-"));
  const reg = { path: "fixture", meta: { version: 2 }, projects: {
    face: proj("face", { prod: env(null) }, { source_dir: dir }),
    "face-preview": proj("face-preview", { prod: env(null) }, { source_dir: dir }),
    "face-api": proj("face-api", { prod: env(null) }, { source_dir: dir }),
  }};
  const r = doctor(reg, { git: false, discordFeeds: null, tabula: false });
  expect(r.debt["missing-index"]).toBe(1);
  expect(r.items.length).toBe(3);
});
test("vercel.json shell config is named exception, dead vercel files flag", () => {
  const dir = mkdtempSync(join(tmpdir(), "casu-shell-"));
  writeFileSync(join(dir, "vercel.json"), JSON.stringify({ rewrites: [{ source: "/", destination: "https://api.casuconsulto.click/ssr/x/" }] }));
  const live = flagProject("x", proj("x", { prod: env(null) }, { source_dir: dir }, { deploy_set: ["vercel.json"] }), { git: false, discordFeeds: null });
  expect(live.map((f) => f.kind)).not.toContain("vercel-residue");
  const dead = flagProject("x", proj("x", { prod: env(null) }, { source_dir: dir }, { deploy_set: ["vercel.json", "other.vercel.json"] }), { git: false, discordFeeds: null });
  expect(dead.map((f) => f.kind)).toContain("vercel-residue");
  writeFileSync(join(dir, "vercel.json"), "{}");
  const empty = flagProject("x", proj("x", { prod: env(null) }, { source_dir: dir }, { deploy_set: ["vercel.json"] }), { git: false, discordFeeds: null });
  expect(empty.map((f) => f.kind)).toContain("vercel-residue");
});
test("flagProject git enrollment flags", () => {
  const dir = mkdtempSync(join(tmpdir(), "casu-nogit-"));
  const flags = flagProject("x", proj("x", { prod: env(null) }, { source_dir: dir }));
  expect(flags.map((f) => f.kind)).toContain("not-in-git");
  expect(flags.map((f) => f.kind)).toContain("missing-index");
  expect(flags.map((f) => f.kind)).toContain("discord-git-logging-unverified");
});
test("discord feed verification from casu-gitlog sources", () => {
  expect(repoSlug("git@github.com:ozmos343/casu.git")).toBe("ozmos343/casu");
  expect(repoSlug("https://github.com/ozmos343/casu")).toBe("ozmos343/casu");
  expect(repoSlug(null)).toBeNull();
  const feeds = { registry: new Set(["ozmos343/blog"]), misc: new Set(["casuconsulto/casu"]) };
  const enrolled = flagProject("casu", proj("casu", { prod: env(null) }, { source_dir: ROOT }), { discordFeeds: feeds }).map((f) => f.kind);
  expect(enrolled).not.toContain("discord-git-logging-missing");
  expect(enrolled).not.toContain("discord-git-logging-unverified");
  const missing = flagProject("casu", proj("casu", { prod: env(null) }, { source_dir: ROOT }), { discordFeeds: { registry: new Set(), misc: new Set() } });
  expect(missing.map((f) => f.kind)).toContain("discord-git-logging-missing");
  expect(missing.find((f) => f.kind === "discord-git-logging-missing").detail).toContain("casuconsulto/casu");
  const noSources = flagProject("casu", proj("casu", { prod: env(null) }, { source_dir: ROOT }), { discordFeeds: null }).map((f) => f.kind);
  expect(noSources).toContain("discord-git-logging-unverified");
  expect(loadDiscordFeeds("/nonexistent-gitlog")).toBeNull();
});
test("discord git logging: verified-private repo exempt, public/unknown flag", () => {
  const feeds = { registry: new Set(), misc: new Set() };
  const kinds = (v) => flagProject("x", proj("x", { prod: env(null) }, { source_dir: ROOT }), { discordFeeds: feeds, repoVisibility: () => v }).map((f) => f.kind);
  expect(kinds("private")).not.toContain("discord-git-logging-missing");
  expect(kinds("public")).toContain("discord-git-logging-missing");
  expect(kinds(null)).toContain("discord-git-logging-missing");
});
test("status and where", () => {
  expect(status(registry).projects).toBe(3);
  expect(where(registry, "dashboard").canonical_host).toContain("dashboard");
  expect(where(registry, "secrets").kb).toBe("kb/secrets.md");
});
test("index coverage casu repo", () => {
  const r = indexCheck(ROOT);
  expect(r.missing).toEqual([]);
  expect(r.present).toContain(".");
});
test("audit append jsonl with hash, no secrets", () => {
  const dir = mkdtempSync(join(tmpdir(), "casu-audit-"));
  const log = join(dir, "audit.jsonl");
  const e = appendAudit({ verb: "doctor", projects: 3 }, log);
  expect(e.hash.length).toBe(16);
  expect(readFileSync(log, "utf8")).toContain('"verb":"doctor"');
});
test("deadlines casu policy", () => {
  expect(deadlineFor("not-in-git")).toContain("immediate");
  expect(deadlineFor("missing-docs")).toContain("prod");
});
test("repo scaffold files exist", () => {
  for (const f of ["README.md", "index.md", "docs/spec.md", "docs/discussion-log.md", "scripts/docgen.js", "kb/git-enrollment.md"]) expect(existsSync(join(ROOT, f))).toBe(true);
  expect(readFileSync(join(ROOT, "docs/spec.md"), "utf8")).toContain("git enrollment through gh");
});
test("hasTests recognizes test_/test- prefixes and one-level-down tests", async () => {
  const { hasTests } = await import("../src/casu.js");
  const { mkdirSync } = await import("node:fs");
  for (const f of ["test_clown_ai.py", "test-frontend-dsl.mjs", "x.test.js", "x_test.py"]) {
    const dir = mkdtempSync(join(tmpdir(), "casu-tests-"));
    writeFileSync(join(dir, f), "");
    expect(hasTests(dir)).toBe(true);
  }
  const nested = mkdtempSync(join(tmpdir(), "casu-tests-"));
  mkdirSync(join(nested, "tools"));
  writeFileSync(join(nested, "tools", "test-pool.js"), "");
  expect(hasTests(nested)).toBe(true);
  const bare = mkdtempSync(join(tmpdir(), "casu-tests-"));
  writeFileSync(join(bare, "index.html"), "");
  writeFileSync(join(bare, "latest.js"), "");
  expect(hasTests(bare)).toBe(false);
});
