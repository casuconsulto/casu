/**
 * casu auth debt (kb/auth): per-host rp every passkey surface,
 * never shared apex (oz dec 22, reaffirmed dec 24 after approve
 * login enrollment associated casuconsulto.click). sync layer
 * reads registry declarations; live probe (doctorWithDns path)
 * checks ceremony rpId == host + enrolled_by_rp summary shape.
 * probe is read-only: status GET + login-options POST only,
 * never register-options, never a passcode attempt, counts only.
 */

export function authSurfaces(registry) {
  const surfaces = [];
  for (const [name, p] of Object.entries(registry.projects || {})) {
    const declared = p.auth?.surfaces || [];
    for (const s of declared)
      surfaces.push({ project: name, declared: true, ...s });
    if (!declared.length && /PASSCODE_HASH|passkey/i.test(JSON.stringify(p)))
      surfaces.push({ project: name, declared: false,
        host: p.canonical_host || p.preview_host || null });
  }
  return surfaces;
}

export function authDebt(registry) {
  const surfaces = authSurfaces(registry);
  const flags = [];
  for (const s of surfaces) {
    if (!s.declared) flags.push({ kind: "auth-undeclared",
      detail: `${s.project}: passcode/passkey evidenced, no auth declaration in registry` });
    else if (!s.store) flags.push({ kind: "auth-store-undeclared",
      detail: `${s.project} ${s.host}: passkey surface, no credential store declared` });
  }
  for (const [name, p] of Object.entries(registry.projects || {}))
    if (JSON.stringify(p).includes("CASU_RP_ID"))
      flags.push({ kind: "auth-rp-pinned",
        detail: `${name}: CASU_RP_ID pinned in registry (tests/localhost only)` });
  return { surfaces, checked: 0, unchecked: surfaces.filter(s => s.declared).length,
    resolution: "not checked in sync doctor; casu doctor cli probes live rp",
    enrolled_by_rp: {}, flags };
}

/** pure evaluation of one surface's live status + login-options. */
export function evaluateAuthSurface(surface, statusBody, optionsBody) {
  const flags = [];
  const host = surface.host;
  const auth = statusBody?.auth || statusBody || {};
  const options = optionsBody?.options || optionsBody?.publicKey || {};
  if (options.rpId && options.rpId !== host)
    flags.push({ kind: "auth-rp-mismatch",
      detail: `${surface.project} ${host}: live rpId ${options.rpId} != host` });
  const enrolledByRp = auth.enrolled_by_rp || null;
  if (surface.status_url && !enrolledByRp)
    flags.push({ kind: "auth-store-shape",
      detail: `${surface.project} ${host}: status summary missing enrolled_by_rp` });
  if (enrolledByRp) {
    for (const [rp, n] of Object.entries(enrolledByRp))
      if (rp.includes("legacy") || rp === "casuconsulto.click")
        flags.push({ kind: "auth-legacy-apex-credentials",
          detail: `${surface.project} ${host}: ${n} legacy apex credential(s) in store` });
    if (!enrolledByRp[host])
      flags.push({ kind: "auth-unenrolled",
        detail: `${surface.project} ${host}: no credential enrolled for this rp (oz device act)` });
  }
  if (auth.configured === false)
    flags.push({ kind: "auth-unconfigured",
      detail: `${surface.project} ${host}: auth not configured` });
  return { project: surface.project, host, store: surface.store || null,
    enrolled_by_rp: enrolledByRp || {}, flags };
}

export async function authProbe(surfaces, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const declared = surfaces.filter(s => s.declared && s.host);
  const results = [];
  const flags = [];
  const enrolledByRp = {};
  const seenStores = new Set();
  let checked = 0, unchecked = 0;
  for (const s of declared) {
    try {
      let statusBody = null, optionsBody = null;
      if (s.status_url) {
        const r = await fetchImpl(s.status_url);
        statusBody = await r.json();
      }
      if (s.passkey_url) {
        const r = await fetchImpl(s.passkey_url, { method: "POST",
          headers: { "content-type": "application/json",
            origin: `https://${s.host}` },
          body: JSON.stringify(s.login_options_body || { action: "login-options" }) });
        optionsBody = await r.json();
      }
      const res = evaluateAuthSurface(s, statusBody, optionsBody);
      results.push(res); flags.push(...res.flags); checked++;
      const storeKey = s.store || s.host;
      if (!seenStores.has(storeKey)) {
        seenStores.add(storeKey);
        for (const [rp, n] of Object.entries(res.enrolled_by_rp))
          enrolledByRp[rp] = (enrolledByRp[rp] || 0) + n;
      }
    } catch {
      unchecked++;
      flags.push({ kind: "auth-unchecked",
        detail: `${s.project} ${s.host}: live probe unreachable` });
    }
  }
  return { checked, unchecked, enrolled_by_rp: enrolledByRp,
    surfaces: results, flags };
}
