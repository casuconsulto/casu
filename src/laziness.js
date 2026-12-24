/**
 * laziness debt: backend nothing-loaded-at-once is the
 * default pattern; a dedicated always-on process needs a
 * named reason. registry projects with a service and no
 * `lazy` declaration ({mode, idle_eviction, reason}) are
 * flagged aggregated/advisory. kb/laziness.md.
 */
export function lazinessDebt(registry) {
  const projects = registry?.projects || {};
  const entries = Array.isArray(projects)
    ? projects.map((p, i) => [p?.name || String(i), p])
    : Object.entries(projects);
  const undeclared = [];
  const unjustified = [];
  for (const [name, p] of entries) {
    if (!p || !p.service) continue;
    const lazy = p.lazy;
    if (!lazy || !lazy.mode) { undeclared.push(name); continue; }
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
  return { flags, undeclared, unjustified };
}
