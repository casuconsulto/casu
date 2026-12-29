/** playbook entry parser: ratified entries generate registry entries;
 * candidate (observed/inferred) entries never surface. */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export const PLAYBOOK_DIR = join(homedir(), "workspace", "playbook");
const FILE_TASK = {
  "design-patterns.md": "code", "code-tactics.md": "code",
  "anti-patterns.md": "code", "direction-semantics.md": "direction",
};
export const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-")
  .replace(/^-|-$/g, "").slice(0, 64).replace(/-$/, "");
const trunc = (s, max) => s.length <= max ? s
  : s.slice(0, max).replace(/\s+\S*$/, "").trim();

export function parsePlaybook({ playbookDir = PLAYBOOK_DIR } = {}) {
  const dir = join(playbookDir, "entries");
  const entries = [], candidates = [];
  if (!existsSync(dir)) return { ok: false, entries, candidates, dir };
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".md")).sort()) {
    const task = FILE_TASK[f];
    if (!task) continue;
    for (const block of readFileSync(join(dir, f), "utf8").split(/^### /m).slice(1)) {
      const heading = block.split("\n")[0].trim();
      const field = (n) => (block.match(new RegExp(`^- ${n}: (.+)$`, "m")) || [])[1]?.trim() || null;
      const status = field("status") || "";
      const rec = { id: slugify(heading), heading, file: f, task, status,
        rule: field("rule"), shadow: field("shadow"), exit: field("exit"),
        fit: (block.match(/fit:\s*(exact|partial|stretch|none)/) || [])[1] || null,
        divergence: field("divergence") };
      if (/^ratified/.test(status) && rec.rule) entries.push(rec);
      else candidates.push(rec);
    }
  }
  return { ok: true, entries, candidates, dir };
}

/** ratified playbook entry -> registry entry shape. */
export function toRegistryEntry(rec) {
  let minimal = rec.rule;
  if (minimal.length < 200 && rec.shadow) minimal += ` shadow: ${rec.shadow}.`;
  if (minimal.length < 200 && rec.exit) minimal += ` exit: ${rec.exit}.`;
  if (minimal.length < 200)
    minimal += " full form, shadow, tell, and exit live in the playbook entry; this generated form carries the rule only.";
  return { id: rec.id, strength: "rule", origin: "playbook",
    short: trunc(rec.rule, 240), minimal: trunc(minimal, 450),
    kb: "kb/convention-surfacing.md", anchor: "convention surfacing",
    provenance: "oz 2026-12-28",
    source: `playbook/entries/${rec.file} ### ${rec.heading}`,
    task: rec.task };
}
