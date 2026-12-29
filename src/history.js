// history adapter (seed 7 slice 1, spec: history-adapter.md).
// greps git history across specs/casu/kb so superseded rulings are
// discoverable labeled historical, never retrieved as coequal with the
// current body. current = working-tree tracked files; historical =
// added/removed diff lines from git log -G. dedupe across sources by
// normalized snippet + file basename (kb lives inside casu repo).
import { spawnSync } from "node:child_process";
import { join, basename } from "node:path";

const ROOT = join(import.meta.dirname, "..");

/** source registry: label -> repo dir + optional pathspec. */
export const HISTORY_SOURCES = [
  { label: "specs", dir: join(ROOT, "..", "specs") },
  { label: "kb", dir: ROOT, pathspec: "kb" },
  { label: "casu", dir: ROOT },
];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const norm = (s) => s.trim().replace(/\s+/g, " ").toLowerCase();
const clip = (s, n = 240) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

function git(dir, args) {
  const r = spawnSync("git", args, { cwd: dir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0 && r.status !== 1) throw new Error(`git ${args[0]} in ${dir}: ${(r.stderr || "").trim().slice(0, 200)}`);
  return r.stdout || "";
}

function currentHits(src, term) {
  const args = ["grep", "-I", "-n", "-i", "-F", "--", term];
  if (src.pathspec) args.push("--", src.pathspec);
  const [head, date] = git(src.dir, ["log", "-1", "--format=%h%x09%cs"]).trim().split("\t");
  return git(src.dir, args).split("\n").filter(Boolean).map((line) => {
    const m = line.match(/^([^:]+):(\d+):(.*)$/);
    return m && { repo: src.label, commit: head, date, path: m[1], line: Number(m[2]), kind: "current", snippet: clip(m[3].trim()) };
  }).filter(Boolean);
}

function historyHits(src, term, limit) {
  const args = ["log", "--all", `-n${limit}`, "-G", escapeRe(term), "-i", "--format=%x00%h%x09%cs", "-p", "--unified=0"];
  if (src.pathspec) args.push("--", src.pathspec);
  const out = git(src.dir, args);
  const hits = [];
  let commit = null, date = null, path = null;
  const needle = term.toLowerCase();
  for (const line of out.split("\n")) {
    if (line.startsWith("\0")) { [commit, date] = line.slice(1).split("\t"); path = null; continue; }
    if (line.startsWith("+++ b/")) { path = line.slice(6); continue; }
    if (line.startsWith("--- a/") && !path) { path = line.slice(6); continue; }
    if ((line.startsWith("+") || line.startsWith("-")) && !line.startsWith("+++") && !line.startsWith("---")) {
      const text = line.slice(1);
      if (!text.toLowerCase().includes(needle)) continue;
      hits.push({ repo: src.label, commit, date, path: path || "?", kind: line[0] === "+" ? "added" : "removed", snippet: clip(text.trim()) });
    }
  }
  return hits;
}

/**
 * grep term across sources. returns deduped hits ordered current first,
 * then historical by date desc. each hit: repo/commit/date/path/kind/
 * snippet + occurrences + sources (labels that carried the same line).
 */
export function historyGrep(term, { sources = HISTORY_SOURCES, limit = 50 } = {}) {
  if (!term || !String(term).trim()) throw new Error("history grep requires a term");
  term = String(term).trim();
  const all = [];
  for (const src of sources) all.push(...currentHits(src, term), ...historyHits(src, term, limit));
  const byKey = new Map();
  for (const h of all) {
    const key = `${basename(h.path)}|${norm(h.snippet)}`;
    const prev = byKey.get(key);
    if (!prev) { byKey.set(key, { ...h, occurrences: 1, sources: [h.repo] }); continue; }
    prev.occurrences += 1;
    if (!prev.sources.includes(h.repo)) prev.sources.push(h.repo);
    // keep the most current representative: current > newest historical
    const rank = (x) => (x.kind === "current" ? "9999" : x.date || "");
    if (rank(h) > rank(prev)) Object.assign(prev, h, { occurrences: prev.occurrences, sources: prev.sources });
  }
  const hits = [...byKey.values()].sort((a, b) =>
    (a.kind === "current") !== (b.kind === "current") ? (a.kind === "current" ? -1 : 1)
    : (b.date || "").localeCompare(a.date || ""));
  return { ok: true, term, sources: sources.map((s) => s.label), total: all.length, deduped: hits.length, hits };
}

export function formatHistory(out) {
  const lines = [`casu history grep "${out.term}": ${out.deduped} deduped hit(s) of ${out.total} across ${out.sources.join(", ")}`];
  for (const h of out.hits) {
    const tag = h.kind === "current" ? "● current" : h.kind === "removed" ? "▲ removed" : "▸ added";
    lines.push(`  ${tag} ${h.repo}@${h.commit} ${h.date} ${h.path}${h.line ? ":" + h.line : ""}${h.occurrences > 1 ? ` (x${h.occurrences}, ${h.sources.join("+")})` : ""}`);
    lines.push(`    ${h.snippet}`);
  }
  return lines.join("\n");
}
