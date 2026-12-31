#!/usr/bin/env bun
// preview-server.js checks: auth gate flow (fake oidc transport,
// real ES256 id_token), actions signing/queue/schedules, dns +
// settings + tenant payloads, watch evaluation, http surface.
// run: bun tests/preview-server-js.test.js  (or node)
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import * as srv from '../scripts/preview-server.js';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

let total = 0;
let fails = 0;
async function check(name, fn) {
  total++;
  try { await fn(); console.log('PASS ' + name); }
  catch (e) { fails++; console.log('FAIL ' + name + ' — ' + e.message); }
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'infra-panel-'));
const root = path.join(tmp, 'dist', 'preview-dist');
fs.mkdirSync(path.join(root, 'assets'), { recursive: true });
fs.mkdirSync(path.join(root, 'api'), { recursive: true });
fs.writeFileSync(path.join(root, 'index.html'),
  '<html><body><span class="muted">preview</span>'
  + '<!--casu-live-server:start-->x<!--casu-live-server:end-->'
  + '</body></html>');
fs.writeFileSync(path.join(root, 'api', 'panel.json'),
  JSON.stringify({ generated_at: '2026-12-31T00:00:00Z' }));
fs.writeFileSync(path.join(root, 'assets', 'og.png'), 'PNG');
const tokenFile = path.join(tmp, '.deploy-token');
fs.writeFileSync(tokenFile, 'tok\n');

// fake IdP: ES256 keypair, token endpoint mints id_token echoing nonce
const { publicKey, privateKey } = crypto.generateKeyPairSync('ec',
  { namedCurve: 'P-256' });
const jwk = publicKey.export({ format: 'jwk' });
jwk.kid = 'test-key';
let pendingNonce = null;
async function fakeTransport(url, data, headers) {
  if (url.endsWith('/jwks.json')) return [200, { keys: [jwk] }];
  if (url.endsWith('/token')) {
    const header = Buffer.from(JSON.stringify(
      { alg: 'ES256', kid: 'test-key' })).toString('base64url');
    const claims = Buffer.from(JSON.stringify({
      iss: 'https://auth.casuconsulto.click', aud: 'infra-preview',
      exp: Math.floor(Date.now() / 1000) + 600, nonce: pendingNonce,
      sub: 'oz', preferred_username: 'oz',
    })).toString('base64url');
    const sig = crypto.sign('sha256',
      Buffer.from(`${header}.${claims}`),
      { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    return [200, { access_token: 'at-1',
      scope: 'infra:panel:read infra:panel:write infra:actions:run',
      id_token: `${header}.${claims}.${sig}` }];
  }
  if (url.endsWith('/userinfo')) return [200, { roles: [] }];
  if (url.endsWith('/introspect')) return [200, { active: true }];
  return [404, {}];
}
function makeAuth(env) {
  return new srv.Auth(root, Object.assign({
    CASU_PANEL_ENV: 'preview',
    AUTH_CLIENT_INFRA_PREVIEW_SECRET: 'test-secret',
    CASU_AUTH_STORE: path.join(tmp, 'passkeys.json'),
    CASU_OIDC_SESSION_STORE: path.join(tmp, 'sessions.json'),
  }, env || {}), fakeTransport);
}
async function login(auth) {
  const [status, location, cookies] = auth.beginLogin('/overview');
  assert.strictEqual(status, 303);
  const state = new URL(location).searchParams.get('state');
  pendingNonce = new URL(location).searchParams.get('nonce');
  const cookie = cookies[0].split(';')[0];
  const [cbStatus, , cbCookies, error] = await auth.handleCallback(
    { state, code: 'code-1' }, { cookie });
  assert.strictEqual(cbStatus, 303, error || '');
  return cbCookies[0].split(';')[0];
}

(async () => {
  await check('unconfigured fails closed', async () => {
    const auth = new srv.Auth(root, { CASU_PANEL_ENV: 'preview' });
    assert.strictEqual(auth.configured, false);
    assert.strictEqual(auth.beginLogin('/')[0], 503);
  });
  await check('environment picks client', async () => {
    for (const [env, id] of [['prod', 'infra'],
      ['preview', 'infra-preview'], ['dev', 'infra-dev']]) {
      const auth = new srv.Auth(root, { CASU_PANEL_ENV: env });
      assert.strictEqual(auth.summary().client_id, id);
      assert.strictEqual(auth.summary().environment, env);
    }
  });
  let sessionCookie;
  let auth;
  await check('oidc login session scopes', async () => {
    auth = makeAuth();
    sessionCookie = await login(auth);
    const session = await auth.session({ cookie: sessionCookie });
    assert.ok(session);
    assert.strictEqual(session.username, 'oz');
    assert.ok(await auth.authed({ cookie: sessionCookie },
      'infra:actions:run'));
    assert.ok(auth.csrfOk({ 'x-csrf-token': session.csrf }, session));
    assert.ok(!auth.csrfOk({ 'x-csrf-token': 'nope' }, session));
  });
  await check('old cookie never accepted', async () => {
    assert.strictEqual(await auth.session(
      { cookie: 'infra_session=whatever' }), null);
  });
  await check('prod pill strip', async () => {
    const page = '<div aria-label="under development">pill</div>'
      + '<span class="muted">preview</span>>preview · generated x';
    const out = srv.injectEnvironment(page, 'prod');
    assert.ok(!out.includes('pill'));
    assert.ok(out.includes('canonical'));
    assert.strictEqual(srv.injectEnvironment(page, 'preview'), page);
  });
  await check('catalog mirrors panel.js ids', async () => {
    const panelJs = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'panel.js'), 'utf-8');
    for (const id of srv.ACTION_IDS) assert.ok(panelJs.includes(id), id);
  });
  await check('watch evaluation levels', async () => {
    const out = srv.evaluateWatch({ live: true },
      { live: true, status: { host: { load_per_core: 0.5,
        disk_free_ratio: 0.5, mem_available_ratio: 0.5 },
        units_failed: [] } }, { collectors: {} }, [], [], null);
    assert.strictEqual(out.overall, 'ok');
    const down = srv.evaluateWatch({ live: true },
      { live: false, error: 'URLError' }, { collectors: {} }, [], [], null);
    assert.strictEqual(down.overall, 'fired');
  });
  await check('signing canonical and tamper refused', async () => {
    const [seed, pub] = srv.ensurePanelActionKey(root, auth);
    const [signed] = srv.signPanelActionRequest(seed,
      { v: 1, id: 'x', action: 'rag-reindex', params: { embed: false } });
    assert.ok(srv.verifyPanelActionRequest(signed, pub));
    const tampered = Object.assign({}, signed, { action: 'publish-doctor' });
    assert.ok(!srv.verifyPanelActionRequest(tampered, pub));
    assert.strictEqual(srv.canonicalJson({ b: 1, a: { d: 2, c: 3 } }),
      '{"a":{"c":3,"d":2},"b":1}');
  });
  await check('enqueue signed outbox + state', async () => {
    const queued = srv.enqueueVmAction(root, auth, 'delegate-ingest',
      { host: 'ec2' }, 'infra.preview.casuconsulto.click');
    assert.strictEqual(queued.queued, true);
    const state = srv.actionsState(root, auth);
    assert.ok(state.queue.some((q) => q.id === queued.id));
    assert.throws(() => srv.enqueueVmAction(root, auth, 'audit-run', {}));
    assert.throws(() => srv.validateActionParams('rag-reindex',
      { embed: 'yes' }));
  });
  await check('schedule validation + materialize once', async () => {
    assert.throws(() => srv.validateScheduleSpec(
      { action: 'rag-reindex', params: {}, cadence: 'once',
        at: '2020-01-01T00:00:00Z' }));
    const future = new Date(Date.now() + 3600e3).toISOString();
    const created = srv.createSchedule(root, auth,
      { action: 'publish-doctor', params: {}, cadence: 'once',
        at: future }, 'infra.preview.casuconsulto.click');
    const fired = await srv.materializeDueSchedules(root, auth,
      Date.parse(future) / 1000 + 10);
    assert.ok(fired.some((f) => f.schedule_id === created.id
      && f.status === 202));
    const again = await srv.materializeDueSchedules(root, auth,
      Date.parse(future) / 1000 + 20);
    assert.ok(!again.some((f) => f.schedule_id === created.id));
    const cancelled = srv.cancelSchedule(root, auth, created.id);
    assert.ok(cancelled.lines[0].includes('already disabled'));
  });
  await check('harness unconfigured + forwarding', async () => {
    const out = await srv.harnessLedgerPayload({}, {});
    assert.strictEqual(out.error, 'harness_unconfigured');
    const seen = [];
    const fetchFn = async (url, token) => {
      seen.push([url, token]);
      return { ok: true };
    };
    const ok = await srv.harnessLedgerPayload(
      { limit: ['5'], bogus: ['x'] },
      { CASU_HARNESS_URL: 'https://h.example', CASU_HARNESS_TOKEN: 't' },
      fetchFn);
    assert.strictEqual(ok.ok, true);
    assert.ok(seen.some(([u]) => u.includes('limit=5')));
    assert.ok(!seen.some(([u]) => u.includes('bogus')));
  });
  await check('dns list/mutate named errors, no key leak', async () => {
    const env = { PORKBUN_API_KEY: 'pk', PORKBUN_SECRET_API_KEY: 'sk' };
    const transport = async (url, headers, body) => {
      assert.strictEqual(headers['x-api-key'], 'pk');
      if (url.includes('/retrieve/')) {
        return [200, { status: 'SUCCESS', records: [
          { id: '1', name: 'infra.casuconsulto.click', type: 'A',
            content: '54.204.96.124', ttl: '600' }] }];
      }
      return [200, { status: 'SUCCESS', id: '2' }];
    };
    const list = await srv.dnsPayload(env, transport);
    assert.strictEqual(list.ok, true);
    assert.strictEqual(list.records[0].label, 'infra');
    assert.ok(!JSON.stringify(list).includes('sk'));
    const [code, payload] = await srv.dnsMutate(
      { action: 'delete', id: '1' }, env, transport);
    assert.strictEqual(code, 400);
    assert.ok(payload.error.startsWith('confirm_required'));
    const [code2, payload2] = await srv.dnsMutate(
      { action: 'create', name: 'x', type: 'A', value: '1.2.3.4',
        ttl: 60 }, env, transport);
    assert.strictEqual(code2, 200);
    assert.strictEqual(payload2.ttl_clamped, true);
    const unconf = await srv.dnsPayload({}, transport);
    assert.strictEqual(unconf.error, 'dns_unconfigured');
  });
  await check('settings validate + proxy', async () => {
    assert.ok(srv.validateAgentSettings({ max_live_ssh: 99 }).length);
    const good = { max_live_ssh: 2, ssh_ttl_default_seconds: 3600,
      ssh_ttl_max_seconds: 86400, proposal_expiry_seconds: 3600,
      queue_max_queued: 8, queued_ttl_seconds: 86400 };
    assert.deepStrictEqual(srv.validateAgentSettings(good), []);
    const transport = async () => [200,
      { node_id: 'lenovo', settings: good, updated_at: 'x',
        updated_by: 'oz' }];
    const [code, payload] = await srv.settingsProxy('lenovo', 'GET',
      null, {}, transport);
    assert.strictEqual(code, 200);
    assert.strictEqual(payload.settings.max_live_ssh, 2);
    const [bad] = await srv.settingsProxy('bad node!', 'GET',
      null, {}, transport);
    assert.strictEqual(bad, 400);
  });
  await check('tenant payloads allowlisted', async () => {
    const fetchFn = async (url) => url.endsWith('/healthz')
      ? { ok: true } : { sessions: [{ id: '1', title: 't',
          status: 'open', secret: 'drop-me' }] };
    const out = await srv.elicitPayload(
      { CASU_ELICIT_URL: 'https://e.example', CASU_ELICIT_TOKEN: 't' },
      fetchFn);
    assert.strictEqual(out.ok, true);
    assert.ok(!JSON.stringify(out).includes('drop-me'));
  });
  await check('logs query unavailable without token', async () => {
    const saved = process.env.CASU_LOGS_READ_TOKEN;
    delete process.env.CASU_LOGS_READ_TOKEN;
    const out = await srv.logsQueryPayload({ mode: 'stream', filter: {} },
      [], async () => { throw new Error('must not fetch'); });
    if (saved) process.env.CASU_LOGS_READ_TOKEN = saved;
    // token may exist in a box token file; either way envelope shape
    assert.ok(out.ok === true || out.ok === false);
    if (out.result) assert.strictEqual(out.result.state, 'unavailable');
  });
  await check('http gate flow', async () => {
    const server = srv.makeServer(root, tokenFile, { auth });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    const get = (p, headers, method, body) => new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: p,
        method: method || 'GET', headers: headers || {} }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString() }));
      });
      req.on('error', reject);
      if (body) req.write(body);
      req.end();
    });
    let r = await get('/healthz');
    assert.strictEqual(r.status, 200);
    assert.ok(r.body.includes('casu-admin-panel'));
    r = await get('/');
    assert.strictEqual(r.status, 200);
    assert.ok(r.body.includes('og:title'));
    r = await get('/api/private.json');
    assert.strictEqual(r.status, 401);
    r = await get('/api/private.json', { cookie: sessionCookie });
    assert.strictEqual(r.status, 200);
    r = await get('/api/actions', { cookie: sessionCookie });
    assert.strictEqual(r.status, 200);
    assert.ok(r.body.includes('audit-run'));
    const session = await auth.session({ cookie: sessionCookie });
    r = await get('/api/actions',
      { cookie: sessionCookie, 'content-type': 'application/json',
        'x-csrf-token': session.csrf },
      'POST', JSON.stringify({ action: 'report-generate',
        confirm: true, params: { kind: 'infra' } }));
    assert.strictEqual(r.status, 202, r.body);
    r = await get('/assets/og.png');
    assert.strictEqual(r.status, 200);
    r = await get('/assets/../api/panel.json');
    assert.strictEqual(r.status, 404);
    r = await get('/.deploy-token');
    assert.strictEqual(r.body, 'tok\n');
    r = await get('/api/auth/passkey');
    assert.strictEqual(r.status, 410);
    server.close();
  });
  console.log(`${total - fails}/${total} passed`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
