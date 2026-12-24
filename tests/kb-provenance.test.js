import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectInlineProvenance, kbDoctor, kbDebt }
  from "../src/kb-provenance.js";

/** kb provenance twins: bodies carry rules, twins carry
 * quotes/dates/incidents; doctor names inline provenance and
 * missing/orphan twins. */
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "casu-kb-"));
  mkdirSync(join(dir, "provenance"));
  writeFileSync(join(dir, "clean.md"),
    "# clean\n\nthe rule, plainly.\n\nprovenance: [provenance/clean.md](provenance/clean.md)\n");
  writeFileSync(join(dir, "provenance", "clean.md"),
    "# clean — provenance\n\noz said it 2026-12-23.\n");
  writeFileSync(join(dir, "dirty.md"),
    "# dirty\n\n- verify first (oz, Dec 21, 2026): check the source.\nincident: guessed from names.\n");
  writeFileSync(join(dir, "provenance", "orphan.md"), "# orphan\n");
  writeFileSync(join(dir, "index.md"), "# index (oz, 2026-12-23)\n");
  return dir;
}

describe("kb provenance doctor", () => {
  test("detects attribution and incident lead-ins, passes clean", () => {
    expect(detectInlineProvenance("the rule.\n")).toEqual([]);
    expect(detectInlineProvenance("- x (oz, 2026-12-23): y\n")
      .map((h) => h.kind)).toEqual(["attribution"]);
    expect(detectInlineProvenance("incident: it broke.\n")
      .map((h) => h.kind)).toEqual(["provenance-block"]);
  });
  test("flags inline, missing twin, orphan; index exempt", () => {
    const r = kbDoctor({ kbDir: fixture() });
    expect(r.by_kind).toEqual({ "kb-inline-provenance": 2,
      "kb-missing-provenance-twin": 1,
      "kb-orphan-provenance-twin": 1 });
  });
  test("debt aggregates one flag per kind with names", () => {
    const d = kbDebt({ kbDir: fixture() });
    expect(d.flags.map((f) => f.kind).sort()).toEqual([
      "kb-inline-provenance", "kb-missing-provenance-twin",
      "kb-orphan-provenance-twin"]);
    expect(d.flags[0].detail).toContain("dirty");
  });
});
