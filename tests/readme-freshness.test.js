import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, utimesSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { evaluateReadme, loadReadmeOverrides, recordReadmeOverride,
  readmeSummary, wholePercent, README_INTERVAL_DAYS } from "../src/readme-freshness.js";
import { doctor, flagProject, deadlineFor } from "../src/casu.js";
import { collectProblems } from "../src/problems.js";
import { collectPanelData, renderPanelHtml } from "../src/panel.js";

const NOW = new Date("2026-12-21T07:12:00Z");
const daysAgo = (n) => new Date(NOW.getTime() - n * 86400000);
function projDir(readmeAgeDays) {
  const dir = mkdtempSync(join(tmpdir(), "casu-readme-"));
  writeFileSync(join(dir, "index.md"), "# x\n");
  writeFileSync(join(dir, "casu-plugin.js"), "export default {};\n");
  if (readmeAgeDays !== null) {
    writeFileSync(join(dir, "README.md"), "# x\n");
    const t = daysAgo(readmeAgeDays);
    utimesSync(join(dir, "README.md"), t, t);
  }
  return dir;
}

test("interval is 30d; fresh inside, stale beyond, whole percentages", () => {
  expect(README_INTERVAL_DAYS).toBe(30);
  const fresh = evaluateReadme({ name: "a", sourceDir: projDir(10), now: NOW });
  expect(fresh.status).toBe("fresh");
  expect(fresh.flag).toBeNull();
  expect(fresh.age_percent).toBe(33);
  const edge = evaluateReadme({ name: "a", sourceDir: projDir(30), now: NOW });
  expect(edge.status).toBe("fresh");
  const stale = evaluateReadme({ name: "a", sourceDir: projDir(45), now: NOW });
  expect(stale.status).toBe("stale");
  expect(stale.age_days).toBe(45);
  expect(stale.age_percent).toBe(150);
  expect(stale.flag.kind).toBe("readme-stale");
  expect(stale.flag.detail).toContain("150% of 30d interval");
  expect(stale.flag.detail).toContain('casu readme override a --reason');
  expect(evaluateReadme({ name: "a", sourceDir: projDir(null), now: NOW }).status).toBe("missing");
  expect(wholePercent(1, 3)).toBe(33);
  expect(wholePercent(5, 0)).toBe(0);
});

test("override suppresses for one interval, then reflags with reason", () => {
  const dir = projDir(90);
  const path = join(mkdtempSync(join(tmpdir(), "casu-ovr-")), "readme-overrides.json");
  const entry = recordReadmeOverride({ project: "a", sourceDir: dir,
    reason: "archived, readme accurate as-is", recordedAt: daysAgo(10), path });
  expect(entry.reflag_at).toBe(daysAgo(-20).toISOString());
  const store = loadReadmeOverrides(path);
  expect(store.readable).toBe(true);
  const suppressed = evaluateReadme({ name: "a", sourceDir: dir, now: NOW, overrides: store });
  expect(suppressed.status).toBe("overridden");
  expect(suppressed.flag).toBeNull();
  expect(suppressed.override.reason).toContain("archived");
  // 31 days after recording: reflag, expired override named in detail
  const later = new Date(NOW.getTime() + 21 * 86400000);
  const reflagged = evaluateReadme({ name: "a", sourceDir: dir, now: later, overrides: store });
  expect(reflagged.status).toBe("stale-override-expired");
  expect(reflagged.flag.kind).toBe("readme-stale");
  expect(reflagged.flag.detail).toContain("override recorded");
  expect(reflagged.flag.detail).toContain("expired");
  // reason is required; history preserved on re-record
  expect(() => recordReadmeOverride({ project: "a", reason: " ", path })).toThrow("--reason");
  recordReadmeOverride({ project: "a", sourceDir: dir, reason: "still fine",
    recordedAt: NOW, path });
  const again = JSON.parse(readFileSync(path, "utf8"));
  expect(again.overrides.a.history.length).toBe(2);
  expect(again.overrides.a.reason).toBe("still fine");
});

test("git commit date is authoritative; checkout mtime is not an update", () => {
  const dir = projDir(null);
  const git = (args, env = {}) => execFileSync("git", ["-C", dir, ...args],
    { encoding: "utf8", env: { ...process.env, ...env } });
  git(["init", "-q"]);
  writeFileSync(join(dir, "README.md"), "# x\n");
  git(["add", "README.md"]);
  const old = daysAgo(60).toISOString();
  git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "readme"],
    { GIT_AUTHOR_DATE: old, GIT_COMMITTER_DATE: old });
  // fresh checkout mtime must not mask the 60d-old commit
  const now = new Date();
  utimesSync(join(dir, "README.md"), now, now);
  const stale = evaluateReadme({ name: "g", sourceDir: dir, now: NOW });
  expect(stale.status).toBe("stale");
  expect(stale.updated_source).toBe("git commit");
  expect(stale.age_days).toBe(60);
  // uncommitted edit counts, labeled
  writeFileSync(join(dir, "README.md"), "# x updated\n");
  utimesSync(join(dir, "README.md"), NOW, NOW);
  const edited = evaluateReadme({ name: "g", sourceDir: dir, now: NOW });
  expect(edited.status).toBe("fresh");
  expect(edited.updated_source).toContain("uncommitted");
});

test("doctor counts readme-stale, summary percentages, ledger share", () => {
  const staleDir = projDir(45), freshDir = projDir(2);
  const reg = { path: "fixture", meta: {}, projects: {
    stale: { source_dir: staleDir }, fresh: { source_dir: freshDir },
    "stale-face": { source_dir: staleDir },
  }};
  const r = doctor(reg, { git: false, discordFeeds: null, tabula: false,
    now: NOW, readmeOverrides: { overrides: {} } });
  expect(r.debt["readme-stale"]).toBeGreaterThanOrEqual(1); // summary dedupes faces; debt dedupe is its own lane
  expect(r.readme_freshness).toMatchObject({ interval_days: 30, checked: 2,
    fresh: 1, stale: 1, overridden: 0, stale_percent: 50, fresh_percent: 50 });
  const ledger = r.ledger.find((l) => l.kind === "readme-stale");
  expect(ledger.percent).toBeGreaterThanOrEqual(33); // whole %, share of registry entries
  expect(ledger.deadline).toContain("30d");
  expect(deadlineFor("readme-stale")).toContain("reflags");
  // flagProject alone flags; opt-out disables
  expect(flagProject("stale", { source_dir: staleDir },
    { git: false, discordFeeds: null, now: NOW, readmeOverrides: { overrides: {} } })
    .map((f) => f.kind)).toContain("readme-stale");
  expect(flagProject("stale", { source_dir: staleDir },
    { git: false, discordFeeds: null, now: NOW, readmeFreshness: false })
    .map((f) => f.kind)).not.toContain("readme-stale");
});

test("summary dedupes faces and counts overridden/missing", () => {
  const s = readmeSummary([
    { project: "a", source_dir: "/a", status: "stale" },
    { project: "a-face", source_dir: "/a", status: "stale" },
    { project: "b", source_dir: "/b", status: "overridden" },
    { project: "c", source_dir: "/c", status: "missing" },
    { project: "d", source_dir: "/d", status: "fresh" },
  ]);
  expect(s).toMatchObject({ checked: 3, stale: 1, overridden: 1, fresh: 1,
    missing: 1, stale_percent: 33, overridden_percent: 33 });
});

test("problems + panel surface readme-stale with detail and percentages", () => {
  const staleDir = projDir(45);
  const reg = { path: "fixture", meta: {}, projects: {
    stale: { canonical_host: "stale.casuconsulto.click", source_dir: staleDir } } };
  const opts = { git: false, discordFeeds: null, tabula: false,
    now: NOW, readmeOverrides: { overrides: {} } };
  const doc = doctor(reg, opts);
  const problems = collectProblems({ doctorResult: doc, registry: reg, live: false });
  const p = problems.problems.find((x) => x.kind === "readme-stale");
  expect(p).toBeTruthy();
  expect(p.detail).toContain("150% of 30d interval");
  expect(p.fix_workpath).toContain("casu readme override");
  const data = collectPanelData({ registry: reg, doctorOpts: opts,
    auditLog: "/nonexistent-audit.jsonl" });
  const html = renderPanelHtml(data);
  expect(html).toContain("readme-stale");
  expect(html).toContain("150% of 30d interval");
  expect(html).toContain("readme freshness");
  expect(html).toContain("1 stale (100%)");
});
