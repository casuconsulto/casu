/**
 * laziness debt: backend nothing-loaded-at-once is the
 * default pattern; a dedicated always-on process needs a
 * named reason. registry projects with a service and no
 * `lazy` declaration ({mode, idle_eviction, reason}) are
 * flagged aggregated/advisory. kb/laziness.md.
 */
import { primaryComponent, specsOf } from "./registry.js";
export const LAZY_MODES = ["static", "lazy-module",
  "socket-activated", "always-on"];

export function lazinessDebt(registry) {
  const projects = registry?.projects || {};
  const entries = Array.isArray(projects)
    ? projects.map((p, i) => [p?.name || String(i), p])
    : Object.entries(projects);
  const undeclared = [];
  const unjustified = [];
  const invalid = [];
  for (const [name, p] of entries) {
    const comp = p && primaryComponent(name, p);
    if (!comp || !specsOf(name, p).length) continue;
    const lazy = comp.lazy;
    if (!lazy || !lazy.mode) { undeclared.push(name); continue; }
    if (!LAZY_MODES.includes(lazy.mode)) {
      invalid.push(name); continue;
    }
    if (lazy.mode === "always-on" && !lazy.reason)
      unjustified.push(name);
  }
  const flags = [];
  if (undeclared.length) flags.push({
    kind: "always-on-undeclared", count: undeclared.length,
    names: undeclared.sort(),
  });
  if (unjustified.length) flags.push({
    kind: "always-on-unjustified", count: unjustified.length,
    names: unjustified.sort(),
  });
  if (invalid.length) flags.push({
    kind: "always-on-invalid-mode", count: invalid.length,
    names: invalid.sort(),
  });
  return { flags, undeclared, unjustified, invalid };
}
