// egress proxy (spec egress-proxy): deny-default outbound fetch
// surface. grants match wildcard host patterns plus an optional
// port/range list (oz 2026-12-31: capture ports too; absent =
// all ports); expiry is never
// an option (always allowed means always, oz 2026-12-31): every
// grant is forever, revocation is the only end. unmatched fetches
// queue as pending for
// oz's web tap. no seed grants: grant creation happens only in
// the authenticated web interface (created_by = the session
// principal_id); the cli verb reads and requests, never grants.
// web auth is unified-auth oidc-lite (spec unified-auth slice 2):
// client "egress" at auth.casuconsulto.click, scopes
// egress:grants:read/write; no passcode form, old egress_session
// cookie never accepted.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { oidcConfig, beginLogin, handleCallback, liveSession,
  requireScope, csrfOk, endSession } from './oidc.js';

export const BODY_CAP_BYTES = 2 * 1024 * 1024; // inference cap
export const FETCH_TIMEOUT_MS = 30000; // inference cap
export const AUDIT_CAP = 500;
export const PAGE_SIZE = 20;

const nowIso = (now = Date.now()) => new Date(now).toISOString();
const newId = () => randomBytes(6).toString('hex');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
    "'": '&#39;' }[c]));

// ---- port list grammar: "22,443,8000-9000" (absent = all) ----
// a grant captures ports as a list of single ports and ranges;
// matching is host-pattern AND port-in-list. empty/absent list
// means every port, so pre-ports grants keep their meaning.
export function parsePorts(raw) {
  if (raw === null || raw === undefined) return null;
  if (Array.isArray(raw)) { // stored form [{from,to},...]
    if (!raw.length) return null;
    return parsePorts(raw.map((r) => typeof r === 'number'
      ? String(r) : r.from === r.to ? String(r.from)
        : `${r.from}-${r.to}`).join(','));
  }
  const s = String(raw).trim().toLowerCase().replace(/\s+/g, '');
  if (!s || s === 'all' || s === '*') return null;
  const ranges = s.split(',').map((part) => {
    const m = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) throw new Error(`unparseable port/range: ${part} `
      + '(want 22,443,8000-9000)');
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    if (from < 1 || to > 65535 || from > to)
      throw new Error(`port range out of bounds: ${part} (1-65535)`);
    return { from, to };
  }).sort((a, b) => a.from - b.from || a.to - b.to);
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r.from <= last.to + 1) last.to = Math.max(last.to, r.to);
    else merged.push({ ...r });
  }
  return merged;
}
export const formatPorts = (ports) => {
  const list = parsePorts(ports);
  return list ? list.map((r) => r.from === r.to
    ? String(r.from) : `${r.from}-${r.to}`).join(',') : null;
};
export const portsLabel = (ports) => formatPorts(ports) || 'all ports';
export function portAllowed(ports, port) {
  const list = parsePorts(ports);
  if (!list) return true;
  return Number.isInteger(port) &&
    list.some((r) => port >= r.from && port <= r.to);
}

// ---- pattern grammar ----
// [scheme://]host-pattern[:port[,port|lo-hi...]][/path]
export function parsePattern(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!s) throw new Error('pattern required');
  const m = s.match(/^(?:(https?):\/\/)?(\[[0-9a-f:]+\]|[^/:]+)(?::([0-9,-]+))?(\/.*)?$/);
  if (!m) throw new Error(`unparseable pattern: ${raw}`);
  const [, scheme, rawHost, portSpec, pathPrefix] = m;
  const ports = parsePorts(portSpec || null);
  const host = rawHost.replace(/^\[|\]$/g, '');
  if (host === '*')
    throw new Error('bare * host refused: name a suffix, e.g. *.example.com');
  const wild = host.startsWith('*.');
  if (host.includes('*') && !wild)
    throw new Error(`wildcard only as leading *. suffix: ${raw}`);
  const bare = wild ? host.slice(2) : host;
  if (!host.includes(':') &&
      !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(bare))
    throw new Error(`host pattern must be a dotted hostname: ${raw}`);
  // tailnet grants are exact-host only: a wildcard over the
  // tailnet (*.ts.net) would whitelist every peer at once.
  if (wild && (bare === 'ts.net' || bare.endsWith('.ts.net')))
    throw new Error('tailnet wildcard refused: grant the exact peer host');
  return { raw: s, scheme: scheme || null, host, wild,
    suffix: wild ? bare : null, ports,
    port: ports?.length === 1 && ports[0].from === ports[0].to
      ? ports[0].from : null,
    pathPrefix: pathPrefix || null };
}

export function matchPattern(pattern, url) {
  const p = typeof pattern === 'string' ? parsePattern(pattern) : pattern;
  const u = typeof url === 'string' ? new URL(url) : url;
  if (p.scheme && p.scheme !== u.protocol.replace(':', '')) return false;
  const host = u.hostname.toLowerCase();
  if (p.wild) {
    if (host === p.suffix || !host.endsWith('.' + p.suffix)) return false;
  } else if (host !== p.host) return false;
  if (p.ports) {
    const eff = u.port ? Number(u.port)
      : u.protocol === 'https:' ? 443 : 80;
    if (!portAllowed(p.ports, eff)) return false;
  }
  if (p.pathPrefix && !u.pathname.startsWith(p.pathPrefix)) return false;
  return true;
}

// ---- tailnet class: queueable/grantable, exact host only ----
// tailnet checks (delegate/local-agent probes at 100.x) route
// through this proxy instead of direct from the vm, where each
// new host costs a platform approval card. the proxy host is a
// tailnet member, so upstream fetch reaches the peer; oz's one
// tap on the pending entry (forever by default) is the grant.
// tailnet = cgnat 100.64/10 (tailscale v4), *.ts.net magicdns,
// fd7a:115c:a1e0::/48 (tailscale v6). every other private range
// stays hard-denied below.
export function isTailnetHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h.endsWith('.ts.net')) return true;
  if (h.startsWith('fd7a:115c:a1e0:')) return true;
  const v4 = h.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  return !!v4 && Number(v4[1]) === 100 &&
    Number(v4[2]) >= 64 && Number(v4[2]) <= 127;
}
export const isTailnetUrl = (url) => {
  try { return isTailnetHost(new URL(url).hostname); }
  catch { return false; }
};
// suggested grant for a pending url: bare host pattern; the
// captured port rides separately as the suggested port list, so
// oz can widen to ranges or clear it for all ports at tap time.
export function suggestedPattern(url) {
  return new URL(url).hostname.toLowerCase();
}
export function capturedPort(url) {
  const u = typeof url === 'string' ? new URL(url) : url;
  if (u.port) return Number(u.port);
  return u.protocol === 'https:' ? 443
    : u.protocol === 'http:' ? 80 : null;
}

// ---- hard deny: never queueable, never grantable ----
export function hardDenyReason(url) {
  let u;
  try { u = typeof url === 'string' ? new URL(url) : url; }
  catch { return 'unparseable url'; }
  if (!['http:', 'https:'].includes(u.protocol))
    return `scheme ${u.protocol} not http(s)`;
  if (u.username || u.password) return 'credentials in url';
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') ||
      host.endsWith('.local') || host.endsWith('.internal'))
    return `local hostname ${host}`;
  const v4 = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10 || a === 127 || a === 0 ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 169 && b === 254)) // link-local incl metadata
      return `private/reserved address ${host}`;
    // 100.64/10 is the tailnet class above: grantable, not hard
    return null;
  }
  if (host.includes(':')) { // ipv6 literal
    if (isTailnetHost(host)) return null; // tailscale v6 class
    if (host === '::1' || host.startsWith('fe8') || host.startsWith('fe9') ||
        host.startsWith('fea') || host.startsWith('feb') ||
        host.startsWith('fc') || host.startsWith('fd'))
      return `private/reserved address ${host}`;
  }
  return null;
}

// ---- store ----
export function emptyStore() {
  return { grants: [], pending: [], audit: [] };
}
export function loadStore(storePath) {
  try {
    const data = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    return { grants: data.grants || [], pending: data.pending || [],
      audit: data.audit || [] };
  } catch (e) {
    if (e.code === 'ENOENT') return emptyStore();
    throw new Error(`egress store unreadable: ${e.message}`);
  }
}
export function saveStore(storePath, store) {
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  const tmp = `${storePath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 1) + '\n',
    { mode: 0o600 });
  fs.renameSync(tmp, storePath);
}
function audit(store, kind, detail, now) {
  store.audit.push({ at: nowIso(now), kind, ...detail });
  if (store.audit.length > AUDIT_CAP)
    store.audit = store.audit.slice(-AUDIT_CAP);
}

export function activeGrants(store) {
  // expiry is never an option: every grant is forever, including
  // any legacy row carrying an expires_at. revoke ends a grant.
  return store.grants;
}
export const expiryLabel = () => 'forever';
// a grant's port list: stored field wins, pattern suffix is the
// legacy spelling; both absent = all ports.
export function grantPorts(grant) {
  if (grant.ports !== undefined) return parsePorts(grant.ports);
  try { return parsePattern(grant.pattern).ports; }
  catch { return null; }
}
export function grantForHost(store, host, port = null) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  return activeGrants(store).find((g) => {
    let p;
    try { p = parsePattern(g.pattern); } catch { return false; }
    const hostOk = p.wild
      ? h !== p.suffix && h.endsWith('.' + p.suffix)
      : h === p.host;
    if (!hostOk) return false;
    // port given: host AND port must match. no port asked
    // (host-only lookup): any grant for the host answers.
    return port === null || portAllowed(grantPorts(g), port);
  });
}
export function checkUrl(store, url) {
  const hard = hardDenyReason(url);
  if (hard) return { allowed: false, hard_denied: true, reason: hard };
  const u = new URL(url);
  const port = capturedPort(u);
  const grant = grantForHost(store, u.hostname, port);
  const tailnet = isTailnetHost(u.hostname);
  return grant
    ? { allowed: true, grant_id: grant.id, pattern: grant.pattern,
        ports: grantPorts(grant), port, tailnet }
    : { allowed: false, hard_denied: false, host: u.hostname, port,
        tailnet, suggested_pattern: suggestedPattern(u.href),
        suggested_ports: port ? String(port) : null };
}

// destination check for the tunnel: host pattern AND port list
// must both match (oz 2026-12-31). a grant with no port list
// covers every port on its host; a grant with one covers only
// those ports/ranges, whatever scheme/path it was written with.
export function checkDestination(store, host, port) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || !Number.isInteger(port) || port < 1 || port > 65535)
    return { allowed: false, hard_denied: true,
      reason: 'destination host:port required' };
  const hard = hardDenyReason(
    `http://${h.includes(':') ? `[${h}]` : h}/`);
  if (hard) return { allowed: false, hard_denied: true, reason: hard };
  const grant = grantForHost(store, h, port);
  const tailnet = isTailnetHost(h);
  return grant
    ? { allowed: true, grant_id: grant.id, pattern: grant.pattern,
        ports: grantPorts(grant), host: h, port, tailnet }
    : { allowed: false, hard_denied: false, host: h, port, tailnet,
        suggested_pattern: h, suggested_ports: String(port) };
}

export function enqueuePending(store, { url, method = 'GET', context = {} },
    now = Date.now()) {
  const u = new URL(url);
  const host = u.hostname.toLowerCase();
  const port = capturedPort(u);
  let entry = store.pending.find((p) => p.host === host &&
    p.method === method && (p.port ?? null) === port &&
    p.state !== 'approved');
  if (entry) {
    const reopened = entry.state === 'denied';
    entry.state = 'pending';
    entry.count += 1;
    entry.last_seen = nowIso(now);
    entry.url = url;
    entry.port = port;
    entry.suggested_pattern = suggestedPattern(url);
    entry.suggested_ports = port ? String(port) : null;
    for (const k of ['actor', 'task', 'reason'])
      if (context[k]) entry.context[k] = String(context[k]).slice(0, 500);
    if (reopened) audit(store, 'pending-reopened',
      { pending_id: entry.id, host }, now);
    return entry;
  }
  entry = { id: newId(), url, host, port, method,
    suggested_pattern: suggestedPattern(url),
    suggested_ports: port ? String(port) : null,
    context: { actor: String(context.actor || '').slice(0, 500),
      task: String(context.task || '').slice(0, 500),
      reason: String(context.reason || '').slice(0, 500) },
    count: 1, first_seen: nowIso(now), last_seen: nowIso(now),
    state: 'pending' };
  store.pending.push(entry);
  audit(store, 'pending-queued', { pending_id: entry.id, host }, now);
  return entry;
}

// grant creation: web tap only. actor is fixed by the caller in
// the web handler; nothing else in the system calls this.
export function addGrant(store, { pattern, ports, note,
    source_pending_id = null, actor = 'oz-web' }, now = Date.now()) {
  const p = parsePattern(pattern);
  const fromField = parsePorts(ports);
  if (p.ports && fromField &&
      formatPorts(p.ports) !== formatPorts(fromField))
    throw new Error('ports given in both pattern and ports field '
      + 'and they differ; pick one spelling');
  const list = fromField || p.ports;
  // canonical pattern carries the port list when the spelling is
  // plain host[:ports]; scheme/path spellings keep ports in the
  // field only, which grantPorts() reads first either way.
  const canonical = list && !p.ports && !p.scheme && !p.pathPrefix
    ? `${p.raw}:${formatPorts(list)}` : p.raw;
  const grant = { id: newId(), pattern: canonical,
    ports: list, // null = all ports
    created_at: nowIso(now),
    expires_at: null, // never an option: always means always
    created_by: actor, source_pending_id,
    note: String(note || '').slice(0, 500) };
  store.grants.push(grant);
  audit(store, 'grant-created', { grant_id: grant.id,
    pattern: grant.pattern, ports: formatPorts(list),
    expires_at: grant.expires_at, actor }, now);
  return grant;
}

export function approvePending(store, id, opts = {}, now = Date.now()) {
  const entry = store.pending.find((p) => p.id === id);
  if (!entry) throw new Error(`unknown pending id ${id}`);
  if (entry.state === 'approved')
    throw new Error(`pending ${id} already approved`);
  const grant = addGrant(store, {
    pattern: opts.pattern || entry.suggested_pattern || entry.host,
    // ports unspecified = the captured port; explicit ''/null
    // from the ui field cleared = all ports.
    ports: opts.ports !== undefined ? opts.ports
      : entry.suggested_ports
        ?? (entry.port ? String(entry.port) : null),
    note: opts.note,
    source_pending_id: id, actor: opts.actor }, now);
  entry.state = 'approved';
  entry.grant_id = grant.id;
  audit(store, 'pending-approved',
    { pending_id: id, grant_id: grant.id,
      actor: opts.actor || 'oz-web' }, now);
  return { entry, grant };
}

export function denyPending(store, id, opts = {}, now = Date.now()) {
  if (typeof opts === 'number') { now = opts; opts = {}; }
  const entry = store.pending.find((p) => p.id === id);
  if (!entry) throw new Error(`unknown pending id ${id}`);
  entry.state = 'denied';
  audit(store, 'pending-denied',
    { pending_id: id, actor: opts.actor || 'oz-web' }, now);
  return entry;
}

export function revokeGrant(store, id, opts = {}, now = Date.now()) {
  if (typeof opts === 'number') { now = opts; opts = {}; }
  const i = store.grants.findIndex((g) => g.id === id);
  if (i < 0) throw new Error(`unknown grant id ${id}`);
  const [grant] = store.grants.splice(i, 1);
  audit(store, 'grant-revoked', { grant_id: id,
    pattern: grant.pattern, actor: opts.actor || 'oz-web' }, now);
  return grant;
}

// ---- proxied fetch ----
const STRIP_REQ = new Set(['host', 'connection', 'content-length',
  'authorization', 'proxy-authorization']);
const STRIP_RES = new Set(['connection', 'transfer-encoding',
  'content-length', 'keep-alive']);

export async function proxyFetch(store, req, opts = {}) {
  const now = opts.now ?? Date.now();
  const fetchImpl = opts.fetchImpl || fetch;
  const method = (req.method || 'GET').toUpperCase();
  let url = req.url;
  for (let hop = 0; hop <= 5; hop++) {
    const verdict = checkUrl(store, url, now);
    if (!verdict.allowed) {
      if (verdict.hard_denied)
        return { ok: false, status: 403, error: 'hard-denied',
          reason: verdict.reason, url };
      const entry = enqueuePending(store, { url, method,
        context: { ...(req.context || {}),
          reason: [req.context?.reason,
            hop ? `redirect hop ${hop} from ${req.url}` : '']
            .filter(Boolean).join(' ') } }, now);
      return { ok: false, status: 403, error: 'egress-denied',
        pending_id: entry.id, host: entry.host, url,
        queue_url: '/casu/egress/' };
    }
    const headers = {};
    for (const [k, v] of Object.entries(req.headers || {}))
      if (!STRIP_REQ.has(k.toLowerCase())) headers[k] = v;
    const body = ['GET', 'HEAD'].includes(method) ? undefined
      : req.body_encoding === 'base64' && req.body
        ? Buffer.from(req.body, 'base64') : req.body;
    let res;
    try {
      res = await fetchImpl(url, { method, headers, body,
        redirect: 'manual',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    } catch (e) {
      return { ok: false, status: 502, error: 'upstream-failed',
        reason: e.message, url };
    }
    if ([301, 302, 303, 307, 308].includes(res.status) &&
        res.headers.get('location')) {
      url = new URL(res.headers.get('location'), url).href;
      continue;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > BODY_CAP_BYTES)
      return { ok: false, status: 502, error: 'body-over-cap',
        reason: `${buf.length} bytes over cap ${BODY_CAP_BYTES}`, url };
    const outHeaders = {};
    res.headers.forEach((v, k) => {
      if (!STRIP_RES.has(k.toLowerCase())) outHeaders[k] = v;
    });
    return { ok: true, status: res.status, url,
      grant_id: verdict.grant_id, headers: outHeaders,
      body_base64: buf.toString('base64'), bytes: buf.length };
  }
  return { ok: false, status: 502, error: 'redirect-loop',
    reason: 'over 5 hops', url };
}

// ---- web interface + api handler ----
const bearerOk = (req, token) => !!token &&
  req.headers.get('authorization') === `Bearer ${token}`;

function renderPage(store, { session, page = 1, flash = '' }) {
  const now = Date.now();
  const canWrite = requireScope(session, 'egress:grants:write');
  const csrfField = `<input type="hidden" name="csrf"
    value="${esc(session.csrf)}">`;
  const pending = store.pending.filter((p) => p.state === 'pending');
  const denied = store.pending.filter((p) => p.state === 'denied');
  const active = activeGrants(store);
  const paginate = (rows) => rows.slice((page - 1) * PAGE_SIZE,
    page * PAGE_SIZE);
  // no expiry control anywhere: always allowed means always.
  // no nested forms: rows live inside the batch form, per-row
  // buttons dispatch via name="single" value="<verb>:<id>" and
  // per-row fields are named pattern:<id>. nested
  // forms are invalid html — browsers submit the outer form,
  // which is how "unknown batch action null" happened.
  const pendingRows = paginate(pending).map((p) => {
    // old pending rows predate port capture: derive from url.
    let captured = p.port ?? null;
    if (captured === null) { try { captured = capturedPort(p.url); }
      catch { captured = null; } }
    const portsValue = p.suggested_ports
      ?? (captured ? String(captured) : '');
    return `
    <li>${canWrite ? `<label><input type="checkbox" name="ids"
      value="${p.id}">` : ''}<strong>${esc(p.host)}</strong>${canWrite
      ? '</label>' : ''} ${esc(p.method)}${captured
      ? ` port ${captured}` : ''}
    ×${p.count}<br><small>${esc(p.url)}</small><br>
    <small>actor ${esc(p.context.actor || '—')} · task
    ${esc(p.context.task || '—')} · reason
    ${esc(p.context.reason || '—')}<br>first ${esc(p.first_seen)}
    · last ${esc(p.last_seen)}</small>${canWrite ? `<br>
    <label>pattern <input name="pattern:${p.id}"
      value="${esc(p.suggested_pattern || p.host)}"
      placeholder="*.example.com"></label>
    <label>ports <input name="ports:${p.id}"
      value="${esc(portsValue)}"
      placeholder="22,443,8000-9000 · blank = all ports"></label>
    <button name="single" value="approve:${p.id}" type="submit">
      approve</button>
    <button name="single" value="deny:${p.id}" type="submit">
      deny</button>` : ''}</li>`;
  }).join('');
  const grantRows = (rows) => paginate(rows).map((g) => `
    <li>${canWrite ? `<label><input type="checkbox" name="ids"
      value="${g.id}">` : ''}<strong>${esc(g.pattern)}</strong>${canWrite
      ? '</label>' : ''}<br>
    <small>ports ${esc(portsLabel(grantPorts(g)))} · forever ·
    created ${esc(g.created_at)}
    by ${esc(g.created_by)}${g.note ? ` · ${esc(g.note)}` : ''}</small>
    ${canWrite ? `<button name="single" value="revoke:${g.id}"
      type="submit">revoke</button>` : ''}</li>`).join('');
  const auditRows = store.audit.slice(-30).reverse().map((a) =>
    `<li><small>${esc(a.at)} ${esc(a.kind)}
     ${esc(a.pattern || a.host || '')}
     ${a.actor ? `· ${esc(a.actor)}` : ''}</small></li>`).join('');
  const batchForm = (inner, buttons) => canWrite
    ? `<form method="post" action="batch">${csrfField}
        <ul>${inner}</ul>${buttons}</form>`
    : `<ul>${inner}</ul>`;
  const body = `
    <p><small>signed in as ${esc(session.username
      || session.principal_id)}${canWrite ? '' : ' · read-only'}</small></p>
    ${flash ? `<p role="status">${esc(flash)}</p>` : ''}
    <details open><summary>pending queue (${pending.length})</summary>
      ${batchForm(pendingRows || '<li>empty</li>', `
        <button name="action" value="approve" type="submit">
          approve selected</button>
        <button name="action" value="deny" type="submit">
          deny selected</button>`)}
      ${denied.length ? `<p><small>denied: ${denied.map((p) =>
        esc(p.host)).join(', ')}</small></p>` : ''}
    </details>
    ${canWrite ? `<details><summary>whitelist</summary>
      <form method="post" action="whitelist">${csrfField}
        <label>pattern <input name="pattern"
          placeholder="*.example.com"></label>
        <label>ports <input name="ports"
          placeholder="22,443,8000-9000 · blank = all ports"></label>
        <label>note <input name="note"></label>
        <button type="submit">add grant</button>
      </form>
    </details>` : ''}
    <details><summary>grants (${active.length}, all forever)</summary>
      ${batchForm(grantRows(active) || '<li>none</li>', `
        <button name="action" value="revoke" type="submit">
          revoke selected</button>`)}
    </details>
    <details><summary>audit (${store.audit.length})</summary>
      <ul>${auditRows}</ul></details>
    <p><a href="?page=${page + 1}">next page</a> · page ${page}</p>
    <form method="post" action="logout">${csrfField}
      <button type="submit">log out</button></form>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>egress</title>
<meta property="og:title" content="egress">
<meta property="og:description" content="deny-default egress queue and whitelist">
<style>body{font-family:system-ui;margin:1rem;max-width:44rem;
line-height:1.45}button,input,select{font:inherit;padding:.5rem;
margin:.25rem 0}button{width:100%}li{margin:.75rem 0}
details{border-top:1px solid #888;padding:.5rem 0}</style>
</head><body><h1>egress</h1>${body}</body></html>`;
}

export function createEgressHandler(vars = {}, opts = {}) {
  const storePath = () => vars.CASU_EGRESS_STORE ||
    path.join(os.homedir(), '.cache/casu/egress.json');
  const oidc = () => oidcConfig(vars, {
    clientId: 'egress', secretVar: 'AUTH_CLIENT_EGRESS_SECRET',
    redirectUri: 'https://api.casuconsulto.click/casu/egress/auth/callback',
    scopes: ['egress:grants:read', 'egress:grants:write'],
    cookie: '__Host-egress_session',
    sessionFile: vars.CASU_OIDC_SESSION_STORE ||
      path.join(path.dirname(storePath()), 'oidc-sessions-egress.json'),
    oldCookies: ['egress_session'],
    fetchImpl: opts.authFetchImpl || opts.fetchImpl,
  });
  const json = (status, obj) => new Response(
    JSON.stringify(obj, null, 1) + '\n',
    { status, headers: { 'content-type': 'application/json',
      'cache-control': 'no-store' } });
  const html = (status, text, extra = {}) => new Response(text,
    { status, headers: { 'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store', ...extra } });

  return async function handleEgress(req, rel, url, ctx = {}) {
    const store = loadStore(storePath());
    const save = () => saveStore(storePath(), store);
    const c = oidc();
    if (rel === '/egress/health')
      return json(200, { ok: true, service: 'egress-proxy',
        expiry: 'never', tunnel: true, port_agnostic: true,
        grant_ports: true,
        grants_active: activeGrants(store).length,
        pending: store.pending.filter((p) => p.state === 'pending').length,
        auth_configured: !!c.secret,
        client_configured: !!vars.CASU_EGRESS_TOKEN });
    if (rel === '/egress/tunnel') {
      // websocket tunnel where the host passes a bun server;
      // http session tunnel below is the seam-proof transport.
      const tunnel = opts.tunnel || createEgressTunnel(vars, opts);
      return tunnel.upgrade(req, ctx.server);
    }
    if (rel.startsWith('/egress/tunnel/')) {
      if (!bearerOk(req, vars.CASU_EGRESS_TOKEN))
        return json(401, { ok: false,
          error: 'egress client bearer required' });
      if (!handleEgress.sessions)
        handleEgress.sessions = opts.sessions
          || createEgressSessions(vars, opts);
      const sessions = handleEgress.sessions;
      const id = url.searchParams.get('id');
      if (rel === '/egress/tunnel/open' && req.method === 'POST') {
        let body = {};
        try { body = await req.json(); }
        catch { return json(400, { ok: false,
          error: 'json body required' }); }
        const out = await sessions.open(body);
        return json(out.ok ? 200 : out.status, out);
      }
      if (rel === '/egress/tunnel/up' && req.method === 'POST') {
        const buf = Buffer.from(await req.arrayBuffer());
        return sessions.up(id, buf)
          ? json(200, { ok: true, bytes: buf.length })
          : json(404, { ok: false, error: 'unknown tunnel session' });
      }
      if (rel === '/egress/tunnel/down' && req.method === 'GET') {
        const out = await sessions.down(id);
        if (!out) return json(404, { ok: false,
          error: 'unknown tunnel session' });
        return new Response(out.buf, { status: 200, headers: {
          'content-type': 'application/octet-stream',
          'cache-control': 'no-store',
          'x-tunnel-closed': out.closed ? '1' : '0' } });
      }
      if (rel === '/egress/tunnel/close' && req.method === 'POST')
        return json(200, { ok: true, closed: sessions.close(id) });
      return json(404, { ok: false, error: 'unknown tunnel route' });
    }
    if (rel === '/egress/auth/callback' && req.method === 'GET')
      return handleCallback(req, c);
    // client api: bearer token, closed when unconfigured
    if (['/egress/fetch', '/egress/check', '/egress/request',
        '/egress/status.json', '/egress/pending.json'].includes(rel)) {
      if (!bearerOk(req, vars.CASU_EGRESS_TOKEN))
        return json(401, { ok: false, error: 'egress client bearer required' });
      if (rel === '/egress/status.json')
        return json(200, { ok: true,
          grants_active: activeGrants(store).length,
          grants_total: store.grants.length,
          pending: store.pending.filter((p) => p.state === 'pending') });
      if (rel === '/egress/pending.json')
        return json(200, { ok: true, pending: store.pending });
      let body = {};
      try { body = await req.json(); }
      catch { return json(400, { ok: false, error: 'json body required' }); }
      if (!body.url) return json(400, { ok: false, error: 'url required' });
      if (rel === '/egress/check')
        return json(200, { ok: true, ...checkUrl(store, body.url) });
      if (rel === '/egress/request') {
        const hard = hardDenyReason(body.url);
        if (hard) return json(403, { ok: false, error: 'hard-denied',
          reason: hard });
        const entry = enqueuePending(store, body);
        save();
        return json(200, { ok: true, pending_id: entry.id,
          host: entry.host, count: entry.count });
      }
      const out = await proxyFetch(store, body,
        { fetchImpl: opts.fetchImpl });
      save();
      return json(out.ok ? 200 : out.status, out);
    }
    // web interface: oz tap surface, unified-auth session only.
    // fail closed unconfigured; unauthed browser GET goes to the IdP.
    if (!c.secret)
      return html(503, '<h1>egress</h1><p>auth unconfigured, closed.</p>');
    const session = await liveSession(req, c);
    if (!session) {
      if (req.method === 'GET' || req.method === 'HEAD')
        return beginLogin(c, { returnTo: '/casu/egress/' });
      return json(401, { ok: false, error: 'login required' });
    }
    if (!requireScope(session, 'egress:grants:read'))
      return html(403, '<h1>egress</h1><p>missing scope '
        + 'egress:grants:read.</p>');
    if (rel === '/egress/' || rel === '/egress') {
      const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
      return html(200, renderPage(store, { session, page }));
    }
    if (req.method !== 'POST')
      return json(405, { ok: false, error: 'post only' });
    const form = await req.formData();
    if (!csrfOk(req, session, form.get('csrf')))
      return json(403, { ok: false, error: 'csrf check failed' });
    if (rel === '/egress/logout')
      return endSession(req, c, '/casu/egress/');
    // grant writes are approval acts. step-up seam: the IdP does not
    // expose a step-up claim to clients yet (id_token auth_time is
    // recorded on the session), so write = scope + csrf + audit
    // until a fresh-ceremony claim exists to check.
    if (!requireScope(session, 'egress:grants:write'))
      return json(403, { ok: false,
        error: 'missing scope egress:grants:write' });
    const actor = session.principal_id;
    const ids = form.getAll('ids').map(String);
    try {
      let flash = '';
      const actions = {
        '/egress/approve': () => {
          const { grant } = approvePending(store, form.get('id'),
            { pattern: form.get('pattern'),
              ports: form.get('ports') ?? undefined, actor });
          flash = `granted ${grant.pattern} `
            + `ports ${portsLabel(grant.ports)} ${expiryLabel(grant)}`;
        },
        '/egress/deny': () => {
          denyPending(store, form.get('id'), { actor }); flash = 'denied';
        },
        '/egress/whitelist': () => {
          const grant = addGrant(store, { pattern: form.get('pattern'),
            ports: form.get('ports'), note: form.get('note'), actor });
          flash = `granted ${grant.pattern} `
            + `ports ${portsLabel(grant.ports)} ${expiryLabel(grant)}`;
        },
        '/egress/revoke': () => {
          const g = revokeGrant(store, form.get('id'), { actor });
          flash = `revoked ${g.pattern}`;
        },
        '/egress/batch': () => {
          // per-row button: single="<verb>:<id>", fields pattern:<id>
          const single = form.get('single');
          if (single) {
            const [verb, id] = String(single).split(':');
            if (verb === 'approve') {
              const { grant } = approvePending(store, id, {
                pattern: form.get(`pattern:${id}`),
                ports: form.get(`ports:${id}`) ?? undefined, actor });
              flash = `granted ${grant.pattern} `
                + `ports ${portsLabel(grant.ports)} ${expiryLabel(grant)}`;
            } else if (verb === 'deny') {
              denyPending(store, id, { actor }); flash = 'denied';
            } else if (verb === 'revoke') {
              flash = `revoked ${revokeGrant(store, id, { actor }).pattern}`;
            } else throw new Error(`unknown batch action ${verb}`);
            return;
          }
          const action = form.get('action');
          if (!['approve', 'deny', 'revoke'].includes(action))
            throw new Error(`unknown batch action ${action}`);
          if (!ids.length) throw new Error('nothing selected');
          for (const id of ids) {
            if (action === 'approve')
              approvePending(store, id, {
                pattern: form.get(`pattern:${id}`) || undefined,
                ports: form.get(`ports:${id}`) ?? undefined, actor });
            else if (action === 'deny') denyPending(store, id, { actor });
            else revokeGrant(store, id, { actor });
          }
          flash = `${action} ×${ids.length} done`;
        },
      };
      const fn = actions[rel];
      if (!fn) return json(404, { ok: false, error: 'unknown egress route' });
      fn();
      save();
      return html(200, renderPage(store, { session, flash }));
    } catch (e) {
      return html(400, renderPage(store,
        { session, flash: `error: ${e.message}` }));
    }
  };
}

// ---- client config: env wins, else durable home config ----
// progress/rag pattern: a route that only exists in one shell
// env is not configured, it is remembered. resolution order:
// CASU_EGRESS_URL+TOKEN env, then ~/.config/casu/egress.json
// {url, token}, then the token file ~/.config/casu/
// CASU_EGRESS_TOKEN with the canonical surface as default url.
// null = unconfigured, named by callers, never silent.
export const EGRESS_DEFAULT_URL =
  "https://api.casuconsulto.click/casu/egress";
export function egressClientConfig(env = process.env) {
  if (env.CASU_EGRESS_URL && env.CASU_EGRESS_TOKEN)
    return { url: env.CASU_EGRESS_URL.replace(/\/$/, ""),
      token: env.CASU_EGRESS_TOKEN, source: "env" };
  const jsonFile = env.CASU_EGRESS_CONFIG_FILE ||
    path.join(os.homedir(), ".config", "casu", "egress.json");
  try {
    const c = JSON.parse(fs.readFileSync(jsonFile, "utf8"));
    if (c.url && c.token)
      return { url: String(c.url).replace(/\/$/, ""),
        token: String(c.token), source: jsonFile };
  } catch { /* fall through to token file */ }
  const tokenFile = env.CASU_EGRESS_TOKEN_FILE ||
    path.join(os.homedir(), ".config", "casu",
      "CASU_EGRESS_TOKEN");
  try {
    const token = fs.readFileSync(tokenFile, "utf8").trim();
    if (token)
      return { url: (env.CASU_EGRESS_URL || EGRESS_DEFAULT_URL)
        .replace(/\/$/, ""), token, source: tokenFile };
  } catch { /* unconfigured */ }
  return null;
}

// ---- client route: tailnet checks through the proxy ----
// one fetch through the central egress surface. denial carries
// pending_id + queue_url so the caller points oz at the tap;
// there is no direct fallback for tailnet hosts, because direct
// is exactly the approval-card path this route replaces.
export async function egressProxyFetch(url, opts = {}) {
  const env = opts.env || process.env;
  const cfg = egressClientConfig(env);
  if (!cfg)
    throw new Error('egress route unconfigured: '
      + 'CASU_EGRESS_URL + CASU_EGRESS_TOKEN, '
      + '~/.config/casu/egress.json, or '
      + '~/.config/casu/CASU_EGRESS_TOKEN required');
  const fetchImpl = opts.fetchImpl || fetch;
  const res = await fetchImpl(`${cfg.url}/fetch`, {
    method: 'POST',
    headers: { authorization: `Bearer ${cfg.token}`,
      'content-type': 'application/json' },
    body: JSON.stringify({ url, method: opts.method || 'GET',
      headers: opts.headers || {},
      context: opts.context || { actor: 'casu', task: 'tailnet-check',
        reason: 'tailnet check via egress whitelist route' } }),
    signal: opts.timeoutMs
      ? AbortSignal.timeout(opts.timeoutMs) : undefined });
  const out = await res.json().catch(() => ({}));
  return { ...out, http_status: res.status };
}

// fetchImpl seam for existing probe code: tailnet urls go
// through the proxy, everything else (loopback, public) direct.
// unconfigured egress = direct, named by caller, never silent
// in results that matter (delegate list reports the route).
export function egressRoutedFetch(opts = {}) {
  const env = opts.env || process.env;
  const direct = opts.direct || fetch;
  const configured = !!egressClientConfig(env);
  const impl = async (url, init = {}) => {
    if (!configured || !isTailnetUrl(String(url)))
      return direct(url, init);
    const out = await egressProxyFetch(String(url), {
      env, fetchImpl: direct, method: init.method || 'GET',
      headers: init.headers || {}, context: opts.context,
      timeoutMs: opts.timeoutMs });
    if (!out.ok)
      throw new Error(`egress ${out.error || 'denied'} for ${url}`
        + (out.pending_id
          ? ` (pending ${out.pending_id}, oz tap at `
            + 'https://api.casuconsulto.click/casu/egress/)' : '')
        + (out.reason ? `: ${out.reason}` : ''));
    return new Response(
      Buffer.from(out.body_base64 || '', 'base64'),
      { status: out.status, headers: out.headers || {} });
  };
  impl.egressConfigured = configured;
  return impl;
}

// ---- port-agnostic tunnel (oz 2026-12-31) ----
// egress should facilitate any egress, not just http fetch: a
// tcp tunnel over websocket at /casu/egress/tunnel. transport is
// port-agnostic; grants decide by host pattern + port list
// (checkDestination); one muse
// approval for the egress surface itself, never per destination
// host again. protocol: bearer on upgrade, first message json
// {host, port, context}, server replies json {ok,...} (denial
// queues pending for oz's tap), then binary frames are the tcp
// stream both ways.
export function createEgressTunnel(vars = {}, opts = {}) {
  const storePath = () => vars.CASU_EGRESS_STORE ||
    path.join(os.homedir(), '.cache/casu/egress.json');
  const dial = opts.dial || ((host, port) => net.connect(port, host));
  return {
    upgrade(req, server) {
      if (!bearerOk(req, vars.CASU_EGRESS_TOKEN))
        return new Response(JSON.stringify(
          { ok: false, error: 'egress client bearer required' }),
          { status: 401, headers: { 'content-type': 'application/json' } });
      if (!server?.upgrade)
        return new Response(JSON.stringify({ ok: false,
          error: 'tunnel-unavailable',
          reason: 'host did not pass a websocket-capable server' }),
          { status: 501, headers: { 'content-type': 'application/json' } });
      const ok = server.upgrade(req, { data: { sock: null, ready: false,
        queue: [] } });
      return ok ? undefined : new Response('upgrade failed',
        { status: 400 });
    },
    websocket: {
      open() {},
      message(ws, msg) {
        const d = ws.data;
        if (!d.ready) {
          let dest;
          try { dest = JSON.parse(String(msg)); }
          catch { ws.send(JSON.stringify({ ok: false,
            error: 'destination json required' })); ws.close(); return; }
          const store = loadStore(storePath());
          const verdict = checkDestination(store,
            dest.host, Number(dest.port));
          if (!verdict.allowed) {
            if (verdict.hard_denied) {
              ws.send(JSON.stringify({ ok: false, error: 'hard-denied',
                reason: verdict.reason }));
            } else {
              const entry = enqueuePending(store, {
                url: `tcp://${verdict.host.includes(':')
                  ? `[${verdict.host}]` : verdict.host}:${verdict.port}`,
                method: 'CONNECT',
                context: dest.context || { actor: 'egress-tunnel' } });
              saveStore(storePath(), store);
              ws.send(JSON.stringify({ ok: false,
                error: 'egress-denied', pending_id: entry.id,
                host: verdict.host,
                queue_url: '/casu/egress/' }));
            }
            ws.close();
            return;
          }
          const sock = dial(verdict.host, verdict.port);
          d.sock = sock;
          sock.on('connect', () => {
            d.ready = true;
            ws.send(JSON.stringify({ ok: true, host: verdict.host,
              port: verdict.port, grant_id: verdict.grant_id }));
            for (const chunk of d.queue) sock.write(chunk);
            d.queue = [];
          });
          sock.on('data', (chunk) => { try { ws.send(chunk); }
            catch { sock.destroy(); } });
          sock.on('error', (e) => {
            try { ws.send(JSON.stringify({ ok: false,
              error: 'upstream-failed', reason: e.message })); }
            catch {}
            try { ws.close(); } catch {}
          });
          sock.on('close', () => { try { ws.close(); } catch {} });
          return;
        }
        const buf = Buffer.isBuffer(msg) ? msg
          : Buffer.from(msg instanceof ArrayBuffer
            ? new Uint8Array(msg) : String(msg));
        if (d.sock?.writable) d.sock.write(buf);
        else d.queue.push(buf);
      },
      close(ws) { ws.data?.sock?.destroy(); },
    },
  };
}

// http session tunnel: same destination whitelist, transport that
// survives the host-router tenant seam (no websocket upgrade
// there). POST /egress/tunnel/open {host,port,context} ->
// {ok,id}; POST /egress/tunnel/up?id= raw bytes;
// GET /egress/tunnel/down?id= long-poll raw bytes
// (x-tunnel-closed: 1 at eof); POST /egress/tunnel/close?id=.
export function createEgressSessions(vars = {}, opts = {}) {
  const storePath = () => vars.CASU_EGRESS_STORE ||
    path.join(os.homedir(), '.cache/casu/egress.json');
  const dial = opts.dial || ((host, port) => net.connect(port, host));
  const sessions = new Map();
  const reap = () => {
    const cutoff = Date.now() - 120000;
    for (const [id, s] of sessions)
      if (s.touched < cutoff) { s.sock.destroy(); sessions.delete(id); }
  };
  return {
    sessions,
    async open(dest) {
      reap();
      const store = loadStore(storePath());
      const verdict = checkDestination(store, dest.host,
        Number(dest.port));
      if (!verdict.allowed) {
        if (verdict.hard_denied)
          return { ok: false, status: 403, error: 'hard-denied',
            reason: verdict.reason };
        const entry = enqueuePending(store, {
          url: `tcp://${verdict.host.includes(':')
            ? `[${verdict.host}]` : verdict.host}:${verdict.port}`,
          method: 'CONNECT',
          context: dest.context || { actor: 'egress-tunnel' } });
        saveStore(storePath(), store);
        return { ok: false, status: 403, error: 'egress-denied',
          pending_id: entry.id, host: verdict.host,
          queue_url: '/casu/egress/' };
      }
      if (sessions.size >= 64)
        return { ok: false, status: 503, error: 'tunnel-cap' };
      const sock = dial(verdict.host, verdict.port);
      const session = { sock, chunks: [], waiters: [], closed: false,
        touched: Date.now() };
      sock.on('data', (chunk) => {
        session.touched = Date.now();
        const waiter = session.waiters.shift();
        if (waiter) waiter(chunk);
        else session.chunks.push(chunk);
      });
      const markClosed = () => {
        session.closed = true;
        for (const waiter of session.waiters.splice(0)) waiter(null);
      };
      sock.on('close', markClosed);
      sock.on('error', markClosed);
      const connected = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), 10000);
        sock.once('connect', () => { clearTimeout(timer); resolve(true); });
        sock.once('error', () => { clearTimeout(timer); resolve(false); });
      });
      if (!connected) {
        sock.destroy();
        return { ok: false, status: 502, error: 'upstream-failed',
          host: verdict.host, port: verdict.port };
      }
      const id = randomBytes(12).toString('hex');
      sessions.set(id, session);
      return { ok: true, id, host: verdict.host, port: verdict.port,
        grant_id: verdict.grant_id };
    },
    up(id, buf) {
      const s = sessions.get(id);
      if (!s) return false;
      s.touched = Date.now();
      if (buf.length) s.sock.write(buf);
      return true;
    },
    async down(id, waitMs = 25000) {
      const s = sessions.get(id);
      if (!s) return null;
      s.touched = Date.now();
      if (s.chunks.length)
        return { buf: Buffer.concat(s.chunks.splice(0)),
          closed: s.closed };
      if (s.closed) { sessions.delete(id);
        return { buf: Buffer.alloc(0), closed: true }; }
      const chunk = await new Promise((resolve) => {
        const waiter = (c) => { clearTimeout(timer); resolve(c); };
        const timer = setTimeout(() => {
          s.waiters = s.waiters.filter((w) => w !== waiter);
          resolve(undefined);
        }, waitMs);
        s.waiters.push(waiter);
      });
      if (chunk === undefined)
        return { buf: Buffer.alloc(0), closed: false };
      if (chunk === null) {
        sessions.delete(id);
        return { buf: Buffer.concat(s.chunks.splice(0)), closed: true };
      }
      return { buf: Buffer.concat([chunk, ...s.chunks.splice(0)]),
        closed: s.closed };
    },
    close(id) {
      const s = sessions.get(id);
      if (s) { s.sock.destroy(); sessions.delete(id); }
      return !!s;
    },
  };
}

// local bridge: socks5 + http CONNECT on loopback, forwarded over
// the tunnel websocket. tools point ALL_PROXY at the bridge; the
// only outbound surface they ever touch is the egress host.
export function startEgressBridge(opts = {}) {
  const env = opts.env || process.env;
  const cfg = egressClientConfig(env);
  if (!cfg)
    throw new Error('bridge needs egress client config '
      + '(env, ~/.config/casu/egress.json, or token file)');
  const base = cfg.url;
  const auth = { authorization: `Bearer ${cfg.token}` };
  const openTunnel = (host, port, onReady, onData, onClose) => {
    let id = null, closed = false;
    const writeQueue = [];
    let writing = false;
    const flushWrites = async () => {
      if (writing || !id) return;
      writing = true;
      while (writeQueue.length && !closed) {
        const chunk = Buffer.concat(writeQueue.splice(0));
        try {
          const res = await fetch(`${base}/tunnel/up?id=${id}`, {
            method: 'POST', headers: auth, body: chunk });
          if (!res.ok) throw new Error(`tunnel up ${res.status}`);
        } catch (e) { closed = true; onClose(e); break; }
      }
      writing = false;
    };
    (async () => {
      try {
        const res = await fetch(`${base}/tunnel/open`, {
          method: 'POST',
          headers: { ...auth, 'content-type': 'application/json' },
          body: JSON.stringify({ host, port,
            context: opts.context || { actor: 'egress-bridge',
              task: 'tunnel',
              reason: 'port-agnostic egress via bridge' } }) });
        const out = await res.json().catch(() => ({}));
        if (!out.ok) throw new Error(
          `egress ${out.error || 'denied'} for ${host}:${port}`
          + (out.pending_id ? ` (pending ${out.pending_id}, oz tap at `
            + 'https://api.casuconsulto.click/casu/egress/)' : ''));
        id = out.id;
        onReady();
        flushWrites();
        while (!closed) {
          const down = await fetch(`${base}/tunnel/down?id=${id}`,
            { headers: auth });
          if (!down.ok) throw new Error(`tunnel down ${down.status}`);
          const buf = Buffer.from(await down.arrayBuffer());
          if (buf.length) onData(buf);
          if (down.headers.get('x-tunnel-closed') === '1') break;
        }
        if (!closed) { closed = true; onClose(); }
      } catch (e) {
        if (!closed) { closed = true; onClose(e); }
      }
    })();
    return { write: (chunk) => { writeQueue.push(chunk); flushWrites(); },
      close: () => { closed = true;
        if (id) fetch(`${base}/tunnel/close?id=${id}`,
          { method: 'POST', headers: auth }).catch(() => {}); } };
  };
  const server = net.createServer((client) => {
    let buf = Buffer.alloc(0);
    let tunnel = null;
    const fail = () => { tunnel?.close(); client.destroy(); };
    client.on('error', fail);
    client.on('close', () => tunnel?.close());
    const begin = (host, port, replyOk, rest) => {
      tunnel = openTunnel(host, port,
        () => { client.write(replyOk);
          if (rest?.length) tunnel.write(rest); },
        (chunk) => client.write(chunk),
        () => client.destroy());
    };
    client.on('data', (chunk) => {
      if (tunnel) { tunnel.write(chunk); return; }
      buf = Buffer.concat([buf, chunk]);
      if (buf[0] === 0x05) { // socks5
        if (buf.length < 2) return;
        const nMethods = buf[1];
        if (buf.length < 2 + nMethods) return;
        if (!client._socksGreeted) {
          client._socksGreeted = true;
          client.write(Buffer.from([0x05, 0x00]));
          buf = buf.subarray(2 + nMethods);
          if (!buf.length) return;
        }
        if (buf.length < 4) return;
        if (buf[1] !== 0x01) return fail(); // CONNECT only
        const atyp = buf[3];
        let host, off;
        if (atyp === 0x01) {
          if (buf.length < 10) return;
          host = [...buf.subarray(4, 8)].join('.'); off = 8;
        } else if (atyp === 0x03) {
          if (buf.length < 5) return;
          const len = buf[4];
          if (buf.length < 5 + len + 2) return;
          host = buf.subarray(5, 5 + len).toString(); off = 5 + len;
        } else if (atyp === 0x04) {
          if (buf.length < 22) return;
          host = [...Array(8)].map((_, i) =>
            buf.readUInt16BE(4 + i * 2).toString(16)).join(':');
          off = 20;
        } else return fail();
        const port = buf.readUInt16BE(off);
        const rest = buf.subarray(off + 2);
        begin(host, port,
          Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]),
          rest);
      } else { // http CONNECT
        const head = buf.toString('latin1');
        const end = head.indexOf('\r\n\r\n');
        if (end < 0) { if (buf.length > 16384) fail(); return; }
        const m = head.match(/^CONNECT\s+(\[[^\]]+\]|[^:\s]+):(\d+)/i);
        if (!m) return fail();
        begin(m[1].replace(/^\[|\]$/g, ''), Number(m[2]),
          'HTTP/1.1 200 Connection Established\r\n\r\n',
          buf.subarray(end + 4));
      }
    });
  });
  const port = opts.port ?? 47836;
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({
      server, port: server.address().port,
      url: `socks5://127.0.0.1:${server.address().port}`,
      close: () => server.close() }));
  });
}

// ---- cli verb: read + request only, never grants ----
export async function egressRun({ arg, args }, env = process.env) {
  const sub = arg || 'status';
  if (sub === 'bridge') {
    const i = args.indexOf('--port');
    const bridge = await startEgressBridge({ env,
      port: i >= 0 ? Number(args[i + 1]) : undefined });
    console.error(`egress bridge ${bridge.url} `
      + '(socks5 + http CONNECT, loopback)');
    await new Promise(() => {}); // serve until killed
  }
  const flag = (n) => { const i = args.indexOf(n);
    return i >= 0 ? args[i + 1] : null; };
  const cfg = egressClientConfig(env);
  const remote = !!cfg;
  const call = async (route, body) => {
    const res = await fetch(`${cfg.url}${route}`, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${cfg.token}`,
        'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined });
    const out = await res.json().catch(() => ({}));
    if (!res.ok && !out.error) throw new Error(`egress ${route} ${res.status}`);
    return out;
  };
  if (sub === 'status') {
    if (remote) return call('/status.json');
    const store = loadStore(env.CASU_EGRESS_STORE ||
      path.join(os.homedir(), '.cache/casu/egress.json'));
    return { ok: true, source: 'local-store',
      grants_active: activeGrants(store).length,
      grants_total: store.grants.length,
      pending: store.pending.filter((p) => p.state === 'pending') };
  }
  if (sub === 'pending') {
    if (remote) return call('/pending.json');
    const store = loadStore(env.CASU_EGRESS_STORE ||
      path.join(os.homedir(), '.cache/casu/egress.json'));
    return { ok: true, pending: store.pending };
  }
  const url = args[2] || args[1];
  if (!url) throw new Error('usage: casu egress status|pending|'
    + 'check <url>|request <url>|tailnet-check <url>|bridge [--port N]');
  if (sub === 'tailnet-check') {
    if (!isTailnetUrl(url))
      throw new Error(`not a tailnet url: ${url} `
        + '(100.64/10, *.ts.net, fd7a:115c:a1e0::/48)');
    const out = await egressProxyFetch(url, { env,
      context: { actor: flag('--actor') || 'casu-cli',
        task: flag('--task') || 'tailnet-check',
        reason: flag('--reason')
          || 'tailnet check via egress whitelist route' } });
    const { body_base64, headers, ...rest } = out;
    let body = null;
    if (out.ok && body_base64) {
      const text = Buffer.from(body_base64, 'base64').toString();
      try { body = JSON.parse(text); }
      catch { body = text.slice(0, 500); }
    }
    return { ...rest, route: 'egress-proxy', body };
  }
  if (sub === 'check') {
    if (remote) return call('/check', { url });
    const store = loadStore(env.CASU_EGRESS_STORE ||
      path.join(os.homedir(), '.cache/casu/egress.json'));
    return { ok: true, ...checkUrl(store, url) };
  }
  if (sub === 'request') {
    const context = { actor: flag('--actor') || 'casu-cli',
      task: flag('--task') || '', reason: flag('--reason') || '' };
    if (!remote) throw new Error(
      'request needs egress client config (central queue)');
    if (args.includes('--fetch')) {
      const out = await call('/fetch', { url, context });
      if (out.ok && flag('--out'))
        fs.writeFileSync(flag('--out'),
          Buffer.from(out.body_base64, 'base64'));
      const { body_base64, ...rest } = out;
      return { ...rest, body_bytes: out.bytes || 0,
        written: out.ok && flag('--out') ? flag('--out') : null };
    }
    return call('/request', { url, context });
  }
  throw new Error('usage: casu egress status|pending|'
    + 'check <url>|request <url>|tailnet-check <url>|bridge [--port N]');
}
