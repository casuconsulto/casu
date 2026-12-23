/**
 * casu spec — capture and retrieval of specifications (kb spec).
 * specs repo is source of truth; spec bodies are specification
 * only, provenance lives in provenance/<slug>.provenance.md twins.
 * the scaffold has no discourse field, so verbatim quotes in a
 * body become a doctor flag instead of a habit.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync,
  mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { execFileSync } from "node:child_process";

export const DEFAULT_SPECS_DIR = join(homedir(), "workspace", "specs");
export const SPEC_USAGE = "casu spec new <slug> [--title T] [--status proposed|ratified] [--dry-run] [--commit] | casu spec show <slug> [--provenance|--path] | casu spec list [--status S] | casu spec search <query> | casu spec doctor [--json] (kb spec)";

export function specsDir(opts = {}) {
  const d = opts.specsDir || process.env.CASU_SPECS_DIR || DEFAULT_SPECS_DIR;
  return d.startsWith("~/") ? join(homedir(), d.slice(2)) : d;
}

const SLUG = /^[a-z0-9][a-z0-9-]*$/;

/** parse title + status line from a spec body. status is the
 * leading phrase of the status line ("proposed", "spec v0.5");
 * raw line kept for display. missing status = null (doctor). */
export function parseSpec(text) {
  const title = text.match(/^#\s+(.+)$/m)?.[1].trim() || null;
  const raw = text.match(/^status:\s*(.+)$/im)?.[1].trim() || null;
  const status = raw ? raw.split(/[,;]|\.\s/)[0].trim().toLowerCase() : null;
  const date = raw?.match(/\d{4}-\d{2}-\d{2}/)?.[0] || null;
  return { title, status, status_raw: raw, status_date: date };
}

function git(dir, args) {
  try {
    return execFileSync("git", ["-C", dir, ...args],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch { return null; }
}

function specFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".md") && f !== "README.md")
    .map((f) => f.replace(/\.md$/, "")).sort();
}

function twinFiles(dir) {
  const p = join(dir, "provenance");
  if (!existsSync(p)) return [];
  return readdirSync(p).filter((f) => f.endsWith(".provenance.md"))
    .map((f) => f.replace(/\.provenance\.md$/, "")).sort();
}

function lastCommitDate(dir, slug) {
  return git(dir, ["log", "-1", "--format=%cs", "--", `${slug}.md`]) || null;
}

/** list specs: slug, title, status, date (status-line date, else
 * last commit date, else mtime — labeled by source). */
export function listSpecs(opts = {}) {
  const dir = specsDir(opts);
  if (!existsSync(dir)) return { ok: false, error: `specs dir not found: ${dir}`, specs_dir: dir };
  let specs = specFiles(dir).map((slug) => {
    const text = readFileSync(join(dir, `${slug}.md`), "utf8");
    const p = parseSpec(text);
    const commit = p.status_date ? null : lastCommitDate(dir, slug);
    const date = p.status_date || commit
      || statSync(join(dir, `${slug}.md`)).mtime.toISOString().slice(0, 10);
    return { slug, title: p.title, status: p.status,
      date, date_source: p.status_date ? "status" : commit ? "git" : "mtime",
      provenance: existsSync(join(dir, "provenance", `${slug}.provenance.md`)) };
  });
  if (opts.status) specs = specs.filter((s) =>
    (s.status || "").startsWith(opts.status.toLowerCase()));
  return { ok: true, specs_dir: dir, count: specs.length, specs };
}

/** show one spec body (or its provenance twin, or just paths). */
export function showSpec(slug, opts = {}) {
  const dir = specsDir(opts);
  if (!slug || !SLUG.test(slug))
    return { ok: false, error: `usage: casu spec show <slug> [--provenance|--path]` };
  const path = join(dir, `${slug}.md`);
  const provPath = join(dir, "provenance", `${slug}.provenance.md`);
  if (!existsSync(path)) {
    const near = specFiles(dir).filter((s) => s.includes(slug));
    return { ok: false, error: `unknown spec ${slug}`, near,
      hint: "casu spec list" };
  }
  if (opts.path) return { ok: true, slug, path,
    provenance_path: existsSync(provPath) ? provPath : null };
  if (opts.provenance) {
    if (!existsSync(provPath))
      return { ok: false, error: `no provenance twin for ${slug} (expected provenance/${slug}.provenance.md)` };
    return { ok: true, slug, provenance: true, path: provPath,
      text: readFileSync(provPath, "utf8") };
  }
  const text = readFileSync(path, "utf8");
  return { ok: true, slug, path, ...parseSpec(text), text };
}

/** search spec bodies + twins. grep, labeled grep: specs are not
 * in the casu rag corpus yet (named gap, kb spec), so no rag
 * claim is made here. */
export function searchSpecs(query, opts = {}) {
  const dir = specsDir(opts);
  if (!query) return { ok: false, error: "usage: casu spec search <query>" };
  if (!existsSync(dir)) return { ok: false, error: `specs dir not found: ${dir}` };
  const q = query.toLowerCase();
  const hits = [];
  const scan = (slug, file, kind) => {
    readFileSync(file, "utf8").split("\n").forEach((line, i) => {
      if (line.toLowerCase().includes(q) && hits.length < 50)
        hits.push({ slug, kind, line: i + 1, text: line.trim().slice(0, 200) });
    });
  };
  for (const slug of specFiles(dir)) scan(slug, join(dir, `${slug}.md`), "spec");
  for (const slug of twinFiles(dir))
    scan(slug, join(dir, "provenance", `${slug}.provenance.md`), "provenance");
  return { ok: true, method: "grep", query, count: hits.length, hits,
    rag_gap: "specs not indexed in casu rag corpus; grep over specs repo + provenance twins" };
}

/** secret scan: pattern names only, never the matched value. */
const SECRET_PATTERNS = [
  ["openai-style-key", /\bsk-[A-Za-z0-9_-]{16,}/],
  ["github-token", /\b(ghp_|github_pat_)[A-Za-z0-9_]{16,}/],
  ["aws-access-key", /\bAKIA[A-Z0-9]{16}\b/],
  ["private-key-block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["keydrop-ciphertext", /\bKEYDROP1:[A-Za-z0-9+/=_-]{16,}/],
  ["bearer-token", /\bbearer\s+[A-Za-z0-9._-]{24,}/i],
  ["assigned-secret", /\b(api[_-]?key|secret|password|token)\s*[:=]\s*["']?[A-Za-z0-9._+/=-]{16,}/i],
];
export function scanSecrets(text) {
  return SECRET_PATTERNS.filter(([, re]) => re.test(text)).map(([name]) => name);
}

/**
 * verbatim-quote heuristic for spec bodies. flags discourse that
 * belongs in the provenance twin:
 * - a long quoted span (>=120 chars) with oz/verbatim attribution
 *   in the preceding text of the same paragraph, or
 * - a blockquote block attributed to oz.
 * short quoted terms, ui strings, and unattributed examples pass.
 */
export function detectVerbatimQuotes(text) {
  const hits = [];
  const lines = text.split("\n");
  // blockquotes attributed to oz (attribution line before/inside)
  let block = null;
  lines.forEach((line, i) => {
    if (/^>\s?/.test(line)) {
      if (!block) block = { start: i + 1, text: "", before: lines.slice(Math.max(0, i - 2), i).join(" ") };
      block.text += line.replace(/^>\s?/, "") + " ";
    } else if (block) {
      if (/\boz\b/i.test(block.before + block.text) && block.text.trim().length >= 40)
        hits.push({ line: block.start, kind: "blockquote-oz", chars: block.text.trim().length });
      block = null;
    }
  });
  if (block && /\boz\b/i.test(block.before + block.text) && block.text.trim().length >= 40)
    hits.push({ line: block.start, kind: "blockquote-oz", chars: block.text.trim().length });
  // long quoted spans, paragraph-scoped attribution
  let offset = 0;
  for (const para of text.split(/\n\s*\n/)) {
    const flat = para.replace(/\s+/g, " ");
    for (const m of flat.matchAll(/"([^"]{120,})"/g)) {
      const before = flat.slice(Math.max(0, m.index - 200), m.index);
      if (/\boz\b|verbatim/i.test(before)) {
        const line = text.slice(0, offset + para.indexOf('"')).split("\n").length;
        hits.push({ line, kind: "long-quoted-span", chars: m[1].length });
      }
    }
    offset += para.length + 2;
  }
  return hits;
}

/** spec doctor: debt by name, per spec. kinds:
 * spec-missing-provenance-twin, spec-orphan-provenance-twin,
 * spec-verbatim-quote, spec-missing-status,
 * spec-unpushed-commits, spec-dirty-tree, spec-dir-missing. */
export function specDoctor(opts = {}) {
  const dir = specsDir(opts);
  if (!existsSync(dir))
    return { ok: false, specs_dir: dir, specs: 0, twins: 0,
      flags: [{ kind: "spec-dir-missing", slug: null,
        detail: `specs dir not found: ${dir}` }] };
  const specs = specFiles(dir), twins = twinFiles(dir);
  const flags = [];
  for (const slug of specs) {
    const text = readFileSync(join(dir, `${slug}.md`), "utf8");
    if (!twins.includes(slug))
      flags.push({ kind: "spec-missing-provenance-twin", slug,
        detail: `${slug}: no provenance/${slug}.provenance.md` });
    if (!parseSpec(text).status)
      flags.push({ kind: "spec-missing-status", slug,
        detail: `${slug}: no status: line` });
    for (const h of detectVerbatimQuotes(text))
      flags.push({ kind: "spec-verbatim-quote", slug,
        detail: `${slug}:${h.line} ${h.kind} (${h.chars} chars) — discourse belongs in provenance twin` });
  }
  for (const slug of twins) if (!specs.includes(slug))
    flags.push({ kind: "spec-orphan-provenance-twin", slug,
      detail: `provenance/${slug}.provenance.md has no spec` });
  if (opts.git !== false) {
    const dirty = git(dir, ["status", "--porcelain"]);
    if (dirty) flags.push({ kind: "spec-dirty-tree", slug: null,
      detail: `specs tree dirty: ${dirty.split("\n").length} path(s)` });
    const ahead = git(dir, ["rev-list", "--count", "HEAD", "--not", "--remotes"]);
    if (ahead && Number(ahead) > 0)
      flags.push({ kind: "spec-unpushed-commits", slug: null,
        detail: `${ahead} spec commit(s) on no remote-tracking branch` });
  }
  const byKind = {};
  for (const f of flags) byKind[f.kind] = (byKind[f.kind] || 0) + 1;
  return { ok: flags.length === 0, specs_dir: dir,
    specs: specs.length, twins: twins.length, by_kind: byKind, flags };
}

/** aggregated flags for main casu doctor: one flag per kind,
 * names in detail (dns/harness-ledger pattern). */
export function specDebt(opts = {}) {
  const r = specDoctor(opts);
  const grouped = {};
  for (const f of r.flags) (grouped[f.kind] ||= []).push(f);
  const flags = Object.entries(grouped).map(([kind, fs]) => {
    const names = [...new Set(fs.map((f) => f.slug).filter(Boolean))];
    const shown = names.slice(0, 8).join(", ")
      + (names.length > 8 ? `, +${names.length - 8} more` : "");
    return { kind, count: fs.length,
      detail: `${fs.length} spec debt (${kind})${shown ? `: ${shown}` : ""} — casu spec doctor` };
  });
  return { specs_dir: r.specs_dir, specs: r.specs, twins: r.twins,
    by_kind: r.by_kind, flags };
}

function todayChicago() {
  return new Intl.DateTimeFormat("en-CA",
    { timeZone: "America/Chicago" }).format(new Date());
}

export function scaffoldSpec({ slug, title, status = "proposed", date } = {}) {
  const t = title || slug.replace(/-/g, " ");
  const body = `# ${t}

status: ${status}, ${date || todayChicago()}. discussion formalized; nothing built, no build authorization implied by this document alone. design beyond the originating direction is unratified inference until ratified at point of use.

provenance: [provenance/${slug}.provenance.md](provenance/${slug}.provenance.md)

## idea in one paragraph

## shape

## contract

## open calls
`;
  const twin = `# ${slug} provenance

- direction, attribution, quotes, dictation readings, and incident narrative for \`${slug}.md\` live here, not in the spec body.
- status of the design (proposed/ratified, what is inference) is stated in the spec status line; evidence for it accumulates here.
`;
  return { body, twin };
}

/**
 * create a spec + provenance twin. refuses overwrite, secret
 * scans both files before writing. default: write only, report
 * the exact commit command. --commit commits + pushes the two
 * files (specs land same turn). --dry-run writes nothing.
 */
export function newSpec(slug, opts = {}) {
  const dir = specsDir(opts);
  if (!slug || !SLUG.test(slug))
    return { ok: false, error: `invalid slug (lowercase, digits, hyphens): ${slug || ""}`, usage: SPEC_USAGE };
  if (!["proposed", "ratified"].includes(opts.status || "proposed"))
    return { ok: false, error: `--status must be proposed|ratified` };
  if (!existsSync(dir)) return { ok: false, error: `specs dir not found: ${dir}` };
  const path = join(dir, `${slug}.md`);
  const provPath = join(dir, "provenance", `${slug}.provenance.md`);
  if (existsSync(path) || existsSync(provPath))
    return { ok: false, error: `refusing overwrite: ${existsSync(path) ? path : provPath} exists` };
  const { body, twin } = scaffoldSpec({ slug, title: opts.title,
    status: opts.status, date: opts.date });
  const secrets = [...scanSecrets(body), ...scanSecrets(twin)];
  if (secrets.length)
    return { ok: false, error: `secret scan hit (${secrets.join(", ")}); nothing written` };
  const rel = [`${slug}.md`, `provenance/${slug}.provenance.md`];
  const commitCmd = `git -C ${dir} add ${rel.join(" ")} && git -C ${dir} commit -m "spec: ${slug}" && git -C ${dir} push`;
  if (opts.dryRun)
    return { ok: true, dry_run: true, slug, path, provenance_path: provPath,
      body, twin, next: commitCmd };
  mkdirSync(join(dir, "provenance"), { recursive: true });
  writeFileSync(path, body);
  writeFileSync(provPath, twin);
  const out = { ok: true, slug, path, provenance_path: provPath,
    committed: false, pushed: false, next: commitCmd };
  if (opts.commit) {
    const add = git(dir, ["add", ...rel]);
    const commit = add !== null
      && git(dir, ["commit", "-m", `spec: ${slug}`]) !== null;
    out.committed = !!commit;
    if (commit) {
      out.commit = git(dir, ["rev-parse", "--short", "HEAD"]);
      out.pushed = git(dir, ["push"]) !== null;
      out.next = out.pushed ? null
        : `git -C ${dir} push (commit ${out.commit} landed, push failed)`;
    } else out.next = commitCmd + "  # --commit failed, files written";
  }
  return out;
}

/** cli dispatch for the spec namespace. */
export function specCli(args, opts = {}) {
  const [cmd, arg] = args;
  const flag = (name) => { const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : null; };
  if (!cmd || cmd === "list")
    return { cmd: "list", ...listSpecs({ ...opts, status: flag("--status") }) };
  if (cmd === "show")
    return { cmd, ...showSpec(arg, { ...opts,
      provenance: args.includes("--provenance"),
      path: args.includes("--path") }) };
  if (cmd === "search")
    return { cmd, ...searchSpecs(args.slice(1).filter((a) => !a.startsWith("--")).join(" "), opts) };
  if (cmd === "doctor") return { cmd, ...specDoctor(opts) };
  if (cmd === "new")
    return { cmd, ...newSpec(arg, { ...opts, title: flag("--title"),
      status: flag("--status") || undefined,
      dryRun: args.includes("--dry-run"),
      commit: args.includes("--commit") }) };
  return { ok: false, error: SPEC_USAGE };
}

export function formatSpec(out) {
  if (out.error) return `casu spec: ${out.error}`;
  if (out.cmd === "list") {
    const lines = [`casu spec list: ${out.count} spec(s) in ${out.specs_dir}`];
    for (const s of out.specs)
      lines.push(`  ${s.slug}  [${s.status || "no-status"}]  ${s.date}  ${s.title || ""}${s.provenance ? "" : "  (no twin)"}`);
    return lines.join("\n");
  }
  if (out.cmd === "show") return out.text || `${out.path}${out.provenance_path ? `\n${out.provenance_path}` : ""}`;
  if (out.cmd === "search") {
    const lines = [`casu spec search (${out.method}): ${out.count} hit(s) for "${out.query}" — ${out.rag_gap}`];
    for (const h of out.hits) lines.push(`  ${h.slug}:${h.line} [${h.kind}] ${h.text}`);
    return lines.join("\n");
  }
  if (out.cmd === "doctor") {
    const lines = [`casu spec doctor: ${out.specs} spec(s), ${out.twins} twin(s), ${out.flags.length} flag(s) ${JSON.stringify(out.by_kind)}`];
    for (const f of out.flags) lines.push(`  ▲ ${f.kind}: ${f.detail}`);
    if (!out.flags.length) lines.push("  ● clean");
    return lines.join("\n");
  }
  if (out.cmd === "new") {
    if (out.dry_run) return `casu spec new (dry-run): would write ${out.path} + ${out.provenance_path}\n--- ${out.slug}.md ---\n${out.body}--- provenance/${out.slug}.provenance.md ---\n${out.twin}next: ${out.next}`;
    return `casu spec new: wrote ${out.path} + ${out.provenance_path}`
      + (out.committed ? `\n  committed ${out.commit}${out.pushed ? ", pushed" : ", push failed"}` : "")
      + (out.next ? `\n  next: ${out.next}` : "");
  }
  return JSON.stringify(out, null, 2);
}
