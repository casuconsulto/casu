import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { inferType, inferTier, flagProject, doctor, status, explain, kbTopics, workpath, where, indexCheck, appendAudit, deadlineFor, ROOT } from "../src/casu.js";

const registry = { path: "fixture", meta: { manifest_version: 1 }, projects: {
  dashboard: { canonical_host: "dashboard.casuconsulto.click", preview_host: "dashboard.preview.casuconsulto.click", source_dir: "~/workspace/casu", vercel_project: "dashboard", deploy_set: ["index.html", "vercel.json"] },
  kinesys: { canonical_host: "kinesys.casuconsulto.click", preview_host: "ssr-host.preview.casuconsulto.click", source_dir: "/nonexistent-kinesys" },
  previewonly: { preview_host: "x.preview.casuconsulto.click", source_dir: "~/workspace/casu" },
}};

test("infer type and tier", () => {
  expect(inferType("kinesys", {})).toBe("delegate-backed");
  expect(inferType("docs", {})).toBe("content");
  expect(inferTier("x", {})).toBe("preview-only");
  expect(inferTier("x", { canonical_host: "x.casuconsulto.click" })).toBe("personal-canonical");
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
test("flagProject git enrollment flags", () => {
  const dir = mkdtempSync(join(tmpdir(), "casu-nogit-"));
  const flags = flagProject("x", { source_dir: dir });
  expect(flags.map((f) => f.kind)).toContain("not-in-git");
  expect(flags.map((f) => f.kind)).toContain("missing-index");
  expect(flags.map((f) => f.kind)).toContain("discord-git-logging-unverified");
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
