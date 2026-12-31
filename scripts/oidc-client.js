#!/usr/bin/env bun
// shared unified-auth oidc-lite client — javascript port of
// scripts/oidc_client.py (oz call 2026-12-31 python -> js; python
// kept beside as rollback). authorization code + PKCE (S256) to
// auth.casuconsulto.click; opaque server-side session 24h, silent
// re-authorize via introspection cache. fail closed: unconfigured
// secret / IdP unreachable = no new login; existing sessions stand
// on network failure, die on definitive active:false.
// transport injectable: async fn(url, data|null, headers) ->
// [status, dict]. data=dict sends form-encoded POST, null sends GET.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ISSUER = 'https://auth.casuconsulto.click';
const SESSION_S = 24 * 3600;
const PENDING_S = 600;
const INTROSPECT_CACHE_S = 300;

function b64u(buf) {
  return Buffer.from(buf).toString('base64url');
}
function unb64u(s) {
  if (typeof s !== 'string' || s.length > 65536
      || !/^[A-Za-z0-9_-]+={0,2}$/.test(s || '')) {
    throw new Error('bad base64url');
  }
  return Buffer.from(s, 'base64url');
}
function scopeAllowed(granted, wanted) {
  const w = wanted.split(':');
  for (const g of granted || []) {
    if (g === '*:*') return true;
    const gp = g.split(':');
    if (gp.length === w.length
        && gp.every((seg, i) => seg === '*' || seg === w[i])) return true;
  }
  return false;
}
function parseCookies(headers) {
  const raw = headers && typeof headers.get === 'function'
    ? headers.get('cookie') : (headers || {}).cookie;
  const out = {};
  for (const part of (raw || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq >= 0) out[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  return out;
}
function headerGet(headers, name) {
  if (!headers) return undefined;
  if (typeof headers.get === 'function') return headers.get(name);
  return headers[name.toLowerCase()];
}

async function httpJson(url, data, headers, timeoutMs) {
  const hdrs = Object.assign({ 'user-agent': 'casu-oidc-client' }, headers || {});
  let body;
  if (data !== null && data !== undefined) {
    body = new URLSearchParams(data).toString();
    hdrs['content-type'] = 'application/x-www-form-urlencoded';
  }
  const resp = await fetch(url, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: hdrs,
    body,
    signal: AbortSignal.timeout(timeoutMs || 10000),
  });
  let parsed = {};
  try { parsed = JSON.parse(await resp.text() || '{}'); } catch (e) { parsed = {}; }
  return [resp.status, parsed];
}

class OidcClient {
  constructor(opts) {
    this.clientId = opts.client_id;
    this.secret = opts.secret || null;
    this.redirectUri = opts.redirect_uri;
    this.scopes = (opts.scopes || []).slice();
    this.cookie = opts.cookie;
    this.sessionFile = opts.session_file;
    this.issuer = (opts.issuer || ISSUER).replace(/\/$/, '');
    this.oldCookies = (opts.old_cookies || []).slice();
    this.transport = opts.transport || httpJson;
    this._jwks = null; // [fetchedAtSeconds, keys]
  }
  get configured() { return Boolean(this.secret); }
  summary() {
    return { configured: this.configured, client_id: this.clientId,
      issuer: this.issuer, scopes: this.scopes,
      session: `${this.cookie} opaque server-side ${SESSION_S / 3600}h` };
  }
  _load() {
    try {
      const data = JSON.parse(fs.readFileSync(this.sessionFile, 'utf-8'));
      return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    } catch (e) { return {}; }
  }
  _save(sessions) {
    fs.mkdirSync(path.dirname(this.sessionFile), { recursive: true });
    const tmp = this.sessionFile + `.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(sessions));
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, this.sessionFile);
  }
  _prune(sessions) {
    const now = Date.now() / 1000;
    const out = {};
    for (const [k, v] of Object.entries(sessions)) {
      if (v && typeof v === 'object' && (v.expires_at || 0) > now) out[k] = v;
    }
    return out;
  }
  mintSession(opts) {
    const token = b64u(crypto.randomBytes(32));
    const now = Math.floor(Date.now() / 1000);
    const session = {
      principal_id: opts.principal_id,
      username: opts.username !== undefined ? opts.username : null,
      display: opts.display !== undefined ? opts.display : null,
      scopes: (opts.scopes || []).slice(),
      roles: (opts.roles || []).slice(),
      access_token: opts.access_token !== undefined ? opts.access_token : null,
      auth_time: opts.auth_time !== undefined ? opts.auth_time : null,
      csrf: b64u(crypto.randomBytes(24)),
      created_at: now, expires_at: now + SESSION_S,
      introspected_at: now,
    };
    const sessions = this._prune(this._load());
    sessions[crypto.createHash('sha256').update(token).digest('hex')] = session;
    this._save(sessions);
    return [token, session];
  }
  sessionFromHeaders(headers) {
    const token = parseCookies(headers)[this.cookie];
    if (!token) return null;
    const session = this._prune(this._load())[
      crypto.createHash('sha256').update(token).digest('hex')];
    return session || null;
  }
  async liveSession(headers) {
    const session = this.sessionFromHeaders(headers);
    if (!session || !session.access_token) return session;
    if (Date.now() / 1000 - (session.introspected_at || 0) < INTROSPECT_CACHE_S) {
      return session;
    }
    let status; let data;
    try {
      [status, data] = await this.transport(`${this.issuer}/introspect`, {
        token: session.access_token, client_id: this.clientId,
        client_secret: this.secret || '',
      });
    } catch (e) { return session; }
    if (status !== 200) return session;
    const token = parseCookies(headers)[this.cookie];
    const key = crypto.createHash('sha256').update(token).digest('hex');
    const sessions = this._prune(this._load());
    if (!data.active) {
      delete sessions[key];
      this._save(sessions);
      return null;
    }
    if (sessions[key]) {
      sessions[key].introspected_at = Math.floor(Date.now() / 1000);
      this._save(sessions);
    }
    return session;
  }
  static require(session, scope) {
    return Boolean(session) && scopeAllowed(session.scopes, scope);
  }
  csrfOk(headers, session, formValue) {
    if (!session) return false;
    const given = formValue || headerGet(headers, 'x-csrf-token') || '';
    const want = session.csrf || '';
    if (!want) return false;
    const a = Buffer.from(String(given));
    const b = Buffer.from(want);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  _signPending(payload) {
    const body = b64u(Buffer.from(JSON.stringify(payload)));
    const mac = b64u(crypto.createHmac('sha256', this.secret || 'unconfigured')
      .update(body).digest());
    return `${body}.${mac}`;
  }
  _readPending(value) {
    if (!value || !value.includes('.')) return null;
    const idx = value.lastIndexOf('.');
    const body = value.slice(0, idx);
    const mac = value.slice(idx + 1);
    const want = b64u(crypto.createHmac('sha256', this.secret || 'unconfigured')
      .update(body).digest());
    const a = Buffer.from(mac);
    const b = Buffer.from(want);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    let payload;
    try { payload = JSON.parse(unb64u(body).toString('utf-8')); }
    catch (e) { return null; }
    return (payload.exp || 0) > Date.now() / 1000 ? payload : null;
  }
  _cookie(name, value, maxAge) {
    return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
  }
  beginLogin(returnTo, prompt) {
    if (!this.configured) return [503, null, []];
    if (!(typeof returnTo === 'string' && returnTo.startsWith('/')
        && !returnTo.startsWith('//'))) returnTo = '/';
    const verifier = b64u(crypto.randomBytes(48));
    const challenge = b64u(crypto.createHash('sha256').update(verifier).digest());
    const state = b64u(crypto.randomBytes(24));
    const nonce = b64u(crypto.randomBytes(24));
    const pending = this._signPending({
      state, nonce, verifier, returnTo,
      exp: Math.floor(Date.now() / 1000) + PENDING_S,
    });
    const params = new URLSearchParams({
      client_id: this.clientId, response_type: 'code',
      redirect_uri: this.redirectUri,
      scope: ['openid', 'profile'].concat(this.scopes).join(' '),
      state, nonce, code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    if (prompt) params.set('prompt', prompt);
    const location = `${this.issuer}/authorize?${params.toString()}`;
    return [303, location, [this._cookie(`${this.cookie}_pending`, pending, PENDING_S)]];
  }
  async _verifyIdToken(idToken, nonce) {
    const parts = String(idToken || '').split('.');
    if (parts.length !== 3) throw new Error('id_token malformed');
    const header = JSON.parse(unb64u(parts[0]).toString('utf-8'));
    const claims = JSON.parse(unb64u(parts[1]).toString('utf-8'));
    if (header.alg !== 'ES256') throw new Error('id_token alg');
    const fetchJwks = async () => {
      const [status, data] = await this.transport(`${this.issuer}/jwks.json`);
      if (status !== 200) throw new Error('jwks fetch failed');
      this._jwks = [Date.now() / 1000, data.keys || []];
    };
    if (!this._jwks || Date.now() / 1000 - this._jwks[0] > 3600) await fetchJwks();
    const verifyWith = (keys) => {
      const jwk = keys.find((k) => k.kid === header.kid);
      if (!jwk) return false;
      try {
        const key = crypto.createPublicKey({
          key: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y },
          format: 'jwk',
        });
        return crypto.verify('sha256',
          Buffer.from(`${parts[0]}.${parts[1]}`),
          { key, dsaEncoding: 'ieee-p1363' }, unb64u(parts[2]));
      } catch (e) { return false; }
    };
    if (!verifyWith(this._jwks[1])) {
      await fetchJwks();
      if (!verifyWith(this._jwks[1])) throw new Error('id_token signature');
    }
    if (claims.iss !== this.issuer || claims.aud !== this.clientId
        || (claims.exp || 0) < Date.now() / 1000
        || (nonce && claims.nonce !== nonce)) {
      throw new Error('id_token claims');
    }
    return claims;
  }
  async handleCallback(query, headers) {
    const clear = [this._cookie(`${this.cookie}_pending`, '', 0)]
      .concat(this.oldCookies.map((name) =>
        `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`));
    if (!this.configured) return [503, null, clear, 'auth client unconfigured'];
    if (query.error) return [401, null, clear, String(query.error)];
    const pending = this._readPending(
      parseCookies(headers)[`${this.cookie}_pending`]);
    if (!pending || query.state !== pending.state) {
      return [400, null, clear, 'state mismatch'];
    }
    if (!query.code) return [400, null, clear, 'no code'];
    let status; let tok;
    try {
      [status, tok] = await this.transport(`${this.issuer}/token`, {
        grant_type: 'authorization_code', code: query.code,
        client_id: this.clientId, client_secret: this.secret,
        redirect_uri: this.redirectUri, code_verifier: pending.verifier,
      });
    } catch (e) { return [503, null, clear, 'identity provider unreachable']; }
    if (status !== 200) return [401, null, clear, 'token exchange refused'];
    let claims;
    try {
      claims = await this._verifyIdToken(tok.id_token, pending.nonce);
    } catch (e) { return [401, null, clear, e.message]; }
    let profile = {};
    try {
      const [pStatus, data] = await this.transport(`${this.issuer}/userinfo`,
        null, { authorization: `Bearer ${tok.access_token}` });
      if (pStatus === 200) profile = data;
    } catch (e) { /* claims suffice */ }
    const [token] = this.mintSession({
      principal_id: claims.sub !== undefined ? claims.sub : null,
      username: claims.preferred_username || profile.preferred_username || null,
      display: claims.name || profile.name || null,
      scopes: (tok.scope || '').split(/\s+/).filter(Boolean),
      roles: profile.roles || [],
      access_token: tok.access_token !== undefined ? tok.access_token : null,
      auth_time: claims.auth_time !== undefined ? claims.auth_time : null,
    });
    const cookies = [this._cookie(this.cookie, token, SESSION_S)].concat(clear);
    return [303, pending.returnTo, cookies, null];
  }
  endSession(headers) {
    const token = parseCookies(headers)[this.cookie];
    if (token) {
      const sessions = this._prune(this._load());
      delete sessions[crypto.createHash('sha256').update(token).digest('hex')];
      this._save(sessions);
    }
    return [this._cookie(this.cookie, '', 0)].concat(
      this.oldCookies.map((name) =>
        `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`));
  }
}

export { OidcClient, scopeAllowed, b64u, unb64u, parseCookies, ISSUER };
