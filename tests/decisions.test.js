import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  emptyStore, writeDecision, supersedeDecision, queryDecisions,
  provenance, checkDecision, promoteCandidate, logMiss,
  addTaxonomyNode, backfill, decisionsCli, renderDecisions,
} from "../src/decisions.js";

const oz = { principal: "oz" };
const base = {
  subject_key: "deploy:prod-direct", taxonomy: "procedural/deploy",
  scope: "global", statement: "prod-direct default estate-wide",
  decided_by: "oz", source: "chat test", ratified: true,
};

test("ratified write enters current, retrievable layer 0", () => {
  const s = emptyStore();
  const r = writeDecision(s, base, oz);
  expect(r.outcome).toBe("current");
  const q = queryDecisions(s, { subject: "deploy:prod-direct" });
  expect(q.found).toBe(true);
  expect(q.layer).toBe(0);
  expect(q.results[0].statement).toContain("prod-direct");
});

test("unratified proposal is candidate, never current", () => {
  const s = emptyStore();
  const r = writeDecision(s, { ...base, ratified: false }, oz);
  expect(r.outcome).toBe("candidate");
  expect(s.decisions.length).toBe(0);
  expect(queryDecisions(s, { subject: base.subject_key }).found).toBe(false);
});

test("write over existing subject refused, supersede rotates verbatim", () => {
  const s = emptyStore();
  writeDecision(s, base, oz, { now: new Date("2026-12-01T00:00:00Z") });
  const dup = writeDecision(s, { ...base, statement: "preview first" }, oz);
  expect(dup.ok).toBe(false);
  const sup = supersedeDecision(s, base.subject_key,
    { statement: "preview opt-in, prod-direct default", ratified: true },
    oz, { now: new Date("2026-12-31T00:00:00Z") });
  expect(sup.outcome).toBe("superseded");
  expect(s.decisions.length).toBe(1);
  expect(s.decisions[0].version).toBe(2);
  expect(s.archive[0].statement).toBe(base.statement);
  expect(s.archive[0].valid_from).toBe("2026-12-01T00:00:00.000Z");
  expect(s.archive[0].valid_to).toBe("2026-12-31T00:00:00.000Z");
  expect(s.archive[0].superseded_by).toContain("@v2");
  expect(s.decisions[0].supersedes[0]).toContain("@v1");
});

test("resolved query: new only, superseded collapsed; provenance both", () => {
  const s = emptyStore();
  writeDecision(s, base, oz, { now: new Date("2026-12-01T00:00:00Z") });
  supersedeDecision(s, base.subject_key,
    { statement: "new ruling text", ratified: true }, oz,
    { now: new Date("2026-12-31T00:00:00Z") });
  const q = queryDecisions(s, { subject: base.subject_key });
  expect(q.results.length).toBe(1);
  expect(q.results[0].statement).toBe("new ruling text");
  expect(q.results[0].superseded_count).toBe(1);
  expect(q.results[0].provenance_pointer).toContain("provenance");
  expect(q.results[0].chain).toBeUndefined();
  const p = provenance(s, base.subject_key);
  expect(p.versions).toBe(2);
  expect(p.chain[0].statement).toBe(base.statement);
  const h = queryDecisions(s, { subject: base.subject_key, history: true });
  expect(h.results[0].chain.length).toBe(1);
});

test("as-of query returns state then, labeled", () => {
  const s = emptyStore();
  writeDecision(s, base, oz, { now: new Date("2026-12-01T00:00:00Z") });
  supersedeDecision(s, base.subject_key,
    { statement: "new ruling text", ratified: true }, oz,
    { now: new Date("2026-12-31T00:00:00Z") });
  const q = queryDecisions(s, { subject: base.subject_key,
    as_of: "2026-12-15T00:00:00Z" });
  expect(q.mode).toBe("as-of");
  expect(q.results[0].statement).toBe(base.statement);
});

test("ambiguous subject queues candidate, neither overwrite nor duplicate", () => {
  const s = emptyStore();
  writeDecision(s, base, oz);
  const r = writeDecision(s, {
    ...base, subject_key: "deploy:prod-direct-default",
    statement: "prod-direct default estate-wide always" }, oz);
  expect(r.outcome).toBe("candidate");
  expect(r.reason).toContain("ambiguous");
  expect(s.decisions.length).toBe(1);
  const promoted = promoteCandidate(s, r.candidate.candidate_id, oz);
  expect(promoted.outcome).toBe("current");
  expect(s.candidates.length).toBe(0);
});

test("unknown taxonomy fails loud; explicit add is logged + versioned", () => {
  const s = emptyStore();
  const bad = writeDecision(s, { ...base, taxonomy: "procedural/nope" }, oz);
  expect(bad.ok).toBe(false);
  const add = addTaxonomyNode(s, "procedural/nope", "procedural", ["nope"],
    { by: "oz" });
  expect(add.ok).toBe(true);
  expect(s.taxonomy.version).toBe(2);
  expect(s.taxonomy.additions.length).toBe(1);
  expect(writeDecision(s, { ...base, taxonomy: "nope" }, oz).outcome)
    .toBe("current");
});

test("scoped writer: in-scope current, out-of-scope + foreign candidate", () => {
  const s = emptyStore();
  const delegate = { principal: "delegate-1", principalScope: "project:foo" };
  const inside = writeDecision(s, { ...base, subject_key: "foo:rule",
    scope: "project:foo", statement: "foo local rule text here" }, delegate);
  expect(inside.outcome).toBe("current");
  const outside = writeDecision(s, { ...base, subject_key: "bar:rule",
    scope: "global", statement: "global rule from delegate" }, delegate);
  expect(outside.outcome).toBe("candidate");
  const foreign = writeDecision(s, { ...base, subject_key: "obi:rule",
    statement: "foreign instance ruling text" },
    { principal: "jett", instance: "casu-obi" });
  expect(foreign.outcome).toBe("candidate");
  expect(foreign.reason).toContain("foreign instance");
  // sovereign supersedes scoped decision inside this instance
  const sup = supersedeDecision(s, "foo:rule",
    { statement: "sovereign override text", ratified: true }, oz);
  expect(sup.outcome).toBe("superseded");
});

test("no-decision answer names unmined surfaces: unknown, not empty", () => {
  const s = emptyStore();
  const q = queryDecisions(s, { text: "nonexistent topic xyzzy" });
  expect(q.found).toBe(false);
  expect(q.answer).toContain("unknown, not empty");
  expect(q.unmined_surfaces).toContain("kb");
  expect(q.unmined_surfaces).toContain("memory");
});

test("unresolved contradiction + low-confidence link surface both", () => {
  const s = emptyStore();
  writeDecision(s, base, oz);
  s.decisions.push({ ...s.decisions[0], id: "dec-dup",
    statement: "contradicting current text" });
  const q = queryDecisions(s, { subject: base.subject_key });
  expect(q.results.length).toBe(2);
  expect(q.results[0].conflict).toContain("unresolved contradiction");

  const s2 = emptyStore();
  writeDecision(s2, base, oz);
  supersedeDecision(s2, base.subject_key,
    { statement: "inferred replacement", ratified: true,
      link_confidence: 0.5 }, oz);
  const q2 = queryDecisions(s2, { subject: base.subject_key });
  expect(q2.results[0].uncertain).toBe(true);
  expect(q2.results[0].chain.length).toBe(1);
});

test("miss log classes + counts; bad class refused", () => {
  const s = emptyStore();
  expect(logMiss(s, { subject_key: "x", class: "not-stored" }).ok).toBe(true);
  expect(logMiss(s, { subject_key: "x", class: "not-surfaced" }).ok).toBe(true);
  expect(logMiss(s, { subject_key: "x", class: "not-followed" }).ok).toBe(true);
  expect(logMiss(s, { subject_key: "x", class: "forgot" }).ok).toBe(false);
  const r = logMiss(s, { subject_key: "y", class: "not-stored" });
  expect(r.counts.total).toBe(4);
  expect(r.counts["not-stored"]).toBe(2);
});

test("check reports exact + near + unmined", () => {
  const s = emptyStore();
  writeDecision(s, base, oz);
  const c = checkDecision(s, { subject_key: base.subject_key,
    statement: base.statement, taxonomy: "deploy" });
  expect(c.exists).toBe(true);
  expect(c.taxonomy).toBe("procedural/deploy");
  expect(c.unmined_surfaces).toContain("kb");
});

test("backfill: conventions + core in, inference candidate, idempotent", () => {
  const dir = mkdtempSync(join(tmpdir(), "decisions-"));
  const agents = join(dir, "AGENTS.md"), soul = join(dir, "SOUL.md");
  writeFileSync(agents, "# agents\n\n- lowercase always except proper nouns, including on oz behalf.\n- verify first before asserting anything at all.\n");
  writeFileSync(soul, "# soul\n\n- **coworker mode:** partner not servant, push back with evidence always.\n");
  const s = emptyStore();
  const r = backfill(s, { agentsPath: agents, soulPath: soul });
  expect(r.ok).toBe(true);
  expect(r.report.conventions.added).toBeGreaterThan(50);
  expect(r.report["agents-core"].added).toBe(2);
  expect(r.report["soul-core"].added).toBe(1);
  expect(r.unmined_surfaces).toEqual(["kb", "memory"]);
  // inference-provenance convention queued, not current
  expect(s.decisions.some((d) => d.subject_key === "convention:google-fonts-spaces"))
    .toBe(false);
  expect(s.candidates.some((c) => c.subject_key === "convention:google-fonts-spaces"))
    .toBe(true);
  const before = s.decisions.length;
  const r2 = backfill(s, { agentsPath: agents, soulPath: soul });
  expect(s.decisions.length).toBe(before);
  expect(r2.report.conventions.added).toBe(0);
  expect(r2.report.conventions.skipped).toBe(r.report.conventions.added);
  // drift: changed core statement queues candidate, no overwrite
  writeFileSync(agents, "# agents\n\n- lowercase always except proper nouns, including on oz behalf, forever.\n- verify first before asserting anything at all.\n");
  const r3 = backfill(s, { agentsPath: agents, soulPath: soul });
  expect(r3.report["agents-core"].candidates).toBe(1);
});

test("cli round-trip on temp store + render marker", () => {
  const dir = mkdtempSync(join(tmpdir(), "decisions-cli-"));
  const store = join(dir, "store.json");
  const w = decisionsCli(["write", "test:rule", "--taxonomy", "code",
    "--statement", "a ratified test ruling", "--by", "oz",
    "--source", "test", "--ratified"], { store });
  expect(w.outcome).toBe("current");
  const q = decisionsCli(["query", "--subject", "test:rule"], { store });
  expect(q.found).toBe(true);
  const miss = decisionsCli(["miss", "test:rule", "--class", "not-surfaced"],
    { store });
  expect(miss.ok).toBe(true);
  const { store: loaded } = { store: JSON.parse(
    readFileSync(store, "utf8")) };
  expect(renderDecisions(loaded)).toContain("generated-from casu decisions");
});
