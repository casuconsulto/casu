/**
 * kb provenance twins (oz 2026-12-23): kb bodies carry the rule;
 * quotes, dates, incidents, and attribution live in the twin
 * kb/provenance/<name>.md. body keeps a one-line pointer.
 * doctor names inline provenance and missing/orphan twins.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

export function kbDir(opts = {}) {
  return opts.kbDir || join(HERE, "..", "kb");
}

/** inline-provenance heuristic for kb bodies. flags:
 * - attribution parentheticals: (oz, 2026-12-23 ...), (oz approved ...)
 * - provenance:/incident: lead-ins
 * - verbatim oz quotes (long quoted span with oz attribution)
 * plain dates in operational facts (expiry, version) pass. */
export function detectInlineProvenance(text) {
  const hits = [];
  // frontmatter provenance stubs are rag schema, not body debt.
  const fm = text.match(/^---\n[\s\S]*?\n---\n/);
  const body = fm ? text.slice(fm[0].length) : text;
  const lineOffset = fm ? fm[0].split("\n").length - 1 : 0;
  const lines = body.split("\n");
  lines.forEach((line, i) => {
    if (/\(oz[, ][^)]*(20\d\d|approved|ruled|said|tapped)/i.test(line)
      || /\boz (said|approved|ruled|tapped|asked)\b[^.]*20\d\d/i.test(line))
      hits.push({ line: i + 1 + lineOffset, kind: "attribution" });
    else if (/^\s*(provenance|incident):/i.test(line)
      && !/provenance\/[\w.-]+\.md/.test(line))
      hits.push({ line: i + 1 + lineOffset, kind: "provenance-block" });
    else if (/\bsuperseded (entries|entry|rules?|info|text)\b.*\b(retained|kept|here|inline)\b|\bno longer (true|applies|binding)\b/i.test(line)
      && !/provenance\/[\w.-]+\.md/.test(line))
      hits.push({ line: i + 1 + lineOffset, kind: "superseded-inline" });
  });
  let offset = 0;
  for (const para of body.split(/\n(?=- )|\n\s*\n/)) {
    const flat = para.replace(/\s+/g, " ");
    for (const m of flat.matchAll(/"([^"]{120,})"/g)) {
      const before = flat.slice(Math.max(0, m.index - 80), m.index);
      if (/\boz\b|verbatim/i.test(before))
        hits.push({ line: body.slice(0, offset).split("\n").length,
          kind: "verbatim-quote" });
    }
    offset += para.length + 2;
  }
  return hits;
}

const mdNames = (dir) => existsSync(dir)
  ? readdirSync(dir).filter((f) => f.endsWith(".md"))
      .map((f) => f.slice(0, -3)).sort()
  : [];

/** kb doctor: kinds kb-inline-provenance,
 * kb-missing-provenance-twin, kb-orphan-provenance-twin.
 * missing twin only flagged when the body carries provenance
 * or a pointer to a twin that does not exist — a clean body
 * with nothing to twin is not debt. index.md exempt. */
export function kbDoctor(opts = {}) {
  const dir = kbDir(opts);
  const bodies = mdNames(dir).filter((n) => n !== "index");
  const twins = mdNames(join(dir, "provenance"))
    .filter((n) => n !== "index");
  const flags = [];
  for (const name of bodies) {
    const text = readFileSync(join(dir, `${name}.md`), "utf8");
    const hits = detectInlineProvenance(text);
    for (const h of hits)
      flags.push({ kind: "kb-inline-provenance", name,
        detail: `${name}:${h.line} ${h.kind} — move to provenance/${name}.md` });
    const pointsAtTwin = new RegExp(
      `provenance/${name}(\\.provenance)?\\.md`).test(text);
    if (!twins.includes(name) && (hits.length || pointsAtTwin))
      flags.push({ kind: "kb-missing-provenance-twin", name,
        detail: `${name}: no provenance/${name}.md` });
  }
  for (const name of twins) if (!bodies.includes(name))
    flags.push({ kind: "kb-orphan-provenance-twin", name,
      detail: `provenance/${name}.md has no kb body` });
  const byKind = {};
  for (const f of flags) byKind[f.kind] = (byKind[f.kind] || 0) + 1;
  return { ok: flags.length === 0, kb_dir: dir,
    bodies: bodies.length, twins: twins.length,
    by_kind: byKind, flags };
}

/** aggregated flags for main casu doctor (spec pattern). */
export function kbDebt(opts = {}) {
  const r = kbDoctor(opts);
  const grouped = {};
  for (const f of r.flags) (grouped[f.kind] ||= []).push(f);
  const flags = Object.entries(grouped).map(([kind, fs]) => {
    const names = [...new Set(fs.map((f) => f.name).filter(Boolean))];
    const shown = names.slice(0, 8).join(", ")
      + (names.length > 8 ? `, +${names.length - 8} more` : "");
    return { kind, count: fs.length,
      detail: `${fs.length} kb debt (${kind})${shown ? `: ${shown}` : ""}` };
  });
  return { kb_dir: r.kb_dir, bodies: r.bodies, twins: r.twins,
    by_kind: r.by_kind, flags };
}
