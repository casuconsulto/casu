import { test, expect } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { oidcConfig, beginLogin, sessionFromReq, requireScope,
  csrfOk, scopeAllowed, mintSession, endSession } from '../src/oidc.js';

const tmpFile = () => path.join(
  fs.mkdtempSync(path.join(os.tmpdir(), 'oidc-')), 'sessions.json');
const cfg = (vars = {}) => oidcConfig(
  { AUTH_CLIENT_X_SECRET: 's3cret', ...vars },
  { clientId: 'x', secretVar: 'AUTH_CLIENT_X_SECRET',
    redirectUri: 'https://x.example.com/auth/callback',
    scopes: ['x:read', 'x:write'], cookie: '__Host-x_session',
    sessionFile: tmpFile(), oldCookies: ['x_session'] });

test('scope matrix: exact, segment wildcard, *:*', () => {
  expect(scopeAllowed(['*:*'], 'x:write')).toBe(true);
  expect(scopeAllowed(['x:*'], 'x:write')).toBe(true);
  expect(scopeAllowed(['x:read'], 'x:write')).toBe(false);
  expect(scopeAllowed([], 'x:read')).toBe(false);
  expect(scopeAllowed(undefined, 'x:read')).toBe(false);
});

test('beginLogin: authorize redirect + pending cookie; unconfigured 503', () => {
  const res = beginLogin(cfg(), { returnTo: '/thing' });
  expect(res.status).toBe(303);
  const u = new URL(res.headers.get('location'));
  expect(u.origin + u.pathname)
    .toBe('https://auth.casuconsulto.click/authorize');
  expect(u.searchParams.get('client_id')).toBe('x');
  expect(u.searchParams.get('scope')).toBe('openid profile x:read x:write');
  expect(u.searchParams.get('code_challenge_method')).toBe('S256');
  expect(res.headers.get('set-cookie'))
    .toContain('__Host-x_session_pending=');
  const closed = oidcConfig({}, { clientId: 'x',
    secretVar: 'AUTH_CLIENT_X_SECRET',
    redirectUri: 'https://x.example.com/auth/callback',
    scopes: [], cookie: '__Host-x_session', sessionFile: tmpFile() });
  expect(beginLogin(closed).status).toBe(503);
});

test('session: mint, read back, csrf, old cookie refused, logout', () => {
  const c = cfg();
  const { token, session } = mintSession(c, {
    principal_id: 'p1', username: 'oz', scopes: ['x:read'] });
  const req = new Request('https://x.example.com/', {
    headers: { cookie: `__Host-x_session=${token}` } });
  const got = sessionFromReq(req, c);
  expect(got.principal_id).toBe('p1');
  expect(requireScope(got, 'x:read')).toBe(true);
  expect(requireScope(got, 'x:write')).toBe(false);
  expect(csrfOk(new Request('https://x.example.com/', {
    headers: { 'x-csrf-token': session.csrf } }), got)).toBe(true);
  expect(csrfOk(req, got)).toBe(false);
  const old = new Request('https://x.example.com/', {
    headers: { cookie: `x_session=${token}` } });
  expect(sessionFromReq(old, c)).toBeNull();
  const out = endSession(req, c, '/');
  expect(out.status).toBe(303);
  expect(sessionFromReq(req, c)).toBeNull();
  expect(out.headers.getSetCookie().some((v) =>
    v.startsWith('x_session=') && v.includes('Max-Age=0'))).toBe(true);
});
