import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseFriction, frictionSummary, frictionDebt, frictionCmd } from "../src/friction.js";
import { dashboardSummary, renderDashboardSection } from "../src/dashboard.js";

const LOG = `# log

## 2026-12-20T02:30:00-06:00 [open] old friction
- last: \`git push\` (class git-push, exit 126, cwd /tmp)
- doctor: red · tx: none

## 2026-12-28T02:30:00-06:00 [fixed 2026-12-29] done thing
- last: \`ls\` (class read, exit 0, cwd /tmp)

## 2026-12-28T03:30:00-06:00 [open] fresh friction
- last: \`ls | count\` (class read, exit 0, cwd /tmp)
`;

function fixture() {
  const path = join(mkdtempSync(join(tmpdir(), "friction-")), "DOGFOOD.md");
  writeFileSync(path, LOG);
  return path;
}

test("parse entries with status and last context", () => {
  const e = parseFriction(LOG);
  expect(e.length).toBe(3);
  expect(e[0].status).toBe("open");
  expect(e[0].last).toContain("git push");
  expect(e[1].status).toBe("fixed");
});

test("summary counts and weekly review due", () => {
  const s = frictionSummary({ path: fixture(), now: new Date("2026-12-29T12:00:00-06:00") });
  expect(s.total).toBe(3);
  expect(s.open).toBe(2);
  expect(s.fixed).toBe(1);
  expect(s.reviewDue).toBe(1);
});

test("debt informational flag only when review due", () => {
  const path = fixture();
  const due = frictionDebt({ path, now: new Date("2026-12-29T12:00:00-06:00") });
  expect(due.flags[0].kind).toBe("friction-review-due");
  expect(due.flags[0].flagClass).toBe("informational");
  const fresh = frictionDebt({ path, now: new Date("2026-12-21T12:00:00-06:00") });
  expect(fresh.flags.length).toBe(0);
});

test("verb list/count/review, unknown fails loud", () => {
  const path = fixture();
  expect(frictionCmd("count", [], { path }).open).toBe(2);
  expect(frictionCmd("review", [], { path }).entries.length).toBe(2);
  expect(frictionCmd("list", ["--limit", "1"], { path }).entries.length).toBe(1);
  expect(frictionCmd("bogus", [], { path }).ok).toBe(false);
  expect(frictionCmd("count", [], { path: "/nonexistent/DOGFOOD.md" }).total).toBe(0);
});

test("dashboard card shows friction counts + review due", () => {
  const s = dashboardSummary({ progress: [], limits: { entries: 0, drift: 0, unreadable: 0 },
    errors: { flags: [] }, queue: {},
    friction: { total: 3, open: 2, fixed: 1, reviewDue: 1 } });
  const html = renderDashboardSection(s);
  expect(html).toContain("2 open · 3 total");
  expect(html).toContain("1 review due");
});
