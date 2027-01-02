// doctor service (spec doctor-service, oz 2026-12-30): background
// battery, each check its own independent promise, system store
// with last-good-at per check. terminal runs no tests: kickoff +
// subscribe. state-changing nags while a blocking check is
// pending/stale; force needs recorded approval; reads never wait.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { spawn } from "node:child_process";
import { report as progressReport, maybePush } from "./progress.js";

// machine producer (progress system): each check is a machine
// record, source direct — its state is queryable in the doctor
// store file infra/ec2 can read; declaration pushes central so
// infra knows the endpoint. failure named in store result path
// only via catch-skip: progress must never break the battery.
function emitProgress(name, phase, done, storePath) {
  try {
    const row = progressReport({ id: `doctor:${name}`, owner: "doctor",
      label: `doctor ${name}`, class: "machine", source: "direct",
      endpoint: storePath, phase, done, total: 1 });
    maybePush(row);
  } catch { /* battery first; doctor debt names store trouble */ }
}

export const STORE_PATH = () => process.env.CASU_DOCTOR_STORE ||
  join(homedir(), ".cache", "casu", "doctor-store.json");

/** check dispatch table: name -> {blocking, freshMs, run(ctx)}.
 * run injected by casu.js wiring (core/dns/auth); unknown fails loud. */
export const CHECKS = {
  core: { blocking: true, freshMs: 3600_000 },
  dns: { blocking: true, freshMs: 3600_000 },
  auth: { blocking: false, freshMs: 3600_000 },
  flows: { blocking: false, freshMs: 900_000 },
};

export function loadStore(path = STORE_PATH()) {
  if (!existsSync(path)) return { checks: {}, forces: [] };
  try {
    const s = JSON.parse(readFileSync(path, "utf8"));
    return { checks: s.checks || {}, forces: s.forces || [] };
  } catch { return { checks: {}, forces: [], corrupt: true }; }
}

export function saveStore(store, path = STORE_PATH()) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
  renameSync(tmp, path);
  return store;
}

const nowIso = (now) => new Date(now).toISOString();

/** start battery: every check promise starts immediately and
 * independently; store updated as each resolves, not at end.
 * returns {promises: {name: Promise}, done: Promise<store>}. */
export function runBattery(runners, { storePath = STORE_PATH(), now = Date.now } = {}) {
  const names = Object.keys(runners);
  for (const n of names)
    if (!CHECKS[n]) throw new Error(`doctor check unknown: ${n} (known: ${Object.keys(CHECKS).join(", ")})`);
  let store = loadStore(storePath);
  const wasRed = {};
  for (const n of names) {
    const c = store.checks[n];
    wasRed[n] = Boolean(c && (c.state === "error"
      || c.result?.red || c.result?.degraded));
  }
  for (const n of names) {
    store.checks[n] = { ...store.checks[n], state: "pending",
      started_at: nowIso(now()) };
  }
  saveStore(store, storePath);
  for (const n of names) emitProgress(n, "pending", 0, storePath);
  const promises = {};
  for (const n of names) {
    promises[n] = (async () => {
      try {
        const result = await runners[n]();
        store = loadStore(storePath);
        store.checks[n] = { state: "ok", started_at: store.checks[n]?.started_at,
          finished_at: nowIso(now()), last_good_at: nowIso(now()),
          last_error: null, result };
      } catch (e) {
        store = loadStore(storePath);
        const prev = store.checks[n] || {};
        store.checks[n] = { ...prev, state: "error",
          finished_at: nowIso(now()), last_error: String(e?.message || e) };
        // last_good_at + result preserved from prev
      }
      saveStore(store, storePath);
      emitProgress(n, store.checks[n].state, 1, storePath);
      // ntfy producer (oz 2027-01-01): transition into red
      // only, never repeat while staying red.
      const c = store.checks[n];
      const isRed = c.state === "error" || c.result?.red
        || c.result?.degraded;
      if (isRed && !wasRed[n])
        import("./notify.js").then(({ publishQuiet }) =>
          publishQuiet("doctor-red", `doctor ${n} red`))
          .catch(() => {});
      return store.checks[n];
    })();
  }
  return { promises, done: Promise.all(Object.values(promises)).then(() => loadStore(storePath)) };
}

export function checkStatus(store, name, now = Date.now()) {
  const meta = CHECKS[name];
  if (!meta) throw new Error(`doctor check unknown: ${name}`);
  const c = store.checks[name];
  if (!c) return { name, state: "never-run", blocking: meta.blocking,
    last_good_at: null, age_ms: null, stale: true };
  const age = c.last_good_at ? now - Date.parse(c.last_good_at) : null;
  return { name, state: c.state, blocking: meta.blocking,
    started_at: c.started_at || null, finished_at: c.finished_at || null,
    last_good_at: c.last_good_at || null, age_ms: age,
    stale: age == null || age > meta.freshMs,
    last_error: c.last_error || null, result: c.result || null };
}

export function statusReport({ storePath = STORE_PATH(), now = Date.now() } = {}) {
  const store = loadStore(storePath);
  const checks = Object.keys(CHECKS).map((n) => checkStatus(store, n, now));
  return { store: storePath, checks,
    pending: checks.filter((c) => c.state === "pending").map((c) => c.name),
    stale: checks.filter((c) => c.stale && c.state !== "pending").map((c) => c.name),
    forces: store.forces.length };
}

/** subscribe: resolve when check leaves pending in store. */
export async function waitCheck(name, { storePath = STORE_PATH(),
    timeoutMs = 120_000, pollMs = 250 } = {}) {
  if (!CHECKS[name]) throw new Error(`doctor check unknown: ${name}`);
  const start = Date.now();
  for (;;) {
    const st = checkStatus(loadStore(storePath), name);
    if (st.state !== "pending" && st.state !== "never-run") return st;
    if (Date.now() - start > timeoutMs)
      return { ...st, timed_out: true };
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

const STATE_CHANGING = new Set(["write", "git-push", "ssh", "deploy", "dns", "rm"]);

/** gate policy: reads never wait/nag. state-changing + blocking
 * check pending/stale/red = nag refuse 126; force+approved
 * recorded in store. */
export function gate({ cls = "read", force = false, approved = null,
    storePath = STORE_PATH(), now = Date.now() } = {}) {
  if (!STATE_CHANGING.has(cls))
    return { allow: true, cls, nag: null };
  const store = loadStore(storePath);
  const blocking = Object.keys(CHECKS).filter((n) => CHECKS[n].blocking)
    .map((n) => checkStatus(store, n, now));
  const pending = blocking.filter((c) => c.state === "pending" || c.state === "never-run");
  const stale = blocking.filter((c) => c.state !== "pending" && c.stale);
  const red = blocking.filter((c) => c.result?.degraded);
  const blockers = [...pending.map((c) => `${c.name}:pending`),
    ...stale.map((c) => `${c.name}:stale`),
    ...red.map((c) => `${c.name}:red`)];
  if (!blockers.length) return { allow: true, cls, nag: null, blockers };
  if (force && approved) {
    store.forces.push({ at: nowIso(now), cls, blockers, approved });
    saveStore(store, storePath);
    return { allow: true, cls, forced: true, blockers,
      nag: `doctor gate forced for ${cls} despite ${blockers.join(", ")}; approval recorded` };
  }
  return { allow: false, cls, exit: 126, blockers,
    nag: `doctor: blocking check(s) ${blockers.join(", ")} could prevent ${cls}; wait (casu doctor wait <check>) or force with oz approval: casu doctor gate --class ${cls} --force --approved "<oz words>"` };
}

/** kickoff: detached background battery process; terminal returns
 * immediately, runs no tests itself. */
export function kickoff({ storePath = STORE_PATH(), spawnImpl = spawn } = {}) {
  const before = statusReport({ storePath });
  if (before.pending.length)
    return { kicked: false, already_pending: before.pending, ...before };
  const child = spawnImpl(process.execPath,
    [join(import.meta.dirname, "doctor-service.js"), "run"],
    { detached: true, stdio: "ignore",
      env: { ...process.env, CASU_DOCTOR_STORE: storePath } });
  child.unref?.();
  return { kicked: true, pid: child.pid || null,
    pending: Object.keys(CHECKS), store: storePath };
}

/** one check in its own process: sync core cannot block dns/auth
 * promises. child prints result json; parent store-writes. */
export function subprocessRunner(name) {
  return () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath,
      [join(import.meta.dirname, "doctor-service.js"), "run-one", name],
      { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", (d) => out += d);
    child.stderr.on("data", (d) => err += d);
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(`doctor ${name} exit ${code}: ${err.slice(-400)}`));
      try { resolve(JSON.parse(out)); }
      catch { reject(new Error(`doctor ${name} bad json: ${out.slice(-200)}`)); }
    });
  });
}

/** default runners wired from casu core (dynamic import avoids cycle). */
export async function defaultRunners(names = Object.keys(CHECKS), { inProcess = false } = {}) {
  if (!inProcess) { const out = {}; for (const n of names) { if (!CHECKS[n]) throw new Error(`doctor check unknown: ${n}`); out[n] = subprocessRunner(n); } return out; }
  const casu = await import("./casu.js");
  const { dnsDebt } = await import("./dns.js");
  const { authProbe } = await import("./auth.js");
  const registry = casu.loadRegistry();
  const all = {
    core: async () => {
      const r = casu.doctor(registry, { audit: false });
      return { projects: r.projects, debt: r.debt,
        red: Object.keys(r.debt).some((k) => k === "dns-canonical-nxdomain") };
    },
    dns: async () => {
      const { dohObserve } = await import("./snapshots.js");
      const d = await dnsDebt({ projects: registry.projects,
        concurrency: 8, deadlineMs: 180_000,
        observe: (h) => dohObserve(h, fetch, { timeoutMs: 4000, attempts: 2 }) });
      return { checked: d.checked, unchecked: d.unchecked,
        canonical_nxdomain: d.canonical_nxdomain,
        wildcard_missing: d.wildcard_missing,
        degraded: d.checked === 0 && d.unchecked > 0,
        red: d.canonical_nxdomain.length > 0 };
    },
    flows: async () => {
      const { flowsDoctor } = await import("./flows.js");
      const r = await flowsDoctor();
      return { findings: r.findings, degraded: r.degraded,
        progress: r.progress, counts: r.counts, red: false };
    },
    auth: async () => {
      const r = casu.doctor(registry, { audit: false });
      const probe = await authProbe(r.auth.surfaces, {});
      return { flags: probe.flags.map((f) => f.kind), red: false };
    },
  };
  const out = {};
  for (const n of names) {
    if (!all[n]) throw new Error(`doctor check unknown: ${n}`);
    out[n] = all[n];
  }
  return out;
}

if (import.meta.main || process.argv[1]?.endsWith("doctor-service.js")) {
  const cmd = process.argv[2] || "run";
  if (cmd === "run-one") {
    const runners = await defaultRunners([process.argv[3]], { inProcess: true });
    console.log(JSON.stringify(await runners[process.argv[3]]()));
  } else if (cmd === "run") {
    const names = process.argv.slice(3).filter((a) => !a.startsWith("--"));
    const runners = await defaultRunners(names.length ? names : undefined);
    const { done } = runBattery(runners);
    const store = await done;
    console.log(JSON.stringify(statusReport(), null, 2));
    process.exit(Object.values(store.checks).some((c) => c.state === "error") ? 1 : 0);
  }
}
