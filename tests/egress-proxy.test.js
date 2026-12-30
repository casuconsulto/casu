import { test, expect } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { parsePattern, matchPattern, hardDenyReason, emptyStore,
  loadStore, saveStore, checkUrl, enqueuePending, addGrant,
  approvePending, denyPending, revokeGrant, proxyFetch,
  createEgressHandler, egressRun } from '../src/egress-proxy.js';

const tmpStore = () => path.join(
  fs.mkdtempSync(path.join(os.tmpdir(), 'egress-')), 'store.json');

test('patterns: exact, suffix wildcard, scheme/port/path, bare * refused', () => {
  expect(matchPattern('api.example.com', 'https://api.example.com/x')).toBe(true);
  expect(matchPattern('api.example.com', 'https://cdn.example.com/x')).toBe(false);
  expect(matchPattern('*.example.com', 'https://a.b.example.com/x')).toBe(true);
  expect(matchPattern('*.example.com', 'https://example.com/x')).toBe(false);
  expect(matchPattern('https://*.example.com:8443/v1/',
    'https://a.example.com:8443/v1/items')).toBe(true);
  expect(matchPattern('https://*.example.com:8443/v1/',
    'http://a.example.com:8443/v1/items')).toBe(false);
  expect(() => parsePattern('*')).toThrow('bare *');
  expect(() => parsePattern('exa*mple.com')).toThrow('wildcard only');
  expect(() => parsePattern('nodots')).toThrow('dotted hostname');
});

test('hard deny: private, metadata, localhost, scheme, credentials', () => {
  for (const u of ['http://127.0.0.1/x', 'http://10.0.0.5/x',
    'http://169.254.169.254/latest/meta-data/', 'http://[::1]/x',
    'https://localhost/x', 'file:///etc/passwd',
    'https://user:pass@example.com/x'])
    expect(hardDenyReason(u)).toBeTruthy();
  expect(hardDenyReason('https://example.com/x')).toBeNull();
});

test('deny-default: empty store allows nothing, pending coalesces with context', () => {
  const store = emptyStore();
  expect(store.grants.length).toBe(0); // no seed grants
  expect(checkUrl(store, 'https://cdn.example.com/a').allowed).toBe(false);
  const e1 = enqueuePending(store, { url: 'https://cdn.example.com/a',
    context: { actor: 'agent', task: 'fetch', reason: 'asset' } });
  const e2 = enqueuePending(store, { url: 'https://cdn.example.com/b',
    context: { reason: 'asset2' } });
  expect(e2.id).toBe(e1.id);
  expect(e2.count).toBe(2);
  expect(e2.context.actor).toBe('agent');
  expect(e2.context.reason).toBe('asset2');
});

test('grant lifecycle: forever default, finite opt-in, expired matches nothing, revoke', () => {
  const store = emptyStore();
  const now = Date.now();
  expect(() => addGrant(store, { pattern: 'example.com',
    expires_at: new Date(now - 1000).toISOString() }, now))
    .toThrow('expiry');
  const g = addGrant(store, { pattern: '*.example.com', days: 7 }, now);
  expect(g.created_by).toBe('oz-web');
  expect(checkUrl(store, 'https://a.example.com/', now).allowed).toBe(true);
  expect(checkUrl(store, 'https://a.example.com/',
    now + 8 * 86400000).allowed).toBe(false);
  revokeGrant(store, g.id, now);
  expect(checkUrl(store, 'https://a.example.com/', now).allowed).toBe(false);
  expect(store.audit.map((a) => a.kind)).toContain('grant-revoked');
  // always allowed means forever: no expiry given = never expires
  const f = addGrant(store, { pattern: '*.example.com' }, now);
  expect(f.expires_at).toBeNull();
  expect(checkUrl(store, 'https://a.example.com/',
    now + 100 * 365 * 86400000).allowed).toBe(true);
  const f2 = addGrant(store, { pattern: 'other.com', days: 'forever' }, now);
  expect(f2.expires_at).toBeNull();
  expect(() => addGrant(store, { pattern: 'x.com', days: 'soon' }, now))
    .toThrow('expiry');
});

test('approve/deny pending; denied reopens on re-request', () => {
  const store = emptyStore();
  const e = enqueuePending(store, { url: 'https://x.example.com/' });
  const { grant } = approvePending(store, e.id,
    { pattern: '*.example.com', days: 30 });
  expect(e.state).toBe('approved');
  expect(grant.source_pending_id).toBe(e.id);
  const e2 = enqueuePending(store, { url: 'https://y.other.com/' });
  denyPending(store, e2.id);
  const e3 = enqueuePending(store, { url: 'https://y.other.com/again' });
  expect(e3.id).toBe(e2.id);
  expect(e3.state).toBe('pending');
  expect(e3.count).toBe(2);
});

test('proxyFetch: denied queues, granted fetches, redirect hop re-checked', async () => {
  const store = emptyStore();
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes('redir'))
      return new Response(null, { status: 302,
        headers: { location: 'https://elsewhere.example.net/x' } });
    return new Response('hello', { status: 200,
      headers: { 'content-type': 'text/plain' } });
  };
  const denied = await proxyFetch(store,
    { url: 'https://a.example.com/x', context: { actor: 't' } },
    { fetchImpl });
  expect(denied.error).toBe('egress-denied');
  expect(denied.pending_id).toBeTruthy();
  expect(calls.length).toBe(0);
  addGrant(store, { pattern: '*.example.com', days: 1 });
  const ok = await proxyFetch(store,
    { url: 'https://a.example.com/x' }, { fetchImpl });
  expect(ok.ok).toBe(true);
  expect(Buffer.from(ok.body_base64, 'base64').toString()).toBe('hello');
  const hop = await proxyFetch(store,
    { url: 'https://a.example.com/redir' }, { fetchImpl });
  expect(hop.error).toBe('egress-denied');
  expect(hop.host).toBe('elsewhere.example.net');
  const hard = await proxyFetch(store,
    { url: 'http://169.254.169.254/' }, { fetchImpl });
  expect(hard.error).toBe('hard-denied');
});

test('web handler: closed unconfigured, login tap grants, batch, revoke', async () => {
  const storePath = tmpStore();
  const vars = { CASU_EGRESS_STORE: storePath,
    CASU_EGRESS_TOKEN: 'client-token',
    CASU_UI_PASSCODE_HASH: createHash('sha256').update('pw').digest('hex'),
    CASU_UI_SECRET: 'secret' };
  const handle = createEgressHandler(vars, {
    fetchImpl: async () => new Response('up', { status: 200 }) });
  const base = 'https://api.casuconsulto.click/casu';
  // client api closed without bearer, denied+queued with it
  let res = await handle(new Request(`${base}/egress/fetch`,
    { method: 'POST', body: JSON.stringify({ url: 'https://a.example.com/' }) }),
    '/egress/fetch', new URL(`${base}/egress/fetch`));
  expect(res.status).toBe(401);
  res = await handle(new Request(`${base}/egress/fetch`, { method: 'POST',
    headers: { authorization: 'Bearer client-token' },
    body: JSON.stringify({ url: 'https://a.example.com/',
      context: { actor: 'agent', reason: 'test' } }) }),
    '/egress/fetch', new URL(`${base}/egress/fetch`));
  expect(res.status).toBe(403);
  const deniedBody = await res.json();
  expect(deniedBody.pending_id).toBeTruthy();
  // web locked until login; wrong passcode refused
  res = await handle(new Request(`${base}/egress/`),
    '/egress/', new URL(`${base}/egress/`));
  expect(res.status).toBe(401);
  const login = new FormData(); login.set('passcode', 'pw');
  res = await handle(new Request(`${base}/egress/login`,
    { method: 'POST', body: login }),
    '/egress/login', new URL(`${base}/egress/login`));
  expect(res.status).toBe(200);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const page = await res.text();
  expect(page).toContain('pending queue (1)');
  expect(page).toContain('a.example.com');
  // forever is the default expiry everywhere; no nested forms
  // (nested form submit = outer batch form, action null bug)
  expect(page).toContain('<option value="forever" selected>forever</option>');
  expect(page).not.toContain('action="approve"');
  expect(page).toContain(`name="single" value="approve:${deniedBody.pending_id}"`);
  // approve tap creates the only grant
  const approve = new FormData();
  approve.set('id', deniedBody.pending_id);
  approve.set('pattern', '*.example.com');
  approve.set('days', '7');
  res = await handle(new Request(`${base}/egress/approve`,
    { method: 'POST', body: approve, headers: { cookie } }),
    '/egress/approve', new URL(`${base}/egress/approve`));
  expect(res.status).toBe(200);
  let store = loadStore(storePath);
  expect(store.grants.length).toBe(1);
  expect(store.grants[0].created_by).toBe('oz-web');
  // now fetch passes
  res = await handle(new Request(`${base}/egress/fetch`, { method: 'POST',
    headers: { authorization: 'Bearer client-token' },
    body: JSON.stringify({ url: 'https://b.example.com/' }) }),
    '/egress/fetch', new URL(`${base}/egress/fetch`));
  expect(res.status).toBe(200);
  // per-row approve button submits the batch form with single=…
  res = await handle(new Request(`${base}/egress/fetch`, { method: 'POST',
    headers: { authorization: 'Bearer client-token' },
    body: JSON.stringify({ url: 'https://c.other.com/' }) }),
    '/egress/fetch', new URL(`${base}/egress/fetch`));
  const denied2 = await res.json();
  const single = new FormData();
  single.set('single', `approve:${denied2.pending_id}`);
  single.set(`pattern:${denied2.pending_id}`, '*.other.com');
  single.set(`days:${denied2.pending_id}`, 'forever');
  res = await handle(new Request(`${base}/egress/batch`,
    { method: 'POST', body: single, headers: { cookie } }),
    '/egress/batch', new URL(`${base}/egress/batch`));
  expect(res.status).toBe(200);
  expect(await res.text()).toContain('granted *.other.com forever');
  store = loadStore(storePath);
  expect(store.grants.length).toBe(2);
  expect(store.grants[1].expires_at).toBeNull();
  // batch revoke
  const batch = new FormData();
  batch.append('ids', store.grants[0].id);
  batch.set('action', 'revoke');
  res = await handle(new Request(`${base}/egress/batch`,
    { method: 'POST', body: batch, headers: { cookie } }),
    '/egress/batch', new URL(`${base}/egress/batch`));
  expect(res.status).toBe(200);
  store = loadStore(storePath);
  expect(store.grants.length).toBe(1); // forever grant remains
  // unconfigured auth closes web surface
  const closed = createEgressHandler({ CASU_EGRESS_STORE: storePath });
  res = await closed(new Request(`${base}/egress/`),
    '/egress/', new URL(`${base}/egress/`));
  expect(res.status).toBe(503);
});

test('cli verb: local status/check read-only, request needs central', async () => {
  const storePath = tmpStore();
  saveStore(storePath, emptyStore());
  const env = { CASU_EGRESS_STORE: storePath };
  const status = await egressRun({ arg: 'status', args: ['egress', 'status'] }, env);
  expect(status.grants_active).toBe(0);
  const check = await egressRun(
    { arg: 'check', args: ['egress', 'check', 'https://a.example.com/'] }, env);
  expect(check.allowed).toBe(false);
  await expect(egressRun(
    { arg: 'request', args: ['egress', 'request', 'https://a.example.com/'] }, env))
    .rejects.toThrow('CASU_EGRESS_URL');
});
