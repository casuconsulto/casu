// doctor ast pilot (spec: doctor-ast-pilot.md). js adapter via typescript
// compiler api; checks empty-catch + switch-over-kind; baseline block-new.
import ts from "typescript";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

export const BASELINE_PATH = join(import.meta.dir, "..", "snapshots", "doctor-ast-baseline.json");
const hash = (s) => createHash("sha256").update(s.replace(/\s+/g, " ").replace(/\/\/[^\n]*/g, "")).digest("hex").slice(0, 16);

export function checkSource(file, text, repo = "casu") {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const findings = [];
  const line = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const visit = (node) => {
    if (ts.isCatchClause(node) && node.block.statements.length === 0) {
      findings.push({ repo, file, line: line(node), kind: "empty-catch",
        hash: hash(node.getText(sf)), flagClass: "warning" });
    }
    if (ts.isSwitchStatement(node)) {
      const d = node.expression;
      const disc = ts.isPropertyAccessExpression(d) ? d.name.text
        : ts.isIdentifier(d) ? d.text : null;
      const stringCases = node.caseBlock.clauses.some(
        (c) => ts.isCaseClause(c) && ts.isStringLiteral(c.expression));
      if ((disc === "kind" || disc === "type") && stringCases) {
        const before = text.slice(Math.max(0, node.getStart(sf) - 200), node.getStart(sf));
        const annotated = /closed-set:/.test(before);
        findings.push({ repo, file, line: line(node), kind: "switch-over-kind",
          hash: hash(node.expression.getText(sf) + node.caseBlock.clauses.map(
            (c) => ts.isCaseClause(c) ? c.expression.getText(sf) : "default").join(",")),
          flagClass: annotated ? "informational" : "warning", annotated });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return findings;
}

export function checkTree(root, repo = "casu") {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(js|ts|mjs)$/.test(e.name))
        out.push(...checkSource(relative(root, p), readFileSync(p, "utf8"), repo));
    }
  };
  walk(root);
  return out;
}

/** baseline file: {meta:{nag_start,...}, entries:[...]}; legacy bare
 * array still loads (meta empty) so slice-1 files migrate in place. */
export function loadBaselineFile(path = BASELINE_PATH) {
  if (!existsSync(path)) return { meta: {}, entries: [] };
  const raw = JSON.parse(readFileSync(path, "utf8"));
  return Array.isArray(raw) ? { meta: {}, entries: raw }
    : { meta: raw.meta || {}, entries: raw.entries || [] };
}

export function loadBaseline(path = BASELINE_PATH) {
  return loadBaselineFile(path).entries;
}

/** record nag-start in baseline metadata if absent (slice 2: the
 * one-business-week nag clock starts when doctor first nags). */
export function ensureNagStart(path = BASELINE_PATH, today = new Date().toISOString().slice(0, 10)) {
  const file = loadBaselineFile(path);
  if (!file.meta.nag_start) {
    file.meta = { ...file.meta, nag_start: today, block_new_after_business_days: 5 };
    writeFileSync(path, JSON.stringify(file, null, 2) + "\n");
  }
  return file;
}

/** business days from start (exclusive) to end (inclusive), mon-fri. */
export function businessDaysBetween(start, end) {
  let n = 0; const d = new Date(start + "T00:00:00Z");
  const stop = new Date(end + "T00:00:00Z");
  while (d < stop) { d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() >= 1 && d.getUTCDay() <= 5) n++; }
  return n;
}

/** doctor surface (slice 2): warning-class nag. legacy baseline
 * findings aggregate as one counted flag; new findings named per
 * file:line. new findings turn error-class only once the nag has
 * run one business week (5 business days from nag_start); until
 * then nothing blocks. informational (closed-set adjudicated)
 * findings stay visible, never counted as debt. */
export function doctorAstDebt({ root = import.meta.dir, baselinePath = BASELINE_PATH,
    today = new Date().toISOString().slice(0, 10), writeMeta = true } = {}) {
  const file = writeMeta ? ensureNagStart(baselinePath, today) : loadBaselineFile(baselinePath);
  const nagStart = file.meta.nag_start || today;
  const nagBusinessDays = businessDaysBetween(nagStart, today);
  const blocking = nagBusinessDays >= (file.meta.block_new_after_business_days ?? 5);
  const findings = classify(checkTree(root), file.entries);
  const legacy = findings.filter((f) => f.state === "legacy");
  const news = findings.filter((f) => f.state === "new");
  const flags = [];
  if (legacy.length) flags.push({ kind: "doctor-ast-legacy", flagClass: "warning",
    count: legacy.length,
    detail: `${legacy.length} legacy ast findings in baseline (convert-on-touch); nag since ${nagStart}, block-new after one business week` });
  for (const f of news) flags.push({ kind: `doctor-ast-new-${f.kind}`,
    flagClass: f.flagClass === "informational" ? "informational" : blocking ? "error" : "warning",
    count: 1, file: f.file, line: f.line,
    detail: `${f.file}:${f.line} ${f.kind} new since baseline${blocking ? " (block-new: nag week elapsed)" : ` (nag, block-new after one business week from ${nagStart})`}` });
  return { flags, legacy: legacy.length, new: news.length,
    informational: findings.filter((f) => f.flagClass === "informational").length,
    nag_start: nagStart, nag_business_days: nagBusinessDays, blocking };
}

export function classify(findings, baseline) {
  const known = new Set(baseline.map((b) => `${b.file}:${b.kind}:${b.hash}`));
  return findings.map((f) => ({ ...f,
    state: known.has(`${f.file}:${f.kind}:${f.hash}`) ? "legacy" : "new",
    flagClass: f.annotated && known.has(`${f.file}:${f.kind}:${f.hash}`)
      ? "informational" : f.flagClass }));
}

export function seedBaseline(root, path = BASELINE_PATH) {
  const findings = checkTree(root);
  const baseline = findings.map((f) => ({ repo: f.repo, file: f.file, kind: f.kind,
    hash: f.hash, first_seen: new Date().toISOString().slice(0, 10) }));
  const { meta } = loadBaselineFile(path);
  writeFileSync(path, JSON.stringify({ meta, entries: baseline }, null, 2) + "\n");
  return baseline;
}

if (import.meta.main) {
  const root = join(import.meta.dir);
  if (process.argv.includes("--seed")) {
    const b = seedBaseline(root);
    console.log(`seeded ${b.length} baseline entries`);
  } else {
    const findings = classify(checkTree(root), loadBaseline());
    const news = findings.filter((f) => f.state === "new");
    console.log(`doctor-ast: ${findings.length} findings, ${news.length} new, ${findings.length - news.length} legacy`);
    for (const f of news) console.log(`  [${f.flagClass}] ${f.file}:${f.line} ${f.kind}`);
    if (news.length && process.argv.includes("--block-new")) process.exit(1);
  }
}
