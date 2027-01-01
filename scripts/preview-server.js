#!/usr/bin/env bun
// casu infra panel server — javascript port of
// scripts/preview-server.py (oz call 2026-12-31 python -> js;
// python kept beside as rollback). infra is one project; prod /
// preview / dev are environments of it (logical separation:
// subdomain/unit/dir/token on the same host), served by this same
// component. prod instance stays resident; preview/dev instances
// are on-demand socket-activated tenants (IDLE_EXIT_SECONDS).
// live data at request time from both host bundles + registry/
// doctor + audit, login required (unified auth oidc-lite, see
// oidc-client.js), panel actions (panel-side immediate + signed
// vm queue + schedules), dns editor, agent settings proxy,
// harness/elicit/vault/go/progress tenants, central logs.
// secrets server-side only, named error states, never fabricated.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { OidcClient, scopeAllowed } from './oidc-client.js';

const BASE = process.env.CASU_SERVER_BASE || 'https://api.casuconsulto.click/casu';
const CLOUDZY_BASE = process.env.CASU_CLOUDZY_BASE
  || 'https://casu-host.preview.casuconsulto.click';
const HOST_BASES = { ec2: BASE, cloudzy: CLOUDZY_BASE };
const TAB_SLUGS = new Set(['overview', 'dashboard', 'estate', 'admin',
  'datastore', 'doctor', 'git-discord', 'projects', 'problems',
  'server-ec2', 'aws', 'server-cloudzy', 'migration', 'host-audit',
  'actions', 'settings', 'dns', 'rag', 'audit', 'progress', 'limits',
  'errors', 'logs', 'queue', 'lifecycle', 'reference',
  'environments', 'workpaths', 'kb']);
const ENDPOINTS = ['status', 'structure', 'processes', 'stores', 'logs', 'units'];
const cache = { at: 0, bundle: null, bundles: null };

function nowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}
function isoOf(epochSeconds) {
  return new Date(epochSeconds * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}
// python round(): ties to even.
function pyRound(x) {
  const f = Math.floor(x);
  if (x - f > 0.5) return f + 1;
  if (x - f < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}
// python json.dumps(..., indent=2) shape + ensure_ascii escaping.
function pyJson(obj, indent) {
  const text = indent ? JSON.stringify(obj, null, indent) : JSON.stringify(obj);
  return text.replace(/[\u007f-\uffff]/g, (c) =>
    '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}
function esc(v) {
  return String(v === null || v === undefined ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
}
function localTimeLabel(iso) {
  try {
    const dt = new Date(String(iso).replace(/Z$/, '+00:00'));
    if (Number.isNaN(dt.getTime())) return 'unknown';
    const parts = {};
    for (const p of new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Chicago', month: 'short', day: 'numeric',
      year: 'numeric', hour: 'numeric', minute: '2-digit',
      hour12: true, timeZoneName: 'short',
    }).formatToParts(dt)) parts[p.type] = p.value;
    return `${parts.month} ${parts.day}, ${parts.year}, ${parts.hour}:${parts.minute} ${parts.dayPeriod} ${parts.timeZoneName}`.toLowerCase();
  } catch (e) { return 'unknown'; }
}

function httpError(status) {
  const e = new Error('http ' + status);
  e.name = 'HTTPError';
  e.status = status;
  return e;
}
async function fetchJsonUrl(url, timeoutS, headers) {
  let resp;
  try {
    resp = await fetch(url, {
      headers: Object.assign({
        'cache-control': 'no-cache', 'user-agent': 'casu-panel-preview',
      }, headers || {}),
      signal: AbortSignal.timeout((timeoutS || 4) * 1000),
    });
  } catch (e) {
    if (e.name === 'TimeoutError' || e.name === 'AbortError') {
      const t = new Error('timeout');
      t.name = 'TimeoutError';
      throw t;
    }
    const u = new Error(e.message);
    u.name = 'URLError';
    throw u;
  }
  if (!resp.ok) throw httpError(resp.status);
  try {
    return JSON.parse(await resp.text());
  } catch (e) {
    const j = new Error(e.message);
    j.name = 'JSONDecodeError';
    throw j;
  }
}

async function fetchBundle(label, base) {
  try {
    const entries = await Promise.all(ENDPOINTS.map(async (name) =>
      [name, await fetchJsonUrl(`${base}/${name}.json`, 4)]));
    const bundle = Object.fromEntries(entries);
    Object.assign(bundle, { label, endpoint: `${base}/status.json`,
      fetched_at: nowIso(), live: true, freshness_seconds: 0 });
    return bundle;
  } catch (e) {
    return { label, endpoint: `${base}/status.json`, fetched_at: nowIso(),
      live: false, error: e.name };
  }
}
async function fetchAudit(label) {
  const base = HOST_BASES[label];
  try {
    const data = await fetchJsonUrl(`${base}/audit.json`, 4);
    return Object.assign({ label, live: true, fetched_at: nowIso() }, data);
  } catch (e) {
    return { label, live: false, fetched_at: nowIso(), error: e.name,
      collectors: {} };
  }
}
async function fetchRegistryDoctor() {
  const errors = [];
  for (const label of ['cloudzy', 'ec2']) {
    try {
      const data = await fetchJsonUrl(
        `${HOST_BASES[label]}/registry-doctor.json`, 4);
      data.fetched_from = label;
      data.fetched_at = nowIso();
      return data;
    } catch (e) { errors.push(`${label}:${e.name}`); }
  }
  return { ok: false, live: false, stale: true, generated_at: null,
    age_seconds: null, error: errors.join(','), fetched_at: nowIso() };
}
async function fetchLiveBundles(cacheSeconds) {
  const ttl = cacheSeconds === undefined ? 5 : cacheSeconds;
  const now = Date.now() / 1000;
  if (cache.bundles && now - cache.at < ttl) return cache.bundles;
  const [ec2, cloudzy, auditEc2, auditCloudzy, registryDoctor] =
    await Promise.all([
      fetchBundle('ec2', HOST_BASES.ec2),
      fetchBundle('cloudzy', HOST_BASES.cloudzy),
      fetchAudit('ec2'), fetchAudit('cloudzy'), fetchRegistryDoctor(),
    ]);
  const bundles = { ec2, cloudzy, registry_doctor: registryDoctor,
    audit: { ec2: auditEc2, cloudzy: auditCloudzy } };
  cache.at = now;
  cache.bundles = bundles;
  cache.bundle = ec2;
  return bundles;
}

// ---- tenant payloads (harness/elicit/progress/vault/go) ----------
const HARNESS_FILTER_PARAMS = ['limit', 'offset', 'provider', 'family',
  'model', 'status', 'turn_type', 'client', 'since', 'until', 'q'];
const HARNESS_TIMEOUT_S = 5;

async function fetchHarnessJson(url, token, timeoutS) {
  return fetchJsonUrl(url, timeoutS || HARNESS_TIMEOUT_S,
    { authorization: `Bearer ${token}` });
}
function harnessErrorName(exc, part) {
  if (exc && exc.name === 'HTTPError') return `harness_${part}_http_${exc.status}`;
  if (exc && exc.name === 'TimeoutError') return `harness_${part}_timeout`;
  return `harness_${part}_unreachable`;
}
function isHttpUrl(s) {
  try {
    const u = new URL(s);
    return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.host);
  } catch (e) { return false; }
}
async function parallelHalves(fetchFn, urls) {
  const got = {};
  const errors = {};
  await Promise.all(Object.entries(urls).map(async ([part, url]) => {
    try { got[part] = await fetchFn(url); }
    catch (e) { errors[part] = e; }
  }));
  return [got, errors];
}

async function harnessLedgerPayload(params, env, fetchFn) {
  const e = env || process.env;
  const fetchH = fetchFn || fetchHarnessJson;
  const forwarded = {};
  for (const name of HARNESS_FILTER_PARAMS) {
    const raw = (params || {})[name];
    const value = Array.isArray(raw) && raw.length ? raw[0] : raw;
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      forwarded[name] = String(value);
    }
  }
  const base = (e.CASU_HARNESS_URL || '').trim().replace(/\/$/, '');
  const token = (e.CASU_HARNESS_TOKEN || '').trim();
  const out = { ok: false, v: 1, generated_at: nowIso(),
    filters: forwarded, report: null, ledger: null };
  const missing = [['CASU_HARNESS_URL', base], ['CASU_HARNESS_TOKEN', token]]
    .filter(([, v]) => !v).map(([n]) => n);
  if (missing.length) {
    out.error = 'harness_unconfigured';
    out.detail = 'not set on panel host: ' + missing.join(', ');
    return out;
  }
  if (!isHttpUrl(base)) {
    out.error = 'harness_unconfigured';
    out.detail = 'CASU_HARNESS_URL is not an http(s) url';
    return out;
  }
  let ledgerUrl = `${base}/api/infra/ledger`;
  const qs = new URLSearchParams(forwarded).toString();
  if (qs) ledgerUrl += '?' + qs;
  const [results, rawErrors] = await parallelHalves(
    (url) => fetchH(url, token),
    { report: `${base}/api/infra/report`, ledger: ledgerUrl });
  const errors = {};
  for (const [part, exc] of Object.entries(rawErrors)) {
    errors[part] = harnessErrorName(exc, part);
  }
  out.report = results.report !== undefined ? results.report : null;
  out.ledger = results.ledger !== undefined ? results.ledger : null;
  if (Object.keys(errors).length) {
    out.error = errors.ledger || errors.report;
    out.detail = ['report', 'ledger'].filter((p) => errors[p])
      .map((p) => errors[p]).join('; ');
    return out;
  }
  out.ok = true;
  return out;
}

function tenantBase(e, urlVar, tokenVar, prefix) {
  const base = (e[urlVar] || '').trim().replace(/\/$/, '');
  const token = (e[tokenVar] || '').trim();
  const missing = [[urlVar, base], [tokenVar, token]]
    .filter(([, v]) => !v).map(([n]) => n);
  if (missing.length) {
    return { error: `${prefix}_unconfigured`,
      detail: 'not set on panel host: ' + missing.join(', ') };
  }
  if (!isHttpUrl(base)) {
    return { error: `${prefix}_unconfigured`,
      detail: `${urlVar} is not an http(s) url` };
  }
  return { base, token };
}

async function elicitPayload(env, fetchFn) {
  const e = env || process.env;
  const fetchH = fetchFn || fetchHarnessJson;
  const out = { ok: false, v: 1, generated_at: nowIso(),
    health: null, sessions: null };
  const cfg = tenantBase(e, 'CASU_ELICIT_URL', 'CASU_ELICIT_TOKEN', 'elicit');
  if (cfg.error) { Object.assign(out, cfg); return out; }
  const [got, rawErrors] = await parallelHalves(
    (url) => fetchH(url, cfg.token),
    { health: `${cfg.base}/healthz`, sessions: `${cfg.base}/api/sessions` });
  const errors = {};
  for (const [part, exc] of Object.entries(rawErrors)) {
    errors[part] = harnessErrorName(exc, `elicit_${part}`);
  }
  out.health = got.health !== undefined ? got.health : null;
  try {
    const body = got.sessions;
    if (body === undefined) throw new Error('sessions fetch failed');
    const sessions = body && typeof body === 'object' ? body.sessions : null;
    if (!Array.isArray(sessions)) {
      errors.sessions = 'elicit_sessions_bad_shape';
    } else {
      out.sessions = sessions.map((x) => Object.fromEntries(
        ['id', 'title', 'status', 'created_by', 'progress',
          'created_at', 'updated_at'].map((k) =>
          [k, x[k] !== undefined ? x[k] : null])));
    }
  } catch (exc) {
    errors.sessions = harnessErrorName(exc, 'elicit_sessions');
  }
  if (Object.keys(errors).length) {
    out.error = errors.sessions || errors.health;
    out.detail = ['health', 'sessions'].filter((k) => errors[k])
      .map((k) => errors[k]).join('; ');
    return out;
  }
  out.ok = true;
  return out;
}

async function progressPayload(env, fetchFn) {
  const e = env || process.env;
  const fetchH = fetchFn || fetchHarnessJson;
  const base = (e.CASU_PROGRESS_URL || 'https://api.casuconsulto.click/casu')
    .trim().replace(/\/$/, '');
  const token = (e.CASU_PROGRESS_TOKEN || '').trim();
  const out = { ok: false, v: 1, generated_at: nowIso(),
    records: null, aggregate: null };
  if (!token) {
    out.error = 'progress_unconfigured';
    out.detail = 'not set on panel host: CASU_PROGRESS_TOKEN';
    return out;
  }
  try {
    const body = await fetchH(`${base}/progress.json`, token);
    if (!body || typeof body !== 'object' || !body.ok) {
      throw new Error('progress fetch failed');
    }
    out.ok = true;
    out.records = body.records !== undefined ? body.records : null;
    out.aggregate = body.aggregate !== undefined ? body.aggregate : null;
    out.central_generated_at = body.generated_at !== undefined
      ? body.generated_at : null;
  } catch (exc) {
    out.error = harnessErrorName(exc, 'progress');
    out.detail = 'central progress apparatus unreachable';
  }
  return out;
}

async function vaultPayload(env, fetchFn) {
  const e = env || process.env;
  const fetchH = fetchFn || fetchHarnessJson;
  const out = { ok: false, v: 1, generated_at: nowIso(),
    doctor: null, requests: null };
  const cfg = tenantBase(e, 'CASU_VAULT_URL', 'CASU_VAULT_TOKEN', 'vault');
  if (cfg.error) { Object.assign(out, cfg); return out; }
  const [got, rawErrors] = await parallelHalves(
    (url) => fetchH(url, cfg.token),
    { doctor: `${cfg.base}/api/doctor`, requests: `${cfg.base}/api/requests` });
  const errors = {};
  for (const [part, exc] of Object.entries(rawErrors)) {
    errors[part] = harnessErrorName(exc, `vault_${part}`);
  }
  out.doctor = got.doctor !== undefined ? got.doctor : null;
  try {
    const body = got.requests;
    if (body === undefined) throw new Error('requests fetch failed');
    const requests = body && typeof body === 'object' ? body.requests : null;
    if (!Array.isArray(requests)) {
      errors.requests = 'vault_requests_bad_shape';
    } else {
      out.requests = requests
        .filter((x) => x && typeof x === 'object')
        .map((x) => Object.assign(
          Object.fromEntries(['id', 'name', 'purpose', 'status',
            'recipient', 'scope', 'created_at', 'expires_at', 'filled_at']
            .map((k) => [k, x[k] !== undefined ? x[k] : null])),
          { fields: (x.fields || [])
              .filter((f) => f && typeof f === 'object')
              .map((f) => Object.fromEntries(
                ['name', 'label', 'kind', 'required']
                  .map((k) => [k, f[k] !== undefined ? f[k] : null]))) }));
    }
  } catch (exc) {
    errors.requests = harnessErrorName(exc, 'vault_requests');
  }
  if (Object.keys(errors).length) {
    out.error = errors.requests || errors.doctor;
    out.detail = ['doctor', 'requests'].filter((k) => errors[k])
      .map((k) => errors[k]).join('; ');
    return out;
  }
  out.ok = true;
  return out;
}

async function fetchPublicJson(url, token, timeoutS) {
  return fetchJsonUrl(url, timeoutS || HARNESS_TIMEOUT_S);
}
async function goPayload(env, fetchFn) {
  const e = env || process.env;
  const fetchP = fetchFn || fetchPublicJson;
  const base = (e.CASU_GO_URL || '').trim().replace(/\/$/, '');
  const out = { ok: false, v: 1, generated_at: nowIso(),
    health: null, auth: null };
  if (!base) {
    out.error = 'go_unconfigured';
    out.detail = 'not set on panel host: CASU_GO_URL';
    return out;
  }
  if (!isHttpUrl(base)) {
    out.error = 'go_unconfigured';
    out.detail = 'CASU_GO_URL is not an http(s) url';
    return out;
  }
  const [got, rawErrors] = await parallelHalves(
    (url) => fetchP(url, null),
    { health: `${base}/healthz`, auth: `${base}/api/auth` });
  const errors = {};
  for (const [part, exc] of Object.entries(rawErrors)) {
    errors[part] = harnessErrorName(exc, `go_${part}`);
  }
  const health = got.health;
  if (health && typeof health === 'object' && health.ok) {
    out.health = Object.fromEntries(['ok', 'service', 'auth_configured']
      .map((k) => [k, health[k] !== undefined ? health[k] : null]));
  } else if (!errors.health) errors.health = 'go_health_bad_shape';
  const auth = got.auth;
  if (auth && typeof auth === 'object'
      && typeof auth.configured === 'boolean') {
    const enrolled = auth.enrolled_by_rp;
    out.auth = {
      configured: auth.configured,
      enrolled_by_rp: enrolled && typeof enrolled === 'object'
        ? Object.fromEntries(Object.entries(enrolled)
            .filter(([, v]) => typeof v === 'number')
            .map(([k, v]) => [String(k), Math.trunc(v)]))
        : {},
      rp_id: auth.rp_id !== undefined ? auth.rp_id : null,
    };
  } else if (!errors.auth) errors.auth = 'go_auth_bad_shape';
  if (Object.keys(errors).length) {
    out.error = errors.health || errors.auth;
    out.detail = ['health', 'auth'].filter((k) => errors[k])
      .map((k) => errors[k]).join('; ');
    return out;
  }
  out.ok = true;
  return out;
}

// ---- agent settings proxy -----------------------------------------
const SETTINGS_RELAY_DEFAULT = 'https://mcp.casuconsulto.click/local-agent/relay/v1';
const SETTINGS_TIMEOUT_S = 10;
const SETTINGS_BOUNDS = {
  max_live_ssh: [1, 8],
  ssh_ttl_default_seconds: [60, 86400],
  ssh_ttl_max_seconds: [60, 604800],
  proposal_expiry_seconds: [60, 86400],
  queue_max_queued: [1, 64],
  queued_ttl_seconds: [60, 604800],
};
function validateAgentSettings(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return ['settings object required'];
  }
  const errors = [];
  for (const [field, [lo, hi]] of Object.entries(SETTINGS_BOUNDS)) {
    const v = settings[field];
    if (!Number.isInteger(v)) errors.push(`${field}: whole number required`);
    else if (v < lo || v > hi) errors.push(`${field}: ${lo}-${hi}`);
  }
  const extra = Object.keys(settings)
    .filter((k) => !(k in SETTINGS_BOUNDS)).sort();
  if (extra.length) errors.push('unknown settings: ' + extra.join(', '));
  if (!errors.length
      && settings.ssh_ttl_default_seconds > settings.ssh_ttl_max_seconds) {
    errors.push('ssh_ttl_default_seconds above ssh_ttl_max_seconds');
  }
  return errors;
}
async function settingsTransport(method, url, token, body, timeoutS) {
  const headers = { 'cache-control': 'no-cache',
    'user-agent': 'casu-panel-preview' };
  let payload;
  if (body !== null && body !== undefined) {
    payload = JSON.stringify(body);
    headers['content-type'] = 'application/json';
  }
  if (token) headers.authorization = `Bearer ${token}`;
  const resp = await fetch(url, { method, headers, body: payload,
    signal: AbortSignal.timeout(timeoutS * 1000) });
  let data = {};
  try { data = JSON.parse(await resp.text() || '{}'); } catch (e) { data = {}; }
  return [resp.status, data];
}
async function settingsProxy(nodeId, method, body, env, transport) {
  method = method || 'GET';
  const e = env || process.env;
  const send = transport || settingsTransport;
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(nodeId || '')) {
    return [400, { ok: false, error: 'settings_bad_node',
      detail: 'node id required' }];
  }
  let settings = null;
  if (method === 'PUT') {
    const raw = body && typeof body === 'object' ? body.settings : null;
    const errors = validateAgentSettings(raw);
    if (errors.length) {
      return [400, { ok: false, error: 'settings_invalid',
        detail: errors.join('; ') }];
    }
    settings = Object.fromEntries(Object.keys(SETTINGS_BOUNDS)
      .map((k) => [k, raw[k]]));
  }
  const base = (e.CASU_SETTINGS_RELAY_URL || SETTINGS_RELAY_DEFAULT)
    .trim().replace(/\/$/, '');
  if (!isHttpUrl(base)) {
    return [503, { ok: false, error: 'settings_unconfigured',
      detail: 'CASU_SETTINGS_RELAY_URL is not an http(s) url' }];
  }
  const token = (e.CASU_SETTINGS_TOKEN || '').trim();
  const url = `${base}/page/settings/${encodeURIComponent(nodeId)}`;
  const upstreamBody = method === 'PUT'
    ? { node_id: nodeId, settings } : null;
  let code; let data;
  try {
    [code, data] = await send(method, url, token, upstreamBody,
      SETTINGS_TIMEOUT_S);
  } catch (exc) {
    const name = exc.name === 'TimeoutError' || exc.name === 'AbortError'
      ? 'settings_timeout' : 'settings_unreachable';
    return [502, { ok: false, error: name,
      detail: 'relay settings endpoint did not answer' }];
  }
  if (code === 404) {
    return [404, { ok: false, error: 'settings_node_unknown',
      detail: `no settings for node ${nodeId}` }];
  }
  if (!(code >= 200 && code < 300)) {
    const detail = data && typeof data === 'object' ? data.error : null;
    return [502, { ok: false, error: `settings_relay_http_${code}`,
      detail: detail ? String(detail).slice(0, 200)
        : 'relay refused the settings request' }];
  }
  const got = data && typeof data === 'object' ? data.settings : null;
  const errors = validateAgentSettings(got);
  if (errors.length || (data.node_id !== undefined && data.node_id !== null
      && data.node_id !== nodeId)) {
    return [502, { ok: false, error: 'settings_bad_shape',
      detail: errors.join('; ') || 'relay answered for a different node' }];
  }
  return [200, { ok: true, node_id: nodeId,
    settings: Object.fromEntries(Object.keys(SETTINGS_BOUNDS)
      .map((k) => [k, got[k]])),
    updated_at: data.updated_at !== undefined ? data.updated_at : null,
    updated_by: data.updated_by !== undefined ? data.updated_by : null }];
}

// ---- dns editor ----------------------------------------------------
const DNS_ZONE_DEFAULT = 'casuconsulto.click';
const PORKBUN_BASE_DEFAULT = 'https://api.porkbun.com/api/json/v3';
const DNS_RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'TXT', 'MX', 'NS', 'ALIAS',
  'SRV', 'TLSA', 'CAA', 'HTTPS', 'SVCB', 'SSHFP'];
const DNS_MIN_TTL = 600;
const DNS_TIMEOUT_S = 15;
const DNS_LABEL = /^_?[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?$/;

class DnsFailure extends Error {
  constructor(status, error, detail) {
    super(error);
    this.status = status;
    this.error = error;
    this.detail = detail || null;
  }
}
function dnsConfig(env) {
  const e = env || process.env;
  const zone = (e.CASU_DNS_ZONE || DNS_ZONE_DEFAULT).trim()
    .toLowerCase().replace(/\.$/, '');
  const base = (e.CASU_PORKBUN_BASE || PORKBUN_BASE_DEFAULT).trim()
    .replace(/\/$/, '');
  const apiKey = (e.PORKBUN_API_KEY || '').trim();
  const secret = (e.PORKBUN_SECRET_API_KEY || '').trim();
  const missing = [['PORKBUN_API_KEY', apiKey],
    ['PORKBUN_SECRET_API_KEY', secret]].filter(([, v]) => !v)
    .map(([n]) => n);
  if (missing.length) {
    throw new DnsFailure(503, 'dns_unconfigured',
      'not set on panel host: ' + missing.join(', '));
  }
  if (!zone || zone.length > 253
      || !zone.split('.').every((label) => DNS_LABEL.test(label))) {
    throw new DnsFailure(503, 'dns_unconfigured',
      'CASU_DNS_ZONE is not a valid zone name');
  }
  let baseOk = false;
  try {
    const u = new URL(base);
    baseOk = u.protocol === 'https:' && Boolean(u.host);
  } catch (err) { baseOk = false; }
  if (!baseOk) {
    throw new DnsFailure(503, 'dns_unconfigured',
      'CASU_PORKBUN_BASE is not an https url');
  }
  return [zone, base, apiKey, secret];
}
async function porkbunTransport(url, headers, body, timeoutS) {
  const resp = await fetch(url, {
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/json',
      'user-agent': 'casu-panel-preview' }, headers),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutS * 1000),
  });
  const raw = await resp.text();
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch (e) { data = {}; }
  return [resp.status, data];
}
async function porkbunCall(op, pathSuffix, body, env, transport) {
  const [zone, base, apiKey, secret] = dnsConfig(env);
  const send = transport || porkbunTransport;
  let status; let data;
  try {
    [status, data] = await send(`${base}/${pathSuffix}`,
      { 'x-api-key': apiKey, 'x-secret-api-key': secret }, body,
      DNS_TIMEOUT_S);
  } catch (exc) {
    if (exc.name === 'TimeoutError' || exc.name === 'AbortError') {
      throw new DnsFailure(502, `dns_${op}_timeout`);
    }
    throw new DnsFailure(502, `dns_${op}_unreachable`);
  }
  if (!data || typeof data !== 'object') data = {};
  if (status !== 200) throw new DnsFailure(502, `dns_${op}_http_${status}`);
  if (data.status !== 'SUCCESS') throw new DnsFailure(502, `dns_${op}_failed`);
  return [zone, data];
}
function dnsLabel(name, zone) {
  if (name === null || name === undefined) name = '';
  if (typeof name !== 'string') {
    throw new DnsFailure(400, 'dns_name_invalid: name must be a string');
  }
  let label = name.trim().toLowerCase().replace(/\.$/, '');
  if (label === '' || label === '@' || label === zone) return '';
  if (label.endsWith('.' + zone)) label = label.slice(0, -(zone.length + 1));
  const labels = label.split('.');
  const ok = label.length <= 253 && labels.every((part, i) =>
    (part === '*' && i === 0)
    || (part.length <= 63 && DNS_LABEL.test(part)));
  if (!ok) {
    throw new DnsFailure(400,
      `dns_name_invalid: '${label}' is not a label in ${zone} (use @ for apex)`);
  }
  return label;
}
function dnsInt(value, field) {
  if (typeof value === 'boolean') {
    throw new DnsFailure(400, `dns_${field}_invalid: integer required`);
  }
  if (typeof value === 'number' && Number.isInteger(value)) value = value;
  else if (typeof value === 'string' && /^[0-9]+$/.test(value.trim())) {
    value = parseInt(value.trim(), 10);
  }
  if (!Number.isInteger(value)) {
    throw new DnsFailure(400, `dns_${field}_invalid: integer required`);
  }
  return value;
}
function validateDnsRecord(body, zone) {
  const rtype = typeof body.type === 'string'
    ? body.type.trim().toUpperCase() : '';
  if (!DNS_RECORD_TYPES.includes(rtype)) {
    throw new DnsFailure(400, 'dns_type_invalid: type must be one of '
      + DNS_RECORD_TYPES.join(' '));
  }
  let value = body.value;
  if (typeof value !== 'string' || !value.trim()) {
    throw new DnsFailure(400, 'dns_value_invalid: value required');
  }
  value = value.trim();
  if (value.length > 4096
      || [...value].some((c) => c.codePointAt(0) < 32
        || c.codePointAt(0) === 127)) {
    throw new DnsFailure(400, 'dns_value_invalid: value too long or '
      + 'contains control characters');
  }
  const ttl = body.ttl === null || body.ttl === undefined
    ? DNS_MIN_TTL : dnsInt(body.ttl, 'ttl');
  if (ttl < 0 || ttl > 2 ** 31 - 1) {
    throw new DnsFailure(400, 'dns_ttl_invalid: ttl out of range');
  }
  const clamped = ttl < DNS_MIN_TTL;
  const record = { zone, name: dnsLabel(body.name, zone), type: rtype,
    value, ttl: Math.max(DNS_MIN_TTL, ttl) };
  if (body.priority !== null && body.priority !== undefined) {
    const priority = dnsInt(body.priority, 'priority');
    if (priority < 0 || priority > 65535) {
      throw new DnsFailure(400, 'dns_priority_invalid: 0-65535 required');
    }
    record.priority = priority;
  }
  return [record, clamped];
}
function dnsRecordOut(record) {
  const label = record.name;
  const out = { zone: record.zone, label,
    name: label ? `${label}.${record.zone}` : record.zone,
    type: record.type, value: record.value, ttl: record.ttl };
  if (record.id !== null && record.id !== undefined) out.id = String(record.id);
  if (record.priority !== null && record.priority !== undefined) {
    out.priority = record.priority;
  }
  return out;
}
async function dnsPayload(env, transport) {
  const out = { ok: false, v: 1, generated_at: nowIso(),
    provider: 'porkbun', zone: null, records: [] };
  let zone; let data;
  try {
    [zone] = dnsConfig(env);
    out.zone = zone;
    [, data] = await porkbunCall('list',
      `dns/retrieve/${encodeURIComponent(zone)}`, {}, env, transport);
  } catch (exc) {
    if (exc instanceof DnsFailure) {
      out.error = exc.error;
      if (exc.detail) out.detail = exc.detail;
      return out;
    }
    throw exc;
  }
  const raw = data.records;
  if (!Array.isArray(raw)) { out.error = 'dns_list_bad_shape'; return out; }
  const records = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    let ttl = parseInt(item.ttl || DNS_MIN_TTL, 10);
    if (Number.isNaN(ttl)) ttl = DNS_MIN_TTL;
    let priority = null;
    if (item.prio !== null && item.prio !== undefined && item.prio !== '') {
      priority = parseInt(item.prio, 10);
      if (Number.isNaN(priority)) priority = null;
    }
    const name = String(item.name || zone).trim().toLowerCase()
      .replace(/\.$/, '');
    const label = name === zone ? ''
      : (name.endsWith('.' + zone) ? name.slice(0, -(zone.length + 1)) : name);
    records.push(dnsRecordOut({ zone, name: label,
      type: String(item.type || '').toUpperCase(),
      value: String(item.content || ''), ttl,
      id: item.id !== undefined ? item.id : null, priority }));
  }
  records.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1
    : a.type < b.type ? -1 : a.type > b.type ? 1
    : a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
  out.ok = true;
  out.records = records;
  out.count = records.length;
  return out;
}
async function dnsMutate(body, env, transport) {
  try {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new DnsFailure(400, 'dns_body_invalid: object required');
    }
    const allowed = new Set(['action', 'id', 'name', 'type', 'value',
      'ttl', 'priority', 'confirm']);
    const unknown = Object.keys(body).filter((k) => !allowed.has(k)).sort();
    if (unknown.length) {
      throw new DnsFailure(400, 'dns_fields_invalid: unknown fields '
        + unknown.join(', '));
    }
    const action = body.action;
    if (!['create', 'edit', 'delete'].includes(action)) {
      throw new DnsFailure(400, 'dns_action_invalid: action must be '
        + 'create, edit, or delete');
    }
    if (['edit', 'delete'].includes(action) && body.confirm !== true) {
      throw new DnsFailure(400, 'confirm_required: dns edit/delete '
        + 'need an explicit confirm step (confirm:true)');
    }
    const [zone] = dnsConfig(env);
    let recordId = body.id;
    if (['edit', 'delete'].includes(action)) {
      if (Number.isInteger(recordId)) recordId = String(recordId);
      if (typeof recordId !== 'string'
          || !/^[A-Za-z0-9_-]+$/.test(recordId.trim())) {
        throw new DnsFailure(400, `dns_id_invalid: ${action} requires `
          + 'a record id from the zone list');
      }
      recordId = recordId.trim();
    }
    if (action === 'delete') {
      await porkbunCall('delete',
        `dns/delete/${encodeURIComponent(zone)}/${encodeURIComponent(recordId)}`,
        {}, env, transport);
      return [200, { ok: true, action, zone, id: recordId, deleted: true }];
    }
    const [record, clamped] = validateDnsRecord(body, zone);
    const porkbunBody = { name: record.name, type: record.type,
      content: record.value, ttl: String(record.ttl) };
    if (record.priority !== undefined) {
      porkbunBody.prio = String(record.priority);
    }
    if (action === 'create') {
      const [, data] = await porkbunCall('create',
        `dns/create/${encodeURIComponent(zone)}`, porkbunBody, env, transport);
      if (data.id !== null && data.id !== undefined) record.id = data.id;
    } else {
      await porkbunCall('edit',
        `dns/edit/${encodeURIComponent(zone)}/${encodeURIComponent(recordId)}`,
        porkbunBody, env, transport);
      record.id = recordId;
    }
    const payload = { ok: true, action, zone,
      record: dnsRecordOut(record) };
    if (record.id !== null && record.id !== undefined) {
      payload.id = String(record.id);
    }
    if (clamped) {
      payload.ttl_clamped = true;
      payload.detail = `ttl_clamped_to_${DNS_MIN_TTL}: porkbun `
        + `minimum ttl is ${DNS_MIN_TTL}`;
    }
    return [200, payload];
  } catch (exc) {
    if (exc instanceof DnsFailure) {
      const payload = { ok: false, error: exc.error };
      if (exc.detail) payload.detail = exc.detail;
      return [exc.status, payload];
    }
    throw exc;
  }
}

// ---- live rendering / injection ------------------------------------
function humanBytes(n) {
  if (typeof n !== 'number') return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = Math.abs(n);
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  const text = i === 0 ? String(pyRound(v)) : v.toFixed(v >= 100 ? 0 : 1);
  return `${n < 0 ? '-' : ''}${text} ${units[i]}`;
}
function humanKb(v) {
  try {
    const n = parseFloat(String(v).split(/\s+/)[0]);
    if (Number.isNaN(n)) return '—';
    return humanBytes(n * 1024);
  } catch (e) { return '—'; }
}
function pctOf(v) {
  return typeof v === 'number' ? String(pyRound(v * 100)) + '%' : '—';
}
function renderLiveHtml(bundle, label) {
  label = label || 'ec2';
  if (!bundle || !bundle.live) {
    return `<p class="muted">▲ ${esc(label)} unavailable</p>`;
  }
  const st = bundle.status || {};
  const structure = (bundle.structure || {}).items || [];
  const processes = Object.entries((bundle.processes || {}).by_name || {})
    .sort((a, b) => b[1] - a[1]).slice(0, 20);
  const stores = (bundle.stores || {}).items || [];
  const logs = (bundle.logs || {}).items || [];
  const host = st.host || {};
  const mem = host.memory || {};
  const failed = st.units_failed || [];
  const when = st.generated_at || bundle.fetched_at || '';
  const load = (host.loadavg || []).map((n) => Number(n).toFixed(2)).join(' · ');
  const fileTable = (items, kind) => {
    const body = items.map((i) =>
      `<tr data-search-item data-search="${esc((label + ' ' + kind + ' ' + (i.project || '') + ' ' + (i.file || '')).toLowerCase())}"><td data-label="project">${esc(i.project)}</td><td data-label="file">${esc(i.file)}</td><td data-label="size">${esc(humanBytes(i.bytes))}</td><td data-label="updated">${esc(i.mtime ? localTimeLabel(i.mtime) : '—')}</td></tr>`).join('');
    return `<div class="table-scroll" role="region" aria-label="table, scrolls in place if needed" tabindex="0"><table><thead><tr><th>project</th><th>file</th><th>size</th><th>updated</th></tr></thead><tbody>${body}</tbody></table></div>`;
  };
  const structureRows = structure.map((i) =>
    `<tr data-search-item data-search="${esc((label + ' structure ' + (i.name || '') + ' ' + (i.markers || []).join(' ') + ' ' + (i.units || []).join(' ')).toLowerCase())}"><td data-label="project"><strong>${esc(i.name)}</strong></td><td data-label="markers">${esc((i.markers || []).join(', '))}</td><td data-label="units">${esc((i.units || []).join(', '))}</td><td data-label="data">${i.has_data ? '● yes' : '—'}</td></tr>`).join('');
  const processRows = processes.map(([name, count]) =>
    `<tr data-search-item data-search="${esc((label + ' process ' + name).toLowerCase())}"><td data-label="name">${esc(name)}</td><td data-label="count">${count}</td></tr>`).join('');
  return `<p>● live${when ? ' · ' + esc(localTimeLabel(when)) : ''} · load/core ${esc(pctOf(host.load_per_core))} · units running ${esc(st.units_running !== undefined && st.units_running !== null ? st.units_running : '—')} · ${failed.length ? '▲ failed: ' + esc(failed.map(String).join(', ')) : '● no failed units'}</p>
<div class="cards"><div class="card"><div class="big">${esc(st.structure_count !== undefined && st.structure_count !== null ? st.structure_count : structure.length)}</div>hosted structure</div><div class="card"><div class="big">${esc(st.processes_total !== undefined && st.processes_total !== null ? st.processes_total : ((bundle.processes || {}).total || ''))}</div>processes</div><div class="card"><div class="big">${esc(st.stores_count !== undefined && st.stores_count !== null ? st.stores_count : stores.length)}</div>state stores</div><div class="card"><div class="big">${esc(st.logs_count !== undefined && st.logs_count !== null ? st.logs_count : logs.length)}</div>log files</div>
<div class="card wide"><strong>host load</strong><br>${esc(load)}<br><span class="muted">disk free ${esc(pctOf(host.disk_free_ratio))}</span></div>
<div class="card wide"><strong>memory</strong><br>${esc(humanKb(host.mem_available_kb !== undefined && host.mem_available_kb !== null ? host.mem_available_kb : mem.MemAvailable))} available of ${esc(humanKb(host.mem_total_kb !== undefined && host.mem_total_kb !== null ? host.mem_total_kb : mem.MemTotal))}<br><span class="muted">${esc(humanKb(mem.MemFree))} free</span></div></div>
<div data-unit-tabs="${esc(label)}"><div class="unit-tabbar" role="tablist" aria-label="${esc(label)}"><button type="button" role="tab" data-unit-tab="structure" aria-selected="true">structure (${structure.length})</button><button type="button" role="tab" data-unit-tab="processes" aria-selected="false">processes (top ${processes.length})</button><button type="button" role="tab" data-unit-tab="stores" aria-selected="false">stores (${stores.length})</button><button type="button" role="tab" data-unit-tab="logs" aria-selected="false">logs (${logs.length})</button></div><div data-unit-pane="structure"><div class="table-scroll" role="region" aria-label="table, scrolls in place if needed" tabindex="0"><table><thead><tr><th>project</th><th>markers</th><th>units</th><th>data</th></tr></thead><tbody>${structureRows}</tbody></table></div></div><div data-unit-pane="processes" hidden><div class="table-scroll" role="region" aria-label="table, scrolls in place if needed" tabindex="0"><table><thead><tr><th>name</th><th>count</th></tr></thead><tbody>${processRows}</tbody></table></div></div><div data-unit-pane="stores" hidden>${fileTable(stores, 'store')}</div><div data-unit-pane="logs" hidden>${fileTable(logs, 'log')}</div></div>`;
}
function injectProblemsBanner(page, bundle, bundles) {
  const down = bundles
    ? ['ec2', 'cloudzy'].filter((k) => bundles[k] && !bundles[k].live)
        .map((k) => bundles[k])
    : (bundle && bundle.live ? [] : [bundle || {}]);
  if (!down.length) return page;
  const who = down.map((b) =>
    `${esc(b.label || 'ec2')} (${esc(b.error || 'unknown')})`).join(', ');
  const banner = `<p>▲ <strong>${who} unreachable</strong> — live problems unavailable; ranking below may be stale.</p>`;
  if (page.includes('<!--casu-problems:start-->')) {
    return page.replace('<!--casu-problems:start-->',
      '<!--casu-problems:start-->' + banner);
  }
  return page;
}
function replaceMarker(page, name, inner) {
  const pat = new RegExp(`<!--casu-${name}:start-->[\\s\\S]*?<!--casu-${name}:end-->`);
  if (pat.test(page)) {
    return page.replace(pat,
      () => `<!--casu-${name}:start-->${inner}<!--casu-${name}:end-->`);
  }
  return page;
}
function injectLiveHtml(page, bundle, bundles) {
  const live = renderLiveHtml(bundle, 'ec2');
  if (page.includes('<!--casu-live-server:start-->')) {
    page = replaceMarker(page, 'live-server', live);
  } else {
    page = page.replace('</main>',
      `<section aria-label="server ec2"><h2>server ec2</h2>${live}</section></main>`);
  }
  const cloudzy = (bundles || {}).cloudzy;
  if (cloudzy !== undefined && cloudzy !== null
      && page.includes('<!--casu-live-cloudzy:start-->')) {
    page = replaceMarker(page, 'live-cloudzy',
      renderLiveHtml(cloudzy, 'cloudzy'));
  }
  return page;
}
function auditDataHtml(audit) {
  const payload = pyJson(audit || {}).replace(/</g, '\\u003c');
  return '<div id="audit-live">'
    + `<script type="application/json" id="audit-data">${payload}</script>`
    + '<p class="muted">◆ loading…</p></div>';
}
function tableHtml(head, rows) {
  return '<div class="table-scroll" role="region" aria-label="table, scrolls in place if needed" tabindex="0">'
    + `<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}
function readmeFreshnessHtml(doc) {
  const rf = (doc || {}).readme_freshness || {};
  if (!Object.keys(rf).length) return '';
  const parts = [`${esc(rf.checked)} checked`,
    `${esc(rf.fresh)} fresh (${esc(rf.fresh_percent)}%)`];
  if (rf.stale) parts.push(`▲ ${esc(rf.stale)} stale (${esc(rf.stale_percent)}%)`);
  if (rf.overridden) parts.push(`${esc(rf.overridden)} overridden`);
  if (rf.missing) parts.push(`▲ ${esc(rf.missing)} missing`);
  return '<p data-search-item data-search="readme freshness stale overridden missing">'
    + '◆ readme freshness: ' + parts.join(' · ') + '</p>';
}
function renderRegistryDoctorHtml(rd) {
  const st = rd.status || {};
  const doc = rd.doctor || {};
  const counts = (o) => Object.entries(o || {})
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k}: ${v}`).join(' · ') || 'none';
  const gh = st.gh || {};
  const statusHtml = '<div class="cards">'
    + `<div class="card"><div class="big">${esc(st.projects)}</div>projects</div>`
    + `<div class="card"><strong>types</strong><br>${esc(counts(st.byType))}</div>`
    + `<div class="card"><strong>tiers</strong><br>${esc(counts(st.byTier))}</div>`
    + '<div class="card"><strong>github</strong><br>'
    + (gh.authed ? '● logged in'
      : gh.available ? '▲ not logged in' : '▲ unavailable')
    + '</div></div>';
  const debtRows = (doc.ledger || []).map((l) =>
    `<tr data-search-item data-search="${esc(('flag ' + l.kind + ' ' + l.deadline).toLowerCase())}">`
    + `<td data-label="flag">▲ ${esc(l.kind)}</td><td data-label="count">${esc(l.count)}</td>`
    + `<td data-label="share">${esc(l.percent !== null && l.percent !== undefined ? String(l.percent) + '%' : '')}</td>`
    + `<td data-label="deadline / gate">${esc(l.deadline)}</td></tr>`).join('');
  const gitRows = (rd.gitDiscord || []).map((l) =>
    `<tr data-search-item data-search="${esc(('git discord flag ' + l.kind).toLowerCase())}">`
    + `<td data-label="flag">▲ ${esc(l.kind)}</td><td data-label="count">${esc(l.count)}</td>`
    + `<td data-label="deadline / gate">${esc(l.deadline)}</td></tr>`).join('')
    || '<tr><td data-label="status" colspan="3">● clear</td></tr>';
  let projRows = '';
  for (const p of doc.items || []) {
    const flags = (p.flags || []).map((f) => '▲ ' + esc(f.kind)).join('<br>')
      || '● clear';
    const search = esc(('project ' + p.name + ' ' + p.type + ' ' + p.tier
      + ' ' + (p.hosting || '') + ' '
      + (p.flags || []).map((f) => f.kind || '').join(' ')).toLowerCase());
    projRows += `<tr data-search-item data-search="${search}">`
      + `<td data-label="project"><strong>${esc(p.name)}</strong></td>`
      + `<td data-label="type">${esc(p.type)}</td>`
      + `<td data-label="tier">${esc(p.tier)}</td>`
      + `<td data-label="hosting">${esc(p.hosting || '')}</td>`
      + `<td data-label="canonical">${esc(p.canonical_host || '—')}</td>`
      + `<td data-label="preview">${esc(p.preview_host || '—')}</td>`
      + `<td data-label="flags">${flags}</td></tr>`;
  }
  return {
    status: statusHtml,
    doctor: `<p>${(doc.ledger || []).length} flags</p>`
      + readmeFreshnessHtml(doc)
      + tableHtml('<th>flag</th><th>count</th><th>share</th><th>deadline / gate</th>', debtRows),
    'git-discord': `<p>${(rd.gitDiscord || []).length} flags</p>`
      + tableHtml('<th>flag</th><th>count</th><th>deadline / gate</th>', gitRows),
    projects: `<p>${(doc.items || []).length} projects</p>`
      + tableHtml('<th>project</th><th>type</th><th>tier</th><th>hosting</th><th>canonical</th><th>preview</th><th>flags</th>', projRows),
  };
}
function injectRegistryDoctor(page, rd, snapshotGeneratedAt) {
  let source;
  if (rd && rd.live && rd.doctor) {
    for (const [name, inner] of Object.entries(renderRegistryDoctorHtml(rd))) {
      page = replaceMarker(page, name, inner);
    }
    source = '● registry/doctor live · generated '
      + esc(localTimeLabel(rd.generated_at)) + ' · '
      + esc((rd.status || {}).projects) + ' projects';
  } else {
    const generated = (rd || {}).generated_at || snapshotGeneratedAt;
    source = '▲ registry/doctor stale · generated '
      + esc(localTimeLabel(generated));
  }
  return replaceMarker(page, 'registry-doctor-source', source);
}
function injectAudit(page, audit) {
  return replaceMarker(page, 'audit', auditDataHtml(audit));
}
function injectAws(page, root) {
  let data;
  try {
    const f = process.env.CASU_AWS_BUDGET_FILE
      || path.join(root, 'aws-budget.json');
    data = JSON.parse(fs.readFileSync(f, 'utf-8'));
  } catch (e) { return page; }
  const payload = pyJson(data).replace(/</g, '\\u003c');
  const embed = '<div id="aws-live">'
    + `<script type="application/json" id="aws-data">${payload}</script>`
    + '<p class="muted">◆ loading…</p></div>';
  return replaceMarker(page, 'aws', embed);
}

// ---- central logs ---------------------------------------------------
const logsCache = { at: 0, data: null };
function logsReadToken() {
  if (process.env.CASU_LOGS_READ_TOKEN) return process.env.CASU_LOGS_READ_TOKEN;
  const candidates = [process.env.CASU_LOGS_TOKENS_FILE,
    path.join(os.homedir(), 'casu', 'logs-tokens.json'),
    path.join(os.homedir(), 'host-router', 'logs-tokens.json'),
    path.join(os.homedir(), '.config', 'casu', 'logs-tokens.json')];
  for (const cand of candidates) {
    if (!cand) continue;
    try {
      const tok = JSON.parse(fs.readFileSync(cand, 'utf-8')).read_token;
      if (tok) return tok;
    } catch (e) { /* next candidate */ }
  }
  return null;
}
async function fetchCentralLogs() {
  const now = Date.now() / 1000;
  if (logsCache.data !== null && now - logsCache.at < 60) return logsCache.data;
  const fetchedAt = nowIso();
  const tok = logsReadToken();
  let data;
  if (!tok) {
    data = { source: 'unavailable', fetched_at: fetchedAt,
      aggregate: null, kindRows: null,
      unavailable: 'no logs read token configured on panel host' };
  } else {
    const base = (process.env.CASU_LOGS_URL || BASE).replace(/\/$/, '');
    const get = async (suffix) => {
      const body = await fetchJsonUrl(base + suffix, 5,
        { authorization: `Bearer ${tok}` });
      if (body.ok === false) {
        throw new Error(body.error || 'logs consult failed');
      }
      return body.result !== undefined ? body.result : null;
    };
    try {
      const [aggregate, kindRows] = await Promise.all([
        get('/logs/problems.json?since=30d'), get('/logs/kinds.json')]);
      data = { source: 'central', fetched_at: fetchedAt, aggregate, kindRows };
    } catch (e) {
      data = { source: 'unavailable', fetched_at: fetchedAt,
        aggregate: null, kindRows: null,
        unavailable: `central logs consult failed: ${e.name}` };
    }
  }
  logsCache.at = now;
  logsCache.data = data;
  return data;
}
async function logsQueryPayload(body, scopes, fetchFn) {
  const fetchedAt = nowIso();
  const unavailable = (reason) => ({ ok: true, result: {
    source: 'central', state: 'unavailable', fetched_at: fetchedAt,
    reason,
    scope: { label: 'all properties (infra embed)', clamped: false,
      clamp_reasons: [] },
    total: null, returned: 0, next_cursor: null, missing: [],
    notes: [], facets: null, events: [], problems: [] } });
  if (!body || typeof body !== 'object' || Array.isArray(body)
      || typeof (body.filter || {}) !== 'object'
      || Array.isArray(body.filter || {})) {
    return { ok: false, error: 'POST {mode, filter} required' };
  }
  const tok = logsReadToken();
  if (!tok) return unavailable('no logs read token configured on panel host');
  const base = (process.env.CASU_LOGS_URL || BASE).replace(/\/$/, '');
  const payload = { mode: body.mode || 'stream',
    filter: body.filter || {},
    scope: { label: 'all properties (infra embed)' } };
  let out;
  try {
    if (fetchFn) {
      out = await fetchFn(base + '/logs/query.json', tok, payload, scopes);
    } else {
      const resp = await fetch(base + '/logs/query.json', {
        method: 'POST',
        headers: { authorization: `Bearer ${tok}`,
          'content-type': 'application/json',
          'x-casu-logs-scopes': (scopes || []).join(','),
          'user-agent': 'casu-panel-preview' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) throw httpError(resp.status);
      out = JSON.parse(await resp.text());
    }
  } catch (e) {
    return unavailable(`central logs query api unreachable (${e.name}); `
      + 'server component slice may not be landed yet');
  }
  if (!out || typeof out !== 'object' || out.ok === false) {
    return unavailable('central logs query refused: '
      + String((out || {}).error || 'bad shape'));
  }
  return out;
}

async function mergePanelJson(snapshot, bundle, bundles, logs) {
  const out = Object.assign({}, snapshot);
  const rd = (bundles || {}).registry_doctor || {};
  if (rd.live && rd.doctor) {
    out.status = rd.status;
    out.doctor = rd.doctor;
    out.gitDiscord = rd.gitDiscord || [];
  }
  out.registry_doctor = Object.fromEntries(
    ['live', 'stale', 'generated_at', 'age_seconds', 'stale_after_seconds',
      'fetched_from', 'fetched_at', 'error', 'source']
      .map((k) => [k, rd[k] !== undefined ? rd[k] : null]));
  out.audit = (bundles || {}).audit !== undefined ? bundles.audit : null;
  out.logs = logs !== undefined && logs !== null ? logs
    : (bundles ? await fetchCentralLogs()
      : (snapshot.logs !== undefined ? snapshot.logs : null));
  out.snapshot_generated_at = snapshot.snapshot_generated_at
    || snapshot.generated_at || null;
  out.live_server_fetched_at = bundle.fetched_at !== undefined
    ? bundle.fetched_at : null;
  out.server = bundle;
  if (bundles) {
    out.server_cloudzy = bundles.cloudzy !== undefined ? bundles.cloudzy : null;
  }
  const cz = (bundles || {}).cloudzy || {};
  out.data_sources = {
    registry_doctor: rd.live
      ? `live vm-computed ${rd.generated_at} age ${rd.age_seconds}s fetched at request time from server casu (${rd.fetched_from})`
      : `▲ stale/unavailable live source (${rd.error || 'stale'}); build snapshot ${out.snapshot_generated_at} fallback, not current`,
    kb_audit_migration_problems: `build snapshot ${out.snapshot_generated_at}`,
    host_audit: 'live collectors both hosts fetched at request time; cached per collector, last-run labeled',
    server: `live ${BASE}/*.json fetched at request time ${bundle.fetched_at}, live=${Boolean(bundle.live)}`,
    server_ec2: `live ${BASE}/*.json fetched at request time ${bundle.fetched_at}, live=${Boolean(bundle.live)}`,
    server_cloudzy: `live cloudzy ${CLOUDZY_BASE}/*.json fetched at request time ${cz.fetched_at}, live=${Boolean(cz.live)}`,
  };
  return out;
}
function healthPayload(bundle, bundles, auth, snapshotGeneratedAt) {
  const st = bundle.live ? (bundle.status || {}) : {};
  const cz = (bundles || {}).cloudzy || {};
  const czst = cz.live ? (cz.status || {}) : {};
  const env = (auth || {}).environment
    || process.env.CASU_PANEL_ENV || 'preview';
  let snapAge = null;
  if (snapshotGeneratedAt) {
    const t = Date.parse(snapshotGeneratedAt);
    if (!Number.isNaN(t)) {
      snapAge = Math.max(0, Math.floor(Date.now() / 1000 - t / 1000));
    }
  }
  const rd = (bundles || {}).registry_doctor || {};
  const auditOf = (label) => {
    const a = ((bundles || {}).audit || {})[label] || {};
    const collectors = a.collectors || {};
    return { live: Boolean(a.live),
      collectors_with_data: Object.values(collectors)
        .filter((c) => c && c.last_run).length,
      storage_audit_last_run: (collectors['storage-audit'] || {}).last_run
        !== undefined ? collectors['storage-audit'].last_run : null };
  };
  const orNull = (v) => (v !== undefined ? v : null);
  return { ok: Boolean(bundle.live), service: 'casu-admin-panel',
    mode: 'login required', environment: env,
    auth_configured: auth !== undefined && auth !== null
      ? Boolean(auth.configured) : null,
    snapshot_generated_at: snapshotGeneratedAt || null,
    snapshot_age_seconds: snapAge,
    live_server_fetched_at: orNull(bundle.fetched_at),
    live: Boolean(bundle.live),
    structure_count: orNull(st.structure_count),
    processes_total: orNull(st.processes_total),
    stores_count: orNull(st.stores_count),
    logs_count: orNull(st.logs_count),
    server_generated_at: orNull(st.generated_at),
    source: `${BASE}/status.json`,
    registry_doctor: Object.assign(
      Object.fromEntries(['live', 'stale', 'generated_at', 'age_seconds',
        'fetched_from', 'error'].map((k) => [k, orNull(rd[k])])),
      { projects: orNull((rd.status || {}).projects) }),
    audit: { ec2: auditOf('ec2'), cloudzy: auditOf('cloudzy') },
    cloudzy: { live: Boolean(cz.live), fetched_at: orNull(cz.fetched_at),
      structure_count: orNull(czst.structure_count),
      processes_total: orNull(czst.processes_total),
      units_running: orNull(czst.units_running),
      units_failed: orNull(czst.units_failed),
      load_per_core: orNull((czst.host || {}).load_per_core),
      source: `${CLOUDZY_BASE}/status.json` } };
}

// ---- actions ---------------------------------------------------------
const COLLECTOR_IDS = ['specs', 'memory', 'cpu', 'load', 'uptime',
  'storage', 'storage-audit', 'historical'];
const ACTION_CATALOG = [
  { id: 'audit-run', label: '◆ run host audit collectors',
    kind: 'panel', confirm: true, cooldown_s: 15,
    params: { host: 'ec2|cloudzy',
      collectors: 'full|subset of collector ids' },
    detail: 'run a collector subset (or full battery) on ec2/cloudzy '
      + 'via server casu /audit/run.json; results cached per '
      + 'collector server-side, heavy storage-audit daily-cached '
      + 'and advised against ad hoc' },
  { id: 'registry-doctor-refresh', label: '◆ refresh registry/doctor',
    kind: 'panel', confirm: true, cooldown_s: 5, params: {},
    detail: 'bust panel cache and re-fetch vm-published '
      + 'registry-doctor.json from both hosts, report age/live; '
      + 'refresh only — republishing is the publish-doctor action' },
  { id: 'cloudzy-watch', label: '◆ cloudzy watch check',
    kind: 'panel', confirm: true, cooldown_s: 5, params: {},
    detail: 'evaluate cloudzy migration tripwire signals (load, '
      + 'storage, memory, failed units, reachability) from live '
      + 'bundles + audit history; report only, no migration' },
  { id: 'rag-reindex', label: '◆ rag reindex',
    kind: 'vm', confirm: true, cooldown_s: 60,
    params: { embed: 'bool' },
    detail: 'queue a signed vm request to rebuild the casu rag '
      + 'index on the vm; embed:true also refreshes embeddings; '
      + 'result lands in the results queue below' },
  { id: 'delegate-ingest', label: '◆ delegate ingest',
    kind: 'vm', confirm: true, cooldown_s: 60,
    params: { host: 'cloudzy|ec2|both' },
    detail: 'queue a signed vm request to ingest delegate reports '
      + 'from the chosen host(s); result lands in the results '
      + 'queue below' },
  { id: 'publish-doctor', label: '◆ publish doctor',
    kind: 'vm', confirm: true, cooldown_s: 60, params: {},
    detail: 'queue a signed vm request to recompute and republish '
      + 'registry/doctor from the vm; result lands in the '
      + 'results queue below' },
  { id: 'report-generate', label: '◆ generate report',
    kind: 'vm', confirm: true, cooldown_s: 60,
    params: { kind: 'infra' },
    detail: 'queue a signed vm request to generate an infra '
      + 'report; the report rides back in results and shows '
      + 'under reports below' },
  { id: 'schedule-create', label: '◆ schedule an action',
    kind: 'schedule', confirm: true, cooldown_s: 5,
    params: { action: 'vm allowlist or audit-run/cloudzy-watch/'
        + 'registry-doctor-refresh',
      params: 'params for that action',
      cadence: 'once|daily|weekly|interval',
      at: 'iso timestamp of first run',
      interval_hours: 'required for interval cadence' },
    detail: 'schedule a vm or panel-side action once, daily, '
      + 'weekly, or every interval_hours; due schedules '
      + 'materialize into the vm outbox or execute panel-side' },
  { id: 'schedule-cancel', label: '◆ cancel a schedule',
    kind: 'schedule', confirm: true, cooldown_s: 5,
    params: { schedule_id: 'id from schedules list' },
    detail: 'disable a schedule by id; it stays listed, '
      + 'disabled, and never fires again' },
];
const ACTION_IDS = ACTION_CATALOG.map((a) => a.id);
const VM_ACTIONS = ['rag-reindex', 'delegate-ingest', 'publish-doctor',
  'report-generate'];
const PANEL_SIDE_ACTIONS = ['audit-run', 'registry-doctor-refresh',
  'cloudzy-watch'];
const SCHEDULABLE_ACTIONS = VM_ACTIONS.concat(PANEL_SIDE_ACTIONS);
const SCHEDULE_CADENCES = ['once', 'daily', 'weekly', 'interval'];
const REQUEST_TTL_S = 7 * 24 * 60 * 60;
const DEFAULT_WATCH_THRESHOLDS = {
  load_per_core: { near: 1.5, watch: 2.0,
    fired: 'load/core >2 sustained 24h with failures' },
  disk_free_ratio: { watch: 0.20, near: 0.15, fired: 0.10 },
  mem_available_ratio: { watch: 0.25, near: 0.15, fired: 0.10 },
};
const actionsLast = {};

function authStoreDir(root, auth) {
  if (auth && auth.store) return path.dirname(auth.store);
  return path.resolve(root, '..', '..');
}
function actionsAuditPath(root, auth) {
  if (process.env.CASU_ACTIONS_AUDIT) return process.env.CASU_ACTIONS_AUDIT;
  if (auth && auth.store) {
    return path.join(path.dirname(auth.store), 'actions-audit.jsonl');
  }
  return path.join(path.resolve(root, '..', '..'), 'actions-audit.jsonl');
}
function appendActionsAudit(root, auth, record) {
  const file = actionsAuditPath(root, auth);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, pyJson(record) + '\n');
  return file;
}
function readActionsAudit(root, auth, limit) {
  const file = actionsAuditPath(root, auth);
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const line of fs.readFileSync(file, 'utf-8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch (e) { /* skip */ }
  }
  return out.slice(-(limit || 20)).reverse();
}
function panelActionsDir(root, auth) {
  if (process.env.CASU_PANEL_ACTIONS_DIR) {
    return process.env.CASU_PANEL_ACTIONS_DIR;
  }
  return path.join(authStoreDir(root, auth), 'panel-actions');
}
function panelActionKeyPaths(root, auth) {
  const base = authStoreDir(root, auth);
  return [path.join(base, 'panel-actions.key'),
    path.join(base, 'panel-actions.pub')];
}
function canonicalJson(obj) {
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) {
    return '[' + obj.map(canonicalJson).join(',') + ']';
  }
  return '{' + Object.keys(obj).sort()
    .map((k) => JSON.stringify(k) + ':' + canonicalJson(obj[k]))
    .join(',') + '}';
}
function b64u(buf) { return Buffer.from(buf).toString('base64url'); }
function unb64u(s) {
  if (typeof s !== 'string' || s.length > 16384
      || !/^[A-Za-z0-9_-]+={0,2}$/.test(s || '')) {
    throw new Error('bad base64url');
  }
  return Buffer.from(s, 'base64url');
}
// ed25519 via node crypto: seed -> pkcs8 der; public raw = spki tail.
function ed25519Key(seed) {
  const der = Buffer.concat([
    Buffer.from('302e020100300506032b657004220420', 'hex'), seed]);
  return crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
}
function ed25519Sign(seed, msg) {
  if (seed.length !== 32) throw new Error('ed25519 seed must be 32 bytes');
  const key = ed25519Key(seed);
  const spki = crypto.createPublicKey(key)
    .export({ format: 'der', type: 'spki' });
  const pub = spki.subarray(spki.length - 32);
  const sig = crypto.sign(null, msg, key);
  return [pub, sig];
}
function verifyEddsa(pub, signed, sig) {
  if (pub.length !== 32 || sig.length !== 64) return false;
  try {
    const spki = Buffer.concat([
      Buffer.from('302a300506032b6570032100', 'hex'), pub]);
    const key = crypto.createPublicKey(
      { key: spki, format: 'der', type: 'spki' });
    return crypto.verify(null, signed, key, sig);
  } catch (e) { return false; }
}
function readSeed(file) {
  const raw = fs.readFileSync(file);
  const trimmed = Buffer.from(raw.toString('utf-8').trim());
  if (trimmed.length === 32 && raw.length <= 33
      && !/^[A-Za-z0-9_-]+={0,2}$/.test(trimmed.toString())) return trimmed;
  let seed;
  try { seed = unb64u(trimmed.toString()); }
  catch (e) {
    try { seed = Buffer.from(trimmed.toString(), 'hex'); }
    catch (e2) { throw new Error('panel-actions private key unreadable'); }
  }
  if (seed.length !== 32) {
    // raw 32-byte seed that happens to look like base64url text
    if (trimmed.length === 32) return trimmed;
    throw new Error('panel-actions private key unreadable');
  }
  return seed;
}
function ensurePanelActionKey(root, auth) {
  const [privPath, pubPath] = panelActionKeyPaths(root, auth);
  const queueDir = panelActionsDir(root, auth);
  fs.mkdirSync(path.dirname(privPath), { recursive: true });
  let seed;
  if (fs.existsSync(privPath)) {
    seed = readSeed(privPath);
    try { fs.chmodSync(privPath, 0o600); } catch (e) { /* keep */ }
  } else {
    seed = crypto.randomBytes(32);
    try {
      const fd = fs.openSync(privPath, 'wx', 0o600);
      try { fs.writeSync(fd, b64u(seed) + '\n'); }
      finally { fs.closeSync(fd); }
      fs.chmodSync(privPath, 0o600);
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      seed = readSeed(privPath); // sibling instance generated first
    }
  }
  const [pub] = ed25519Sign(seed, Buffer.alloc(0));
  fs.mkdirSync(queueDir, { recursive: true });
  for (const target of [pubPath, path.join(queueDir, 'panel-actions.pub')]) {
    if (!fs.existsSync(target)
        || fs.readFileSync(target, 'utf-8').trim() !== b64u(pub)) {
      fs.writeFileSync(target, b64u(pub) + '\n');
    }
  }
  return [seed, pub];
}
function signPanelActionRequest(seed, request) {
  const [pub, sig] = ed25519Sign(seed,
    Buffer.from(canonicalJson(request), 'utf-8'));
  return [Object.assign({}, request, { signature: b64u(sig) }), pub];
}
function verifyPanelActionRequest(request, pub) {
  if (!request || typeof request !== 'object' || !request.signature) {
    return false;
  }
  const unsigned = Object.assign({}, request);
  delete unsigned.signature;
  try {
    return verifyEddsa(pub,
      Buffer.from(canonicalJson(unsigned), 'utf-8'),
      unb64u(request.signature));
  } catch (e) { return false; }
}
function validateActionParams(actionId, params) {
  if (params === null || params === undefined) params = {};
  if (typeof params !== 'object' || Array.isArray(params)) {
    throw new Error('params must be an object');
  }
  const allowed = {
    'audit-run': ['host', 'collectors'],
    'registry-doctor-refresh': [],
    'cloudzy-watch': [],
    'rag-reindex': ['embed'],
    'delegate-ingest': ['host'],
    'publish-doctor': [],
    'report-generate': ['kind'],
  };
  if (!(actionId in allowed)) {
    throw new Error(`unknown action; catalog: ${ACTION_IDS.join(', ')}`);
  }
  const unknown = Object.keys(params)
    .filter((k) => !allowed[actionId].includes(k)).sort();
  if (unknown.length) {
    throw new Error(`unknown params for ${actionId}: ${unknown.join(', ')}`);
  }
  if (actionId === 'audit-run') {
    const { host, collectors } = params;
    if (!(host in HOST_BASES)) throw new Error('host must be ec2 or cloudzy');
    if (collectors === 'full') return { host, collectors: 'full' };
    if (Array.isArray(collectors) && collectors.length
        && collectors.every((c) => COLLECTOR_IDS.includes(c))) {
      return { host, collectors: [...new Set(collectors)] };
    }
    throw new Error('collectors must be full or a non-empty subset of '
      + COLLECTOR_IDS.join(','));
  }
  if (actionId === 'rag-reindex') {
    const embed = params.embed === undefined ? false : params.embed;
    if (typeof embed !== 'boolean') throw new Error('embed must be a bool');
    return { embed };
  }
  if (actionId === 'delegate-ingest') {
    const host = params.host === undefined ? 'both' : params.host;
    if (!['cloudzy', 'ec2', 'both'].includes(host)) {
      throw new Error('host must be cloudzy, ec2, or both');
    }
    return { host };
  }
  if (actionId === 'report-generate') {
    const kind = params.kind === undefined ? 'infra' : params.kind;
    if (kind !== 'infra') throw new Error('kind must be infra');
    return { kind };
  }
  return {};
}
function parseIso(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('at must be an iso timestamp');
  }
  let text = value.trim();
  if (!/(Z|z|[+-]\d{2}:?\d{2})$/.test(text)) text += '+00:00';
  const t = Date.parse(text);
  if (Number.isNaN(t)) throw new Error('at must be an iso timestamp');
  return t / 1000;
}
function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const line of fs.readFileSync(file, 'utf-8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch (e) { /* skip */ }
  }
  return out;
}
function appendJsonl(file, record) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, pyJson(record) + '\n');
}
function enqueueVmAction(root, auth, actionId, params, originHost, now) {
  if (!VM_ACTIONS.includes(actionId)) {
    throw new Error(`${actionId} is not a vm action; `
      + `vm allowlist: ${VM_ACTIONS.join(', ')}`);
  }
  params = validateActionParams(actionId, params);
  now = now === undefined || now === null ? Date.now() / 1000 : now;
  const [seed] = ensurePanelActionKey(root, auth);
  const request = {
    v: 1,
    id: crypto.randomUUID(),
    action: actionId,
    params,
    created_at: isoOf(now),
    expires_at: isoOf(now + REQUEST_TTL_S),
    nonce: b64u(crypto.randomBytes(16)),
    origin_host: process.env.CASU_PANEL_ORIGIN_HOST || originHost
      || os.hostname(),
  };
  const [signed] = signPanelActionRequest(seed, request);
  appendJsonl(path.join(panelActionsDir(root, auth), 'outbox.jsonl'), signed);
  return Object.assign({}, signed, { queued: true,
    lines: [`◆ queued ${actionId} for the vm · id ${signed.id}`,
      `◆ signed request expires ${signed.expires_at}; `
      + 'result lands in the results queue'] });
}
function loadSchedules(root, auth) {
  const file = path.join(panelActionsDir(root, auth), 'schedules.json');
  if (!fs.existsSync(file)) return [];
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf-8')); }
  catch (e) { return []; }
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    data = data.schedules || [];
  }
  return Array.isArray(data) ? data : [];
}
function saveSchedules(root, auth, schedules) {
  const file = path.join(panelActionsDir(root, auth), 'schedules.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file.replace(/\.json$/, '.tmp');
  fs.writeFileSync(tmp, JSON.stringify({ v: 1, schedules }, null, 2) + '\n');
  fs.renameSync(tmp, file);
  return file;
}
function validateScheduleSpec(spec, now) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    throw new Error('schedule spec must be an object');
  }
  now = now === undefined || now === null ? Date.now() / 1000 : now;
  const action = spec.action;
  if (!SCHEDULABLE_ACTIONS.includes(action)) {
    throw new Error('scheduled action must be one of '
      + SCHEDULABLE_ACTIONS.join(', '));
  }
  const params = validateActionParams(action, spec.params || {});
  const cadence = spec.cadence;
  if (!SCHEDULE_CADENCES.includes(cadence)) {
    throw new Error('cadence must be one of ' + SCHEDULE_CADENCES.join(', '));
  }
  const atEpoch = parseIso(spec.at);
  if (atEpoch <= now) throw new Error('at must be in the future');
  let interval = spec.interval_hours === undefined
    ? null : spec.interval_hours;
  if (cadence === 'interval') {
    if (typeof interval !== 'number' || !(interval > 0 && interval <= 24 * 366)) {
      throw new Error('interval_hours must be a number in '
        + '(0, 8784] for interval cadence');
    }
    if (Number.isInteger(interval)) interval = Math.trunc(interval);
  } else if (interval !== null) {
    throw new Error('interval_hours only applies to interval cadence');
  }
  return { action, params, cadence, at: isoOf(atEpoch),
    interval_hours: interval };
}
function createSchedule(root, auth, spec, originHost, now) {
  now = now === undefined || now === null ? Date.now() / 1000 : now;
  const norm = validateScheduleSpec(spec, now);
  const schedule = Object.assign({
    id: crypto.randomUUID(),
  }, norm, {
    next_run: norm.at,
    enabled: true,
    created_at: isoOf(now),
    last_run: null,
    last_result: null,
    origin_host: process.env.CASU_PANEL_ORIGIN_HOST || originHost
      || os.hostname(),
  });
  const schedules = loadSchedules(root, auth);
  schedules.push(schedule);
  saveSchedules(root, auth, schedules);
  return Object.assign({}, schedule, { schedule_id: schedule.id,
    lines: [`◆ scheduled ${schedule.action} (${schedule.cadence}) · id ${schedule.id}`,
      `◆ next run ${schedule.next_run}`] });
}
function cancelSchedule(root, auth, scheduleId, now) {
  if (typeof scheduleId !== 'string' || !scheduleId.trim()) {
    throw new Error('schedule_id required');
  }
  const schedules = loadSchedules(root, auth);
  const target = schedules.find((s) => s.id === scheduleId);
  if (!target) throw new Error(`unknown schedule_id ${scheduleId}`);
  let lines;
  if (target.enabled) {
    target.enabled = false;
    target.next_run = null;
    target.cancelled_at = isoOf(
      now === undefined || now === null ? Date.now() / 1000 : now);
    saveSchedules(root, auth, schedules);
    lines = [`◆ cancelled schedule ${scheduleId} (${target.action}); `
      + 'it will not fire again'];
  } else {
    lines = [`◆ schedule ${scheduleId} already disabled`];
  }
  return Object.assign({}, target, { schedule_id: scheduleId, lines });
}
function advanceNextRun(schedule, now) {
  if (schedule.cadence === 'once') {
    schedule.enabled = false;
    schedule.next_run = null;
    return;
  }
  let step = { daily: 86400, weekly: 7 * 86400 }[schedule.cadence];
  if (step === undefined) step = Number(schedule.interval_hours) * 3600;
  const prev = parseIso(schedule.next_run);
  const nxt = prev + step * (Math.floor((now - prev) / step) + 1);
  schedule.next_run = isoOf(nxt);
}
let materializing = false;
async function materializeDueSchedules(root, auth, now, panelRunner) {
  if (materializing) return [];
  materializing = true;
  try {
    now = now === undefined || now === null ? Date.now() / 1000 : now;
    const fired = [];
    const schedules = loadSchedules(root, auth);
    for (const schedule of schedules) {
      if (!schedule.enabled || !schedule.next_run) continue;
      let due = false;
      try { due = parseIso(schedule.next_run) <= now; }
      catch (e) { due = false; }
      if (!due) continue;
      const action = schedule.action;
      let status = 200;
      let summary = {};
      try {
        if (VM_ACTIONS.includes(action)) {
          const queued = enqueueVmAction(root, auth, action,
            schedule.params || {}, schedule.origin_host, now);
          status = 202;
          summary = { ok: true, queued: true, id: queued.id, action };
        } else if (PANEL_SIDE_ACTIONS.includes(action)) {
          const runner = panelRunner || runAction;
          const [code, result] = await runner(action,
            Object.assign({}, schedule.params || {}), root);
          status = code;
          summary = { ok: status < 300, action,
            lines: ((result || {}).lines || []).slice(0, 8) };
        } else {
          throw new Error(`unschedulable action ${action}`);
        }
      } catch (e) {
        status = e instanceof TypeError ? 502 : 400;
        summary = { ok: false, action, error: String(e.message).slice(0, 300) };
      }
      schedule.last_run = isoOf(now);
      schedule.last_result = summary;
      advanceNextRun(schedule, now);
      saveSchedules(root, auth, schedules);
      try {
        appendActionsAudit(root, auth, Object.assign({
          ts: isoOf(now), verb: 'panel-action', action,
          environment: auth ? auth.environment : null,
          actor: 'panel-schedule', schedule_id: schedule.id,
          params: schedule.params || {},
          ok: Boolean(summary.ok), status,
        }, summary.error ? { error: summary.error } : {}));
      } catch (e) { /* schedule state persisted; audit is a copy */ }
      fired.push(Object.assign({ schedule_id: schedule.id, action, status },
        summary));
    }
    return fired;
  } finally {
    materializing = false;
  }
}
const schedulerKeys = new Set();
function ensureScheduler(root, auth) {
  const key = panelActionsDir(root, auth);
  if (schedulerKeys.has(key)) return false;
  schedulerKeys.add(key);
  const loop = async () => {
    for (;;) {
      try { await materializeDueSchedules(root, auth); }
      catch (e) { /* next slice */ }
      await new Promise((r) => setTimeout(r, 60000));
    }
  };
  loop();
  return true;
}
function actionsState(root, auth) {
  const queueDir = panelActionsDir(root, auth);
  const outbox = readJsonl(path.join(queueDir, 'outbox.jsonl'));
  const results = readJsonl(path.join(queueDir, 'results.jsonl'));
  const doneIds = new Set(results
    .filter((r) => r && typeof r === 'object').map((r) => r.id));
  const queue = outbox
    .filter((r) => r && typeof r === 'object' && !doneIds.has(r.id))
    .map((r) => Object.fromEntries(
      ['v', 'id', 'action', 'params', 'created_at', 'expires_at',
        'origin_host'].map((k) => [k, r[k] !== undefined ? r[k] : null])));
  const reports = results.slice().reverse()
    .filter((r) => r && typeof r === 'object'
      && (r.report !== null && r.report !== undefined
        || r.action === 'report-generate'))
    .map((r) => ({ id: r.id !== undefined ? r.id : null,
      action: r.action !== undefined ? r.action : null,
      finished_at: r.finished_at || r.at || r.ts || null,
      ok: r.ok !== undefined ? r.ok : null,
      status: r.status !== undefined ? r.status : null,
      report: r.report !== null && r.report !== undefined
        ? r.report : (r.lines || []).join('\n') }));
  return { queue: queue.slice(-100),
    results: results.slice(-50).reverse(),
    schedules: loadSchedules(root, auth),
    reports: reports.slice(0, 20) };
}
function extractParams(actionId, body) {
  if (body.params && typeof body.params === 'object'
      && !Array.isArray(body.params)) return body.params;
  if (body.params !== null && body.params !== undefined) {
    throw new Error('params must be an object');
  }
  const keys = ['host', 'collectors', 'embed', 'kind'];
  return Object.fromEntries(keys.filter((k) => k in body)
    .map((k) => [k, body[k]]));
}
function scheduleSpecFromBody(body) {
  const params = body.params;
  if (params && typeof params === 'object'
      && ('cadence' in params || 'at' in params)) return params;
  return { action: body.target_action || body.schedule_action
      || body.scheduled_action,
    params: params || {}, cadence: body.cadence, at: body.at,
    interval_hours: body.interval_hours !== undefined
      ? body.interval_hours : null };
}
function validateDispatch(actionId, body, root, auth) {
  if (VM_ACTIONS.includes(actionId)
      || PANEL_SIDE_ACTIONS.includes(actionId)) {
    return validateActionParams(actionId, extractParams(actionId, body));
  }
  if (actionId === 'schedule-create') {
    return validateScheduleSpec(scheduleSpecFromBody(body));
  }
  if (actionId === 'schedule-cancel') {
    const params = body.params && typeof body.params === 'object'
      ? body.params : {};
    const scheduleId = body.schedule_id || params.schedule_id;
    if (typeof scheduleId !== 'string' || !scheduleId.trim()) {
      throw new Error('schedule_id required');
    }
    if (!loadSchedules(root, auth).some((s) => s.id === scheduleId)) {
      throw new Error(`unknown schedule_id ${scheduleId}`);
    }
    return { schedule_id: scheduleId };
  }
  throw new Error(`unknown action; catalog: ${ACTION_IDS.join(', ')}`);
}
async function executeDispatch(actionId, normalized, root, auth, originHost) {
  if (VM_ACTIONS.includes(actionId)) {
    return [202, enqueueVmAction(root, auth, actionId, normalized,
      originHost)];
  }
  if (actionId === 'schedule-create') {
    return [200, createSchedule(root, auth, normalized, originHost)];
  }
  if (actionId === 'schedule-cancel') {
    return [200, cancelSchedule(root, auth, normalized.schedule_id)];
  }
  return runAction(actionId, normalized, root);
}
function pctRatio(ratio) {
  return typeof ratio === 'number'
    ? `${pyRound(ratio * 100)}%` : 'unknown';
}
function epochS(iso) {
  const t = Date.parse(String(iso));
  return Number.isNaN(t) ? 0 : t / 1000;
}
function evaluateWatch(ec2, cloudzy, audit, loadSeries, storageSeries,
    thresholds) {
  const th = thresholds || DEFAULT_WATCH_THRESHOLDS;
  const rank = { ok: 0, watch: 1, near: 2, fired: 3 };
  const cz = (cloudzy || {}).status || {};
  const host = cz.host || {};
  const czLive = (cloudzy || {}).live === true;
  const ecLive = (ec2 || {}).live === true;
  const collectors = (audit || {}).collectors || {};
  const signals = [];
  signals.push({ id: 'payment-failure',
    level: !czLive && ecLive ? 'fired' : !czLive ? 'near' : 'ok',
    value: czLive ? 'cloudzy reachable' : 'cloudzy unreachable',
    threshold: 'payment failure / suspension notice',
    detail: 'no billing api exists; observable signal is suspension '
      + 'symptoms (unreachable) + oz notice. reachable now = no '
      + 'symptom, not proof payment is fine' });
  signals.push({ id: 'cloudzy-unreachable',
    level: !czLive && ecLive ? 'fired' : !czLive ? 'near' : 'ok',
    value: `live=${String(czLive)}`,
    threshold: 'unreachable >1h with ec2 healthy',
    detail: czLive ? 'counterpart bundle live'
      : `bundle error ${(cloudzy || {}).error || 'unknown'}; `
        + 'confirm duration >1h before execution planning' });
  let load = host.load_per_core;
  if (load === null || load === undefined) {
    load = ((collectors.load || {}).values || {}).load_per_core;
  }
  const dayAgo = Date.now() / 1000 - 86400;
  const recent = (loadSeries || [])
    .filter((r) => r && typeof r === 'object'
      && r.values && typeof r.values === 'object'
      && r.values.load_per_core !== null
      && r.values.load_per_core !== undefined
      && epochS(r.ts) >= dayAgo)
    .map((r) => r.values.load_per_core);
  const fracOver2 = recent.length
    ? recent.filter((v) => v > 2).length / recent.length : null;
  const failed = cz.units_failed || [];
  const loadNear = (th.load_per_core || {}).near !== undefined
    ? th.load_per_core.near : 1.5;
  signals.push({ id: 'load-sustained',
    level: load === null || load === undefined ? 'watch'
      : load > 2 && fracOver2 !== null && fracOver2 >= 0.8 && failed.length
        ? 'fired'
        : load > 2 ? 'watch' : load > loadNear ? 'near' : 'ok',
    value: load !== undefined ? load : null,
    value_percent: load !== null && load !== undefined
      ? pctRatio(load) : null,
    threshold: (th.load_per_core || {}).fired !== undefined
      ? th.load_per_core.fired : null,
    detail: `load/core ${pctRatio(load)} · audit points 24h=${recent.length} · `
      + `fraction>200%=${fracOver2 !== null ? pctRatio(fracOver2) : 'unknown (history building)'} · `
      + `failed_units=${pyJson(failed)}` });
  let disk = host.disk_free_ratio;
  if (disk === null || disk === undefined) {
    disk = ((collectors.storage || {}).values || {}).disk_free_ratio;
  }
  const dth = th.disk_free_ratio || {};
  signals.push({ id: 'storage',
    level: disk === null || disk === undefined ? 'watch'
      : disk < (dth.fired !== undefined ? dth.fired : 0.10) ? 'fired'
      : disk < (dth.near !== undefined ? dth.near : 0.15) ? 'near'
      : disk < (dth.watch !== undefined ? dth.watch : 0.20) ? 'watch'
      : 'ok',
    value: disk !== undefined ? disk : null,
    value_percent: disk !== null && disk !== undefined
      ? pctRatio(disk) : null,
    threshold: 'disk free <10% fired, <15% near, <20% watch',
    detail: `disk free ${pctRatio(disk)} · storage-audit last=`
      + `${(collectors['storage-audit'] || {}).last_run || 'never'}` });
  let mem = host.mem_available_ratio;
  if (mem === null || mem === undefined) {
    mem = ((collectors.memory || {}).values || {}).mem_available_ratio;
  }
  const mth = th.mem_available_ratio || {};
  signals.push({ id: 'memory',
    level: mem === null || mem === undefined ? 'watch'
      : mem < (mth.fired !== undefined ? mth.fired : 0.10) ? 'fired'
      : mem < (mth.near !== undefined ? mth.near : 0.15) ? 'near'
      : mem < (mth.watch !== undefined ? mth.watch : 0.25) ? 'watch'
      : 'ok',
    value: mem !== undefined ? mem : null,
    value_percent: mem !== null && mem !== undefined
      ? pctRatio(mem) : null,
    threshold: 'mem available <10% fired, <15% near, <25% watch',
    detail: `mem available ${pctRatio(mem)}` });
  signals.push({ id: 'failed-units',
    level: failed.length ? 'fired' : 'ok', value: failed,
    threshold: 'any failed unit',
    detail: `units_failed=${pyJson(failed)}` });
  const overall = signals.map((s) => s.level)
    .sort((a, b) => rank[b] - rank[a])[0];
  const verdict = {
    fired: '▲ trigger fired: execution planning with oz, named wave only, no auto-migration',
    near: '▲ tripwire near: report to oz, prepare next wave, no migration execution',
    watch: '◆ watch conditions present; plan parked, keep sampling',
    ok: '● all signals ok; plan parked until trigger or oz go',
  }[overall];
  return { generated_at: nowIso(), overall,
    tripwire: overall === 'near' || overall === 'fired',
    signals, thresholds: th, verdict,
    mode: 'watch/report only; no migration execution, canonical, dns, or secrets action' };
}
function watchThresholds(root) {
  try {
    const snap = JSON.parse(fs.readFileSync(
      path.join(root, 'api', 'panel.json'), 'utf-8'));
    const th = snap.watch_thresholds;
    if (th && typeof th === 'object' && th.disk_free_ratio) {
      return [th, 'build snapshot panel.json (src/migration.js WATCH_THRESHOLDS)'];
    }
  } catch (e) { /* fallback */ }
  return [DEFAULT_WATCH_THRESHOLDS,
    'panel fallback defaults (snapshot thresholds absent)'];
}
async function runAction(actionId, body, root) {
  if (actionId === 'audit-run') {
    const host = body.host;
    const collectors = body.collectors;
    if (!(host in HOST_BASES)) throw new Error('host must be ec2 or cloudzy');
    let coll; let chosen;
    if (collectors === 'full') { coll = 'full'; chosen = COLLECTOR_IDS.slice(); }
    else if (Array.isArray(collectors) && collectors.length
        && collectors.every((c) => COLLECTOR_IDS.includes(c))) {
      chosen = [...new Set(collectors)];
      coll = chosen.join(',');
    } else {
      throw new Error('collectors must be full or a non-empty subset of '
        + COLLECTOR_IDS.join(','));
    }
    const heavy = collectors === 'full' || chosen.includes('storage-audit');
    let run;
    try {
      run = await fetchJsonUrl(
        `${HOST_BASES[host]}/audit/run.json?collectors=${coll}&trigger=panel-actions`,
        60);
    } catch (e) {
      throw new Error(`audit run on ${host} failed: ${e.name}`);
    }
    cache.at = 0;
    const results = run.results || {};
    const cached = Boolean(Object.keys(results).length)
      && Object.values(results)
        .filter((r) => r && typeof r === 'object')
        .every((r) => r.cached);
    const lines = [`${heavy ? '▲ heavy' : '●'} audit-run ${host}: `
      + chosen.join(', ')
      + (cached ? ' (cached within cooldown, labeled)' : '')];
    for (const cid of chosen) {
      const r = results[cid] || {};
      lines.push(`${r.ok !== false ? '●' : '▲'} ${cid}: `
        + `last_run ${r.last_run || 'unknown'}`
        + (r.cached ? ' · cached' : ' · fresh'));
    }
    return [200, { host, collectors: chosen, heavy, cached, run, lines }];
  }
  if (actionId === 'registry-doctor-refresh') {
    cache.at = 0;
    const bundles = await fetchLiveBundles();
    const rd = bundles.registry_doctor || {};
    const doc = rd.doctor || {};
    const lines = [
      `${rd.live ? '● live' : '▲ stale/unavailable'} `
        + `registry/doctor generated ${rd.generated_at || 'unknown'} `
        + `age ${rd.age_seconds !== undefined ? rd.age_seconds : null}s fetched from ${rd.fetched_from || 'none'}`,
      `◆ ${(rd.status || {}).projects !== undefined ? rd.status.projects : null} projects · `
        + `doctor debt ${pyJson(doc.debt || {})}`,
      '◆ refresh only: panel re-fetched vm-published data; '
        + 'republish is the publish-doctor vm action (also hourly on the vm)',
    ];
    return [200, { live: Boolean(rd.live), stale: Boolean(rd.stale),
      generated_at: rd.generated_at !== undefined ? rd.generated_at : null,
      age_seconds: rd.age_seconds !== undefined ? rd.age_seconds : null,
      fetched_from: rd.fetched_from !== undefined ? rd.fetched_from : null,
      projects: (rd.status || {}).projects !== undefined
        ? rd.status.projects : null,
      debt: doc.debt !== undefined ? doc.debt : null, lines }];
  }
  if (actionId === 'cloudzy-watch') {
    cache.at = 0;
    const bundles = await fetchLiveBundles();
    const series = {};
    for (const name of ['load', 'storage']) {
      try {
        const hist = await fetchJsonUrl(
          `${CLOUDZY_BASE}/audit/history.json?collector=${name}&limit=200`, 10);
        series[name] = hist.records || [];
      } catch (e) { series[name] = []; }
    }
    const [thresholds, thSource] = watchThresholds(root);
    const out = evaluateWatch(bundles.ec2, bundles.cloudzy,
      (bundles.audit || {}).cloudzy, series.load, series.storage,
      thresholds);
    out.thresholds_source = thSource;
    out.live = { ec2: Boolean((bundles.ec2 || {}).live),
      cloudzy: Boolean((bundles.cloudzy || {}).live) };
    const shape = { ok: '●', watch: '◆', near: '▲', fired: '▲' };
    out.lines = [`${shape[out.overall]} overall ${out.overall} · `
      + `tripwire ${String(out.tripwire)}`]
      .concat(out.signals.map((s) =>
        `${shape[s.level]} ${s.id} [${s.level}] ${s.detail}`))
      .concat([out.verdict]);
    return [200, out];
  }
  throw new Error(`unknown action; catalog: ${ACTION_IDS.join(', ')}`);
}

// ---- auth -------------------------------------------------------------
const SESSION_COOKIE = '__Host-infra_session';
const ENV_CLIENTS = {
  prod: ['infra', 'AUTH_CLIENT_INFRA_SECRET', 'infra.casuconsulto.click'],
  preview: ['infra-preview', 'AUTH_CLIENT_INFRA_PREVIEW_SECRET',
    'infra.preview.casuconsulto.click'],
  dev: ['infra-dev', 'AUTH_CLIENT_INFRA_DEV_SECRET',
    'infra.dev.casuconsulto.click'],
};
const PANEL_SCOPES = ['infra:panel:read', 'infra:panel:write',
  'infra:actions:run'];

class Auth {
  constructor(root, env, transport) {
    const e = env || process.env;
    this.environment = e.CASU_PANEL_ENV || 'preview';
    const [clientId, secretVar, host] = ENV_CLIENTS[this.environment]
      || [null, null, null];
    this.clientId = clientId;
    let store = e.CASU_AUTH_STORE;
    if (!store && root) {
      store = path.join(path.resolve(root, '..', '..'), 'passkeys.json');
    }
    this.store = store || null;
    const origins = (e.CASU_PANEL_ORIGINS || e.CASU_PASSKEY_ORIGINS || '')
      .trim();
    this.origins = origins.split(',').map((o) => o.trim()).filter(Boolean);
    if (!this.origins.length && host) this.origins = [`https://${host}`];
    let sessionFile = e.CASU_OIDC_SESSION_STORE;
    if (!sessionFile) {
      const base = this.store ? path.dirname(this.store)
        : path.join(os.homedir(), '.cache', 'casu');
      sessionFile = path.join(base, `oidc-sessions-${clientId}.json`);
    }
    this.client = clientId ? new OidcClient({
      client_id: clientId,
      secret: secretVar ? e[secretVar] : null,
      redirect_uri: `https://${host}/auth/callback`,
      scopes: PANEL_SCOPES, cookie: SESSION_COOKIE,
      session_file: sessionFile,
      issuer: e.AUTH_ISSUER || 'https://auth.casuconsulto.click',
      old_cookies: ['infra_session'], transport,
    }) : null;
  }
  get configured() { return Boolean(this.client && this.client.configured); }
  summary() {
    const base = this.client ? this.client.summary()
      : { configured: false, client_id: null };
    return Object.assign({}, base, { environment: this.environment,
      origins: this.origins });
  }
  async session(headers) {
    return this.client ? this.client.liveSession(headers) : null;
  }
  async authed(headers, scope) {
    const session = await this.session(headers);
    return Boolean(session)
      && scopeAllowed(session.scopes, scope || 'infra:panel:read');
  }
  csrfOk(headers, session) {
    return Boolean(this.client) && this.client.csrfOk(headers, session);
  }
  beginLogin(returnTo) {
    if (!this.client) return [503, null, []];
    return this.client.beginLogin(returnTo || '/');
  }
  async handleCallback(query, headers) {
    if (!this.client) return [503, null, [], 'auth client unconfigured'];
    return this.client.handleCallback(query, headers);
  }
  logoutCookies(headers) {
    return this.client ? this.client.endSession(headers) : [];
  }
}
function injectEnvironment(page, environment) {
  if (environment !== 'prod') return page;
  page = page.replace(
    /<div[^>]*aria-label="(?:under development|preview)"[^>]*>[\s\S]*?<\/div>/,
    '');
  page = page.split('<span class="muted">preview</span>')
    .join('<span class="muted">canonical</span>');
  return page.split('>preview · generated ')
    .join('>canonical · generated ');
}

const STATIC_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json', '.css': 'text/css',
  '.js': 'text/javascript' };

function makeServer(root, token, opts) {
  opts = opts || {};
  const auth = opts.auth || new Auth(root);
  const dnsTransport = opts.dnsTransport || null;
  const settingsTransportOpt = opts.settingsTransport || null;
  const server = http.createServer(async (req, res) => {
    const head = req.method === 'HEAD';
    const method = req.method;
    const qIdx = req.url.indexOf('?');
    const urlPath = qIdx >= 0 ? req.url.slice(0, qIdx) : req.url;
    const query = {};
    if (qIdx >= 0) {
      for (const [k, v] of new URLSearchParams(req.url.slice(qIdx + 1))) {
        if (!(k in query)) query[k] = v;
      }
    }
    const sendBytes = (code, body, ctype) => {
      if (!Buffer.isBuffer(body)) body = Buffer.from(String(body));
      res.writeHead(code, { 'content-type': ctype,
        'cache-control': 'no-store',
        'content-length': String(body.length) });
      res.end(head ? undefined : body);
    };
    const sendJson = (code, obj, cookie) => {
      const body = Buffer.from(pyJson(obj, 2) + '\n');
      const headers = { 'content-type': 'application/json',
        'cache-control': 'no-store',
        'content-length': String(body.length) };
      const cookies = typeof cookie === 'string' ? [cookie] : (cookie || []);
      if (cookies.length) headers['set-cookie'] = cookies;
      res.writeHead(code, headers);
      res.end(head ? undefined : body);
    };
    const sendRedirect = (location, cookies, status) => {
      const headers = { location, 'cache-control': 'no-store',
        'content-length': '0' };
      if (cookies && cookies.length) headers['set-cookie'] = cookies;
      res.writeHead(status || 303, headers);
      res.end();
    };
    const sendFile = (file, ctype) => {
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        return sendBytes(404, 'not found\n', 'text/plain');
      }
      return sendBytes(200, fs.readFileSync(file), ctype);
    };
    const readJson = async () => {
      const chunks = [];
      let length = 0;
      for await (const chunk of req) {
        chunks.push(chunk);
        length += chunk.length;
        if (length > 262144) throw new Error('body too large');
      }
      const raw = Buffer.concat(chunks);
      return raw.length ? JSON.parse(raw.toString('utf-8')) : {};
    };
    const beginLogin = (returnTo) => {
      const [status, location, cookies] = auth.beginLogin(returnTo);
      if (status !== 303) {
        return sendJson(status, { ok: false, error: 'auth not configured' });
      }
      return sendRedirect(location, cookies);
    };
    const gate = async (scope) => {
      const session = await auth.session(req.headers);
      if (!session) {
        sendJson(401, { ok: false, error: 'unauthorized',
          detail: 'login required', login: '/login' });
        return null;
      }
      if (!scopeAllowed(session.scopes, scope)) {
        sendJson(403, { ok: false, error: `missing scope ${scope}` });
        return null;
      }
      return session;
    };
    const csrfDenied = (session) => {
      if (auth.csrfOk(req.headers, session)) return false;
      sendJson(403, { ok: false, error: 'csrf check failed' });
      return true;
    };
    const jsonOriginDenied = (what) => {
      const ctype = (req.headers['content-type'] || '').split(';')[0].trim();
      const origin = req.headers.origin;
      if (ctype !== 'application/json'
          || (origin && !auth.origins.includes(origin))) {
        sendJson(403, { ok: false,
          error: `${what} require application/json from an allowlisted origin` });
        return true;
      }
      return false;
    };

    try {
      if (urlPath === '/.deploy-token' && ['GET', 'HEAD'].includes(method)) {
        return sendFile(token, 'text/plain; charset=utf-8');
      }
      if (urlPath === '/healthz' && ['GET', 'HEAD'].includes(method)) {
        if (!(await auth.authed(req.headers))) {
          const summ = auth.summary();
          return sendJson(200, { ok: true, service: 'casu-admin-panel',
            mode: 'login required', environment: summ.environment,
            auth_configured: summ.configured });
        }
        const bundles = await fetchLiveBundles();
        const snapFile = path.join(root, 'api', 'panel.json');
        const snap = fs.existsSync(snapFile)
          ? isoOf(fs.statSync(snapFile).mtimeMs / 1000) : null;
        return sendJson(200, healthPayload(bundles.ec2, bundles,
          auth.summary(), snap));
      }
      if (urlPath === '/auth/callback' && ['GET', 'HEAD'].includes(method)) {
        const [status, location, cookies, error] =
          await auth.handleCallback(query, req.headers);
        if (status === 303) return sendRedirect(location, cookies);
        return sendJson(status,
          { ok: false, error: `login failed: ${error}` }, cookies);
      }
      if (urlPath === '/api/auth') {
        if (['GET', 'HEAD'].includes(method)) {
          const session = await auth.session(req.headers);
          return sendJson(200, { ok: true,
            authed: Boolean(session)
              && scopeAllowed(session.scopes, 'infra:panel:read'),
            principal_id: session ? (session.principal_id ?? null) : null,
            username: session ? (session.username ?? null) : null,
            scopes: session ? session.scopes : [],
            csrf: session ? (session.csrf ?? null) : null,
            auth: auth.summary() });
        }
        if (method === 'DELETE') {
          return sendJson(200, { ok: true }, auth.logoutCookies(req.headers));
        }
        if (method === 'POST') {
          return sendJson(410, { ok: false,
            error: 'passcode login removed; unified auth via /login' });
        }
        return sendJson(405, { ok: false, error: 'method not allowed' });
      }
      if (urlPath === '/api/auth/passkey') {
        return sendJson(410, { ok: false,
          error: 'per-host passkey login removed; unified auth via /login' });
      }
      if (urlPath === '/api/private.json' || urlPath === '/api/actions') {
        const session = await gate('infra:panel:read');
        if (!session) return;
        if (urlPath === '/api/private.json'
            && ['GET', 'HEAD'].includes(method)) {
          return sendJson(200, { ok: true, mode: 'private (session)',
            environment: auth.environment, auth: auth.summary(),
            principal_id: session.principal_id ?? null,
            username: session.username ?? null,
            scopes: session.scopes, actions: ACTION_CATALOG });
        }
        if (urlPath === '/api/actions' && ['GET', 'HEAD'].includes(method)) {
          ensureScheduler(root, auth);
          materializeDueSchedules(root, auth).catch(() => {});
          return sendJson(200, Object.assign({ ok: true,
            actions: ACTION_CATALOG, collectors: COLLECTOR_IDS },
            actionsState(root, auth),
            { recent_audit: readActionsAudit(root, auth),
              detail: 'login + confirm:true required, every '
                + 'attempt audit-logged; vm actions queue '
                + 'signed requests (202), schedules '
                + 'materialize due entries; no deploy/dns/'
                + 'secrets/canonical actions' }));
        }
        if (urlPath === '/api/actions' && method === 'POST') {
          if (!scopeAllowed(session.scopes, 'infra:actions:run')) {
            return sendJson(403, { ok: false,
              error: 'missing scope infra:actions:run' });
          }
          if (csrfDenied(session)) return;
          if (jsonOriginDenied('actions')) return;
          let body;
          try { body = await readJson(); }
          catch (e) { return sendJson(400, { ok: false, error: 'invalid json' }); }
          if (!body || typeof body !== 'object') body = {};
          const actionId = body.action;
          const record = { ts: nowIso(), verb: 'panel-action',
            action: typeof actionId === 'string' ? actionId : null,
            environment: auth.environment,
            actor: session.principal_id ?? null,
            username: session.username ?? null,
            params: Object.assign(
              Object.fromEntries(['host', 'collectors', 'embed', 'kind',
                'schedule_id', 'cadence', 'at', 'interval_hours',
                'target_action'].filter((k) => k in body)
                .map((k) => [k, body[k]])),
              body.params && typeof body.params === 'object'
                ? { params: body.params } : {}) };
          const finish = (code, payload) => {
            record.ok = Boolean(payload.ok);
            record.status = code;
            if (payload.error) record.error = String(payload.error).slice(0, 300);
            try {
              payload.audit = { ts: record.ts,
                log: appendActionsAudit(root, auth, record) };
            } catch (e) {
              payload.audit = { ts: record.ts, log: null, error: e.name };
            }
            return sendJson(code, payload);
          };
          if (!ACTION_IDS.includes(actionId)) {
            return finish(400, { ok: false,
              error: `unknown action; catalog: ${ACTION_IDS.join(', ')}` });
          }
          if (body.confirm !== true) {
            return finish(400, { ok: false,
              error: 'confirm_required: actions need an explicit '
                + 'confirm step (confirm:true)' });
          }
          let normalized;
          try {
            normalized = validateDispatch(actionId, body, root, auth);
          } catch (e) {
            return finish(400, { ok: false, error: e.message });
          }
          record.params = normalized;
          const spec = ACTION_CATALOG.find((a) => a.id === actionId);
          const coolDisc = normalized.host || normalized.schedule_id
            || normalized.action || '';
          const coolKey = actionId + ':' + String(coolDisc);
          const now = Date.now() / 1000;
          const wait = spec.cooldown_s - (now - (actionsLast[coolKey] || 0));
          if (wait > 0) {
            return finish(429, { ok: false,
              error: `cooldown: ${actionId} ran recently, `
                + `retry in ${Math.floor(wait) + 1}s`,
              retry_after_s: Math.floor(wait) + 1 });
          }
          actionsLast[coolKey] = now;
          ensureScheduler(root, auth);
          const originHost = (req.headers.host || '').split(':')[0] || null;
          let code; let result;
          try {
            [code, result] = await executeDispatch(actionId, normalized,
              root, auth, originHost);
          } catch (e) {
            return finish(e.message && e.message.includes('failed:')
              ? 502 : 400, { ok: false, error: e.message });
          }
          record.result = Object.fromEntries(
            ['host', 'collectors', 'heavy', 'cached', 'live',
              'generated_at', 'age_seconds', 'projects', 'overall',
              'tripwire', 'id', 'queued', 'schedule_id', 'next_run',
              'enabled'].filter((k) => k in result)
              .map((k) => [k, result[k]]));
          const payload = { ok: true, action: actionId, result };
          if (result.id) payload.id = result.id;
          if (result.queued) payload.queued = true;
          return finish(code, payload);
        }
        return sendJson(405, { ok: false, error: 'method not allowed' });
      }
      if (urlPath.startsWith('/page/settings/')) {
        const session = await gate('infra:panel:read');
        if (!session) return;
        const nodeId = urlPath.slice('/page/settings/'.length);
        if (['GET', 'HEAD'].includes(method)) {
          const [code, payload] = await settingsProxy(nodeId, 'GET',
            null, null, settingsTransportOpt);
          return sendJson(code, payload);
        }
        if (method === 'PUT') {
          if (!scopeAllowed(session.scopes, 'infra:panel:write')) {
            return sendJson(403, { ok: false,
              error: 'missing scope infra:panel:write' });
          }
          if (csrfDenied(session)) return;
          if (jsonOriginDenied('settings')) return;
          let body;
          try { body = await readJson(); }
          catch (e) {
            return sendJson(400, { ok: false, error: 'invalid json' });
          }
          if (!body || typeof body !== 'object') body = {};
          const record = { ts: nowIso(), verb: 'panel-settings',
            action: 'put', environment: auth.environment,
            actor: session.principal_id ?? null,
            username: session.username ?? null,
            params: { node_id: nodeId,
              settings: body.settings !== undefined ? body.settings : null } };
          const [code, payload] = await settingsProxy(nodeId, 'PUT', body,
            null, settingsTransportOpt);
          record.ok = Boolean(payload.ok);
          record.status = code;
          if (payload.error) record.error = String(payload.error).slice(0, 300);
          if (payload.settings) {
            record.result = { settings: payload.settings,
              updated_at: payload.updated_at ?? null,
              updated_by: payload.updated_by ?? null };
          }
          try {
            payload.audit = { ts: record.ts,
              log: appendActionsAudit(root, auth, record) };
          } catch (e) {
            payload.audit = { ts: record.ts, log: null, error: e.name };
          }
          return sendJson(code, payload);
        }
        return sendJson(405, { ok: false, error: 'method not allowed' });
      }
      if (urlPath === '/api/dns.json' || urlPath === '/api/dns') {
        const session = await gate('infra:panel:read');
        if (!session) return;
        if (urlPath === '/api/dns.json' && ['GET', 'HEAD'].includes(method)) {
          return sendJson(200, await dnsPayload(null, dnsTransport));
        }
        if (urlPath === '/api/dns' && method === 'POST') {
          if (!scopeAllowed(session.scopes, 'infra:panel:write')) {
            return sendJson(403, { ok: false,
              error: 'missing scope infra:panel:write' });
          }
          if (csrfDenied(session)) return;
          if (jsonOriginDenied('dns')) return;
          let body;
          try { body = await readJson(); }
          catch (e) {
            return sendJson(400, { ok: false, error: 'invalid json' });
          }
          if (!body || typeof body !== 'object') body = {};
          const record = { ts: nowIso(), verb: 'panel-dns',
            action: typeof body.action === 'string' ? body.action : null,
            environment: auth.environment,
            actor: session.principal_id ?? null,
            username: session.username ?? null,
            params: Object.fromEntries(
              ['id', 'name', 'type', 'value', 'ttl', 'priority']
                .filter((k) => k in body).map((k) => [k, body[k]])) };
          const [code, payload] = await dnsMutate(body, null, dnsTransport);
          record.ok = Boolean(payload.ok);
          record.status = code;
          if (payload.error) record.error = String(payload.error).slice(0, 300);
          if (payload.record) record.result = payload.record;
          if (payload.ttl_clamped) record.ttl_clamped = true;
          try {
            payload.audit = { ts: record.ts,
              log: appendActionsAudit(root, auth, record) };
          } catch (e) {
            payload.audit = { ts: record.ts, log: null, error: e.name };
          }
          return sendJson(code, payload);
        }
        return sendJson(405, { ok: false, error: 'method not allowed' });
      }
      const tenantRoutes = {
        '/api/harness-ledger.json': () => harnessLedgerPayload(
          Object.fromEntries(Object.entries(query)
            .map(([k, v]) => [k, [v]]))),
        '/api/elicit.json': () => elicitPayload(),
        '/api/vault.json': () => vaultPayload(),
        '/api/go.json': () => goPayload(),
        '/api/progress.json': () => progressPayload(),
      };
      if (tenantRoutes[urlPath] && ['GET', 'HEAD'].includes(method)) {
        if (!(await auth.authed(req.headers))) {
          return sendJson(401, { ok: false, error: 'unauthorized',
            detail: 'login required' });
        }
        return sendJson(200, await tenantRoutes[urlPath]());
      }
      if (urlPath === '/api/logs/query' && method === 'POST') {
        const session = await gate('infra:panel:read');
        if (!session) return;
        const site = req.headers['sec-fetch-site'];
        if (site && !['same-origin', 'none'].includes(site)) {
          return sendJson(403, { ok: false,
            error: 'cross-site logs query refused' });
        }
        let body;
        try { body = await readJson(); }
        catch (e) {
          return sendJson(400, { ok: false, error: 'invalid json' });
        }
        const out = await logsQueryPayload(body, session.scopes);
        return sendJson(out.ok ? 200 : 400, out);
      }
      if (urlPath === '/api/audit.json' && ['GET', 'HEAD'].includes(method)) {
        if (!(await auth.authed(req.headers))) {
          return sendJson(401, { ok: false, error: 'unauthorized',
            detail: 'login required' });
        }
        const bundles = await fetchLiveBundles();
        const rd = bundles.registry_doctor || {};
        return sendJson(200, { ok: true, audit: bundles.audit,
          registry_doctor: Object.fromEntries(
            ['live', 'stale', 'generated_at', 'age_seconds',
              'fetched_from', 'error']
              .map((k) => [k, rd[k] !== undefined ? rd[k] : null])) });
      }
      if (urlPath === '/api/audit/run') {
        if (method !== 'POST') {
          return sendJson(405, { ok: false,
            error: 'POST {host, collectors} partial preferred; full/storage-audit login-gated, advised against' });
        }
        const session = await gate('infra:actions:run');
        if (!session) return;
        if (csrfDenied(session)) return;
        let body;
        try { body = await readJson(); }
        catch (e) {
          return sendJson(400, { ok: false, error: 'invalid json' });
        }
        const host = body.host;
        const collectors = body.collectors;
        if (!(host in HOST_BASES) || !collectors) {
          return sendJson(400, { ok: false,
            error: 'host ec2|cloudzy and collectors list or full required; partial preferred' });
        }
        try {
          appendActionsAudit(root, auth, { ts: nowIso(),
            verb: 'panel-audit-run', environment: auth.environment,
            actor: session.principal_id ?? null,
            username: session.username ?? null,
            params: { host, collectors } });
        } catch (e) { /* audit copy */ }
        const coll = collectors === 'full' ? 'full'
          : collectors.map(String).join(',');
        let run;
        try {
          run = await fetchJsonUrl(
            `${HOST_BASES[host]}/audit/run.json?collectors=${coll}&trigger=panel`,
            60);
        } catch (e) {
          return sendJson(502, { ok: false,
            error: `audit run on ${host} failed: ${e.name}` });
        }
        cache.at = 0;
        const bundles = await fetchLiveBundles();
        const cached = Boolean(run.results
          && Object.keys(run.results).length)
          && Object.values(run.results).every((r) => r && r.cached);
        return sendJson(200, { ok: true, host, run, cached,
          audit: bundles.audit });
      }
      if (!['GET', 'HEAD'].includes(method)) {
        return sendBytes(405,
          'login required; unified auth at /login\n', 'text/plain');
      }
      if (urlPath === '/api/panel.json') {
        if (!(await auth.authed(req.headers))) {
          return sendJson(401, { ok: false, error: 'unauthorized',
            detail: 'login required' });
        }
        const snapFile = path.join(root, 'api', 'panel.json');
        if (!fs.existsSync(snapFile)) {
          return sendBytes(404, 'not found\n', 'text/plain');
        }
        const bundles = await fetchLiveBundles();
        const merged = await mergePanelJson(
          JSON.parse(fs.readFileSync(snapFile, 'utf-8')),
          bundles.ec2, bundles);
        merged.auth = auth.summary();
        merged.environment = auth.environment;
        return sendBytes(200, pyJson(merged, 2) + '\n',
          'application/json');
      }
      if (urlPath.startsWith('/assets/')) {
        const rel = urlPath.slice('/assets/'.length);
        let decoded = rel;
        try { decoded = decodeURIComponent(rel); } catch (e) { /* raw */ }
        const assetsRoot = path.resolve(root, 'assets');
        const target = path.resolve(assetsRoot, decoded);
        const mime = STATIC_MIME[path.extname(target).toLowerCase()];
        if (mime && target.startsWith(assetsRoot + '/')
            && fs.existsSync(target) && fs.statSync(target).isFile()) {
          return sendFile(target, mime);
        }
        return sendBytes(404, 'not found\n', 'text/plain');
      }
      if (urlPath === '/login') {
        let nxt = query.next || 'overview';
        if (!TAB_SLUGS.has(nxt)) nxt = 'overview';
        if (await auth.authed(req.headers)) {
          return sendRedirect('/' + nxt);
        }
        return beginLogin('/' + nxt);
      }
      if (urlPath === '/components-trial') {
        const session = await auth.session(req.headers);
        if (!session) return sendRedirect('/login?next=overview');
        if (!scopeAllowed(session.scopes, 'infra:panel:read')) {
          return sendBytes(403, 'missing scope infra:panel:read\n', 'text/plain');
        }
        const trial = path.join(root, 'components-trial.html');
        if (!fs.existsSync(trial)) return sendBytes(404, 'not found\n', 'text/plain');
        return sendBytes(200, fs.readFileSync(trial, 'utf-8'), 'text/html; charset=utf-8');
      }
      if (urlPath === '/' || TAB_SLUGS.has(urlPath.replace(/^\/|\/$/g, ''))) {
        const session = await auth.session(req.headers);
        if (!session) {
          const nxt = urlPath.replace(/^\/|\/$/g, '') || 'overview';
          const page = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>casu admin panel</title>
<meta name="description" content="casu admin panel: doctor debt, servers, problems, actions.">
<link rel="canonical" href="https://infra.casuconsulto.click/">
<meta property="og:title" content="casu admin panel">
<meta property="og:description" content="casu admin panel: doctor debt, servers, problems, actions.">
<meta property="og:type" content="website">
<meta property="og:url" content="https://infra.casuconsulto.click/">
<meta property="og:image" content="https://infra.casuconsulto.click/assets/og.png">
<meta property="og:image:alt" content="casu admin panel wordmark on dark glitch-dot grid">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="casu admin panel">
<meta name="twitter:description" content="casu admin panel: doctor debt, servers, problems, actions.">
<meta name="twitter:image" content="https://infra.casuconsulto.click/assets/og.png">
<meta name="twitter:image:alt" content="casu admin panel wordmark on dark glitch-dot grid">
<style>body{font:15px/1.5 system-ui,sans-serif;margin:1em auto;max-width:1100px;padding:0 1em}
@media (prefers-color-scheme:dark){body{background:#111;color:#eee}}</style>
</head><body>
<header><h1>◆ casu admin panel</h1>
<p>doctor debt, servers, problems, actions — login required.</p>
<p><a href="/login?next=${nxt}">log in</a> (unified auth)</p>
</header></body></html>`;
          return sendBytes(200, page, 'text/html; charset=utf-8');
        }
        if (!scopeAllowed(session.scopes, 'infra:panel:read')) {
          return sendBytes(403, 'missing scope infra:panel:read\n',
            'text/plain');
        }
        const index = path.join(root, 'index.html');
        if (!fs.existsSync(index)) {
          return sendBytes(404, 'not found\n', 'text/plain');
        }
        const bundles = await fetchLiveBundles();
        const bundle = bundles.ec2;
        const snapFile = path.join(root, 'api', 'panel.json');
        const snap = fs.existsSync(snapFile)
          ? isoOf(fs.statSync(snapFile).mtimeMs / 1000) : null;
        const page = injectEnvironment(
          injectAws(injectAudit(injectRegistryDoctor(
            injectProblemsBanner(
              injectLiveHtml(fs.readFileSync(index, 'utf-8'),
                bundle, bundles),
              bundle, bundles),
            bundles.registry_doctor, snap), bundles.audit), root),
          auth.environment);
        return sendBytes(200, page, 'text/html; charset=utf-8');
      }
      return sendBytes(404, 'not found\n', 'text/plain');
    } catch (e) {
      if (!res.headersSent) {
        sendJson(500, { ok: false, error: 'internal: ' + e.name });
      } else {
        res.end();
      }
    }
  });
  return server;
}

// on-demand tenancy (oz 2026-12-31): preview/dev environments are
// socket-activated tenants of shared services, idle-evicted; prod
// stays resident. LISTEN_FDS -> inherit fd 3; IDLE_EXIT_SECONDS>0
// -> exit after that long with no request in flight.
function listenOnDemand(server, port, label) {
  let lastActivity = Date.now();
  let active = 0;
  server.on('request', (req, res) => {
    active += 1;
    lastActivity = Date.now();
    res.on('finish', () => { active -= 1; lastActivity = Date.now(); });
  });
  const idleSeconds = parseInt(process.env.IDLE_EXIT_SECONDS || '0', 10);
  if (idleSeconds > 0) {
    const timer = setInterval(() => {
      if (active === 0
          && Date.now() - lastActivity >= idleSeconds * 1000) {
        process.exit(0);
      }
    }, Math.min(5000, idleSeconds * 1000));
    timer.unref();
  }
  if (parseInt(process.env.LISTEN_FDS || '0', 10) >= 1) {
    server.listen({ fd: 3 }, () => console.log(label + ' socket-activated'));
  } else {
    server.listen(port, '127.0.0.1',
      () => console.log(label + ' on 127.0.0.1:' + port));
  }
}

function parseArgs(argv) {
  const opts = { root: null, token: null, port: 8095 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root') opts.root = argv[++i];
    else if (argv[i] === '--token') opts.token = argv[++i];
    else if (argv[i] === '--port') opts.port = parseInt(argv[++i], 10);
    else { console.error('unknown arg ' + argv[i]); process.exit(2); }
  }
  if (!opts.root || !opts.token) {
    console.error('--root and --token required');
    process.exit(2);
  }
  return opts;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const opts = parseArgs(process.argv.slice(2));
  const root = path.resolve(opts.root);
  const auth = new Auth(root);
  ensureScheduler(root, auth);
  const server = makeServer(root, opts.token, { auth });
  listenOnDemand(server, opts.port,
    `casu infra panel env=${auth.environment} root=${root}`);
}

export {
  makeServer, parseArgs, Auth, ACTION_CATALOG, ACTION_IDS,
  COLLECTOR_IDS, VM_ACTIONS, evaluateWatch, validateActionParams,
  validateScheduleSpec, createSchedule, cancelSchedule,
  materializeDueSchedules, enqueueVmAction, actionsState,
  signPanelActionRequest, verifyPanelActionRequest,
  ensurePanelActionKey, canonicalJson, renderLiveHtml,
  injectLiveHtml, injectProblemsBanner, injectRegistryDoctor,
  injectAudit, injectEnvironment, mergePanelJson, healthPayload,
  harnessLedgerPayload, elicitPayload, vaultPayload, goPayload,
  progressPayload, dnsPayload, dnsMutate, settingsProxy,
  validateAgentSettings, logsQueryPayload, listenOnDemand,
};
export const _cache = cache;
