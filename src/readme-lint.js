/**
 * readme lint doctor check: a README is for a reader with zero
 * context. flag newcomer-hostile shapes, heuristic warn only
 * (nag, never a prod block; kb readme-lint):
 *
 * - readme-dated-narration: dated incident/ruling narration
 *   ("tonight...", "oz, dec 15:", ISO dates, ruling attribution).
 *   history belongs in docs/history.md, linked from the README.
 * - readme-local-path: ~/workspace/... or /home/<user>/... paths
 *   as instructions; repo-relative paths only.
 * - readme-undefined-jargon: estate terms (casu, registry,
 *   canonical, preview/prod, box names, la.* modules, ...) used
 *   without a plain-words gloss anywhere in the README. a gloss
 *   is a parenthetical/dash/colon definition, an appositive, a
 *   glossary section entry, or plain-words hint words
 *   next to the term at first use. heuristic: it can miss a real gloss and can
 *   accept a weak one; the flag names the terms so a human (or
 *   agent) judges.
 * - readme-status-before-subject: the README opens with current
 *   status (a status heading, or an intro paragraph leading with
 *   live/deployed/stage/build/...) before saying what the
 *   project is.
 *
 * prose rules skip fenced code blocks and inline code (commands
 * are not narration); the local-path rule checks code too,
 * because that is where path instructions live. no README at
 * all stays missing-docs, not double-flagged here.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readmeFile, wholePercent } from "./readme-freshness.js";

export const README_LINT_KINDS = [
  "readme-dated-narration", "readme-local-path",
  "readme-undefined-jargon", "readme-status-before-subject",
];

/**
 * estate jargon: term -> { gloss: suggested plain-words gloss,
 * hints: same-sentence words that count as a gloss at first use }.
 */
export const ESTATE_JARGON = {
  "casu": { gloss: "the org's infrastructure/registry tool",
    hints: ["tool", "cli", "registry", "infrastructure", "librarian", "front gate"] },
  "casuconsulto": { gloss: "the org that owns these projects (and its domain)",
    hints: ["org", "organization", "domain", "projects"] },
  "registry": { gloss: "the list of projects and their deploy manifests",
    hints: ["list", "manifest", "projects", "deploy"] },
  "canonical": { gloss: "the public production hostname/address",
    hints: ["production", "public", "hostname", "main", "prod"] },
  "preview": { gloss: "the pre-production deployment used to check changes",
    hints: ["pre-production", "staging", "before production", "test deployment"] },
  "prod": { gloss: "production, the live public deployment",
    hints: ["production", "live", "public"] },
  "cloudzy": { gloss: "one of the servers (a rented VPS)",
    hints: ["server", "vps", "host", "box", "machine"] },
  "ec2": { gloss: "one of the servers (an AWS EC2 instance)",
    hints: ["server", "instance", "aws", "host", "box", "machine"] },
  "workpath": { gloss: "a named procedure: steps, prerequisites, verification, rollback",
    hints: ["procedure", "steps", "recipe", "checklist"] },
  "deploy-budget": { gloss: "the deployment registry/driver that ships projects to servers",
    hints: ["registry", "driver", "manifest", "deploy"] },
  "kb": { gloss: "the knowledge base of markdown notes (kb/)",
    hints: ["knowledge base", "markdown", "notes"] },
  "estate": { gloss: "the whole set of projects and servers",
    hints: ["projects", "servers", "infrastructure", "set of"] },
  "oz": { gloss: "the maintainer",
    hints: ["maintainer", "owner", "author"] },
  "tacitus": { gloss: "the maintainer's AI agent",
    hints: ["agent", "assistant"] },
};

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const DATED_PATTERNS = [
  { re: /\b20\d\d-\d\d-\d\d\b/, why: "ISO date" },
  { re: new RegExp(`\\b${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, "i"), why: "month-day date" },
  { re: new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}\\b`, "i"), why: "day-month date" },
  { re: /\b(?:tonight|last night|this morning|yesterday)\b/i, why: "relative-time narration" },
  { re: /\b(?:oz|tacitus)\b[^.\n]{0,40}\b(?:said|ruled|ruling|approved|decided|ordered|called it)\b/i,
    why: "ruling attribution" },
  { re: /\(\s*(?:oz|tacitus)\s*[,)]/i, why: "ruling attribution" },
];

const LOCAL_PATH = /(?:~\/workspace\b|\/home\/[a-z][\w-]*\/)[^\s)'"`]*/;

const STATUS_LEAD = /^(?:status\b|current(?:ly| status)\b|live\b|deployed\b|shipped\b|wip\b|work in progress\b|broken\b|down\b|stage\s?\d|build\s+\d|version\s+\d|v\d+\.\d+|preview\b|prod\b|canonical\b|as of\b|update[ds]?\b)/i;
const STATUS_HEADING = /^#{1,6}\s+.*\b(?:status|current state|live|wip|work in progress)\b/i;

const excerpt = (line) => {
  const t = line.trim().replace(/\s+/g, " ");
  return t.length > 100 ? t.slice(0, 97) + "..." : t;
};

/** split markdown into lines tagged prose/code; strip inline code + urls from prose. */
function linesOf(text) {
  const out = [];
  let fence = false;
  const raw = String(text || "").split("\n");
  for (let i = 0; i < raw.length; i++) {
    const line = raw[i];
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; out.push({ n: i + 1, raw: line, prose: "", code: true }); continue; }
    if (fence) { out.push({ n: i + 1, raw: line, prose: "", code: true }); continue; }
    // indented code block (4 spaces/tab, not a nested list item)
    if (/^(?: {4}|\t)(?![-*+]\s|\d+[.)]\s)/.test(line) && line.trim()) {
      out.push({ n: i + 1, raw: line, prose: "", code: true }); continue;
    }
    const prose = line
      .replace(/`[^`]*`/g, " ")
      .replace(/https?:\/\/\S+/g, " ")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
    out.push({ n: i + 1, raw: line, prose, code: false });
  }
  return out;
}

const isBadgeOrBlank = (l) =>
  !l.prose.trim() || /^\s*(?:<!--|!\[|\[!\[)/.test(l.raw);

/** dated incident/ruling narration findings (prose only). */
function datedFindings(lines) {
  const found = [];
  for (const l of lines) {
    if (l.code || !l.prose.trim()) continue;
    for (const { re, why } of DATED_PATTERNS) {
      const m = re.exec(l.prose);
      if (m) { found.push({ line: l.n, match: m[0], why, excerpt: excerpt(l.raw) }); break; }
    }
  }
  return found;
}

/** local workspace/home path findings (prose and code: instructions live in both). */
function localPathFindings(lines) {
  const found = [];
  for (const l of lines) {
    const m = LOCAL_PATH.exec(l.raw);
    if (m) found.push({ line: l.n, match: m[0], excerpt: excerpt(l.raw) });
  }
  return found;
}

/** terms listed under a glossary/terms/vocabulary heading count as defined. */
function glossaryText(lines) {
  let inGlossary = false;
  const kept = [];
  for (const l of lines) {
    const h = /^#{1,6}\s+(.*)$/.exec(l.prose.trim());
    if (h) inGlossary = /\b(?:glossary|terms|vocabulary|jargon)\b/i.test(h[1]);
    else if (inGlossary) kept.push(l.prose);
  }
  return kept.join("\n").toLowerCase();
}

/** is `term` glossed anywhere in prose, or hinted in its first-use sentence? */
function isDefined(term, proseText, firstSentence, glossary) {
  const t = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const glossRe = new RegExp(
    `\\b${t}\\b\\s*(?:\\(|—|--|–|:|\\bis\\b|\\bmeans\\b|\\brefers to\\b|,\\s+(?:a|an|the)\\b)`, "i");
  if (glossRe.test(proseText)) return true;
  if (new RegExp(`\\b${t}\\b`, "i").test(glossary)) return true;
  const hints = ESTATE_JARGON[term]?.hints || [];
  // hint words count only near the term (a gloss sits next to
  // what it glosses; a jargon pileup sentence must not define
  // itself by containing a hint word somewhere downstream)
  const words = (firstSentence || "").toLowerCase()
    .split(/[^a-z0-9.*-]+/).filter(Boolean);
  const termAt = words.findIndex((w) =>
    term === "la.*" ? /^la\./.test(w) : w === term);
  if (termAt < 0) return false;
  return hints.some((h) => {
    const hw = h.split(" ");
    for (let i = 0; i + hw.length <= words.length; i++) {
      if (!hw.every((x, k) => words[i + k].startsWith(x))) continue;
      const dist = i >= termAt ? i - termAt : termAt - (i + hw.length - 1);
      if (dist <= 6) return true;
    }
    return false;
  });
}

/** undefined estate jargon findings: one per term, first use. heuristic warn. */
function jargonFindings(lines, name) {
  // the H1 title is the project's name (the subject), not jargon use
  let titleSkipped = false;
  const proseLines = lines.filter((l) => {
    if (l.code) return false;
    if (!titleSkipped && /^#\s/.test(l.prose.trim())) { titleSkipped = true; return false; }
    return true;
  });
  // normalize markdown emphasis so "**registry** —" reads as a gloss
  const proseText = proseLines.map((l) => l.prose.replace(/[*_]/g, "")).join("\n");
  const glossary = glossaryText(lines);
  const found = [];
  const check = (term, re, gloss) => {
    if (name && term === String(name).toLowerCase()) return; // the subject itself
    for (let i = 0; i < proseLines.length; i++) {
      const l = proseLines[i];
      const m = re.exec(l.prose.replace(/[*_]/g, ""));
      if (!m) continue;
      // first-use sentence, with wrapped lines rejoined: a gloss
      // often lands on the next physical line of the same sentence
      const window = proseLines.slice(Math.max(0, i - 1), i + 2)
        .map((x) => x.prose).join(" ");
      const sentence = window.split(/(?<=[.!?])\s+/)
        .find((s) => re.test(s.replace(/[*_]/g, ""))) || window;
      if (!isDefined(term, proseText, sentence, glossary))
        found.push({ term, line: l.n, gloss, excerpt: excerpt(l.raw) });
      return;
    }
  };
  for (const [term, { gloss }] of Object.entries(ESTATE_JARGON))
    // standalone term only: a hyphenated compound (cloudzy-widget,
    // casu-example-corpus) is a name, not jargon use
    check(term, new RegExp(`(?<![\\w-])${term.replace(/-/g, "\\-")}(?![\\w-])`, "i"), gloss);
  // la.* local-agent modules: defined by spelling out local-agent once
  check("la.*", /\bla\.[a-z][\w-]*/i, "modules of the local agent (the program on the maintainer's own machine)");
  if (found.some((f) => f.term === "la.*") && /\blocal[- ]agent\b/i.test(proseText))
    return found.filter((f) => f.term !== "la.*");
  return found;
}

/** status-before-subject findings: status heading or status-led intro before any subject. */
function statusFindings(lines) {
  const found = [];
  let sawTitle = false, sawIntro = false;
  for (const l of lines) {
    if (l.code || isBadgeOrBlank(l)) continue;
    const t = l.prose.trim();
    const heading = /^(#{1,6})\s+(.*)$/.exec(t);
    if (heading) {
      if (!sawTitle && heading[1] === "#") { sawTitle = true; continue; }
      if (!sawIntro && STATUS_HEADING.test(t))
        found.push({ line: l.n, match: heading[2], excerpt: excerpt(l.raw),
          why: "status heading before any intro paragraph saying what this is" });
      break; // first section heading ends the opening either way
    }
    // first prose paragraph (may wrap: judge by its first line)
    sawIntro = true;
    const lead = t.replace(/^[>*\-\s]+/, "");
    if (STATUS_LEAD.test(lead))
      found.push({ line: l.n, match: lead.split(/\s+/).slice(0, 3).join(" "),
        excerpt: excerpt(l.raw),
        why: "intro paragraph leads with current status before saying what this is" });
    break;
  }
  return found;
}

const capList = (findings, fmt) => {
  const shown = findings.slice(0, 5).map(fmt).join("; ");
  return findings.length > 5 ? `${shown}; +${findings.length - 5} more` : shown;
};

/**
 * lint one README's text. returns findings grouped by rule and
 * doctor flags (one per rule that fired). pure; no fs.
 */
export function lintReadme(text, { name = null, file = "README.md" } = {}) {
  const lines = linesOf(text);
  const findings = {
    "readme-dated-narration": datedFindings(lines),
    "readme-local-path": localPathFindings(lines),
    "readme-undefined-jargon": jargonFindings(lines, name),
    "readme-status-before-subject": statusFindings(lines),
  };
  const flags = [];
  const d = findings["readme-dated-narration"];
  if (d.length) flags.push({ kind: "readme-dated-narration",
    readme_lint: { rule: "dated-narration", findings: d },
    detail: `${file} has dated incident/ruling narration (${capList(d, (f) => `line ${f.line} "${f.match}"`)}) — ` +
      `rewrite timelessly for a zero-context reader, move history to docs/history.md and link it (kb readme-lint)` });
  const p = findings["readme-local-path"];
  if (p.length) flags.push({ kind: "readme-local-path",
    readme_lint: { rule: "local-path", findings: p },
    detail: `${file} gives local paths as instructions (${capList(p, (f) => `line ${f.line} ${f.match}`)}) — ` +
      `use repo-relative paths a fresh clone has (kb readme-lint)` });
  const j = findings["readme-undefined-jargon"];
  if (j.length) flags.push({ kind: "readme-undefined-jargon",
    readme_lint: { rule: "undefined-jargon", findings: j },
    detail: `${file} uses estate jargon without a plain-words gloss (heuristic warn): ` +
      `${capList(j, (f) => `${f.term} (line ${f.line}; gloss e.g. "${f.gloss}")`)} — ` +
      `gloss each term once or drop it (kb readme-lint)` });
  const s = findings["readme-status-before-subject"];
  if (s.length) flags.push({ kind: "readme-status-before-subject",
    readme_lint: { rule: "status-before-subject", findings: s },
    detail: `${file} opens with status before subject (${capList(s, (f) => `line ${f.line}: ${f.why}`)}) — ` +
      `lead with what it is and what it does; status goes later, timelessly phrased (kb readme-lint)` });
  return { file, findings, flags, clean: flags.length === 0 };
}

/**
 * evaluate one project's README lint from disk (or injected text).
 * status: missing | clean | flagged. flags are doctor-ready.
 */
export function evaluateReadmeLint({ name, sourceDir, text = undefined } = {}) {
  const file = sourceDir ? readmeFile(sourceDir) : null;
  if (text === undefined && !file)
    return { project: name, status: "missing", file: null, flags: [] };
  const body = text !== undefined ? text
    : readFileSync(join(sourceDir, file), "utf8");
  const r = lintReadme(body, { name, file: file || "README.md" });
  return { project: name, status: r.clean ? "clean" : "flagged",
    file: r.file, findings: r.findings, flags: r.flags };
}

/**
 * sweep summary over evaluated projects, deduped by source_dir
 * (registry faces of one repo count once). whole percentages.
 */
export function readmeLintSummary(evaluations) {
  const seen = new Set();
  const counts = { checked: 0, clean: 0, flagged: 0, missing: 0 };
  const byRule = {};
  for (const e of evaluations || []) {
    const key = e.source_dir || e.project;
    if (seen.has(key)) continue;
    seen.add(key);
    if (e.status === "missing") { counts.missing++; continue; }
    counts.checked++;
    if (e.status === "clean") counts.clean++;
    else {
      counts.flagged++;
      for (const f of e.flags || []) byRule[f.kind] = (byRule[f.kind] || 0) + 1;
    }
  }
  return { ...counts, by_rule: byRule,
    clean_percent: wholePercent(counts.clean, counts.checked),
    flagged_percent: wholePercent(counts.flagged, counts.checked) };
}
