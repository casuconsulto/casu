import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseSpec, listSpecs, showSpec, searchSpecs, newSpec,
  specDoctor, specDebt, detectVerbatimQuotes, scanSecrets,
  scaffoldSpec } from "../src/spec.js";
import { doctor, deadlineFor } from "../src/casu.js";

/** casu spec verb (oz 2026-12-23): capture/pull specs, bodies
 * specification-only, provenance twins separate, doctor debt
 * by name. fixtures are temp dirs; real specs repo untouched. */
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "casu-spec-"));
  mkdirSync(join(dir, "provenance"));
  writeFileSync(join(dir, "clean-one.md"),
    "# clean one\n\nstatus: proposed, 2026-12-23. nothing built.\n\nprovenance: [provenance/clean-one.provenance.md](provenance/clean-one.provenance.md)\n\n## shape\n\nshort \"quoted term\" is fine.\n");
  writeFileSync(join(dir, "provenance", "clean-one.provenance.md"),
    "# clean-one provenance\n\n- oz said the thing here, where quotes belong.\n");
  writeFileSync(join(dir, "quoted.md"),
    `# quoted\n\nprovenance: oz, 2026-12-22: "${"we build a lot of things like this where you want feedback ".repeat(3)}"\n\n## shape\n`);
  writeFileSync(join(dir, "provenance", "orphan.provenance.md"), "# orphan\n");
  return dir;
}

describe("parseSpec", () => {
  test("title, status phrase, date", () => {
    const p = parseSpec("# t\n\nstatus: spec v0.5, 2026-12-22. built\n");
    expect(p.title).toBe("t");
    expect(p.status).toBe("spec v0.5");
    expect(p.status_date).toBe("2026-12-22");
  });
  test("missing status is null", () => {
    expect(parseSpec("# t\n\nbody\n").status).toBeNull();
  });
});

describe("verbatim-quote heuristic", () => {
  test("long oz-attributed quote flags; short terms and clean bodies pass", () => {
    const dir = fixture();
    const quoted = readFileSync(join(dir, "quoted.md"), "utf8");
    expect(detectVerbatimQuotes(quoted).length).toBe(1);
    const clean = readFileSync(join(dir, "clean-one.md"), "utf8");
    expect(detectVerbatimQuotes(clean)).toEqual([]);
  });
  test("blockquote attributed to oz flags", () => {
    const text = "oz, 2026-12-22:\n\n> " + "a long verbatim message that belongs in provenance ".repeat(2) + "\n";
    expect(detectVerbatimQuotes(text)[0].kind).toBe("blockquote-oz");
  });
  test("long unattributed example string passes", () => {
    const text = `example payload: "${"x".repeat(200)}"\n`;
    expect(detectVerbatimQuotes(text)).toEqual([]);
  });
});

describe("list/show/search", () => {
  test("list carries slug/title/status/date/twin", () => {
    const r = listSpecs({ specsDir: fixture() });
    expect(r.count).toBe(2);
    const clean = r.specs.find((s) => s.slug === "clean-one");
    expect(clean.status).toBe("proposed");
    expect(clean.date).toBe("2026-12-23");
    expect(clean.provenance).toBe(true);
    expect(r.specs.find((s) => s.slug === "quoted").provenance).toBe(false);
  });
  test("show body, twin, path, unknown with near matches", () => {
    const dir = fixture();
    expect(showSpec("clean-one", { specsDir: dir }).text).toContain("## shape");
    expect(showSpec("clean-one", { specsDir: dir, provenance: true }).text)
      .toContain("quotes belong");
    expect(showSpec("clean-one", { specsDir: dir, path: true }).path)
      .toEndWith("clean-one.md");
    const missing = showSpec("clean", { specsDir: dir });
    expect(missing.ok).toBe(false);
    expect(missing.near).toContain("clean-one");
  });
  test("search is labeled grep and scans twins", () => {
    const r = searchSpecs("quotes belong", { specsDir: fixture() });
    expect(r.method).toBe("grep");
    expect(r.hits[0].kind).toBe("provenance");
    expect(r.rag_gap).toContain("not indexed");
  });
});

describe("newSpec scaffold", () => {
  test("dry-run writes nothing, body has no discourse field", () => {
    const dir = fixture();
    const r = newSpec("fresh-idea", { specsDir: dir, dryRun: true, date: "2026-12-23" });
    expect(r.ok).toBe(true);
    expect(existsSync(join(dir, "fresh-idea.md"))).toBe(false);
    expect(r.body).toContain("status: proposed, 2026-12-23");
    expect(r.body).toContain("provenance/fresh-idea.provenance.md");
    expect(r.body).not.toContain("verbatim");
    expect(r.next).toContain("git -C");
    expect(r.next).toContain("push");
  });
  test("write + refuse overwrite + invalid slug/status", () => {
    const dir = fixture();
    const r = newSpec("fresh-idea", { specsDir: dir, title: "fresh idea", date: "2026-12-23" });
    expect(r.ok).toBe(true);
    expect(r.committed).toBe(false);
    expect(readFileSync(join(dir, "fresh-idea.md"), "utf8")).toContain("# fresh idea");
    expect(existsSync(join(dir, "provenance", "fresh-idea.provenance.md"))).toBe(true);
    expect(newSpec("fresh-idea", { specsDir: dir }).error).toContain("refusing overwrite");
    expect(newSpec("Bad Slug", { specsDir: dir }).ok).toBe(false);
    expect(newSpec("ok-slug", { specsDir: dir, status: "done" }).ok).toBe(false);
  });
  test("secret scan blocks write, names pattern not value", () => {
    const dir = fixture();
    const r = newSpec("leaky", { specsDir: dir, title: "key sk-abcdefghijklmnopqrstuv" });
    expect(r.ok).toBe(false);
    expect(r.error).toContain("openai-style-key");
    expect(r.error).not.toContain("abcdefghij");
    expect(existsSync(join(dir, "leaky.md"))).toBe(false);
    expect(scanSecrets("nothing here")).toEqual([]);
  });
  test("scaffold twin carries the discourse instruction", () => {
    const { twin } = scaffoldSpec({ slug: "x", date: "2026-12-23" });
    expect(twin).toContain("not in the spec body");
  });
});

describe("specDoctor + main doctor wiring", () => {
  test("flags by name: missing twin, orphan, quote, missing status", () => {
    const r = specDoctor({ specsDir: fixture(), git: false });
    const kinds = r.flags.map((f) => `${f.kind}:${f.slug}`);
    expect(kinds).toContain("spec-missing-provenance-twin:quoted");
    expect(kinds).toContain("spec-orphan-provenance-twin:orphan");
    expect(kinds).toContain("spec-verbatim-quote:quoted");
    expect(kinds).toContain("spec-missing-status:quoted");
    expect(r.by_kind["spec-missing-provenance-twin"]).toBe(1);
  });
  test("specDebt aggregates one flag per kind with names", () => {
    const r = specDebt({ specsDir: fixture(), git: false });
    const f = r.flags.find((x) => x.kind === "spec-verbatim-quote");
    expect(f.count).toBe(1);
    expect(f.detail).toContain("quoted");
    expect(f.detail).toContain("casu spec doctor");
  });
  test("main doctor counts spec debt; spec:false skips", () => {
    const dir = fixture();
    const registry = { path: "fixture", meta: {}, projects: {} };
    const r = doctor(registry, { git: false, discordFeeds: null,
      tabula: false, dns: false, harnessLedger: false, specsDir: dir, specGit: false });
    expect(r.debt["spec-verbatim-quote"]).toBe(1);
    expect(r.spec.specs).toBe(2);
    const off = doctor(registry, { git: false, discordFeeds: null,
      tabula: false, dns: false, harnessLedger: false, spec: false });
    expect(off.spec).toBeNull();
    expect(off.debt["spec-verbatim-quote"]).toBeUndefined();
    expect(deadlineFor("spec-verbatim-quote")).toContain("casu spec doctor");
  });
});
