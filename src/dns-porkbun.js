/**
 * porkbun adapter for casu dns core (src/dns.js). all porkbun shapes
 * live here and only here: api v3 POST endpoints, pk/sk header pair,
 * record fields (name/content/prio), min ttl 600, per-domain api
 * access toggle. core sees only {id,zone,name,type,value,ttl,priority}.
 *
 * credentials: PORKBUN_API_KEY alone (2026-12-23: porkbun issued
 * casu-dns as a single API key value, no secret pair; sent as
 * Authorization: Bearer — api v3 distinguishes INVALID_TOKEN for
 * bearer vs INVALID_API_KEYS for apikey/secretapikey, live-probed
 * 2026-12-23). legacy pair still accepted: PORKBUN_SECRET_API_KEY
 * present -> pk/sk headers. server-side env file chmod 600
 * (CASU_DNS_ENV_FILE, default ~/.config/casu/dns.env) or process
 * env. values never logged, returned, or put in errors. missing
 * PORKBUN_API_KEY -> provider null, doctor names it.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { normalizeRecord } from "./dns.js";

export const PORKBUN_BASE = "https://api.porkbun.com/api/json/v3";
export const ENV_NAMES = ["PORKBUN_API_KEY"]; // secret optional legacy
export const MIN_TTL = 600;

/** parse KEY=value env file, names only returned to caller via map.
 * values stay in this module's closure. */
export function readEnvFile(path = process.env.CASU_DNS_ENV_FILE
    || join(homedir(), ".config/casu/dns.env")) {
  const out = {};
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

/** porkbun record -> core record. porkbun name is fqdn (or bare zone). */
export function fromPorkbun(r, zone) {
  return normalizeRecord({
    id: r.id, name: r.name, type: r.type, value: r.content,
    ttl: r.ttl ? Number(r.ttl) : undefined,
    priority: r.prio != null && r.prio !== "" ? Number(r.prio) : undefined,
  }, { zone });
}

/** core record -> porkbun create/edit body fields. name label only. */
export function toPorkbun(rec) {
  const body = { name: rec.name, type: rec.type, content: rec.value,
    ttl: String(Math.max(MIN_TTL, rec.ttl)) };
  if (rec.priority != null) body.prio = String(rec.priority);
  return body;
}

/** build provider, or null when credentials absent. transport
 * injectable for tests: async (url, {method, headers, body}) ->
 * {ok, status, json()}. default global fetch, redirects refused by
 * fetch default handling on POST json api (no auth in url ever). */
export function porkbunProvider({ env = process.env, envFile, transport = fetch,
    base = PORKBUN_BASE } = {}) {
  const fileEnv = envFile === null ? {} : readEnvFile(envFile);
  const apiKey = env.PORKBUN_API_KEY || fileEnv.PORKBUN_API_KEY;
  const secret = env.PORKBUN_SECRET_API_KEY || fileEnv.PORKBUN_SECRET_API_KEY;
  if (!apiKey) return null;

  async function call(path, body = {}) {
    let res;
    try {
      res = await transport(`${base}/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json",
          ...(secret
            ? { "x-api-key": apiKey, "x-secret-api-key": secret }
            : { authorization: `Bearer ${apiKey}` }) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20000),
      });
    } catch (e) {
      throw new Error(`porkbun ${path.split("/")[0]} request failed: ${e.message}`);
    }
    let data = null;
    try { data = await res.json(); } catch { /* non-json */ }
    if (!res.ok || data?.status !== "SUCCESS") {
      // porkbun error message field only; never echo request/headers
      const msg = data?.message || `http ${res.status}`;
      throw new Error(`porkbun ${path}: ${msg}` +
        (/api|access|key/i.test(msg)
          ? " (check: api access enabled for domain + scoped key permissions, kb/dns.md)" : ""));
    }
    return data;
  }

  return {
    name: "porkbun",
    async list(zone) {
      const data = await call(`dns/retrieve/${zone}`);
      return (data.records || []).map((r) => fromPorkbun(r, zone));
    },
    async create(zone, record) {
      const rec = normalizeRecord(record, { zone });
      const data = await call(`dns/create/${zone}`, toPorkbun(rec));
      return { ...rec, ttl: Math.max(MIN_TTL, rec.ttl),
        ...(data.id != null ? { id: String(data.id) } : {}) };
    },
    async edit(zone, id, record) {
      const rec = normalizeRecord(record, { zone });
      await call(`dns/edit/${zone}/${encodeURIComponent(id)}`, toPorkbun(rec));
      return { ...rec, id: String(id), ttl: Math.max(MIN_TTL, rec.ttl) };
    },
    async delete(zone, id) {
      await call(`dns/delete/${zone}/${encodeURIComponent(id)}`);
      return { id: String(id), deleted: true };
    },
  };
}
