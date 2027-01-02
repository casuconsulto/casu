// casu server read-only slice + host audit, js core direct module
// (one-process bun estate slice 5: replaces server/app.py, the
// 671-line python shim; rollback is reverting that commit, which
// restores app.py + python units). ec2 under the existing api
// host (/casu, /casu-preview), cloudzy counterpart as its own
// preview property (base ""), same code, source label per host
// (CASU_HOST_LABEL). structure/status/process/store/log/unit
// inventory derived from hosted filesystem structure
// (CASU_SCAN_ROOTS colon-separated; ec2 /home/ubuntu, cloudzy
// /srv/*). GET/HEAD only. public summary only: no env values, no
// process args, no log content, no secret/private fields.
//
// native module handler (req, ctx) => Response; config arrives
// in ctx.vars, never process env (tenant rule). one instance per
// vars signature, so prod/preview caches and collector locks are
// partitioned by env (python shared one cache across envs in the
// lazy host — named deviation, partition is the point). payloads
// are compact json behind a byte-capped ttl cache; audit history
// is tail-read with a byte budget, never whole-file;
// storage-audit keeps a bounded top-N list. the audit scheduler
// lives in server-main.js (own unit / timer); a module instance
// serves cached reads + on-demand runs, never a second scheduler.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { report as reportError, authorizeIntake, ERRORS_INTAKE_RATE_PER_MIN } from './errors.js';
import { ingest as ingestLogs, query as queryLogs, problems as logProblems,
  kinds as logKinds, queryLogsComponent, getLogEventComponent,
  LOG_FILTER_KEYS,
  authorizeIngest as authorizeLogIngest, authorizeRead as authorizeLogRead,
  loadTokens as loadLogTokens, INGEST_RATE_PER_MIN as LOGS_RATE_PER_MIN,
  selfLog as casuSelfLog, propertyRows as logPropertyRows,
  rotate as rotateLogs } from './logs.js';

// polybius log viewer slice A routes (spec polybius-log-viewer):
// POST /logs/query.json {filter, scope, mode, fields_cap} and
// GET /logs/query.json?filter=<json>&scope=<json>&mode=stream (or
// simple params property=a,b&level=&kind=&since=&until=&
// fingerprint=&trace=&text=&skew=1&limit=&cursor=&field.<k>=v&
// scope_properties=a,b), POST|GET /logs/event.json {id, scope} /
// ?id=&scope_properties=. read-token bearer only; the token holder
// is a trusted mount server, which declares scope from its own
// auth — clients never hold the token and never set scope. an
// optional server ceiling (CASU_LOGS_SCOPE_PROPERTIES/_LEVELS/
// _KINDS, comma lists) intersects above mount scope, so no mount
// can widen past server config. response {ok:true, result:<state
// envelope>} incl. state unavailable (http 200, reason named);
// malformed filter/scope is 400 named; auth failure 401.
const logsCeiling = (vars) => {
  const dim = (v) => v === undefined ? null
    : String(v).split(',').map((s) => s.trim()).filter(Boolean);
  const ceiling = { properties: dim(vars.CASU_LOGS_SCOPE_PROPERTIES),
    levels: dim(vars.CASU_LOGS_SCOPE_LEVELS),
    kinds: dim(vars.CASU_LOGS_SCOPE_KINDS) };
  return Object.values(ceiling).some((v) => v !== null) ? ceiling : null;
};
const logsBad = (message, key = null) => {
  const e = new Error(message);
  e.code = 'bad_filter';
  if (key) e.key = key;
  return e;
};
function parseLogsQueryBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw logsBad('json object body required: {filter, scope, mode}');
  const keys = Object.keys(body);
  const wrapper = ['filter', 'scope', 'mode', 'fields_cap'];
  if (keys.some((k) => wrapper.includes(k))) {
    for (const k of keys)
      if (!wrapper.includes(k))
        throw logsBad(`unknown query key: ${k} (allowed: ${wrapper.join(', ')})`, k);
    return { filter: body.filter ?? {}, scope: body.scope ?? null,
      mode: body.mode ?? 'stream', fieldsCap: body.fields_cap ?? null };
  }
  // bare filter object
  return { filter: body, scope: null, mode: 'stream', fieldsCap: null };
}
function parseLogsScopeParams(params) {
  const scopeJson = params.get('scope');
  const dims = { properties: params.getAll('scope_properties'),
    levels: params.getAll('scope_levels'),
    kinds: params.getAll('scope_kinds') };
  const hasDims = Object.values(dims).some((v) => v.length);
  if (scopeJson && hasDims)
    throw logsBad('give scope as json or scope_* params, not both', 'scope');
  if (scopeJson) {
    try { return JSON.parse(scopeJson); }
    catch { throw logsBad('bad scope json', 'scope'); }
  }
  if (!hasDims && !params.get('scope_label')) return null;
  const scope = { label: params.get('scope_label') || null };
  for (const [dim, vals] of Object.entries(dims))
    if (vals.length)
      scope[dim] = vals.flatMap((v) => v.split(','))
        .map((s) => s.trim()).filter(Boolean);
  return scope;
}
function parseLogsQueryParams(params) {
  const allowed = new Set([...LOG_FILTER_KEYS, 'filter', 'mode', 'fields_cap',
    'scope', 'scope_properties', 'scope_levels', 'scope_kinds',
    'scope_label', 'fields']);
  for (const k of params.keys())
    if (!allowed.has(k) && !k.startsWith('field.'))
      throw logsBad(`unknown query param: ${k}`, k);
  const scope = parseLogsScopeParams(params);
  const mode = params.get('mode') || 'stream';
  const fieldsCap = params.get('fields_cap')
    ? Number(params.get('fields_cap')) : null;
  if (params.get('filter')) {
    const simple = LOG_FILTER_KEYS.filter((k) => params.has(k));
    if (simple.length || [...params.keys()].some((k) =>
      k.startsWith('field.') || k === 'fields'))
      throw logsBad('give filter as json or simple params, not both',
        'filter');
    let filter;
    try { filter = JSON.parse(params.get('filter')); }
    catch { throw logsBad('bad filter json', 'filter'); }
    return { filter, scope, mode, fieldsCap };
  }
  const filter = {};
  for (const dim of ['property', 'level', 'kind']) {
    const vals = params.getAll(dim)
      .flatMap((v) => v.split(',')).map((s) => s.trim()).filter(Boolean);
    if (vals.length) filter[dim] = vals;
  }
  for (const k of ['since', 'until', 'fingerprint', 'trace', 'text',
      'cursor'])
    if (params.get(k)) filter[k] = params.get(k);
  if (params.get('limit')) filter.limit = Number(params.get('limit'));
  if (params.get('skew'))
    filter.skew = ['1', 'true'].includes(params.get('skew'));
  const fields = {};
  if (params.get('fields')) {
    try { Object.assign(fields, JSON.parse(params.get('fields'))); }
    catch { throw logsBad('bad fields json', 'fields'); }
  }
  for (const k of params.keys())
    if (k.startsWith('field.')) fields[k.slice(6)] = params.get(k);
  if (Object.keys(fields).length) filter.fields = fields;
  return { filter, scope, mode, fieldsCap };
}
import { QUEUE_HANDLERS } from './queue.js';
import { report as reportProgress, list as listProgress,
  aggregate as aggregateProgress, loadTokens as loadProgressTokens,
  authorizeWriteAsync as authorizeProgressWrite,
  authorizeReadAsync as authorizeProgressRead,
  sweepStaleQueries, query as queryProgress,
  classifyRecord as classifyProgress, show as showProgress } from './progress.js';
import { createEgressHandler, createEgressTunnel } from './egress-proxy.js';
import { createMailHandler } from './mail.js';
import { createScriptableHandler } from './scriptable.js';
import { createComponentServiceHandler } from './component-service.js';
import { createTypedReadsHandler, isTypedReadRoute } from './typed-reads.js';
import { handleEmit, terminalSummaryEvent } from './log-emit.js';

const round = (x, n) => {
  const f = 10 ** n;
  return Math.round(x * f) / f;
};
const tsOf = (epochS) => new Date(epochS * 1000)
  .toISOString().replace(/\.\d{3}Z$/, 'Z');
const nowIso = () => tsOf(Date.now() / 1000);
const epochOf = (iso) => {
  const t = Date.parse(iso || '');
  return Number.isNaN(t) ? null : Math.floor(t / 1000);
};

export const COLLECTORS = {
  specs: { cost: 'cheap', cooldown_s: 3600, schedule_s: 86400, headline: 'mem_total_kb', description: 'cpu model/cores, mem/disk totals, kernel, os, boot' },
  memory: { cost: 'cheap', cooldown_s: 60, schedule_s: 900, headline: 'mem_available_ratio', description: 'mem total/available/used, swap' },
  cpu: { cost: 'cheap', cooldown_s: 60, schedule_s: 900, headline: 'usage_pct', description: 'cpu usage % from /proc/stat delta, iowait/steal' },
  load: { cost: 'cheap', cooldown_s: 60, schedule_s: 900, headline: 'load_per_core', description: 'loadavg 1/5/15, load/core, tasks' },
  uptime: { cost: 'cheap', cooldown_s: 60, schedule_s: 900, headline: 'uptime_s', description: 'uptime, boot time, unit running/failed counts' },
  storage: { cost: 'cheap', cooldown_s: 60, schedule_s: 900, headline: 'disk_free_ratio', description: 'disk total/used/free per filesystem' },
  'storage-audit': { cost: 'heavy', cooldown_s: 21600, schedule_s: 86400, headline: 'scanned_bytes', description: 'where usage sits: top dirs, largest files (daily cached; ad hoc gated in panel)' },
  historical: { cost: 'cheap', cooldown_s: 60, schedule_s: 900, headline: 'series_count', description: 'series/trends derived from stored results' },
};

export function createCasuServer(vars = {}, opts = {}) {
  const egressTunnel = createEgressTunnel(vars, opts);
  const base = () => vars.CASU_BASE ?? '/casu';
  const hostLabel = () => vars.CASU_HOST_LABEL || 'ec2';
  const tokenFile = () => vars.CASU_DEPLOY_TOKEN_FILE || '';
  const rootsCfg = () => {
    const raw = vars.CASU_SCAN_ROOTS || vars.CASU_SCAN_ROOT;
    return raw ? raw.split(':').filter(Boolean) : ['/home/ubuntu'];
  };
  const auditStore = () => vars.CASU_AUDIT_STORE
    || path.join(import.meta.dirname, '..', 'audit-history.jsonl');
  const registryDoctorFile = () => vars.CASU_REGISTRY_DOCTOR_FILE
    || path.join(import.meta.dirname, '..', 'registry-doctor.json');
  const REGISTRY_DOCTOR_STALE_S = 2 * 3600;
  const exec = opts.execFileSync || execFileSync;
  const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));

  // byte-capped ttl payload cache: serialized bytes are the
  // charge, lru eviction, entry bigger than half cap uncached.
  const cache = new Map();
  let cacheBytes = 0;
  const cacheMax = () => {
    const n = parseInt(vars.CASU_CACHE_MAX_BYTES || '1048576', 10);
    return Number.isNaN(n) ? 1048576 : Math.max(65536, n);
  };
  const dumps = (obj) => Buffer.from(JSON.stringify(obj) + '\n');
  async function cachedPayload(key, ttl, producer) {
    const nowS = Date.now() / 1000;
    const hit = cache.get(key);
    if (hit && hit.expires > nowS) {
      cache.delete(key); cache.set(key, hit);
      return [hit.obj, hit.data];
    }
    const obj = await producer();
    const data = dumps(obj);
    const cap = cacheMax();
    if (data.length <= Math.floor(cap / 2)) {
      const old = cache.get(key);
      if (old) { cacheBytes -= old.data.length; cache.delete(key); }
      while (cache.size && cacheBytes + data.length > cap) {
        const [victimKey, victim] = cache.entries().next().value;
        cache.delete(victimKey);
        cacheBytes -= victim.data.length;
      }
      cache.set(key, { expires: nowS + ttl, obj, data });
      cacheBytes += data.length;
    }
    return [obj, data];
  }
  function cacheDrop(prefix) {
    for (const key of [...cache.keys()])
      if (key.startsWith(prefix)) {
        cacheBytes -= cache.get(key).data.length;
        cache.delete(key);
      }
  }
  const cacheStats = () => ({ entries: cache.size, bytes: cacheBytes,
    max_bytes: cacheMax() });

  const intakeHits = new Map(); // surface -> [epoch ms], rate bound
  const intakeRateOk = (surface, cap = ERRORS_INTAKE_RATE_PER_MIN) => {
    const now = Date.now(), hits = (intakeHits.get(surface) || [])
      .filter((t) => now - t < 60000);
    if (hits.length >= cap) return false;
    hits.push(now); intakeHits.set(surface, hits); return true;
  };
  const safeStat = (p) => {
    try {
      const s = fs.statSync(p);
      return [s.size, tsOf(s.mtimeMs / 1000)];
    } catch { return [null, null]; }
  };
  const rootsOf = (roots) => roots == null ? rootsCfg()
    : Array.isArray(roots) ? roots : [roots];
  const listDir = (p) => {
    try { return fs.readdirSync(p, { withFileTypes: true }); }
    catch { return []; }
  };

  function structure(roots = null) {
    const rs = rootsOf(roots);
    const items = [];
    const rootRows = [];
    const multi = rs.length > 1;
    for (const root of rs) {
      let count = 0;
      if (fs.existsSync(root)) {
        const entries = listDir(root)
          .filter((e) => !e.name.startsWith('.') && e.isDirectory())
          .sort((a, b) => a.name.toLowerCase()
            .localeCompare(b.name.toLowerCase())
            || a.name.localeCompare(b.name));
        for (const e of entries) {
          const dir = path.join(root, e.name);
          const markers = ['app.py', 'package.json', 'index.md',
            'README.md', 'data', '.deploy-token', 'dist']
            .filter((m) => fs.existsSync(path.join(dir, m)));
          const units = listDir(dir).map((x) => x.name)
            .filter((n) => n.endsWith('.service')).sort().slice(0, 5);
          items.push({
            name: multi ? `${path.basename(root)}/${e.name}` : e.name,
            root, markers, units,
            has_data: fs.existsSync(path.join(dir, 'data'))
              && fs.statSync(path.join(dir, 'data')).isDirectory(),
          });
          count++;
        }
      }
      rootRows.push({ root, exists: fs.existsSync(root), count });
    }
    return { host_label: hostLabel(), root: rs[0], roots: rootRows,
      exists: rootRows.some((r) => r.exists), count: items.length,
      items, source: `${hostLabel()} filesystem-structure`,
      generated_at: nowIso() };
  }

  function processes() {
    const names = new Map(), rss = new Map();
    let total = 0;
    for (const e of listDir('/proc')) {
      if (!/^\d+$/.test(e.name)) continue;
      let name;
      try { name = fs.readFileSync(`/proc/${e.name}/comm`, 'utf8').trim(); }
      catch { continue; }
      if (!name) continue;
      names.set(name, (names.get(name) || 0) + 1);
      total++;
      try {
        for (const line of fs.readFileSync(
            `/proc/${e.name}/status`, 'utf8').split('\n')) {
          if (line.startsWith('VmRSS:')) {
            rss.set(name, (rss.get(name) || 0)
              + parseInt(line.split(/\s+/)[1], 10));
            break;
          }
        }
      } catch { /* process exited mid-read */ }
    }
    const top = (map, n) => Object.fromEntries(
      [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n));
    return { host_label: hostLabel(), total,
      by_name: top(names, 40), rss_kb_by_name: top(rss, 20),
      rss_kb_total: [...rss.values()].reduce((a, b) => a + b, 0),
      source: `${hostLabel()} /proc comm names + VmRSS only`,
      generated_at: nowIso() };
  }

  function units() {
    const names = (state) => {
      try {
        const out = exec('systemctl',
          ['list-units', '--type=service', `--state=${state}`,
            '--no-legend', '--plain'],
          { encoding: 'utf8', timeout: 10000 });
        return out.split('\n').map((l) => l.split(/\s+/)[0])
          .filter(Boolean).sort();
      } catch { return []; }
    };
    const running = names('running'), failed = names('failed');
    return { host_label: hostLabel(), running_count: running.length,
      running, failed,
      source: `${hostLabel()} systemctl unit names only`,
      generated_at: nowIso() };
  }

  const STORE_EXTS = new Set(['.db', '.sqlite', '.sqlite3', '.jsonl']);
  function stores(roots = null) {
    const out = [];
    for (const root of rootsOf(roots)) {
      if (!fs.existsSync(root)) continue;
      for (const proj of listDir(root)) {
        const projDir = path.join(root, proj.name);
        for (const e of listDir(projDir)) {
          const p = path.join(projDir, e.name);
          if (e.isFile() && STORE_EXTS.has(path.extname(e.name).toLowerCase())
              && !e.name.includes('.env')) {
            const [size, mtime] = safeStat(p);
            out.push({ project: proj.name, root, file: e.name,
              bytes: size, mtime });
          } else if (e.isDirectory()
              && ['data', 'etc', 'archive'].includes(e.name)) {
            for (const q of listDir(p)) {
              if (q.isFile()
                  && STORE_EXTS.has(path.extname(q.name).toLowerCase())) {
                const [size, mtime] = safeStat(path.join(p, q.name));
                out.push({ project: proj.name, root,
                  file: `${e.name}/${q.name}`, bytes: size, mtime });
              }
            }
          }
        }
      }
    }
    out.sort((a, b) => a.root.localeCompare(b.root)
      || a.project.localeCompare(b.project)
      || a.file.localeCompare(b.file));
    return { host_label: hostLabel(), count: out.length,
      bytes_total: out.reduce((s, i) => s + (i.bytes || 0), 0),
      items: out.slice(0, 200),
      source: `${hostLabel()} filesystem-structure`,
      generated_at: nowIso() };
  }

  function logs(roots = null) {
    const out = [];
    for (const root of rootsOf(roots)) {
      if (!fs.existsSync(root)) continue;
      for (const proj of listDir(root)) {
        const projDir = path.join(root, proj.name);
        for (const e of listDir(projDir)) {
          if (e.isFile() && e.name.endsWith('.log')) {
            const [size, mtime] = safeStat(path.join(projDir, e.name));
            out.push({ project: proj.name, root, file: e.name,
              bytes: size, mtime });
          }
        }
        for (const e of listDir(path.join(projDir, 'logs'))) {
          if (e.isFile() && e.name.endsWith('.log')) {
            const [size, mtime] = safeStat(
              path.join(projDir, 'logs', e.name));
            out.push({ project: proj.name, root, file: e.name,
              bytes: size, mtime });
          }
        }
      }
    }
    out.sort((a, b) => a.root.localeCompare(b.root)
      || a.project.localeCompare(b.project)
      || a.file.localeCompare(b.file));
    return { host_label: hostLabel(), count: out.length,
      bytes_total: out.reduce((s, i) => s + (i.bytes || 0), 0),
      items: out.slice(0, 200),
      source: `${hostLabel()} filesystem-structure`,
      generated_at: nowIso() };
  }

  function meminfo() {
    const out = {};
    try {
      for (const line of fs.readFileSync('/proc/meminfo', 'utf8').split('\n')) {
        if (!line.includes(':')) continue;
        const [k, v] = line.split(':', 2);
        const n = parseInt(v.trim().split(/\s+/)[0], 10);
        if (!Number.isNaN(n)) out[k.trim()] = n;
      }
    } catch { /* no /proc */ }
    return out;
  }
  function memKb() {
    const mem = {};
    try {
      for (const line of fs.readFileSync('/proc/meminfo', 'utf8')
          .split('\n').slice(0, 3)) {
        const i = line.indexOf(':');
        if (i > 0) mem[line.slice(0, i).trim()] = line.slice(i + 1).trim();
      }
    } catch { /* no /proc */ }
    return mem;
  }
  const diskUsage = (p) => {
    const s = fs.statfsSync(p);
    return { total: s.blocks * s.bsize,
      free: s.bavail * s.bsize,
      used: (s.blocks - s.bfree) * s.bsize };
  };

  async function status() {
    const root = rootsCfg()[0];
    const disk = diskUsage(fs.existsSync(root) ? root : '/');
    const mem = memKb();
    const kb = (k) => {
      const n = parseInt((mem[k] || '').split(/\s+/)[0], 10);
      return Number.isNaN(n) ? null : n;
    };
    const totalKb = kb('MemTotal'), availKb = kb('MemAvailable');
    const load = os.loadavg();
    const cores = os.cpus().length || 1;
    const st = (await cachedPayload('structure', 15, structure))[0];
    const pr = (await cachedPayload('processes', 15, processes))[0];
    const un = (await cachedPayload('units', 15, units))[0];
    return { ok: true, service: 'casu-server', mode: 'read-only',
      host_label: hostLabel(), base: base(),
      env: vars.CASU_ENV ?? null, cache: cacheStats(),
      generated_at: nowIso(), source: hostLabel(),
      host: { loadavg: load, cpu_count: cores,
        load_per_core: round(load[0] / cores, 3),
        disk_total: disk.total, disk_free: disk.free,
        disk_free_ratio: disk.total ? round(disk.free / disk.total, 4) : null,
        memory: mem, mem_total_kb: totalKb,
        mem_available_kb: availKb,
        mem_available_ratio: totalKb && availKb
          ? round(availKb / totalKb, 4) : null },
      structure_count: st.count ?? 0, processes_total: pr.total,
      rss_kb_total: pr.rss_kb_total,
      units_running: un.running_count, units_failed: un.failed,
      stores_count: (await cachedPayload('stores', 15, stores))[0].count,
      logs_count: (await cachedPayload('logs', 15, logs))[0].count,
      auth: 'login required for actions',
      endpoints: ['/health', '/status.json', '/structure.json',
        '/processes.json', '/stores.json', '/logs.json', '/units.json',
        '/manifest.json', '/audit.json', '/audit/run.json',
        '/audit/history.json', '/registry-doctor.json',
        '/logs/events.json', '/logs/problems.json', '/logs/kinds.json',
        '/logs/query.json', '/logs/event.json',
        '/egress/', '/egress/health', '/egress/fetch', '/mail/health', '/mail/status', '/mail/messages', '/mail/search', '/scriptable/health', '/scriptable/manifest.json', '/components/discover', '/components/negotiate', '/components/render', '/components/act', '/tx.json', '/tx/<id>.json', '/tx/<id>/history.json', '/specs.json', '/spec.json']
        .map((e) => base() + e) };
  }

  async function manifest() {
    const s = await status();
    return { name: 'casu-server', version: '0.2.0', mode: s.mode,
      host_label: hostLabel(), base: base(), endpoints: s.endpoints,
      auth: s.auth, generated_at: nowIso() };
  }

  // ---------------------------------------------------------- host audit
  const runningCollectors = new Set();
  let lastCpuStat = null;

  const bootEpoch = () => {
    try {
      for (const line of fs.readFileSync('/proc/stat', 'utf8').split('\n'))
        if (line.startsWith('btime ')) return parseInt(line.split(/\s+/)[1], 10);
    } catch { /* no /proc */ }
    return null;
  };

  function collectSpecs() {
    let model = null;
    try {
      for (const line of fs.readFileSync('/proc/cpuinfo', 'utf8').split('\n'))
        if (line.toLowerCase().startsWith('model name')) {
          model = line.split(':', 2)[1].trim(); break;
        }
    } catch { /* no /proc */ }
    let osName = null;
    try {
      for (const line of fs.readFileSync('/etc/os-release', 'utf8').split('\n'))
        if (line.startsWith('PRETTY_NAME='))
          osName = line.split('=', 2)[1].trim().replace(/^"|"$/g, '');
    } catch { /* no os-release */ }
    const mem = meminfo();
    const disk = diskUsage('/');
    const boot = bootEpoch();
    const values = { cpu_count: os.cpus().length || 1,
      mem_total_kb: mem.MemTotal ?? null,
      disk_total_bytes: disk.total };
    // python detail carried python version; js core reports
    // runtime instead (audit-viewers reads runtime || python).
    return [values, { cpu_model: model, kernel: os.release(),
      os: osName, runtime: `bun ${globalThis.Bun?.version || 'unknown'}`,
      arch: os.arch(), boot_time: boot ? tsOf(boot) : null,
      host_label: hostLabel() }];
  }

  function collectMemory() {
    const m = meminfo();
    const total = m.MemTotal ?? null, avail = m.MemAvailable ?? null;
    return [{ mem_total_kb: total, mem_available_kb: avail,
      mem_used_kb: total !== null && avail !== null ? total - avail : null,
      mem_available_ratio: total && avail !== null
        ? round(avail / total, 4) : null,
      swap_total_kb: m.SwapTotal ?? null,
      swap_free_kb: m.SwapFree ?? null },
      { buffers_kb: m.Buffers ?? null, cached_kb: m.Cached ?? null }];
  }

  function cpuStat() {
    try {
      for (const line of fs.readFileSync('/proc/stat', 'utf8').split('\n'))
        if (line.startsWith('cpu '))
          return line.split(/\s+/).slice(1).map(Number);
    } catch { /* no /proc */ }
    return null;
  }

  async function collectCpu() {
    let cur = cpuStat(), prev = lastCpuStat;
    const sum = (a) => (a || []).reduce((x, y) => x + y, 0);
    if (prev === null || cur === null || sum(cur) <= sum(prev)) {
      await sleep(250);
      prev = cur; cur = cpuStat();
    }
    lastCpuStat = cur;
    if (!cur || !prev || sum(cur) <= sum(prev))
      return [{ usage_pct: null, cpu_count: os.cpus().length || 1 },
        { note: 'cpu stat delta unavailable' }];
    const d = cur.map((c, i) => c - (prev[i] || 0));
    const total = sum(d) || 1;
    const idle = d[3] + (d[4] || 0);
    return [{ usage_pct: round(100 * (total - idle) / total, 2),
      iowait_pct: d.length > 4 ? round(100 * d[4] / total, 2) : null,
      steal_pct: d.length > 7 ? round(100 * d[7] / total, 2) : null,
      cpu_count: os.cpus().length || 1 },
      { sample: 'proc/stat delta' }];
  }

  function collectLoad() {
    const load = os.loadavg();
    const cores = os.cpus().length || 1;
    let running = null, totalTasks = null;
    try {
      const parts = fs.readFileSync('/proc/loadavg', 'utf8').split(/\s+/);
      [running, totalTasks] = parts[3].split('/').map(Number);
    } catch { /* no /proc */ }
    return [{ load1: round(load[0], 3), load5: round(load[1], 3),
      load15: round(load[2], 3),
      load_per_core: round(load[0] / cores, 3), cpu_count: cores,
      tasks_running: running, tasks_total: totalTasks }, {}];
  }

  function collectUptime() {
    let up = null;
    try {
      up = parseFloat(fs.readFileSync('/proc/uptime', 'utf8').split(/\s+/)[0]);
    } catch { /* no /proc */ }
    const un = units();
    const boot = bootEpoch();
    return [{ uptime_s: up !== null && !Number.isNaN(up)
        ? Math.floor(up) : null,
      units_running: un.running_count,
      units_failed: un.failed.length },
      { boot_time: boot ? tsOf(boot) : null, failed_units: un.failed }];
  }

  function collectStorage() {
    const seen = new Set(), rows = [];
    for (const p of ['/', ...rootsCfg()]) {
      let du, dev;
      try { du = diskUsage(p); dev = fs.statSync(p).dev; }
      catch { continue; }
      if (seen.has(dev)) continue;
      seen.add(dev);
      rows.push({ path: p, total_bytes: du.total, used_bytes: du.used,
        free_bytes: du.free,
        free_ratio: du.total ? round(du.free / du.total, 4) : null });
    }
    const root = rows[0] || {};
    return [{ disk_total_bytes: root.total_bytes ?? null,
      disk_free_bytes: root.free_bytes ?? null,
      disk_free_ratio: root.free_ratio ?? null },
      { filesystems: rows }];
  }

  function collectStorageAudit(roots = null, maxEntries = null,
      maxSeconds = null) {
    maxEntries = parseInt(maxEntries
      ?? vars.CASU_AUDIT_MAX_ENTRIES ?? '250000', 10);
    maxSeconds = parseFloat(maxSeconds
      ?? vars.CASU_AUDIT_MAX_SECONDS ?? '25');
    const deadline = Date.now() + maxSeconds * 1000;
    const perRoot = [], topDirs = new Map(), largest = [];
    let files = 0, dirs = 0, scanned = 0, entries = 0;
    let partial = false, reason = null;
    const budgetHit = () => entries >= maxEntries || Date.now() > deadline;
    for (const root of rootsOf(roots)) {
      let rootBytes = 0, rootFiles = 0;
      if (!fs.existsSync(root)) {
        perRoot.push({ root, exists: false, bytes: 0, files: 0 });
        continue;
      }
      const stack = [root];
      while (stack.length && !partial) {
        const dirpath = stack.pop();
        dirs++; entries++;
        const rel = path.relative(root, dirpath);
        const top = rel ? rel.split(path.sep)[0] : '.';
        const subdirs = [];
        for (const e of listDir(dirpath)) {
          const p = path.join(dirpath, e.name);
          if (e.isDirectory()) { subdirs.push(p); continue; }
          if (!e.isFile() && !e.isSymbolicLink()) continue;
          entries++; files++; rootFiles++;
          let size;
          try { size = fs.lstatSync(p).size; } catch { continue; }
          scanned += size; rootBytes += size;
          const key = `${root}/${top}`;
          if (topDirs.has(key) || topDirs.size < 4096)
            topDirs.set(key, (topDirs.get(key) || 0) + size);
          if (largest.length < 15 || size > largest.at(-1).size) {
            largest.push({ size, file: path.relative(root, p), root });
            largest.sort((a, b) => b.size - a.size);
            if (largest.length > 15) largest.length = 15;
          }
          if (budgetHit()) {
            partial = true;
            reason = entries >= maxEntries ? 'entry budget' : 'time budget';
            break;
          }
        }
        if (!partial && budgetHit()) {
          partial = true;
          reason = entries >= maxEntries ? 'entry budget' : 'time budget';
        }
        for (let i = subdirs.length - 1; i >= 0; i--) stack.push(subdirs[i]);
      }
      perRoot.push({ root, exists: true, bytes: rootBytes,
        files: rootFiles });
      if (partial) break;
    }
    const values = { scanned_bytes: scanned, files, dirs, entries,
      partial: partial ? 1 : 0 };
    const detail = { per_root: perRoot, partial,
      partial_reason: reason,
      budget: { max_entries: maxEntries, max_seconds: maxSeconds },
      top_dirs: [...topDirs.entries()]
        .sort((a, b) => b[1] - a[1]).slice(0, 25)
        .map(([p, b]) => ({ path: p, bytes: b })),
      largest_files: largest.map((e) => (
        { root: e.root, file: e.file, bytes: e.size })) };
    return [values, detail];
  }

  const series = (records, collector, key) => records
    .filter((r) => r.collector === collector && r.ok
      && r.values?.[key] !== null && r.values?.[key] !== undefined)
    .map((r) => [r.ts, r.values[key]]);

  function collectHistorical() {
    const records = readAuditHistory(null, 5000);
    const detail = {};
    let count = 0;
    for (const [collector, key] of [['load', 'load_per_core'],
        ['memory', 'mem_available_ratio'], ['storage', 'disk_free_ratio'],
        ['cpu', 'usage_pct'], ['storage-audit', 'scanned_bytes']]) {
      const pts = series(records, collector, key);
      count += pts.length;
      if (!pts.length) { detail[collector] = { key, points: 0 }; continue; }
      const [lastTs, last] = pts.at(-1);
      const target = (epochOf(lastTs) || 0) - 86400;
      const day = pts.length > 1
        ? pts.reduce((best, p) => Math.abs((epochOf(p[0]) || 0) - target)
            < Math.abs((epochOf(best[0]) || 0) - target) ? p : best)
        : null;
      detail[collector] = { key, points: pts.length, last,
        last_ts: lastTs,
        previous: pts.length > 1 ? pts.at(-2)[1] : null,
        delta_previous: pts.length > 1
          ? round(last - pts.at(-2)[1], 4) : null,
        delta_24h: day && Math.abs((epochOf(day[0]) || 0) - target) < 43200
          ? round(last - day[1], 4) : null,
        spark: pts.slice(-24).map((p) => p[1]) };
    }
    return [{ series_count: count }, { series: detail }];
  }

  const COLLECTOR_FNS = { specs: collectSpecs, memory: collectMemory,
    cpu: collectCpu, load: collectLoad, uptime: collectUptime,
    storage: collectStorage, 'storage-audit': collectStorageAudit,
    historical: collectHistorical };

  // tail-read with a byte budget; never whole-file.
  function readAuditHistory(collector = null, limit = 500) {
    const p = auditStore();
    let size;
    try { size = fs.statSync(p).size; } catch { return []; }
    let budget = parseInt(vars.CASU_AUDIT_TAIL_BYTES || '0', 10);
    if (Number.isNaN(budget) || budget <= 0)
      budget = Math.min(4 * 1024 * 1024,
        Math.max(256 * 1024, limit * 8192));
    const start = Math.max(0, size - budget);
    let raw;
    try {
      const fd = fs.openSync(p, 'r');
      const buf = Buffer.alloc(Math.min(budget, size - start));
      fs.readSync(fd, buf, 0, buf.length, start);
      fs.closeSync(fd);
      raw = buf.toString('utf8');
    } catch { return []; }
    let lines = raw.split('\n');
    if (start > 0 && lines.length) lines = lines.slice(1);
    const out = [];
    for (const line of lines) {
      let r;
      try { r = JSON.parse(line); } catch { continue; }
      if (collector && r.collector !== collector) continue;
      out.push(r);
      if (out.length > limit) out.shift();
    }
    return out;
  }

  function appendAuditRecord(record) {
    const p = auditStore();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.appendFileSync(p, JSON.stringify(record) + '\n');
    try {
      if (fs.statSync(p).size > 8 * 1024 * 1024) {
        const cutoff = Date.now() / 1000 - 90 * 86400;
        const tmp = p.replace(/(\.[^.]*)$/, '.tmp');
        const kept = [];
        for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
          if (!line) continue;
          let ts;
          try { ts = JSON.parse(line).ts || ''; } catch { continue; }
          if ((epochOf(ts) || 0) >= cutoff) kept.push(line);
        }
        fs.writeFileSync(tmp, kept.join('\n') + (kept.length ? '\n' : ''));
        fs.renameSync(tmp, p);
      }
    } catch { /* retention is best-effort */ }
    cacheDrop('audit');
  }

  const latestByCollector = () => {
    const latest = {};
    for (const r of readAuditHistory(null, 5000))
      latest[r.collector] = r;
    return latest;
  };

  async function runCollectors(ids, trigger = 'ad-hoc', force = false) {
    if (ids === 'full' || (Array.isArray(ids) && ids.length === 1
        && ids[0] === 'full')) ids = Object.keys(COLLECTORS);
    const unknown = ids.filter((i) => !(i in COLLECTORS));
    if (unknown.length)
      return { ok: false, error: `unknown collectors ${JSON.stringify(unknown)}`,
        collectors: Object.keys(COLLECTORS) };
    const latest = latestByCollector();
    const results = {};
    for (const cid of ids) {
      const meta = COLLECTORS[cid], prev = latest[cid];
      const age = prev
        ? Date.now() / 1000 - (epochOf(prev.ts) || 0) : null;
      if (prev && !force && age !== null && age < meta.cooldown_s) {
        results[cid] = { ...prev, cached: true,
          age_seconds: Math.floor(age), cooldown_s: meta.cooldown_s };
        continue;
      }
      if (runningCollectors.has(cid)) {
        results[cid] = { ...(prev || { collector: cid, ok: false }),
          cached: true, running: true,
          age_seconds: age !== null ? Math.floor(age) : null };
        continue;
      }
      runningCollectors.add(cid);
      const started = Date.now();
      let record;
      try {
        const [values, detail] = await COLLECTOR_FNS[cid]();
        record = { ts: nowIso(), host_label: hostLabel(),
          collector: cid, trigger, ok: true,
          duration_ms: Date.now() - started, values, detail };
      } catch (e) {
        record = { ts: nowIso(), host_label: hostLabel(),
          collector: cid, trigger, ok: false, error: e.name,
          duration_ms: Date.now() - started, values: {}, detail: {} };
      } finally {
        runningCollectors.delete(cid);
      }
      appendAuditRecord(record);
      results[cid] = { ...record, cached: false, age_seconds: 0 };
    }
    return { ok: Object.values(results).every((r) => r.ok),
      host_label: hostLabel(), generated_at: nowIso(), trigger, results,
      advice: 'partial audits preferred ad hoc; full battery + storage-audit are heavy, daily-cached, incident/migration use' };
  }

  function auditPayload() {
    const records = readAuditHistory(null, 5000);
    const latest = {};
    for (const r of records) latest[r.collector] = r;
    const collectors = {};
    for (const [cid, meta] of Object.entries(COLLECTORS)) {
      const r = latest[cid];
      const key = meta.headline;
      const pts = series(records, cid, key);
      collectors[cid] = { collector: cid, ...meta,
        last_run: r ? r.ts : null,
        age_seconds: r
          ? Math.floor(Date.now() / 1000 - (epochOf(r.ts) || 0)) : null,
        trigger: r?.trigger ?? null, ok: r?.ok ?? null,
        duration_ms: r?.duration_ms ?? null,
        values: r?.values || {}, detail: r?.detail || {},
        trend: { key, points: pts.length,
          last: pts.length ? pts.at(-1)[1] : null,
          previous: pts.length > 1 ? pts.at(-2)[1] : null,
          delta_previous: pts.length > 1
            ? round(pts.at(-1)[1] - pts.at(-2)[1], 4) : null,
          spark: pts.slice(-24).map((p) => p[1]) } };
    }
    return { ok: true, host_label: hostLabel(), generated_at: nowIso(),
      source: `${hostLabel()} host audit collectors, cached latest (run via /audit/run.json?collectors=...)`,
      advice: 'partial audits preferred ad hoc; full battery advised against, storage-audit daily cached',
      collectors };
  }

  function auditHistoryPayload(collector = null, limit = 96) {
    const records = readAuditHistory(collector,
      Math.max(1, Math.min(limit, 1000)));
    return { ok: true, host_label: hostLabel(), collector,
      count: records.length, records };
  }

  function registryDoctor() {
    const p = registryDoctorFile();
    if (!fs.existsSync(p) || !fs.statSync(p).isFile())
      return { ok: false, live: false, stale: true,
        host_label: hostLabel(),
        error: 'registry-doctor not published yet', generated_at: null,
        age_seconds: null, source: 'vm casu publish-doctor (hourly)' };
    let cap = parseInt(vars.CASU_REGISTRY_DOCTOR_MAX_BYTES
      || '2097152', 10);
    if (Number.isNaN(cap)) cap = 2097152;
    cap = Math.max(65536, cap);
    let data;
    try {
      if (fs.statSync(p).size > cap)
        return { ok: false, live: false, stale: true,
          host_label: hostLabel(),
          error: `registry-doctor payload over ${cap} byte cap`,
          generated_at: null, age_seconds: null };
      data = JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch (e) {
      return { ok: false, live: false, stale: true,
        host_label: hostLabel(), error: e.name,
        generated_at: null, age_seconds: null };
    }
    const age = Math.floor(Date.now() / 1000
      - (epochOf(data.generated_at || '') || 0));
    return { ...data, ok: true,
      live: age <= REGISTRY_DOCTOR_STALE_S,
      stale: age > REGISTRY_DOCTOR_STALE_S, age_seconds: age,
      stale_after_seconds: REGISTRY_DOCTOR_STALE_S,
      served_by: hostLabel(), fetched_at: nowIso() };
  }

  async function runDueOnce() {
    const latest = latestByCollector();
    const due = [];
    for (const [cid, meta] of Object.entries(COLLECTORS)) {
      const prev = latest[cid];
      const age = prev
        ? Date.now() / 1000 - (epochOf(prev.ts) || 0) : null;
      if (age === null || age >= meta.schedule_s) due.push(cid);
    }
    due.sort((a, b) => (COLLECTORS[a].cost === 'heavy')
      - (COLLECTORS[b].cost === 'heavy'));
    if (due.length) await runCollectors(due, 'scheduled', true);
    return due;
  }

  const ROUTES = {
    '/status.json': [15, status], '/structure.json': [15, structure],
    '/processes.json': [15, processes], '/stores.json': [15, stores],
    '/logs.json': [15, logs], '/units.json': [15, units],
    '/manifest.json': [60, manifest], '': [60, manifest],
    '/': [60, manifest], '/audit.json': [30, auditPayload],
    '/registry-doctor.json': [30, registryDoctor],
  };

  async function handle(req, ctx = {}) {
    void ctx;
    const url = new URL(req.url);
    const pathname = url.pathname;
    const b = base();
    const send = (code, body, ctype = 'application/json') => {
      const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
      return new Response(req.method === 'HEAD' ? null : buf, {
        status: code,
        headers: { 'content-type': ctype,
          'content-length': String(buf.length),
          'cache-control': 'no-store',
          'access-control-allow-origin': '*' } });
    };
    const b0 = base();
    const rel0 = pathname.startsWith(b0 + '/') ? pathname.slice(b0.length) : pathname;
    if (rel0 === '/mail' || rel0.startsWith('/mail/')) {
      if (!handle.mail) handle.mail = createMailHandler(vars, opts);
      return handle.mail(req, rel0, url, ctx);
    }
    if (isTypedReadRoute(rel0)) {
      // typed reads: tx + modular specs records, pairing
      // device gate (scriptable:read) inside the handler,
      // same gate facts as scriptable facts.
      if (!handle.typedReads) handle.typedReads = createTypedReadsHandler(vars, opts);
      return handle.typedReads(req, rel0, url, ctx);
    }
    if (rel0 === '/components' || rel0.startsWith('/components/')) {
      // component registry central service (oz 2027-01-01):
      // discover/negotiate/render/act, bearer-gated inside.
      if (!handle.components) handle.components = createComponentServiceHandler(vars, opts);
      return handle.components(req, rel0, url, ctx);
    }
    if (rel0 === '/scriptable' || rel0.startsWith('/scriptable/')) {
      // scriptable widget adapter: manifest + versioned scripts,
      // signed-token gated inside the handler.
      if (!handle.scriptable) handle.scriptable = createScriptableHandler(vars, opts);
      return handle.scriptable(req, rel0, url, ctx);
    }
    if (rel0 === '/egress' || rel0.startsWith('/egress/')) {
      // egress proxy (spec egress-proxy): deny-default fetch +
      // oz tap web interface; own auth inside the handler.
      if (!handle.egress) handle.egress = createEgressHandler(vars,
        { ...opts, tunnel: egressTunnel });
      return handle.egress(req, rel0, url, ctx);
    }
    if (req.method === 'POST' && (rel0 === '/errors/report' || rel0 === '/logs/ingest' || rel0 === '/logs/rotate' || rel0 === '/logs/query.json' || rel0 === '/logs/event.json' || rel0 === '/logs/emit' || rel0 === '/progress/report' || rel0.startsWith('/queue/'))) {
      let body = {};
      try { body = await req.json(); } catch {
        if (rel0 === '/logs/ingest')
          casuSelfLog({ kind: 'casu.ingest_rejected',
            store: vars.CASU_LOGS_STORE || undefined,
            msg: 'ingest rejected: bad json body',
            fields: { reason: 'bad_json', status: 400 } });
        return send(400, dumps({ ok: false, error: 'json body required' }));
      }
      if (rel0 === '/logs/query.json' || rel0 === '/logs/event.json') {
        const store = vars.CASU_LOGS_STORE || undefined;
        const { readToken } = loadLogTokens(vars, store);
        const auth = authorizeLogRead(req.headers.get('authorization'), readToken);
        if (!auth.ok) return send(401, dumps({ ok: false, error: auth.reason }));
        try {
          const ceiling = logsCeiling(vars);
          if (rel0 === '/logs/event.json') {
            for (const k of Object.keys(body || {}))
              if (!['id', 'scope'].includes(k))
                throw logsBad(`unknown event key: ${k} (allowed: id, scope)`, k);
            return send(200, dumps({ ok: true, result:
              getLogEventComponent({ id: body.id, scope: body.scope ?? null,
                ceiling, store, source: 'central' }) }));
          }
          const q = parseLogsQueryBody(body);
          return send(200, dumps({ ok: true, result:
            queryLogsComponent({ ...q, ceiling, store,
              source: 'central' }) }));
        } catch (e) {
          return send(400, dumps({ ok: false, error: e.message,
            code: e.code || 'bad_filter', ...(e.key ? { key: e.key } : {}) }));
        }
      }
      if (rel0 === '/logs/emit') {
        // agent/shell emit (spec polybius-log-viewer slice C):
        // identity stamped from unified-auth logs:emit
        // principal inside handleEmit, never from the body.
        const out = await handleEmit({
          authHeader: req.headers.get('authorization'), body, vars,
          store: vars.CASU_LOGS_STORE || undefined });
        return send(out.status, dumps(out.body));
      }
      if (rel0 === '/logs/ingest') {
        // central structured logging (spec central-logging):
        // per-property bearer, body property must match token's.
        // every rejection self-logs casu.ingest_rejected (warning,
        // throttled in selfLog, claimed property capped, no msg
        // content or credential material ever carried).
        const store = vars.CASU_LOGS_STORE || undefined;
        const { tokens } = loadLogTokens(vars, store);
        const events = Array.isArray(body) ? body
          : Array.isArray(body.events) ? body.events : [body];
        const property = events[0]?.property;
        const rejected = (status, reason, error, detail = null) => {
          casuSelfLog({ kind: 'casu.ingest_rejected', store,
            msg: `ingest rejected: ${reason}`,
            fields: { reason, status, events: events.length,
              claimed_property: String(property || '').slice(0, 64) || null,
              ...(detail ? { detail: String(detail).slice(0, 200) } : {}) } });
          return send(status, dumps({ ok: false, error }));
        };
        if (!property || events.some((e) => e?.property !== property))
          return rejected(400, 'property_mismatch',
            'one property per ingest, named on every event');
        const auth = authorizeLogIngest(property, req.headers.get('authorization'), tokens);
        if (!auth.ok) return rejected(401, 'auth', auth.reason, auth.reason);
        if (!intakeRateOk(`logs:${property}`, LOGS_RATE_PER_MIN))
          return rejected(429, 'rate_bound', 'ingest rate bound');
        try {
          const out = ingestLogs(body, { store });
          return send(200, dumps({ ok: true, ...out }));
        } catch (e) {
          return rejected(400, 'validation', e.message, e.message);
        }
      }
      if (rel0 === '/logs/rotate') {
        // retention rotation on the central store, casu producer
        // bearer only (read token stays read-only). dry-run
        // default; applied rotation self-logs casu.rotate inside
        // rotate(). cli: casu logs rotate [--apply].
        const store = vars.CASU_LOGS_STORE || undefined;
        const { tokens } = loadLogTokens(vars, store);
        const auth = authorizeLogIngest('casu',
          req.headers.get('authorization'), tokens);
        if (!auth.ok) return send(401, dumps({ ok: false, error: auth.reason }));
        try {
          return send(200, dumps({ ok: true, result:
            rotateLogs({ store, apply: body.apply === true }) }));
        } catch (e) { return send(400, dumps({ ok: false, error: e.message })); }
      }
      if (rel0 === '/progress/report') {
        // central progress apparatus (spec infra-progress-viewer):
        // bearer per owner (or *), fail closed unconfigured.
        // direct-source declarations land here too; infra reads
        // the endpoint itself for realtime machine state.
        const store = vars.CASU_PROGRESS_STORE || undefined;
        const { tokens } = loadProgressTokens(vars, store);
        const auth = await authorizeProgressWrite(body.owner,
          req.headers.get('authorization'), tokens,
          { authUrl: vars.CASU_AUTH_URL });
        if (!auth.ok) return send(401, dumps({ ok: false, error: auth.reason }));
        if (!intakeRateOk(`progress:${body.owner}`))
          return send(429, dumps({ ok: false, error: 'intake rate bound' }));
        if (classifyProgress(body) === 'test')
          return send(400, dumps({ ok: false,
            error: 'test-classified progress record refused for prod store' }));
        try {
          const { age_seconds, heartbeat_age_seconds, stale, percent,
            central, last_query_at, last_query_outcome, query_attempts,
            last_advance_at, last_state_at, test, history_count,
            started, updated, heartbeat_at,
            auth_via: _spoofVia, auth_principal: _spoofPrincipal,
            ...input } = body;
          input.auth_via = auth.via;
          input.auth_principal = auth.principal;
          let prevTerminal = null;
          try { prevTerminal = showProgress(input.id, { store })?.terminal; }
          catch { prevTerminal = null; }
          const rec = reportProgress(input, { store });
          // terminal summary line (fork 5): exactly one
          // progress.terminal warning line on transition,
          // never on idempotent re-report, never fails report.
          let logTerminal = null;
          if (rec.terminal && !prevTerminal) {
            try {
              logTerminal = ingestLogs(terminalSummaryEvent(rec),
                { store: vars.CASU_LOGS_STORE || undefined });
            } catch (e) { logTerminal = { error: e.message }; }
          }
          return send(200, dumps({ ok: true, record: rec,
            ...(logTerminal ? { log_terminal: logTerminal } : {}) }));
        } catch (e) { return send(400, dumps({ ok: false, error: e.message })); }
      }
      if (rel0 === '/errors/report') {
        let tokens = {};
        try { tokens = JSON.parse(vars.CASU_ERRORS_TOKENS || '{}'); } catch { /* closed below */ }
        if (vars.CASU_ERRORS_TOKEN) tokens['*'] = vars.CASU_ERRORS_TOKEN;
        const auth = authorizeIntake(body.surface, req.headers.get('authorization'), tokens);
        if (!auth.ok) return send(401, dumps({ ok: false, error: auth.reason }));
        if (!intakeRateOk(body.surface)) return send(429, dumps({ ok: false, error: 'intake rate bound' }));
        try {
          const rec = reportError({ surface: body.surface, kind: body.kind,
            message: body.message, severity: body.severity || 'error',
            store: vars.CASU_ERRORS_STORE || undefined });
          return send(200, dumps({ ok: true, fingerprint: rec.fingerprint, count: rec.count }));
        } catch (e) { return send(400, dumps({ ok: false, error: e.message })); }
      }
      // queue api: bearer CASU_QUEUE_TOKEN, closed when unset
      if (!vars.CASU_QUEUE_TOKEN ||
          req.headers.get('authorization') !== `Bearer ${vars.CASU_QUEUE_TOKEN}`)
        return send(401, dumps({ ok: false, error: 'queue api bearer required' }));
      const op = { '/queue/add': 'queue.add', '/queue/event': 'queue.event',
        '/queue/state': 'queue.state' }[rel0];
      if (!op) return send(404, dumps({ ok: false, error: 'unknown queue route' }));
      try { return send(200, dumps({ ok: true, result: QUEUE_HANDLERS[op]({ ...body, store: vars.CASU_QUEUE_STORE || undefined }) })); }
      catch (e) { return send(400, dumps({ ok: false, error: e.message })); }
    }
    if (!['GET', 'HEAD'].includes(req.method))
      return send(405, dumps({ error: 'read-only, GET/HEAD only' }));
    const token = tokenFile();
    if (pathname === b + '/.deploy-token' && token && fs.existsSync(token))
      return send(200, fs.readFileSync(token), 'text/plain');
    if (b && !(pathname === b || pathname.startsWith(b + '/')))
      return send(404, dumps({ error: 'not found' }));
    const rel = pathname.slice(b.length);
    if (rel === '/health')
      return send(200, dumps({ ok: true, service: 'casu-server',
        host_label: hostLabel(), mode: 'read-only',
        env: vars.CASU_ENV ?? null, generated_at: nowIso() }));
    if (rel === '/progress.json') {
      // central progress read: authed only, never public.
      const store = vars.CASU_PROGRESS_STORE || undefined;
      const { readToken } = loadProgressTokens(vars, store);
      const auth = await authorizeProgressRead(
        req.headers.get('authorization'), readToken,
        { authUrl: vars.CASU_AUTH_URL });
      if (!auth.ok) return send(401, dumps({ ok: false, error: auth.reason }));
      // stale-triggered pull, fire-and-forget: aggregate
      // render never blocks on a query attempt.
      sweepStaleQueries({ store }).catch(() => {});
      try {
        const q = queryProgress({ store,
          view: url.searchParams.get('view') || 'all',
          search: url.searchParams.get('q') || null,
          limit: Number(url.searchParams.get('limit')) || 200,
          offset: Number(url.searchParams.get('offset')) || 0,
          class: url.searchParams.get('class') || null,
          active: url.searchParams.get('active') === '1',
          stale: url.searchParams.get('stale') === '1',
          includeHistory: url.searchParams.get('history') === '1',
          includeTest: url.searchParams.get('include_test') === '1' });
        return send(200, dumps({ ok: true, generated_at: nowIso(),
          host_label: hostLabel(), records: q.rows, view: q.view,
          search: q.search, total: q.total, counts: q.counts,
          limit: q.limit, offset: q.offset,
          aggregate: aggregateProgress(q.rows) }));
      } catch (e) { return send(400, dumps({ ok: false, error: e.message })); }
    }
    if (rel === '/logs/events.json' || rel === '/logs/problems.json' ||
        rel === '/logs/kinds.json' || rel === '/logs/properties.json' ||
        rel === '/logs/query.json' ||
        rel === '/logs/event.json') {
      const store = vars.CASU_LOGS_STORE || undefined;
      const { readToken } = loadLogTokens(vars, store);
      const auth = authorizeLogRead(req.headers.get('authorization'), readToken);
      if (!auth.ok) {
        // consult failure self-logs direct to store — never via
        // a consult, so no recursion (casu.consult_unavailable).
        casuSelfLog({ kind: 'casu.consult_unavailable', store,
          msg: `log consult unavailable: read auth failed on ${rel}`,
          fields: { reason: 'read_auth', route: rel, status: 401,
            detail: auth.reason } });
        return send(401, dumps({ ok: false, error: auth.reason }));
      }
      try {
        if (rel === '/logs/query.json') {
          const q = parseLogsQueryParams(url.searchParams);
          return send(200, dumps({ ok: true, result:
            queryLogsComponent({ ...q, ceiling: logsCeiling(vars),
              store, source: 'central' }) }));
        }
        if (rel === '/logs/event.json') {
          for (const k of url.searchParams.keys())
            if (!['id', 'scope', 'scope_properties', 'scope_levels',
                'scope_kinds', 'scope_label'].includes(k))
              throw logsBad(`unknown query param: ${k}`, k);
          return send(200, dumps({ ok: true, result:
            getLogEventComponent({ id: Number(url.searchParams.get('id')),
              scope: parseLogsScopeParams(url.searchParams),
              ceiling: logsCeiling(vars), store, source: 'central' }) }));
        }
        if (rel === '/logs/problems.json')
          return send(200, dumps({ ok: true, result: logProblems({
            since: url.searchParams.get('since') || '30d', store }) }));
        if (rel === '/logs/kinds.json')
          return send(200, dumps({ ok: true, result: logKinds({ store }) }));
        if (rel === '/logs/properties.json')
          return send(200, dumps({ ok: true,
            result: logPropertyRows({ store }) }));
        return send(200, dumps({ ok: true, result: queryLogs({
          property: url.searchParams.get('property') || null,
          since: url.searchParams.get('since') || null,
          level: url.searchParams.get('level') || null,
          kind: url.searchParams.get('kind') || null,
          fingerprint: url.searchParams.get('fingerprint') || null,
          limit: Number(url.searchParams.get('limit')) || 100, store }) }));
      } catch (e) {
        if (e.code !== 'bad_filter')
          casuSelfLog({ kind: 'casu.consult_unavailable', store,
            msg: `log consult unavailable: query failed on ${rel}`,
            fields: { reason: 'query_error', route: rel, status: 400,
              detail: String(e.message || e).slice(0, 200) } });
        return send(400, dumps({ ok: false, error: e.message,
          ...(e.code ? { code: e.code } : {}),
          ...(e.key ? { key: e.key } : {}) }));
      }
    }
    if (rel === '/queue.json' || rel === '/queue/aging.json') {
      if (!vars.CASU_QUEUE_TOKEN ||
          req.headers.get('authorization') !== `Bearer ${vars.CASU_QUEUE_TOKEN}`)
        return send(401, dumps({ ok: false, error: 'queue api bearer required' }));
      const op = rel === '/queue.json' ? 'queue.list' : 'queue.aging';
      return send(200, dumps({ ok: true, result: QUEUE_HANDLERS[op](
        { state: url.searchParams.get('state') || undefined,
          store: vars.CASU_QUEUE_STORE || undefined }) }));
    }
    if (rel === '/audit/run.json') {
      const ids = (url.searchParams.get('collectors') || '')
        .split(',').map((c) => c.trim()).filter(Boolean);
      if (!ids.length)
        return send(400, dumps({ ok: false,
          error: 'collectors required, e.g. ?collectors=load,memory or full (advised against)',
          collectors: Object.keys(COLLECTORS) }));
      const out = await runCollectors(ids,
        (url.searchParams.get('trigger') || 'ad-hoc').slice(0, 40));
      return send(out.ok || out.results ? 200 : 400, dumps(out));
    }
    if (rel === '/audit/history.json') {
      let limit = parseInt(url.searchParams.get('limit') || '96', 10);
      if (Number.isNaN(limit)) limit = 96;
      return send(200, dumps(auditHistoryPayload(
        url.searchParams.get('collector'), limit)));
    }
    const route = ROUTES[rel];
    if (!route)
      return send(404, dumps({ error: 'unknown casu endpoint',
        endpoints: (await status()).endpoints }));
    const [ttl, fn] = route;
    return send(200, (await cachedPayload(rel || '/', ttl, fn))[1]);
  }

  return { handle, structure, processes, units, stores, logs, status,
    manifest, runCollectors, auditPayload, auditHistoryPayload,
    registryDoctor, readAuditHistory, runDueOnce, cacheStats,
    egressWebsocket: egressTunnel.websocket,
    cachedPayload, cacheDrop, collectStorageAudit, vars };
}

// module entry: one instance per vars signature in this process.
const instances = new Map();
export default async function handler(req, ctx) {
  const vars = ctx?.vars || {};
  const sig = JSON.stringify([ctx?.tenant, ctx?.env, vars]);
  let inst = instances.get(sig);
  if (!inst) {
    inst = createCasuServer(vars);
    instances.set(sig, inst);
  }
  return inst.handle(req, ctx);
}
