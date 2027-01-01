import { test, expect } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import net from 'node:net';
import { parsePattern, matchPattern, hardDenyReason, emptyStore,
  loadStore, saveStore, checkUrl, enqueuePending, addGrant,
  approvePending, denyPending, revokeGrant, proxyFetch,
  createEgressHandler, egressRun, isTailnetHost, isTailnetUrl,
  suggestedPattern, egressRoutedFetch, checkDestination,
  createEgressTunnel, startEgressBridge, parsePorts, formatPorts,
  portAllowed, capturedPort, grantPorts, egressClientConfig,
  EGRESS_DEFAULT_URL } from '../src/egress-proxy.js';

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

test('grant lifecycle: expiry never an option, always means always, revoke ends it', () => {
  const store = emptyStore();
  const now = Date.now();
  // finite windows are not accepted as a concept: any days/expiry
  // input is ignored, the grant is forever
  const g = addGrant(store, { pattern: '*.example.com', days: 7,
    expires_at: new Date(now - 1000).toISOString() }, now);
  expect(g.created_by).toBe('oz-web');
  expect(g.expires_at).toBeNull();
  expect(checkUrl(store, 'https://a.example.com/').allowed).toBe(true);
  // legacy row with an expires_at in the past still allows
  store.grants.push({ id: 'legacy', pattern: 'legacy.example.com',
    expires_at: new Date(now - 1000).toISOString() });
  expect(checkUrl(store, 'https://legacy.example.com/').allowed).toBe(true);
  revokeGrant(store, g.id, now);
  expect(checkUrl(store, 'https://a.example.com/').allowed).toBe(false);
  expect(store.audit.map((a) => a.kind)).toContain('grant-revoked');
});

test('approve/deny pending; denied reopens on re-request', () => {
  const store = emptyStore();
  const e = enqueuePending(store, { url: 'https://x.example.com/' });
  const { grant } = approvePending(store, e.id,
    { pattern: '*.example.com' });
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
  addGrant(store, { pattern: '*.example.com' });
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

// synthetic IdP stub: ES256 id_token signed in-process.
function fakeIdp(scopes) {
  const { privateKey, publicKey } = generateKeyPairSync('ec',
    { namedCurve: 'P-256' });
  const jwk = { ...publicKey.export({ format: 'jwk' }),
    kid: 'test-key', alg: 'ES256' };
  const idp = { scopes, challenge: null, nonce: null,
    fetch: async (url, opts = {}) => {
      const json = (status, obj) => new Response(JSON.stringify(obj),
        { status, headers: { 'content-type': 'application/json' } });
      if (url.endsWith('/jwks.json')) return json(200, { keys: [jwk] });
      if (url.endsWith('/token')) {
        const form = new URLSearchParams(opts.body);
        const challenge = createHash('sha256')
          .update(form.get('code_verifier')).digest('base64url');
        if (form.get('code') !== 'test-code'
            || challenge !== idp.challenge
            || form.get('client_secret') !== 'egress-secret')
          return json(400, { error: 'invalid_grant' });
        const header = Buffer.from(JSON.stringify(
          { alg: 'ES256', kid: 'test-key', typ: 'JWT' })).toString('base64url');
        const claims = Buffer.from(JSON.stringify({
          iss: 'https://auth.casuconsulto.click', aud: 'egress',
          sub: 'principal-1', preferred_username: 'oz',
          nonce: idp.nonce, auth_time: Math.floor(Date.now() / 1000),
          exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url');
        const sig = sign('sha256', Buffer.from(`${header}.${claims}`),
          { key: privateKey, dsaEncoding: 'ieee-p1363' })
          .toString('base64url');
        return json(200, { access_token: 'at-1', scope: idp.scopes,
          id_token: `${header}.${claims}.${sig}` });
      }
      if (url.endsWith('/userinfo'))
        return json(200, { sub: 'principal-1',
          preferred_username: 'oz', roles: ['admin'] });
      if (url.endsWith('/introspect')) return json(200, { active: true });
      return json(404, {});
    } };
  return idp;
}

test('web handler: oidc login tap grants, csrf, batch, revoke', async () => {
  const storePath = tmpStore();
  const idp = fakeIdp('openid profile egress:grants:read egress:grants:write');
  const vars = { CASU_EGRESS_STORE: storePath,
    CASU_EGRESS_TOKEN: 'client-token',
    AUTH_CLIENT_EGRESS_SECRET: 'egress-secret' };
  const handle = createEgressHandler(vars, {
    fetchImpl: async () => new Response('up', { status: 200 }),
    authFetchImpl: idp.fetch });
  const base = 'https://api.casuconsulto.click/casu';
  const call = (path, opts) => handle(
    new Request(`${base}${path}`, opts), path.split('?')[0],
    new URL(`${base}${path}`));
  // client api closed without bearer, denied+queued with it
  let res = await call('/egress/fetch',
    { method: 'POST', body: JSON.stringify({ url: 'https://a.example.com/' }) });
  expect(res.status).toBe(401);
  res = await call('/egress/fetch', { method: 'POST',
    headers: { authorization: 'Bearer client-token' },
    body: JSON.stringify({ url: 'https://a.example.com/',
      context: { actor: 'agent', reason: 'test' } }) });
  expect(res.status).toBe(403);
  const deniedBody = await res.json();
  expect(deniedBody.pending_id).toBeTruthy();
  // unauthed browser GET -> 303 to the IdP; old cookie refused too
  res = await call('/egress/');
  expect(res.status).toBe(303);
  const authorize = new URL(res.headers.get('location'));
  expect(authorize.hostname).toBe('auth.casuconsulto.click');
  expect(authorize.searchParams.get('client_id')).toBe('egress');
  expect(authorize.searchParams.get('redirect_uri'))
    .toBe('https://api.casuconsulto.click/casu/egress/auth/callback');
  expect(authorize.searchParams.get('scope'))
    .toContain('egress:grants:write');
  expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
  const oldCookie = await call('/egress/',
    { headers: { cookie: 'egress_session=x' } });
  expect(oldCookie.status).toBe(303);
  // callback mints the property session, clears the legacy cookie
  idp.challenge = authorize.searchParams.get('code_challenge');
  idp.nonce = authorize.searchParams.get('nonce');
  const pending = res.headers.get('set-cookie').split(';')[0];
  res = await call(
    `/egress/auth/callback?code=test-code&state=${authorize.searchParams.get('state')}`,
    { headers: { cookie: pending } });
  expect(res.status).toBe(303);
  expect(res.headers.get('location')).toBe('/casu/egress/');
  const setCookies = res.headers.getSetCookie();
  const cookie = setCookies.find((c) =>
    c.startsWith('__Host-egress_session=')).split(';')[0];
  expect(setCookies.some((c) => c.startsWith('egress_session=')
    && c.includes('Max-Age=0'))).toBe(true);
  res = await call('/egress/', { headers: { cookie } });
  expect(res.status).toBe(200);
  const page = await res.text();
  expect(page).toContain('pending queue (1)');
  expect(page).toContain('a.example.com');
  expect(page).toContain('signed in as oz');
  expect(page).not.toContain('passcode');
  // expiry is never an option: no expiry control anywhere;
  // no nested forms (nested form submit = outer batch form bug)
  expect(page).not.toContain('expiry <select');
  expect(page).not.toContain('name="days');
  expect(page).not.toContain('action="approve"');
  expect(page).toContain(`name="single" value="approve:${deniedBody.pending_id}"`);
  // ports captured + editable per row, blank = all ports
  expect(page).toContain(`name="ports:${deniedBody.pending_id}"`);
  expect(page).toContain('blank = all ports');
  const csrf = page.match(/name="csrf"\s+value="([^"]+)"/)[1];
  // approve without csrf refused
  const noCsrf = new FormData();
  noCsrf.set('id', deniedBody.pending_id);
  res = await call('/egress/approve',
    { method: 'POST', body: noCsrf, headers: { cookie } });
  expect(res.status).toBe(403);
  // approve tap creates the only grant, audited to the principal
  const approve = new FormData();
  approve.set('csrf', csrf);
  approve.set('id', deniedBody.pending_id);
  approve.set('pattern', '*.example.com');
  res = await call('/egress/approve',
    { method: 'POST', body: approve, headers: { cookie } });
  expect(res.status).toBe(200);
  let store = loadStore(storePath);
  expect(store.grants.length).toBe(1);
  expect(store.grants[0].created_by).toBe('principal-1');
  expect(store.audit.some((a) => a.kind === 'grant-created'
    && a.actor === 'principal-1')).toBe(true);
  // now fetch passes
  res = await call('/egress/fetch', { method: 'POST',
    headers: { authorization: 'Bearer client-token' },
    body: JSON.stringify({ url: 'https://b.example.com/' }) });
  expect(res.status).toBe(200);
  // per-row approve button submits the batch form with single=…
  res = await call('/egress/fetch', { method: 'POST',
    headers: { authorization: 'Bearer client-token' },
    body: JSON.stringify({ url: 'https://c.other.com/' }) });
  const denied2 = await res.json();
  const single = new FormData();
  single.set('csrf', csrf);
  single.set('single', `approve:${denied2.pending_id}`);
  single.set(`pattern:${denied2.pending_id}`, '*.other.com');
  res = await call('/egress/batch',
    { method: 'POST', body: single, headers: { cookie } });
  expect(res.status).toBe(200);
  expect(await res.text())
    .toContain('granted *.other.com:443 ports 443 forever');
  store = loadStore(storePath);
  expect(store.grants.length).toBe(2);
  expect(store.grants[1].expires_at).toBeNull();
  // batch revoke
  const batch = new FormData();
  batch.set('csrf', csrf);
  batch.append('ids', store.grants[0].id);
  batch.set('action', 'revoke');
  res = await call('/egress/batch',
    { method: 'POST', body: batch, headers: { cookie } });
  expect(res.status).toBe(200);
  store = loadStore(storePath);
  expect(store.grants.length).toBe(1); // forever grant remains
  // unconfigured auth closes web surface
  const closed = createEgressHandler({ CASU_EGRESS_STORE: storePath });
  res = await closed(new Request(`${base}/egress/`),
    '/egress/', new URL(`${base}/egress/`));
  expect(res.status).toBe(503);
});

test('web handler: read-only scope views, cannot write', async () => {
  const storePath = tmpStore();
  const idp = fakeIdp('openid profile egress:grants:read');
  const handle = createEgressHandler(
    { CASU_EGRESS_STORE: storePath,
      AUTH_CLIENT_EGRESS_SECRET: 'egress-secret' },
    { authFetchImpl: idp.fetch });
  const base = 'https://api.casuconsulto.click/casu';
  const call = (path, opts) => handle(
    new Request(`${base}${path}`, opts), path.split('?')[0],
    new URL(`${base}${path}`));
  let res = await call('/egress/');
  const authorize = new URL(res.headers.get('location'));
  idp.challenge = authorize.searchParams.get('code_challenge');
  idp.nonce = authorize.searchParams.get('nonce');
  const pending = res.headers.get('set-cookie').split(';')[0];
  res = await call(
    `/egress/auth/callback?code=test-code&state=${authorize.searchParams.get('state')}`,
    { headers: { cookie: pending } });
  const cookie = res.headers.getSetCookie().find((c) =>
    c.startsWith('__Host-egress_session=')).split(';')[0];
  res = await call('/egress/', { headers: { cookie } });
  expect(res.status).toBe(200);
  const page = await res.text();
  expect(page).toContain('read-only');
  expect(page).not.toContain('action="whitelist"');
  const csrf = page.match(/name="csrf"\s+value="([^"]+)"/)[1];
  const form = new FormData();
  form.set('csrf', csrf);
  form.set('pattern', '*.example.com');
  res = await call('/egress/whitelist',
    { method: 'POST', body: form, headers: { cookie } });
  expect(res.status).toBe(403);
  expect(loadStore(storePath).grants.length).toBe(0);
});

test('cli verb: local status/check read-only, request needs central', async () => {
  const storePath = tmpStore();
  saveStore(storePath, emptyStore());
  const env = { CASU_EGRESS_STORE: storePath,
    CASU_EGRESS_CONFIG_FILE: '/nonexistent/egress.json',
    CASU_EGRESS_TOKEN_FILE: '/nonexistent/token' };
  const status = await egressRun({ arg: 'status', args: ['egress', 'status'] }, env);
  expect(status.grants_active).toBe(0);
  const check = await egressRun(
    { arg: 'check', args: ['egress', 'check', 'https://a.example.com/'] }, env);
  expect(check.allowed).toBe(false);
  await expect(egressRun(
    { arg: 'request', args: ['egress', 'request', 'https://a.example.com/'] }, env))
    .rejects.toThrow('egress client config');
});

test('tailnet class: grantable exact-host, other private stays hard', async () => {
  expect(isTailnetHost('100.83.193.83')).toBe(true);
  expect(isTailnetHost('100.64.0.1')).toBe(true);
  expect(isTailnetHost('100.128.0.1')).toBe(false);
  expect(isTailnetHost('lenovo.tail1234.ts.net')).toBe(true);
  expect(isTailnetHost('fd7a:115c:a1e0::1')).toBe(true);
  expect(isTailnetUrl('http://100.67.106.48:47835/capabilities')).toBe(true);
  // tailnet not hard-denied; lan/metadata still are
  expect(hardDenyReason('http://100.83.193.83:47835/x')).toBeNull();
  expect(hardDenyReason('http://lenovo.tail1234.ts.net/x')).toBeNull();
  expect(hardDenyReason('http://192.168.1.5/x')).toBeTruthy();
  expect(hardDenyReason('http://10.0.0.5/x')).toBeTruthy();
  // suggested grant is the bare destination host, port-agnostic
  expect(suggestedPattern('http://100.83.193.83:47835/capabilities'))
    .toBe('100.83.193.83');
  // whole-tailnet wildcard refused
  expect(() => parsePattern('*.ts.net')).toThrow('tailnet wildcard');
  expect(() => parsePattern('*.tail1234.ts.net')).toThrow('tailnet wildcard');
  // deny-default still: ungranted tailnet queues, suggested carried
  const store = emptyStore();
  const verdict = checkUrl(store, 'http://100.83.193.83:47835/capabilities');
  expect(verdict.allowed).toBe(false);
  expect(verdict.hard_denied).toBe(false);
  expect(verdict.tailnet).toBe(true);
  expect(verdict.suggested_pattern).toBe('100.83.193.83');
  const calls = [];
  const fetchImpl = async (url) => { calls.push(url);
    return new Response('{"version":"0.3.0"}', { status: 200,
      headers: { 'content-type': 'application/json' } }); };
  const denied = await proxyFetch(store,
    { url: 'http://100.83.193.83:47835/capabilities',
      context: { actor: 'casu', task: 'delegate-list' } }, { fetchImpl });
  expect(denied.error).toBe('egress-denied');
  expect(calls.length).toBe(0);
  // oz tap: approve with no edits takes the destination host
  // and the captured port, forever; other ports stay denied
  // until oz widens or clears the port list (blank = all)
  const { grant } = approvePending(store, denied.pending_id, {});
  expect(grant.pattern).toBe('100.83.193.83:47835');
  expect(formatPorts(grant.ports)).toBe('47835');
  expect(grant.expires_at).toBeNull();
  const ok = await proxyFetch(store,
    { url: 'http://100.83.193.83:47835/capabilities' }, { fetchImpl });
  expect(ok.ok).toBe(true);
  expect(checkUrl(store, 'http://100.83.193.83:22/').allowed).toBe(false);
  expect(checkDestination(store, '100.83.193.83', 2222).allowed).toBe(false);
  expect(checkDestination(store, '100.83.193.83', 47835).allowed).toBe(true);
  expect(checkUrl(store, 'http://100.67.106.48:47835/').allowed).toBe(false);
  expect(checkDestination(store, '100.67.106.48', 22).allowed).toBe(false);
  expect(checkDestination(store, '192.168.1.5', 22).hard_denied).toBe(true);
});

test('egressRoutedFetch: tailnet via proxy, loopback direct, denial names tap', async () => {
  const seen = [];
  const direct = async (url, init = {}) => {
    seen.push(String(url));
    if (String(url).endsWith('/fetch')) {
      const body = JSON.parse(init.body);
      if (body.url.includes('100.83.'))
        return new Response(JSON.stringify({ ok: true, status: 200,
          headers: { 'content-type': 'application/json' },
          body_base64: Buffer.from('{"version":"0.3.0"}').toString('base64'),
          bytes: 18 }), { status: 200 });
      return new Response(JSON.stringify({ ok: false, status: 403,
        error: 'egress-denied', pending_id: 'abc123' }), { status: 403 });
    }
    return new Response('direct', { status: 200 });
  };
  const env = { CASU_EGRESS_URL: 'https://api.example.com/casu/egress',
    CASU_EGRESS_TOKEN: 't' };
  const impl = egressRoutedFetch({ env, direct });
  expect(impl.egressConfigured).toBe(true);
  const res = await impl('http://100.83.193.83:47835/capabilities');
  expect(await res.text()).toContain('0.3.0');
  const local = await impl('http://127.0.0.1:47835/capabilities');
  expect(await local.text()).toBe('direct');
  await expect(impl('http://100.67.106.48:47835/capabilities'))
    .rejects.toThrow('pending abc123');
  // unconfigured: direct, flagged
  const bare = egressRoutedFetch({ env: {
    CASU_EGRESS_CONFIG_FILE: '/nonexistent/egress.json',
    CASU_EGRESS_TOKEN_FILE: '/nonexistent/token' }, direct });
  expect(bare.egressConfigured).toBe(false);
});

test('tunnel + bridge: socks5 through http session tunnel, denial queues pending', async () => {
  const storePath = tmpStore();
  const store = emptyStore();
  addGrant(store, { pattern: '127.0.0.1' }); // test destination only
  // hard-deny would refuse loopback; grant a tailnet-shaped host
  // and dial the echo server via injected dial instead
  store.grants = [];
  addGrant(store, { pattern: '100.83.193.83' });
  saveStore(storePath, store);
  const echo = net.createServer((c) => c.pipe(c));
  await new Promise((r) => echo.listen(0, '127.0.0.1', r));
  const echoPort = echo.address().port;
  const handle = createEgressHandler(
    { CASU_EGRESS_STORE: storePath, CASU_EGRESS_TOKEN: 'tok' },
    { dial: (host, port) => net.connect(echoPort, '127.0.0.1') });
  const srv = Bun.serve({ hostname: '127.0.0.1', port: 0,
    fetch: (req) => {
      const url = new URL(req.url);
      return handle(req, url.pathname.replace('/casu', ''), url, {});
    } });
  const bridge = await startEgressBridge({ port: 0, env: {
    CASU_EGRESS_URL: `http://127.0.0.1:${srv.port}/casu/egress`,
    CASU_EGRESS_TOKEN: 'tok' } });
  try {
    const roundTrip = (host, payload) => new Promise((resolve, reject) => {
      const c = net.connect(bridge.port, '127.0.0.1');
      const timer = setTimeout(() => reject(new Error('timeout')), 5000);
      let stage = 0; let got = Buffer.alloc(0);
      c.on('error', reject);
      c.on('connect', () => c.write(Buffer.from([5, 1, 0])));
      c.on('data', (chunk) => {
        got = Buffer.concat([got, chunk]);
        if (stage === 0 && got.length >= 2) {
          stage = 1; got = Buffer.alloc(0);
          const ip = host.split('.').map(Number);
          c.write(Buffer.from([5, 1, 0, 1, ...ip,
            (echoPort >> 8) & 255, echoPort & 255]));
        } else if (stage === 1 && got.length >= 10) {
          stage = 2; got = Buffer.alloc(0);
          c.write(payload);
        } else if (stage === 2 && got.length >= payload.length) {
          clearTimeout(timer); c.destroy();
          resolve(got.subarray(0, payload.length).toString());
        }
      });
      c.on('close', () => { if (stage < 2) {
        clearTimeout(timer); reject(new Error(`closed at stage ${stage}`)); } });
    });
    expect(await roundTrip('100.83.193.83', 'ping-through-tunnel'))
      .toBe('ping-through-tunnel');
    // ungranted destination: bridge connection dies, pending queued
    await expect(roundTrip('100.67.106.48', 'nope')).rejects.toThrow();
    const after = loadStore(storePath);
    expect(after.pending.some((x) => x.host === '100.67.106.48'
      && x.method === 'CONNECT'
      && x.suggested_pattern === '100.67.106.48')).toBe(true);
  } finally {
    bridge.close(); srv.stop(true); echo.close();
  }
});

test('grant ports: lists, ranges, wildcards, absent = all, invalid refused', () => {
  // grammar: singles + ranges, sorted/merged; blank/all = null
  expect(parsePorts('')).toBeNull();
  expect(parsePorts(null)).toBeNull();
  expect(parsePorts('all')).toBeNull();
  expect(formatPorts(parsePorts('443, 22, 8000-9000, 8443')))
    .toBe('22,443,8000-9000');
  expect(formatPorts(parsePorts('8000-8100,8050-8200'))).toBe('8000-8200');
  expect(portAllowed(parsePorts('22,8000-9000'), 22)).toBe(true);
  expect(portAllowed(parsePorts('22,8000-9000'), 8500)).toBe(true);
  expect(portAllowed(parsePorts('22,8000-9000'), 443)).toBe(false);
  expect(portAllowed(null, 65535)).toBe(true);
  for (const bad of ['0', '65536', '9000-8000', 'ssh', '22-', '-22',
      '22,,443', '1-2-3'])
    expect(() => parsePorts(bad)).toThrow();
  // pattern spelling carries ports; matchPattern honors them
  expect(parsePattern('*.example.com:22,8000-9000').ports.length).toBe(2);
  expect(matchPattern('*.example.com:22,8000-9000',
    'https://a.example.com:8500/')).toBe(true);
  expect(matchPattern('*.example.com:22,8000-9000',
    'https://a.example.com/')).toBe(false); // 443 not in list
  // host wildcard + port list: both must match, fetch and tunnel
  const store = emptyStore();
  const g = addGrant(store, { pattern: '*.example.com',
    ports: '22,8000-9000' });
  expect(g.pattern).toBe('*.example.com:22,8000-9000');
  expect(formatPorts(grantPorts(g))).toBe('22,8000-9000');
  expect(checkUrl(store, 'https://a.example.com:8500/').allowed).toBe(true);
  expect(checkUrl(store, 'https://a.example.com/').allowed).toBe(false);
  expect(checkDestination(store, 'a.example.com', 22).allowed).toBe(true);
  expect(checkDestination(store, 'a.example.com', 443).allowed).toBe(false);
  expect(checkDestination(store, 'example.com', 22).allowed).toBe(false);
  // absent port list = all ports (pre-ports grants keep meaning)
  addGrant(store, { pattern: 'plain.example.org' });
  expect(checkDestination(store, 'plain.example.org', 22).allowed).toBe(true);
  expect(checkDestination(store, 'plain.example.org', 65535).allowed)
    .toBe(true);
  // legacy row: ports only in pattern spelling, no field
  store.grants.push({ id: 'legacy-ports',
    pattern: 'old.example.net:2222' });
  expect(checkDestination(store, 'old.example.net', 2222).allowed).toBe(true);
  expect(checkDestination(store, 'old.example.net', 22).allowed).toBe(false);
  // conflicting spellings refused, agreeing spellings fine
  expect(() => addGrant(store, { pattern: 'x.example.com:22',
    ports: '443' })).toThrow('differ');
  expect(addGrant(store, { pattern: 'x.example.com:22',
    ports: '22' }).pattern).toBe('x.example.com:22');
  // tailnet wildcard still refused, ports or not
  expect(() => parsePattern('*.ts.net:22')).toThrow('tailnet wildcard');
  expect(() => addGrant(store, { pattern: '*.tail1234.ts.net',
    ports: '22' })).toThrow('tailnet wildcard');
  // pending captures port; same host, different port = own row;
  // approve with ports cleared = all ports
  const s2 = emptyStore();
  const p1 = enqueuePending(s2, { url: 'tcp://100.83.193.83:22',
    method: 'CONNECT' });
  const p2 = enqueuePending(s2, { url: 'tcp://100.83.193.83:47834',
    method: 'CONNECT' });
  expect(p2.id).not.toBe(p1.id);
  expect(p1.port).toBe(22);
  expect(p1.suggested_ports).toBe('22');
  expect(capturedPort('https://a.example.com/')).toBe(443);
  const { grant } = approvePending(s2, p1.id, { ports: '' });
  expect(grant.ports).toBeNull();
  expect(checkDestination(s2, '100.83.193.83', 47834).allowed).toBe(true);
  // denied verdict carries captured port + suggestion
  const verdict = checkDestination(emptyStore(), '100.67.106.48', 2222);
  expect(verdict.port).toBe(2222);
  expect(verdict.suggested_ports).toBe('2222');
});


test('egressClientConfig: env wins, json file, token file + default url, else null', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'egress-cfg-'));
  const jsonFile = path.join(dir, 'egress.json');
  const tokenFile = path.join(dir, 'CASU_EGRESS_TOKEN');
  const none = { CASU_EGRESS_CONFIG_FILE: jsonFile,
    CASU_EGRESS_TOKEN_FILE: tokenFile };
  expect(egressClientConfig(none)).toBeNull();
  fs.writeFileSync(tokenFile, 'file-token\n');
  const fromToken = egressClientConfig(none);
  expect(fromToken.url).toBe(EGRESS_DEFAULT_URL);
  expect(fromToken.token).toBe('file-token');
  expect(fromToken.source).toBe(tokenFile);
  fs.writeFileSync(jsonFile, JSON.stringify(
    { url: 'https://api.example.com/casu/egress/', token: 'json-token' }));
  const fromJson = egressClientConfig(none);
  expect(fromJson.url).toBe('https://api.example.com/casu/egress');
  expect(fromJson.token).toBe('json-token');
  const fromEnv = egressClientConfig({ ...none,
    CASU_EGRESS_URL: 'https://env.example.com/egress/',
    CASU_EGRESS_TOKEN: 'env-token' });
  expect(fromEnv.url).toBe('https://env.example.com/egress');
  expect(fromEnv.token).toBe('env-token');
  expect(fromEnv.source).toBe('env');
  // durable config makes the routed fetch configured with no env vars
  const impl = egressRoutedFetch({ env: none,
    direct: async () => new Response('x') });
  expect(impl.egressConfigured).toBe(true);
});
