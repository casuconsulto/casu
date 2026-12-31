// casu server js core parity tests (slice 5): port of
// tests/test_server.py cases + handler seam. run:
// bun test tests/server.test.js
import { test, expect, beforeEach } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCasuServer } from '../src/server.js';

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'casu-server-'));
});
const make = (vars = {}) => createCasuServer({
  CASU_BASE: '/casu', CASU_HOST_LABEL: 'ec2', CASU_SCAN_ROOT: tmp,
  CASU_AUDIT_STORE: path.join(tmp, 'audit-history.jsonl'),
  CASU_REGISTRY_DOCTOR_FILE: path.join(tmp, 'registry-doctor.json'),
  ...vars,
});

test('structure/stores/logs: names only, no content', () => {
  fs.mkdirSync(path.join(tmp, 'proj/data'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'proj/app.py'), 'x');
  fs.writeFileSync(path.join(tmp, 'proj/data/x.db'), 'secret');
  fs.writeFileSync(path.join(tmp, 'proj/a.log'), 'secretlog');
  const s = make();
  expect(s.structure(tmp).items[0].name).toBe('proj');
  expect(s.stores(tmp).count).toBe(1);
  expect(JSON.stringify(s.stores(tmp))).not.toContain('secret');
  expect(s.logs(tmp).count).toBe(1);
  expect(JSON.stringify(s.logs(tmp))).not.toContain('secretlog');
});

test('status: read-only auth note, capacity fields, endpoints', async () => {
  const s = make();
  const st = await s.status();
  expect(st.ok).toBe(true);
  expect(st.mode).toContain('read-only');
  expect(st.auth).toBe('login required for actions');
  for (const k of ['cpu_count', 'load_per_core', 'disk_free_ratio',
      'mem_total_kb', 'mem_available_ratio'])
    expect(k in st.host).toBe(true);
  expect(st.endpoints.some((e) => e.endsWith('/units.json'))).toBe(true);
  expect(st.endpoints[0]).toBe('/casu/health');
  const p = s.processes();
  expect('by_name' in p).toBe(true);
  const u = s.units();
  expect('running' in u && 'failed' in u).toBe(true);
});

test('multi-root structure labels', () => {
  const a = path.join(tmp, 'preview'), b = path.join(tmp, 'projects');
  fs.mkdirSync(path.join(a, 'staticky/dist'), { recursive: true });
  fs.mkdirSync(path.join(b, 'svc/data'), { recursive: true });
  fs.writeFileSync(path.join(b, 'svc/data/x.db'), 's');
  fs.writeFileSync(path.join(b, 'svc/run.log'), 'logsecret');
  const s = make();
  const st = s.structure([a, b]);
  expect(st.items.map((i) => i.name)).toEqual(
    ['preview/staticky', 'projects/svc']);
  expect(st.host_label).toBe('ec2');
  expect(s.stores([a, b]).count).toBe(1);
  expect(JSON.stringify(s.logs([a, b]))).not.toContain('logsecret');
});

test('collectors: subset, cooldown cached labeled, unknown refused', async () => {
  const s = make();
  const out = await s.runCollectors(['load', 'memory'], 'test');
  expect(out.ok).toBe(true);
  expect(out.results.load.cached).toBe(false);
  expect('load_per_core' in out.results.load.values).toBe(true);
  const again = await s.runCollectors(['load'], 'test');
  expect(again.results.load.cached).toBe(true);
  expect('cooldown_s' in again.results.load).toBe(true);
  const bad = await s.runCollectors(['nope']);
  expect(bad.ok).toBe(false);
  expect('collectors' in bad).toBe(true);
});

test('storage-audit: where usage sits, budget partial, bounded largest', () => {
  const root = path.join(tmp, 'root');
  fs.mkdirSync(path.join(root, 'big'), { recursive: true });
  fs.mkdirSync(path.join(root, 'small'), { recursive: true });
  fs.writeFileSync(path.join(root, 'big/a.bin'), 'x'.repeat(5000));
  fs.writeFileSync(path.join(root, 'small/b.bin'), 'y'.repeat(10));
  const s = make();
  const [values, detail] = s.collectStorageAudit([root]);
  expect(values.scanned_bytes).toBe(5010);
  expect(detail.partial).toBe(false);
  expect(detail.top_dirs[0].path.endsWith('/big')).toBe(true);
  expect(detail.largest_files[0].file).toBe('big/a.bin');
  const [v2, d2] = s.collectStorageAudit([root], 1);
  expect(d2.partial).toBe(true);
  expect(v2.partial).toBe(1);

  const many = path.join(tmp, 'many');
  fs.mkdirSync(path.join(many, 'p'), { recursive: true });
  for (let i = 0; i < 100; i++)
    fs.writeFileSync(path.join(many, 'p', `f${i}.bin`), 'x'.repeat(i + 1));
  const [v3, d3] = s.collectStorageAudit([many]);
  expect(d3.largest_files.length).toBe(15);
  expect(d3.largest_files[0].bytes).toBe(100);
  expect(v3.files).toBe(100);
});

test('audit payload trends + history', async () => {
  const s = make();
  await s.runCollectors(['load'], 'test', true);
  await s.runCollectors(['load'], 'test', true);
  const payload = s.auditPayload();
  expect(payload.collectors.load.last_run).not.toBeNull();
  expect(payload.collectors.load.trend.points).toBeGreaterThanOrEqual(2);
  expect(payload.collectors['storage-audit'].cost).toBe('heavy');
  expect(s.auditHistoryPayload('load', 10).count)
    .toBeGreaterThanOrEqual(2);
});

test('registry-doctor: stale labeling + byte cap', () => {
  const s = make();
  let rd = s.registryDoctor();
  expect(rd.live).toBe(false);
  expect(rd.stale).toBe(true);
  const f = path.join(tmp, 'registry-doctor.json');
  fs.writeFileSync(f, JSON.stringify(
    { generated_at: '2020-01-01T00:00:00Z', status: { projects: 1 } }));
  rd = s.registryDoctor();
  expect(rd.live).toBe(false);
  expect(rd.age_seconds).toBeGreaterThan(7200);
  fs.writeFileSync(f, JSON.stringify({
    generated_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    status: { projects: 2 } }));
  rd = s.registryDoctor();
  expect(rd.live).toBe(true);
  expect(rd.stale).toBe(false);

  const capped = make({ CASU_REGISTRY_DOCTOR_MAX_BYTES: '65536' });
  fs.writeFileSync(f, JSON.stringify({
    generated_at: new Date().toISOString(), pad: 'x'.repeat(200000) }));
  rd = capped.registryDoctor();
  expect(rd.ok).toBe(false);
  expect(rd.error).toContain('byte cap');
});

test('env partition: two instances, separate audit stores + env label', async () => {
  const prod = make({ CASU_ENV: 'prod',
    CASU_AUDIT_STORE: path.join(tmp, 'prod-audit.jsonl') });
  const prev = make({ CASU_ENV: 'preview',
    CASU_AUDIT_STORE: path.join(tmp, 'prev-audit.jsonl') });
  expect((await prod.status()).env).toBe('prod');
  expect((await prev.status()).env).toBe('preview');
  await prod.runCollectors(['load'], 'test', true);
  expect(prod.readAuditHistory().length).toBe(1);
  expect(prev.readAuditHistory().length).toBe(0);
});

test('cache: byte cap lru, oversize uncached, hit does not rerun', async () => {
  const s = make({ CASU_CACHE_MAX_BYTES: '65536' });
  let calls = 0;
  const producer = () => { calls++; return { blob: 'x'.repeat(20000) }; };
  for (let i = 0; i < 6; i++) await s.cachedPayload(`k${i}`, 60, producer);
  const stats = s.cacheStats();
  expect(stats.bytes).toBeLessThanOrEqual(65536);
  expect(stats.entries).toBeLessThan(6);
  const [, data] = await s.cachedPayload('huge', 60,
    () => ({ blob: 'y'.repeat(100000) }));
  expect(data.length).toBeGreaterThan(65536);
  expect(s.cacheStats().entries).toBe(stats.entries);
  await s.cachedPayload('k5', 60, producer);
  expect(calls).toBe(6);
});

test('audit history tail budget: window, not whole file', () => {
  const store = path.join(tmp, 'audit.jsonl');
  const lines = [];
  for (let i = 0; i < 2000; i++)
    lines.push(JSON.stringify({ ts: '2026-12-25T00:00:00Z',
      collector: 'load', ok: true, values: { load_per_core: i },
      pad: 'x'.repeat(200) }));
  fs.writeFileSync(store, lines.join('\n') + '\n');
  const s = make({ CASU_AUDIT_STORE: store });
  const hist = s.readAuditHistory(null, 10);
  expect(hist.length).toBe(10);
  expect(hist.at(-1).values.load_per_core).toBe(1999);
  const s2 = make({ CASU_AUDIT_STORE: store, CASU_AUDIT_TAIL_BYTES: '4096' });
  const windowed = s2.readAuditHistory(null, 5000);
  expect(windowed.length).toBeLessThan(100);
  expect(windowed.at(-1).values.load_per_core).toBe(1999);
});

test('handler seam: routes, base, methods, token, audit run', async () => {
  fs.writeFileSync(path.join(tmp, '.deploy-token'), 'tok123');
  const s = make({ CASU_DEPLOY_TOKEN_FILE: path.join(tmp, '.deploy-token'),
    CASU_ENV: 'prod' });
  const req = (p, opts) => new Request(`http://x${p}`, opts);

  let res = await s.handle(req('/casu/health'), {});
  expect(res.status).toBe(200);
  expect((await res.json()).env).toBe('prod');
  expect(res.headers.get('access-control-allow-origin')).toBe('*');

  res = await s.handle(req('/casu/.deploy-token'), {});
  expect(await res.text()).toBe('tok123');

  res = await s.handle(req('/other/health'), {});
  expect(res.status).toBe(404);
  res = await s.handle(req('/casu/nope.json'), {});
  expect(res.status).toBe(404);
  expect((await res.json()).error).toBe('unknown casu endpoint');

  res = await s.handle(req('/casu/status.json', { method: 'POST' }), {});
  expect(res.status).toBe(405);

  res = await s.handle(req('/casu/status.json', { method: 'HEAD' }), {});
  expect(res.status).toBe(200);
  expect(await res.text()).toBe('');
  expect(Number(res.headers.get('content-length'))).toBeGreaterThan(0);

  res = await s.handle(req('/casu/audit/run.json'), {});
  expect(res.status).toBe(400);
  res = await s.handle(req('/casu/audit/run.json?collectors=load'), {});
  expect(res.status).toBe(200);
  expect((await res.json()).results.load.ok).toBe(true);
  res = await s.handle(req('/casu/audit/history.json?collector=load'), {});
  expect((await res.json()).count).toBeGreaterThanOrEqual(1);
  res = await s.handle(req('/casu/manifest.json'), {});
  expect((await res.json()).name).toBe('casu-server');

  // cloudzy shape: base "" serves at root
  const root = make({ CASU_BASE: '', CASU_HOST_LABEL: 'cloudzy' });
  res = await root.handle(req('/health'), {});
  expect((await res.json()).host_label).toBe('cloudzy');
});

test('no process env in tenant code', () => {
  const src = fs.readFileSync(
    path.join(import.meta.dirname, '..', 'src', 'server.js'), 'utf8');
  expect(src).not.toContain('process.env');
});
test('errors intake + queue api: bearer gated, closed unset', async () => {
  const s = make({ CASU_ERRORS_TOKENS: JSON.stringify({ hub: 't1' }),
    CASU_ERRORS_STORE: path.join(tmp, 'errors.json'),
    CASU_QUEUE_TOKEN: 'qt', CASU_QUEUE_STORE: path.join(tmp, 'queue.json') });
  const post = (p, body, tok) => s.handle(new Request(`http://x/casu${p}`,
    { method: 'POST', headers: { authorization: `Bearer ${tok}` }, body: JSON.stringify(body) }));
  expect((await post('/errors/report', { surface: 'hub', kind: 'k', message: 'm' }, 'bad')).status).toBe(401);
  const ok = await post('/errors/report', { surface: 'hub', kind: 'k', message: 'm' }, 't1');
  expect(ok.status).toBe(200); expect((await ok.json()).count).toBe(1);
  expect((await post('/queue/add', { title: 'x' }, 'bad')).status).toBe(401);
  const added = await post('/queue/add', { title: 'x' }, 'qt');
  expect(added.status).toBe(200);
  const listRes = await s.handle(new Request('http://x/casu/queue.json',
    { headers: { authorization: 'Bearer qt' } }));
  expect((await listRes.json()).result.items.length).toBe(1);
  const closed = make();
  expect((await closed.handle(new Request('http://x/casu/errors/report',
    { method: 'POST', body: JSON.stringify({ surface: 'hub', kind: 'k', message: 'm' }) }))).status).toBe(401);
});

test('logs ingest + consult: per-property bearer, read token separate, closed unset', async () => {
  const s = make({ CASU_LOGS_TOKENS: JSON.stringify({ hub: 'lt1' }),
    CASU_LOGS_READ_TOKEN: 'lr1',
    CASU_LOGS_STORE: path.join(tmp, 'logs.db') });
  const post = (body, tok) => s.handle(new Request('http://x/casu/logs/ingest',
    { method: 'POST', headers: { authorization: `Bearer ${tok}` }, body: JSON.stringify(body) }));
  const ev = { property: 'hub', level: 'error', kind: 'fetch-fail', msg: 'upstream 500' };
  expect((await post(ev, 'bad')).status).toBe(401);
  expect((await post({ ...ev, property: 'other' }, 'lt1')).status).toBe(401);
  expect((await post({ ...ev, level: 'debug' }, 'lt1')).status).toBe(400);
  const ok = await post(ev, 'lt1');
  expect(ok.status).toBe(200); expect((await ok.json()).accepted).toBe(1);
  const get = (p, tok) => s.handle(new Request(`http://x/casu${p}`,
    { headers: { authorization: `Bearer ${tok}` } }));
  expect((await get('/logs/events.json?property=hub', 'lt1')).status).toBe(401);
  const rows = await (await get('/logs/events.json?property=hub', 'lr1')).json();
  expect(rows.result.length).toBe(1);
  expect(rows.result[0].kind).toBe('fetch-fail');
  const probs = await (await get('/logs/problems.json?since=2020-01-01', 'lr1')).json();
  expect(probs.result.problems[0].count).toBe(1);
  const closed = make({ CASU_LOGS_STORE: path.join(tmp, 'logs2.db') });
  expect((await closed.handle(new Request('http://x/casu/logs/ingest',
    { method: 'POST', body: JSON.stringify(ev) }))).status).toBe(401);
});

test('progress intake + read: bearer per owner, closed unset', async () => {
  const store = path.join(tmp, 'progress.json');
  const s = make({ CASU_PROGRESS_TOKENS: JSON.stringify({ tx: 'pt1' }),
    CASU_PROGRESS_READ_TOKEN: 'pr1', CASU_PROGRESS_STORE: store });
  const post = (body, tok) => s.handle(new Request('http://x/casu/progress/report',
    { method: 'POST', headers: { authorization: `Bearer ${tok}` }, body: JSON.stringify(body) }));
  const rec = { id: 'tx:tx-1', owner: 'tx', label: 'build', class: 'agent',
    source: 'push', phase: 'tests', done: 2, total: 5 };
  expect((await post(rec, 'bad')).status).toBe(401);
  expect((await post({ ...rec, owner: 'other' }, 'pt1')).status).toBe(401);
  expect((await post({ ...rec, class: 'robot' }, 'pt1')).status).toBe(400);
  expect((await post({ ...rec, source: 'direct' }, 'pt1')).status).toBe(400);
  const ok = await post(rec, 'pt1');
  expect(ok.status).toBe(200);
  expect((await ok.json()).record.phase).toBe('tests');
  const get = (p, tok) => s.handle(new Request(`http://x/casu${p}`,
    { headers: { authorization: `Bearer ${tok}` } }));
  expect((await get('/progress.json', 'pt1')).status).toBe(401);
  const rows = await (await get('/progress.json', 'pr1')).json();
  expect(rows.records.length).toBe(1);
  expect(rows.aggregate.agent[0].id).toBe('tx:tx-1');
  const closed = make({ CASU_PROGRESS_STORE: path.join(tmp, 'progress2.json') });
  expect((await closed.handle(new Request('http://x/casu/progress/report',
    { method: 'POST', body: JSON.stringify(rec) }))).status).toBe(401);
  expect((await closed.handle(new Request('http://x/casu/progress.json'))).status).toBe(401);
});
