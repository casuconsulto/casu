import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scan, classifyKind, ARCHIVE_WINDOWS } from "../src/archive.js";

const DAY = 86400000;
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "casu-archive-"));
  const mk = (name, ageDays, bytes = 1024) => {
    const dir = join(root, name);
    mkdirSync(dir);
    writeFileSync(join(dir, "f.bin"), Buffer.alloc(bytes));
    const t = new Date(Date.now() - ageDays * DAY);
    utimesSync(dir, t, t);
    return dir;
  };
  mk("old-project", 200);
  mk("fresh-project", 2);
  mk("old-service", 70);
  mk("response-queue", 40);
  mk("big-data", 200, 5 * 1048576);
  return root;
}

test("windows are ratified defaults", () => {
  expect(ARCHIVE_WINDOWS).toEqual({ project: 90, service: 60, data: 180, queue: 30 });
});

test("scan: eligibility by kind window, proposals score-sorted, fresh excluded", async () => {
  const out = await scan({ root: fixture() });
  const names = out.proposals.map((p) => p.name);
  expect(names).not.toContain("fresh-project");
  expect(names).toContain("old-project");
  expect(names).toContain("old-service"); // 70d >= 60d service window
  expect(names).toContain("response-queue"); // 40d >= 30d queue window
  expect(out.proposals[0].name).toBe("big-data"); // load term: big+old wins
  for (const p of out.proposals) {
    expect(p.eligible).toBe(true);
    expect(p.untouched_days).toBeGreaterThanOrEqual(p.window_days);
    expect(p.score).toBeGreaterThan(0);
  }
  const scores = out.proposals.map((p) => p.score);
  expect(scores).toEqual([...scores].sort((a, b) => b - a));
});

test("scan --all includes ineligible, limit caps proposals", async () => {
  const out = await scan({ root: fixture(), all: true, limit: 2 });
  expect(out.scanned).toBe(5);
  expect(out.proposals.length).toBe(2);
});

test("classifyKind dispatch with reasons", () => {
  const root = fixture();
  expect(classifyKind("response-queue", join(root, "response-queue")).kind).toBe("queue");
  expect(classifyKind("old-service", join(root, "old-service")).kind).toBe("service");
  expect(classifyKind("big-data", join(root, "big-data")).kind).toBe("data");
  expect(classifyKind("old-project", join(root, "old-project")).kind).toBe("project");
});
