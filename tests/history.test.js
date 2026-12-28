import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { historyGrep, formatHistory, HISTORY_SOURCES } from "../src/history.js";

function repo(files) {
  const d = mkdtempSync(join(tmpdir(), "casu-history-"));
  const git = (...a) => spawnSync("git", a, { cwd: d, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  git("init", "-q");
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(d, name, ".."), { recursive: true });
    writeFileSync(join(d, name), content);
  }
  git("add", "-A"); git("commit", "-qm", "one");
  return { d, git };
}

test("history grep: current vs removed, dedupe across sources", () => {
  const a = repo({ "rule.md": "preview-first always\nshared line about widgets\n" });
  writeFileSync(join(a.d, "rule.md"), "prod-direct default\nshared line about widgets\n");
  a.git("add", "-A"); a.git("commit", "-qm", "two");
  const b = repo({ "rule.md": "shared line about widgets\n" });
  const out = historyGrep("widgets", { sources: [{ label: "a", dir: a.d }, { label: "b", dir: b.d }] });
  const shared = out.hits.find((h) => h.snippet.includes("shared line"));
  expect(shared.kind).toBe("current");
  expect(shared.occurrences).toBeGreaterThan(1);
  expect(shared.sources).toContain("b");
  const old = historyGrep("preview-first", { sources: [{ label: "a", dir: a.d }] });
  expect(old.hits.some((h) => h.kind === "removed" && h.snippet.includes("preview-first"))).toBe(true);
  expect(old.hits.every((h) => h.commit && h.date && h.path)).toBe(true);
  expect(formatHistory(old)).toContain("removed");
}, 30000);

test("history sources + verb registered; empty term fails loud", () => {
  expect(HISTORY_SOURCES.map((s) => s.label)).toEqual(["specs", "kb", "casu"]);
  expect(() => historyGrep("  ")).toThrow("requires a term");
});
