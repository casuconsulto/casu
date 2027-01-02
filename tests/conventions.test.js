import { describe, test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { surface, resolveTaskTypes, conventionsCli, formatConventions,
  conventionsDoctor, syncReport, recordMiss, loadMisses, ENTRIES, HAND_ENTRIES, ENTRY_BY_ID, TASK_TYPES,
  OUTPUT_CAP_BYTES, SHORT_MAX,
  MINIMAL_MIN, MINIMAL_MAX, MINIMAL_CAP_BYTES } from "../src/conventions.js";

const tmpFile = (name) => join(mkdtempSync(join(tmpdir(), "conventions-")), name);

describe("convention surfacing slice 2 (spec casu-convention-surfacing)", () => {
  test("every task-type surfaces within the ~2kb cap, gates first", () => {
    for (const t of Object.keys(TASK_TYPES)) {
      const r = surface([t]);
      expect(r.ok).toBe(true);
      expect(r.bytes).toBeLessThanOrEqual(OUTPUT_CAP_BYTES);
      expect(Buffer.byteLength(formatConventions({ cmd: "surface", ...r })))
        .toBeLessThanOrEqual(OUTPUT_CAP_BYTES);
      const ranks = r.entries.map((e) => ({ gate: 0, rule: 1, preference: 2 }[e.strength]));
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
      for (const e of r.entries) {
        expect(e.provenance).toMatch(/^(oz|inference)/);
        expect(e.kb).toMatch(/^kb\//);
        expect(e.short.length).toBeLessThanOrEqual(SHORT_MAX);
      }
    }
  });

  test("union dedupes across task-types and aliases expand", () => {
    const r = surface(["deploy", "git", "deploy"]);
    const ids = r.entries.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(resolveTaskTypes(["ship", "code"]).task_types)
      .toEqual(["deploy", "git", "code"]);
    expect(surface(["deploy,git"]).ok).toBe(false); // cli splits commas, surface does not
    expect(conventionsCli(["deploy,git"]).ok).toBe(true);
  });

  test("unknown task-type fails loud with the known list", () => {
    const r = surface(["bogus"]);
    expect(r.ok).toBe(false);
    expect(r.error).toContain("unknown task-type: bogus");
    expect(r.error).toContain("deploy");
    expect(conventionsCli(["bogus"]).ok).toBe(false);
  });

  test("code/direction slots surface ratified entries only, dispatch first", () => {
    const code = surface(["code"]);
    expect(code.entries[0].id).toBe("dispatch-tables-open-sets");
    expect(code.entries.map((e) => e.id)).toContain("module-owns-domain");
    const dir = surface(["direction"]);
    expect(dir.matched).toBeGreaterThan(dir.surfaced); // generated append, cap omits named
    expect(dir.omitted).toBe(dir.matched - dir.surfaced);
    expect(dir.entries.map((e) => e.id)).toContain("discussion-first");
  });

  test("work-in-tx-session gate surfaces minimal for direction + code (oz 2027-01-01)", () => {
    for (const t of ["direction", "code", "git", "deploy"]) {
      const r = surface([t], { minimal: true });
      const e = r.entries.find((x) => x.id === "work-in-tx-session");
      expect(e?.strength).toBe("gate");
      expect(e.minimal).toContain("casu tx progress");
    }
  });

  test("doctor: map + kb anchors clean against the real kb", () => {
    const r = conventionsDoctor({ missFile: tmpFile("misses.jsonl") });
    expect(r.flags).toEqual([]);
    expect(r.entries).toBe(ENTRIES.length);
    expect(r.agents.state).toBeDefined();
  });

  test("doctor: AGENTS.md size flag >30kb, hard >40kb", () => {
    const agents = tmpFile("AGENTS.md");
    writeFileSync(agents, "x".repeat(31 * 1024));
    let r = conventionsDoctor({ agentsPath: agents, missFile: tmpFile("m.jsonl") });
    expect(r.agents.state).toBe("flag");
    expect(r.flags.map((f) => f.kind)).toContain("agents-md-size");
    writeFileSync(agents, "x".repeat(41 * 1024));
    r = conventionsDoctor({ agentsPath: agents, missFile: tmpFile("m.jsonl") });
    expect(r.agents.state).toBe("hard");
    writeFileSync(agents, "x".repeat(1024));
    r = conventionsDoctor({ agentsPath: agents, missFile: tmpFile("m.jsonl") });
    expect(r.agents.state).toBe("ok");
    expect(r.flags).toEqual([]);
  });

  test("miss log: append-only, validates entry + surfaced", () => {
    const file = tmpFile("convention-misses.jsonl");
    const now = new Date("2026-12-28T14:00:00Z");
    expect(recordMiss({ entry_id: "nope", surfaced: true }, { file }).ok).toBe(false);
    expect(recordMiss({ entry_id: "verify-first", surfaced: null }, { file }).ok).toBe(false);
    const a = recordMiss({ entry_id: "verify-first", surfaced: false,
      task_type: "code", note: "asserted from memory" }, { file, now });
    expect(a.ok).toBe(true);
    recordMiss({ entry_id: "dispatch-tables-open-sets", surfaced: true }, { file, now });
    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines.length).toBe(2);
    const loaded = loadMisses({ file });
    expect(loaded.misses[0]).toMatchObject({ entry_id: "verify-first",
      surfaced: false, task_type: "code" });
    const cli = conventionsCli(["miss", "verify-first", "--surfaced", "yes",
      "--task-type", "deploy"], { file, now });
    expect(cli.ok).toBe(true);
    expect(conventionsCli(["misses"], { file }).count).toBe(3);
  });

  test("every entry has a minimal form within length bounds", () => {
    expect(HAND_ENTRIES.length).toBe(103);
    expect(ENTRIES.length).toBe(170);
    expect(ENTRIES.filter((e) => e.origin === 'playbook').length).toBe(67);
    expect(ENTRIES.filter((e) => e.origin === 'hand').length).toBe(103);
    for (const e of ENTRIES) {
      expect(e.minimal).toBeTruthy();
      expect(e.minimal.length).toBeGreaterThanOrEqual(MINIMAL_MIN);
      expect(e.minimal.length).toBeLessThanOrEqual(MINIMAL_MAX);
    }
  });

  test("--minimal surfaces minimal forms under the larger cap, omission named", () => {
    for (const t of Object.keys(TASK_TYPES)) {
      const r = surface([t], { minimal: true });
      expect(r.ok).toBe(true);
      expect(r.mode).toBe("minimal");
      expect(MINIMAL_CAP_BYTES).toBe(8192);
      expect(r.cap).toBe(MINIMAL_CAP_BYTES);
      expect(r.bytes).toBeLessThanOrEqual(MINIMAL_CAP_BYTES);
      const out = formatConventions({ cmd: "surface", ...r });
      expect(Buffer.byteLength(out)).toBeLessThanOrEqual(MINIMAL_CAP_BYTES);
      expect(out).toContain("--minimal");
      if (r.omitted) expect(out).toContain(`+${r.omitted} omitted by cap`);
      for (const e of r.entries) expect(out).toContain(e.minimal);
    }
    const cli = conventionsCli(["direction", "--minimal"]);
    expect(cli.ok).toBe(true);
    expect(cli.mode).toBe("minimal");
    const short = surface(["direction"]);
    expect(short.mode).toBe("short");
    expect(short.cap).toBe(OUTPUT_CAP_BYTES);
  });

  test("playbook generation: ratified surface, candidates never", () => {
    expect(ENTRY_BY_ID["pubsub"].origin).toBe("playbook");
    expect(TASK_TYPES.code).toContain("pubsub");
    const r = syncReport();
    expect(r.playbook.generated).toBe(67);
    expect(r.playbook.candidates).toBe(17);
    expect(r.playbook.hand_preserved).toBe(103);
    expect(r.drift.filter((d) => d.kind.startsWith("playbook-"))).toEqual([]);
  });

  test("cli list names task-types and aliases", () => {
    const out = formatConventions(conventionsCli([]));
    expect(out).toContain("deploy");
    expect(out).toContain("ship->deploy+git");
  });
});

describe("seed 5 sync-report", () => {
  test("real surfaces: no drift, core-only agents, playbook counted", () => {
    const r = syncReport();
    expect(r.registry.entries).toBe(ENTRIES.length);
    expect(r.kb.anchors_ok).toBe(ENTRIES.length);
    expect(r.agents.core_only).toBe(true);
    expect(r.agents.reveals_casu).toBe(true);
    expect(r.agents.provenance_lines).toBe(0);
    expect(r.playbook.entries).toBeGreaterThan(0);
    expect(r.drift).toEqual([]);
    expect(formatConventions({ cmd: "sync-report", ...r })).toContain("no drift");
    expect(conventionsCli(["sync-report"]).cmd).toBe("sync-report");
  });
  test("drift named: bloated agents core with provenance", () => {
    const f = tmpFile("AGENTS.md");
    writeFileSync(f, "# AGENTS.md\n\n- rule (oz, 2026-12-28): x\n" + "y".repeat(6000));
    const r = syncReport({ agentsPath: f, playbookDir: "/nonexistent" });
    const kinds = r.drift.map((d) => d.kind);
    expect(kinds).toContain("agents-not-core-only");
    expect(kinds).toContain("agents-provenance-in-core");
    expect(kinds).toContain("agents-no-casu-pointer");
    expect(r.ok).toBe(false);
  });
});

describe("destructive task-type (casu-shell rm class)", () => {
  test("rm/delete alias to destructive, gates first, not direction", () => {
    expect(resolveTaskTypes(["rm"]).task_types).toEqual(["destructive"]);
    expect(resolveTaskTypes(["delete"]).task_types).toEqual(["destructive"]);
    const r = surface(["destructive"], { minimal: true });
    expect(r.ok).toBe(true);
    expect(r.entries[0].id).toBe("verify-first");
    expect(r.entries.map((e) => e.id)).toContain("fix-verified-unprompted");
    expect(r.entries.map((e) => e.id)).not.toContain("seq-sequenced");
  });
});
