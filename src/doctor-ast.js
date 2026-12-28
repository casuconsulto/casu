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

export function loadBaseline(path = BASELINE_PATH) {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : [];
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
  writeFileSync(path, JSON.stringify(baseline, null, 2) + "\n");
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
