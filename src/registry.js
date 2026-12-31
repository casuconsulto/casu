/**
 * registry v2 accessors (oz seq rulings 2026-12-31): components[]
 * per project, environments{dev,preview,prod} per component,
 * placement per environment. addressing project/component@environment.
 * new shape only — no v1 flat-manifest reader. vocabulary: project
 * pieces = components; the pool = shared services.
 */
export const ENVIRONMENTS = ["dev", "preview", "prod"];

export function assertRegistryV2(registry) {
  if (registry?._meta?.schema !== "casu.registry" || registry._meta.version !== 2)
    throw new Error("registry is not casu.registry v2 (components/environments); " +
      "convert with deploy-budget/tools/convert-registry-v2.mjs");
  return registry;
}

/** primary component: the one named after the project, else first. */
export function primaryComponent(name, project) {
  const comps = project?.components || [];
  return comps.find((c) => c.name === name) || comps[0] || null;
}

export const componentByName = (project, compName) =>
  (project?.components || []).find((c) => c.name === compName) || null;

/** environment object of a component (primary unless comp given). */
export function envOf(name, project, envName, comp = null) {
  const c = comp || primaryComponent(name, project);
  return c?.environments?.[envName] || null;
}
export const hostOf = (name, project, envName, comp = null) =>
  envOf(name, project, envName, comp)?.host || null;
export const serviceOf = (name, project, envName, comp = null) =>
  envOf(name, project, envName, comp)?.service || null;

/** every component-environment, addressed project/component@environment. */
export function componentEnvironments(registry) {
  const out = [];
  for (const [project, p] of Object.entries(registry?.projects || {}))
    for (const comp of p.components || [])
      for (const [environment, env] of Object.entries(comp.environments || {}))
        out.push({ id: `${project}/${comp.name}@${environment}`,
          project, component: comp.name, environment,
          projectEntry: p, comp, env });
  return out;
}

export const addressOf = (project, component, environment) =>
  `${project}/${component}@${environment}`;

/** resolve "project", "project/component", "project/component@env",
 * or a folded former entry name (blog-shell -> blog/shell) to
 * {project, component, environment, projectEntry, comp, env}. */
export function resolveAddress(registry, addr) {
  const projects = registry?.projects || {};
  const [path, environment = null] = String(addr || "").split("@");
  const [head, compName] = path.split("/");
  if (projects[head]) {
    const comp = compName ? componentByName(projects[head], compName)
      : primaryComponent(head, projects[head]);
    if (!comp) return null;
    return { project: head, component: comp.name, environment,
      projectEntry: projects[head], comp,
      env: environment ? comp.environments?.[environment] || null : null };
  }
  for (const [project, p] of Object.entries(projects))
    for (const comp of p.components || [])
      if (comp.former_entry === head || (comp.former_entries || []).includes(head))
        return { project, component: comp.name, environment,
          projectEntry: p, comp,
          env: environment ? comp.environments?.[environment] || null : null };
  return null;
}

/** driver channels a project can deploy through, derived from
 * environments present across components: preview/dev envs, and
 * service when a prod environment carries a service spec. */
export function channelsOf(project) {
  const out = new Set();
  for (const comp of project?.components || [])
    for (const [envName, env] of Object.entries(comp.environments || {})) {
      if (envName === "preview" || envName === "dev") out.add(envName);
      if (envName === "prod" && env.service) out.add("service");
    }
  return [...out];
}

/** all component-environments of one project. */
export function projectEnvironments(name, project) {
  const out = [];
  for (const comp of project?.components || [])
    for (const [environment, env] of Object.entries(comp.environments || {}))
      out.push({ id: addressOf(name, comp.name, environment),
        project: name, component: comp.name, environment, comp, env });
  return out;
}
/** service specs across components/environments. */
export const specsOf = (name, project) =>
  projectEnvironments(name, project)
    .filter(({ env }) => env.service)
    .map(({ environment, component, env }) =>
      ({ environment, component, spec: env.service }));
