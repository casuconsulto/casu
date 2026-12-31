import { test, expect } from "bun:test";
import { loadAutomation, validateAutomation, automationReport, formatAutomation, tabulaStale, envNameClass, registryEnvNames, registryHostClasses, docStatedCounts } from "../src/automation.js";
import { doctor, explain, kbTopics, deadlineFor } from "../src/casu.js";
import { env, proj } from "./registry-fixture.js";

test("automation snapshot schema: entries, discord ids null, env names only", () => {
  const snap = loadAutomation();
  expect(validateAutomation(snap)).toEqual([]);
  const names = snap.entries.map((e) => e.name);
  for (const n of ["budget-backup.timer", "host-audit-scheduler", "casu-gitlog", "casu-gitlog-blog-poller",
    "casu-gitlog-join-hailer", "tasks-export-cron", "rag-hook-post-commit", "rag-hook-post-merge",
    "casu-maintenance-hourly", "casu-rag-rebuild-on-commit", "wiki-candidates-daily",
    "wiki-candidates-weekly", "wiki-candidates-monthly", "casu-export-weekly"]) expect(names).toContain(n);
  const byName = Object.fromEntries(snap.entries.map((e) => [e.name, e]));
  expect(byName["casu-maintenance-hourly"].schedule).toBe("interval@1h");
  expect(byName["casu-export-weekly"].schedule).toContain("Sun 14:59:39");
  expect(byName["wiki-candidates-daily"].schedule).toContain("13:52:43");
  expect(byName["wiki-candidates-weekly"].schedule).toContain("Sun 13:52:43");
  expect(byName["wiki-candidates-monthly"].schedule).toContain("dom1 13:52:43");
  expect(byName["wiki-candidates-daily"].source).toContain("parent-record");
  expect(snap.discord.channels.map((c) => c.name)).toEqual(["#git-log", "#git-misc", "#git-projects", "#blog", "#welcome", "#devlog"]);
  expect(snap.discord.channels.every((c) => c.id === null && c.status === "residual")).toBe(true);
  expect(snap.discord.env_names).toContain("GITLOG_FORUM_ID");
  expect(JSON.stringify(snap)).not.toMatch(/"[0-9]{17,20}"/);
  const broken = structuredClone(snap);
  broken.discord.channels[0].id = "123";
  broken.entries.push({ ...broken.entries[0] });
  expect(validateAutomation(broken).join(" ")).toContain("id must be null");
  expect(validateAutomation(broken).join(" ")).toContain("duplicate");
});

test("automation drift vs tabula doc mentions", () => {
  const r = automationReport({ docText: "budget-backup.timer and #git-log and blog feed poll" });
  expect(r.schema_errors).toEqual([]);
  expect(r.drift.missing_from_doc).not.toContain("budget-backup.timer");
  expect(r.drift.missing_from_doc).not.toContain("#git-log");
  expect(r.drift.missing_from_doc).not.toContain("casu-gitlog-blog-poller");
  expect(r.drift.missing_from_doc).toContain("casu-export-weekly");
  expect(r.drift.missing_from_doc).toContain("#devlog");
  expect(formatAutomation(r)).toContain("missing_from_doc");
  const noDoc = automationReport({ docText: null, docPath: "/nonexistent-tabula.md" });
  expect(noDoc.drift.checked).toBe(0);
  expect(noDoc.drift.missing_from_doc.length).toBeGreaterThan(10);
});

const fixture = { projects: {
  alpha: proj("alpha", {
    prod: env("alpha.casuconsulto.click", { service: { ssh_host: "ubuntu@203.0.113.1", env_files: [{ env_var: "ALPHA_TOKEN" }, { env_var: "BACKUP_S3_BUCKET" }] } }),
    preview: env("alpha.preview.casuconsulto.click", { tenancy: "on-demand" }) }),
  beta: proj("beta", {
    prod: env("casuconsulto.click", { placement: { pool: "dedicated", host: "cloudzy" },
      service: { ssh_host: "tacitus@cloud.casuconsulto.click", env_files: [{ env_var: "RANSOM_GUEST2_PASSCODE_HASH" }] } }),
    dev: env("beta.dev.casuconsulto.click", { tenancy: "on-demand" }) }),
}};

test("tabula-stale clean fixture: count, env classes, host classes all mentioned", () => {
  const doc = "registry.json holds 2 property manifests. ALPHA_TOKEN, backup-* files, guest variants. " +
    "casuconsulto.click, x.casuconsulto.click, x.preview.casuconsulto.click, x.dev.casuconsulto.click, ec2, cloudzy.";
  const r = tabulaStale(fixture, { docText: doc });
  expect(r.flags).toEqual([]);
  expect(r.doc_counts).toEqual([2]);
  expect(docStatedCounts("68 property manifests; 68 projects at last count")).toEqual([68]);
  expect(registryEnvNames(fixture.projects)).toContain("ALPHA_TOKEN");
  expect(envNameClass("BACKUP_R2_ENDPOINT").class).toContain("backup-*");
  expect(registryHostClasses(fixture.projects).map((c) => c.class)).toContain("ec2 box");
});

test("tabula-stale flags count/env/host drift naming doc section", () => {
  const doc = "registry.json holds 68 property manifests. casuconsulto.click only.";
  const r = tabulaStale(fixture, { docText: doc });
  const details = r.flags.map((f) => f.detail).join("\n");
  expect(r.flags.every((f) => f.kind === "tabula-stale")).toBe(true);
  expect(details).toContain("registry has 2 projects, doc states 68");
  expect(details).toContain("§current state");
  expect(details).toContain("env name class ALPHA_TOKEN");
  expect(details).toContain("§appendix secrets");
  expect(details).toContain("host class *.preview.casuconsulto.click");
  expect(details).toContain("§stage 4 dns");
  // backup-*/guest classes unmentioned here also flag, by class not instance
  expect(details).toContain("backup-* destination credentials");
  expect(details).not.toContain("BACKUP_S3_BUCKET");
  const missing = tabulaStale(fixture, { docText: null, docPath: "/nonexistent-tabula.md" });
  expect(missing.flags[0].detail).toContain("unreadable");
});

test("doctor carries tabula-stale debt + ledger; kb automation explainable", () => {
  const registry = { path: "fixture", meta: {}, projects: fixture.projects };
  const r = doctor(registry, { git: false, discordFeeds: null, tabulaDoc: "holds 68 property manifests" });
  expect(r.debt["tabula-stale"]).toBe(r.tabula_stale.flags.length);
  expect(r.debt["tabula-stale"]).toBeGreaterThan(1);
  expect(r.ledger.find((l) => l.kind === "tabula-stale").deadline).toContain("tabula-rasa");
  expect(deadlineFor("tabula-stale")).toContain("no prod block");
  const off = doctor(registry, { git: false, discordFeeds: null, tabula: false });
  expect(off.debt["tabula-stale"]).toBeUndefined();
  expect(kbTopics()).toContain("automation");
  expect(explain("automation").text).toContain("casu automation");
});
