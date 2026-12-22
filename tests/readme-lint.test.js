import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { lintReadme, evaluateReadmeLint, readmeLintSummary,
  README_LINT_KINDS } from "../src/readme-lint.js";
import { doctor, flagProject, deadlineFor, workpath, explain } from "../src/casu.js";
import { collectProblems, FIX_WORKPATHS, KIND_WEIGHTS } from "../src/problems.js";
import { collectPanelData, renderPanelHtml } from "../src/panel.js";

const kinds = (text, opts) => lintReadme(text, opts).flags.map((f) => f.kind);
const CLEAN = `# widget

widget is a small tool that renders widgets from a folder of
markdown files, for people who want a widget page without a
build step.

## use

    bun run widget.js ./content

## structure

- \`src/\` — the renderer.
`;

test("clean newcomer readme passes; missing readme is not lint's flag", () => {
  expect(lintReadme(CLEAN).clean).toBe(true);
  const dir = mkdtempSync(join(tmpdir(), "casu-lint-"));
  expect(evaluateReadmeLint({ name: "x", sourceDir: dir }).status).toBe("missing");
  writeFileSync(join(dir, "README.md"), CLEAN);
  expect(evaluateReadmeLint({ name: "x", sourceDir: dir }).status).toBe("clean");
});

test("dated incident/ruling narration flags with lines; code and urls exempt", () => {
  const text = `# widget

widget renders widgets.

tonight's failure was the renderer eating its own output.
oz, dec 15: widgets must never eat output. shipped 2026-12-19.
the dec 13 sweep found more. (oz approved the fix)

    bun run widget.js --since 2026-01-01
see https://example.com/2026-01-01/notes for the changelog.
`;
  const r = lintReadme(text);
  const f = r.flags.find((x) => x.kind === "readme-dated-narration");
  expect(f).toBeTruthy();
  expect(f.detail).toContain("docs/history.md");
  const lines = f.readme_lint.findings.map((x) => x.line);
  expect(lines).toEqual([5, 6, 7]);
  // timeless phrasing passes
  expect(kinds("# w\n\nw renders widgets. failures are logged, never eaten.\n"))
    .not.toContain("readme-dated-narration");
});

test("local workspace/home paths flag in prose and code; repo-relative passes", () => {
  const text = `# widget

widget renders widgets. clone it into ~/workspace/widget first.

\`\`\`
bun run ~/workspace/widget/widget.js
cp /home/someone/widget/config.json .
\`\`\`

run \`bun run widget.js ./content\` from the repo root instead.
`;
  const f = lintReadme(text).flags.find((x) => x.kind === "readme-local-path");
  expect(f).toBeTruthy();
  expect(f.readme_lint.findings.map((x) => x.line)).toEqual([3, 6, 7]);
  expect(f.detail).toContain("repo-relative");
  // ordinary home config paths are not workspace instructions
  expect(kinds("# w\n\nw renders widgets; config lives in ~/.config/widget/.\n"))
    .not.toContain("readme-local-path");
});

test("undefined estate jargon warns per term; glossed terms pass", () => {
  const bare = `# widget

widget renders widgets and deploys them through casu to the
canonical host; check the registry first, preview before prod,
cloudzy carries it, la.pet shows it. ask oz.
`;
  const f = lintReadme(bare).flags.find((x) => x.kind === "readme-undefined-jargon");
  expect(f).toBeTruthy();
  const terms = f.readme_lint.findings.map((x) => x.term);
  for (const t of ["casu", "canonical", "registry", "preview", "prod", "cloudzy", "la.*", "oz"])
    expect(terms).toContain(t);
  expect(f.detail).toContain("heuristic warn");

  const glossed = `# widget

widget renders widgets. it deploys through casu (the org's
infrastructure tool) to the canonical host, the public
production address. the registry — the list of projects and
their deploy manifests — is checked first; preview is the
pre-production deployment, prod is production. cloudzy, one
of the servers, carries it, and la.pet (a local-agent module)
shows it. oz, the maintainer, reviews changes.
`;
  expect(kinds(glossed)).not.toContain("readme-undefined-jargon");

  // glossary section counts as defining; own project name is the subject
  const glossary = `# casu

casu checks projects against the registry and the kb.

## glossary

- registry: the project list.
- kb: knowledge base notes.
`;
  expect(kinds(glossary, { name: "casu" })).not.toContain("readme-undefined-jargon");
  // a term that only appears in the H1 title is the project name
  expect(kinds("# cloudzy-widget\n\ncloudzy-widget renders widgets.\n"))
    .not.toContain("readme-undefined-jargon");
  // jargon inside code/inline code is a command, not prose
  expect(kinds("# w\n\nw renders widgets.\n\n    casu doctor\n\nrun `casu doctor`.\n"))
    .not.toContain("readme-undefined-jargon");
});

test("status before subject flags heading-led and status-led openings", () => {
  expect(kinds("# widget\n\n## status\n\nlive on preview.\n\nwidget renders widgets.\n"))
    .toContain("readme-status-before-subject");
  expect(kinds("# widget\n\ncurrently live; prod pending. widget renders widgets.\n"))
    .toContain("readme-status-before-subject");
  expect(kinds("# widget\n\nstage 2 shipped. widget renders widgets.\n"))
    .toContain("readme-status-before-subject");
  // subject first, status later (timeless) is the shape
  expect(kinds("# widget\n\nwidget renders widgets from markdown.\n\n## status\n\nstable; used daily.\n"))
    .not.toContain("readme-status-before-subject");
  // badges before the intro do not count as the opening
  expect(kinds("# widget\n\n![build](https://example.com/badge.svg)\n\nwidget renders widgets.\n"))
    .not.toContain("readme-status-before-subject");
});

function projDir(readme) {
  const dir = mkdtempSync(join(tmpdir(), "casu-lint-proj-"));
  writeFileSync(join(dir, "index.md"), "# x\n");
  writeFileSync(join(dir, "casu-plugin.js"), "export default {};\n");
  if (readme !== null) writeFileSync(join(dir, "README.md"), readme);
  return dir;
}
const DIRTY = "# widget\n\ncurrently live. tonight it broke; run it from ~/workspace/widget via casu.\n";

test("doctor counts lint kinds, summary percentages, ledger deadline; opt-out works", () => {
  const dirtyDir = projDir(DIRTY), cleanDir = projDir(CLEAN);
  const reg = { path: "fixture", meta: {}, projects: {
    dirty: { source_dir: dirtyDir }, clean: { source_dir: cleanDir },
    "dirty-face": { source_dir: dirtyDir },
  }};
  const r = doctor(reg, { git: false, discordFeeds: null, tabula: false,
    readmeOverrides: { overrides: {} } });
  for (const k of README_LINT_KINDS) {
    expect(r.debt[k]).toBeGreaterThanOrEqual(1);
    expect(r.ledger.find((l) => l.kind === k).deadline).toContain("no prod block");
    expect(deadlineFor(k)).toContain("readme lint");
  }
  expect(r.readme_lint).toMatchObject({ checked: 2, clean: 1, flagged: 1,
    clean_percent: 50, flagged_percent: 50 });
  expect(r.readme_lint.by_rule["readme-dated-narration"]).toBe(1);
  const off = flagProject("dirty", { source_dir: dirtyDir },
    { git: false, discordFeeds: null, readmeLint: false, readmeFreshness: false });
  expect(off.map((f) => f.kind).filter((k) => README_LINT_KINDS.includes(k))).toEqual([]);
});

test("summary dedupes faces and counts missing", () => {
  const s = readmeLintSummary([
    { project: "a", source_dir: "/a", status: "flagged", flags: [{ kind: "readme-local-path" }] },
    { project: "a-face", source_dir: "/a", status: "flagged", flags: [{ kind: "readme-local-path" }] },
    { project: "b", source_dir: "/b", status: "clean", flags: [] },
    { project: "c", source_dir: "/c", status: "missing", flags: [] },
  ]);
  expect(s).toMatchObject({ checked: 2, clean: 1, flagged: 1, missing: 1,
    flagged_percent: 50, by_rule: { "readme-local-path": 1 } });
});

test("problems + panel surface lint kinds with fix workpaths", () => {
  for (const k of README_LINT_KINDS) {
    expect(KIND_WEIGHTS[k]).toBeGreaterThan(0);
    expect(FIX_WORKPATHS[k]).toContain("readme-lint");
  }
  const dirtyDir = projDir(DIRTY);
  const reg = { path: "fixture", meta: {}, projects: {
    dirty: { canonical_host: "dirty.casuconsulto.click", source_dir: dirtyDir } } };
  const opts = { git: false, discordFeeds: null, tabula: false,
    readmeOverrides: { overrides: {} } };
  const doc = doctor(reg, opts);
  const problems = collectProblems({ doctorResult: doc, registry: reg, live: false });
  const p = problems.problems.find((x) => x.kind === "readme-dated-narration");
  expect(p).toBeTruthy();
  expect(p.fix_workpath).toContain("docs/history.md");
  const data = collectPanelData({ registry: reg, doctorOpts: opts,
    auditLog: "/nonexistent-audit.jsonl" });
  const html = renderPanelHtml(data);
  expect(html).toContain("readme lint");
  expect(html).toContain("readme-dated-narration");
  expect(html).toContain("1 flagged (100%)");
});

test("kb topic + workpath exist; casu's own README lints clean (dogfood)", () => {
  expect(explain("readme-lint").text).toContain("readme-dated-narration");
  expect(workpath("readme-lint").steps.join(" ")).toContain("fresh-eyes");
  const root = resolve(dirname(new URL(import.meta.url).pathname), "..");
  const own = evaluateReadmeLint({ name: "casu", sourceDir: root });
  expect(own.flags.map((f) => f.detail)).toEqual([]);
  expect(readFileSync(join(root, "README.md"), "utf8")).toContain("docs/history.md");
});
