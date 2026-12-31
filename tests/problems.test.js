import { test, expect } from "bun:test";
import {
  DECISION_RULES, RANK_BANDS, advisoryAssignments, collectProblems,
  decide, doctorProblems, liveProblems, rankProblems,
} from "../src/problems.js";
import { env, proj } from "./registry-fixture.js";

const doctorFixture = { items: [
  { name: "prodproj", type: "static", tier: "personal-canonical",
    canonical_host: "prodproj.casuconsulto.click", preview_host: "prodproj.preview.casuconsulto.click",
    flags: [{ kind: "missing-docs", detail: "no docs" }, { kind: "vercel-residue", detail: "x" }] },
  { name: "prevproj", type: "static", tier: "preview-only",
    canonical_host: null, preview_host: "prevproj.preview.casuconsulto.click",
    flags: [{ kind: "missing-docs", detail: "no docs" }] },
  { name: "devproj", type: "library/cli", tier: "personal",
    canonical_host: null, preview_host: null,
    flags: [{ kind: "missing-docs", detail: "no docs" }] },
]};
const registry = { projects: {} };
const liveBundle = (over = {}) => ({
  live: true, fetched_at: "2026-12-19T23:50:00Z",
  status: { ok: true, generated_at: "2026-12-19T23:49:30Z",
    host: { disk_total: 1000, disk_free: 500 } },
  structure: { exists: true, count: 3, items: [{ name: "a" }] },
  processes: { total: 10, by_name: { python3: 4, node: 2 } },
  stores: { count: 0, items: [] },
  logs: { count: 1, items: [{ project: "big", file: "x.log", bytes: 60 * 1024 * 1024, mtime: "2026-12-19T23:00:00Z" }] },
  ...over,
});

test("ranking hard order: live > prod/external > preview > dev", () => {
  const r = collectProblems({ doctorResult: doctorFixture, registry,
    serverBundle: { live: false, error: "down", fetched_at: "t" },
    now: "2026-12-19T23:50:00Z" });
  const bands = r.problems.map((p) => p.band);
  expect(bands).toEqual([...bands].sort((a, b) => a - b));
  expect(r.problems[0].kind).toBe("server-unreachable");
  expect(r.problems[0].band_name).toBe("live-failure");
  const byProject = Object.fromEntries(r.problems.filter((p) => p.kind === "missing-docs").map((p) => [p.project, p]));
  expect(byProject.prodproj.band_name).toBe("prod/external-debt");
  expect(byProject.prevproj.band_name).toBe("preview-deadline");
  expect(byProject.devproj.band_name).toBe("dev-nag");
  expect(byProject.prodproj.score).toBeGreaterThan(byProject.prevproj.score);
  expect(byProject.prevproj.score).toBeGreaterThan(byProject.devproj.score);
  expect(r.ranking).toEqual(RANK_BANDS.map((b) => b.name));
  // in-band cap: no score crosses into the next band
  for (const p of r.problems) {
    expect(p.breakdown.in_band_capped).toBeLessThan(100);
    expect(p.score).toBeLessThan(RANK_BANDS[p.band].base + 100);
  }
});

test("live adapter: healthy bundle clean except log-growth inventory", () => {
  const ps = liveProblems(liveBundle(), { now: "2026-12-19T23:50:00Z" });
  expect(ps.map((p) => p.kind)).toEqual(["log-growth"]);
  expect(ps[0].detail).toContain("content not read");
  const sick = liveProblems(liveBundle({
    status: { ok: false, generated_at: "2026-12-19T20:00:00Z", host: { disk_total: 1000, disk_free: 10 } },
    structure: { exists: false, count: 0, items: [] },
    processes: { total: 0, by_name: {} }, logs: { items: [] },
  }), { now: "2026-12-19T23:50:00Z", expectedProcesses: ["bownser"] });
  expect(sick.map((p) => p.kind).sort()).toEqual(
    ["disk-low", "live-stale", "process-inventory-empty", "process-missing", "server-status-not-ok", "structure-missing"].sort());
  expect(sick.every((p) => p.band === 0)).toBe(true);
});

test("live skipped is labeled, never claimed checked", () => {
  const r = collectProblems({ doctorResult: doctorFixture, registry, live: false });
  expect(r.counts.live).toBe(0);
  expect(r.sources.live).toContain("not checked");
});

test("authority: dev autonomous milestones, preview notice no confirm, flipped confirm", () => {
  const dev = decide({ kind: "missing-index", env: "dev" });
  expect(dev.authority).toMatchObject({ mode: "autonomous", notice_oz: "milestones", confirm_required: false });
  const prev = decide({ kind: "missing-index", env: "preview" });
  expect(prev.authority).toMatchObject({ mode: "notice-oz-start", notice_oz: "at-start", confirm_required: false });
  const flipped = decide({ kind: "missing-index", env: "preview", live: { flipped: true } });
  expect(flipped.environment).toBe("preview-flipped");
  expect(flipped.authority.confirm_required).toBe(true);
});

test("hard gates: promotion approval, prod clean, boundary, heavy, rollback", () => {
  const promo = decide({ kind: "missing-docs", env: "dev", authority: { promotion: "dev->preview" } });
  expect(promo.blocked).toContain("dev->preview-approval");
  expect(promo.action).toBe("escalate");
  const approved = decide({ kind: "missing-docs", env: "dev", authority: { promotion: "dev->preview", oz_approved: true } });
  expect(approved.blocked).toEqual([]);
  const dirty = decide({ kind: "missing-tests", env: "preview", authority: { promotion: "preview->prod" }, debt: { blockers: 2 } });
  expect(dirty.blocked).toContain("preview->prod-clean");
  expect(dirty.action).toBe("fix");
  const clean = decide({ kind: "missing-tests", env: "preview", authority: { promotion: "preview->prod" }, debt: { blockers: 0 } });
  expect(clean.blocked).toEqual([]);
  const boundary = decide({ kind: "canonical-flip", env: "prod" });
  expect(boundary).toMatchObject({ action: "escalate", route: "oz" });
  expect(boundary.blocked).toContain("boundary");
  const heavy = decide({ kind: "render", type: "delegate-backed", resource: { class: "heavy" }, delegate: { available: false } });
  expect(heavy).toMatchObject({ action: "defer", route: "delegate" });
  expect(heavy.hard_gates.find((g) => g.gate === "resource-route").reason).toContain("never ec2");
  const heavyOk = decide({ kind: "render", type: "delegate-backed", resource: { class: "heavy" }, delegate: { available: true } });
  expect(heavyOk.route).toBe("delegate");
  const prodLive = decide({ kind: "server-unreachable", env: "prod", tier: "external", live: { failing: true } });
  expect(prodLive.action).toBe("escalate");
  expect(prodLive.blocked).toContain("rollback-declared");
  const prodRollback = decide({ kind: "server-unreachable", env: "prod", tier: "external",
    live: { failing: true }, rollback: { declared: true, autonomous: true } });
  expect(prodRollback.authority.mode).toBe("autonomous-rollback");
  expect(prodRollback.authority.notice_oz).toBe("immediately");
});

test("decision portable + provenance: pure, rules data, no q/antigravity/muse dependency", () => {
  const input = { project: "x", kind: "missing-docs", env: "preview", tier: "preview-only",
    type: "content", history: { attempts: 1, recurring: true } };
  expect(decide(input)).toEqual(decide(input));
  const d = decide(input);
  expect(d.provenance.rules_version).toBe(DECISION_RULES.version);
  expect(d.provenance.inputs_hash).toHaveLength(16);
  expect(d.audit.verb).toBe("decide");
  expect(DECISION_RULES.portability).toContain("no muse/antigravity/q dependency");
  expect(d.proof.length).toBeGreaterThan(0);
  const recurring = decide({ ...input, history: { attempts: 3, last_outcome: "failed" } });
  expect(recurring.action).toBe("escalate");
  const archived = decide({ kind: "vercel-residue", env: "dev", tier: "archived" });
  expect(archived.action).toBe("defer");
});

test("advisory assignments are records only with authority + milestones", () => {
  const r = collectProblems({ doctorResult: doctorFixture, registry, live: false });
  const adv = advisoryAssignments(r, { limit: 2 });
  expect(adv.counts).toEqual({ assigned: 2, total_problems: r.counts.total });
  expect(adv.mode).toContain("records only");
  expect(adv.assignments[0].status).toBe("assigned-record-only");
  expect(adv.assignments[0].assignment_id).toStartWith("adv-");
  expect(adv.assignments[0].rank).toBe(1);
  expect(adv.assignments[0].milestones.join(" ")).toContain("audit outcome");
  // deterministic ids
  expect(advisoryAssignments(r, { limit: 2 }).assignments[0].assignment_id)
    .toBe(adv.assignments[0].assignment_id);
});

test("doctor problems carry fix workpath + provenance per flag", () => {
  const ps = rankProblems(doctorProblems(doctorFixture, registry));
  expect(ps.length).toBe(4);
  for (const p of ps) {
    expect(p.fix_workpath.length).toBeGreaterThan(5);
    expect(p.source).toBe("doctor-debt");
    expect(p.provenance.sources).toContain("doctor-debt-ledger");
  }
});

test("central logs aggregate ranks into problems + advisory", () => {
  const aggregate = { since: "2026-11-29T00:00:00Z", problems: [
    { property: "hub", kind: "fetch-fail", fingerprint: "fp123",
      count: 7, first: "2026-12-28T00:00:00Z", last: "2026-12-29T00:00:00Z",
      levels: ["error"], sample: "upstream 500" },
    { property: "hub", kind: "slow", fingerprint: "fp456",
      count: 3, first: "2026-12-28T00:00:00Z", last: "2026-12-29T00:00:00Z",
      levels: ["warning"], sample: "p95 high" },
  ] };
  const reg = { projects: { hub: proj("hub", { prod: env("hub.example") }) } };
  const r = collectProblems({ doctorResult: { items: [] }, registry: reg,
    live: false, logAggregate: aggregate });
  expect(r.counts.log_problems).toBe(2);
  expect(r.sources.logs).toContain("aggregate");
  const err = r.problems.find((p) => p.kind === "log-problem");
  expect(err.band_name).toBe("prod/external-debt");
  expect(err.detail).toContain("fp fp123");
  expect(err.detail).toContain("casu logs hub --fingerprint fp123");
  expect(r.problems.find((p) => p.kind === "log-warning")).toBeTruthy();
  const adv = advisoryAssignments(r, { limit: 5 });
  expect(adv.assignments[0].fix_workpath).toContain("PROVED/GUESS");
  const bare = collectProblems({ doctorResult: { items: [] },
    registry: reg, live: false });
  expect(bare.counts.log_problems).toBe(0);
  expect(bare.sources.logs).toContain("not checked");
});
