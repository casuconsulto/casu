/**
 * casu fetch (kb fetch). trigger surface for delegate-fetch:
 * submit/status/result over the service api, list/doctor over the
 * registry + live probe. operations are declared once in
 * src/fetch-operations.js (tri-surface: api + casu verb + mcp);
 * this module is the cli handler table keyed by operation name,
 * and re-exports the declaration for the casu-mcp lane.
 *
 * service: delegate-fetch instance, default http://127.0.0.1:47835
 * (vm), configurable via --instance / CASU_FETCH_URL / registry
 * instance url. origin is always oz from casu. --wait subscribes
 * to the sse event stream until a terminal status; no polling.
 * result downloads the artifact and verifies sha256 before
 * writing. tailscale presence is the auth; no token here.
 */
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  FETCH_EXTENSION, FETCH_KINDS, FETCH_USAGE, fetchOperations,
  generateManifest, mcpTools, operationByCli, parseCliParams,
  registerFetchExtension,
} from "./fetch-operations.js";
import { primaryComponent } from "./registry.js";

export {
  FETCH_EXTENSION, FETCH_KINDS, FETCH_USAGE, fetchOperations,
  generateManifest, mcpTools, registerFetchExtension,
};
export const FETCH_PLANNED_INSTANCES = ["vm", "ec2", "cloud", "flyusa-32"];
export const FETCH_DEFAULT_URL = "http://127.0.0.1:47835";
export const TERMINAL_STATUSES = ["done", "failed", "cancelled"];

/** registry entry for delegate-fetch, or null. */
export function fetchEntry(registry) {
  const p = registry?.projects?.["delegate-fetch"];
  return p ? primaryComponent("delegate-fetch", p) : null;
}

/** registry instances normalized to [{name, url}]; entry may carry
 * bare names (planned/installed) or objects as installs report. */
export function registryInstances(registry) {
  const raw = fetchEntry(registry)?.instances;
  if (!Array.isArray(raw)) return [];
  return raw.map((i) => typeof i === "string"
    ? { name: i, url: null }
    : { name: i.name || i.instance || null, url: i.url || null })
    .filter((i) => i.name);
}

/** doctor debt, sync-cheap: registration + laziness reason +
 * installed instances, all read from the registry entry.
 * instances land in the entry as they install; until then the
 * debt names what is owed. live presence is delegate list's job,
 * not doctor's (doctor stays offline-cheap). */
export function fetchDebt(registry) {
  const flags = [];
  const entry = fetchEntry(registry);
  if (!entry) {
    flags.push({ kind: "delegate-fetch-unregistered",
      detail: "no delegate-fetch entry in deploy-budget registry" });
    return { flags, entry: null, instances: [] };
  }
  if (entry.lazy?.mode !== "always-on" || !entry.lazy?.reason)
    flags.push({ kind: "delegate-fetch-lazy-unjustified",
      detail: "registry lazy declaration must be always-on with named reason (instance reachable for delegated jobs)" });
  const instances = registryInstances(registry);
  if (instances.length === 0)
    flags.push({ kind: "delegate-fetch-no-instances",
      detail: `no fetch instances in registry entry; planned ${FETCH_PLANNED_INSTANCES.join("/")} (spec delegate-fetch.md; live vm instance not yet recorded)` });
  return { flags, entry, instances };
}

export function fetchList(registry) {
  const { flags, entry, instances } = fetchDebt(registry);
  return { ok: !!entry, cmd: "list",
    registered: !!entry,
    label: entry?.label || "delegate-fetch",
    lazy: entry?.lazy || null,
    kinds: FETCH_KINDS,
    planned_instances: FETCH_PLANNED_INSTANCES,
    instances,
    live: null,
    flags };
}

export function fetchDoctor(registry) {
  const { flags, entry, instances } = fetchDebt(registry);
  return { ok: flags.length === 0, cmd: "doctor",
    registered: !!entry, instances, flags };
}

/* ---- service api client ---- */
export function resolveFetchUrl({ params = {}, registry = null, baseUrl = null,
    env = process.env } = {}) {
  return (params.instance || baseUrl || env.CASU_FETCH_URL
    || registryInstances(registry).find((i) => i.url)?.url
    || FETCH_DEFAULT_URL).replace(/\/$/, "");
}

async function apiJson(fetchImpl, url, { method = "GET", body = null,
    timeoutMs = 10000 } = {}) {
  let res;
  try {
    res = await fetchImpl(url, { method,
      headers: { "content-type": "application/json" },
      ...(body != null ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new Error(`fetch instance unreachable at ${url}: ${e.cause?.message || e.message || e}`);
  }
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* named below */ }
  if (!res.ok)
    throw new Error(`fetch instance ${method} ${url} -> ${res.status}: ${data?.error || text.slice(0, 200)}`);
  if (data == null) throw new Error(`fetch instance ${method} ${url}: non-json response`);
  return data;
}

/** live capability probe of one instance. unreachable is a named
 * result, never a throw and never hidden. */
export async function probeFetchInstance(name, url, { fetchImpl = fetch,
    timeoutMs = 1500 } = {}) {
  const base = { name, url, reachable: false, version: null,
    protocol_version: null, instance: null, kinds: [],
    kind_details: [], capabilities: [], breakers: [], peers: [],
    error: null };
  if (!url) return { ...base, error: "no url known" };
  try {
    const caps = await apiJson(fetchImpl, `${url.replace(/\/$/, "")}/capabilities`,
      { timeoutMs });
    const kinds = Array.isArray(caps.kinds) ? caps.kinds : [];
    return { ...base, reachable: true,
      version: caps.version || null,
      protocol_version: caps.protocol_version ?? null,
      instance: caps.instance || null,
      kinds: kinds.map((k) => typeof k === "string" ? k : k.kind).filter(Boolean),
      kind_details: kinds.filter((k) => typeof k === "object"),
      capabilities: caps.capabilities || [],
      breakers: caps.breakers || [],
      peers: caps.peers || [] };
  } catch (e) {
    return { ...base, error: String(e.message || e) };
  }
}

export async function submitFetchJob(params, opts = {}) {
  const url = resolveFetchUrl({ params, ...opts });
  const payload = { url: params.url };
  if (params.format) payload.format = params.format;
  if (params.lang) payload.lang = params.lang;
  const view = await apiJson(opts.fetchImpl || fetch, `${url}/jobs`,
    { method: "POST", body: { kind: params.kind, payload, origin: "oz",
      ...(params.delivery ? { delivery: params.delivery } : {}) } });
  if (!params.wait) return { ...view, instance_url: url };
  const final = await waitFetchJob(view.job_id, { ...opts, params });
  return { ...final, instance_url: url, waited: true };
}

export async function statusFetchJob(params, opts = {}) {
  const url = resolveFetchUrl({ params, ...opts });
  const view = await apiJson(opts.fetchImpl || fetch,
    `${url}/jobs/${encodeURIComponent(params.job_id)}`);
  return { ...view, instance_url: url };
}

/** subscribe to the sse event stream until terminal. the stream
 * may stay open after the terminal event (keepalive), so stop at
 * the terminal status, never wait for eof. no polling. */
export async function waitFetchJob(jobId, opts = {}) {
  const url = resolveFetchUrl(opts);
  const fetchImpl = opts.fetchImpl || fetch;
  const timeoutMs = opts.waitTimeoutMs || 900000;
  let res;
  try {
    res = await fetchImpl(`${url}/jobs/${encodeURIComponent(jobId)}/events`,
      { headers: { accept: "text/event-stream" },
        signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new Error(`fetch subscribe unreachable at ${url}: ${e.cause?.message || e.message || e}`);
  }
  if (!res.ok || !res.body)
    throw new Error(`fetch subscribe ${url}/jobs/${jobId}/events -> ${res.status}`);
  const decoder = new TextDecoder();
  let buffer = "", last = null;
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let cut;
    while ((cut = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, cut).trim();
      buffer = buffer.slice(cut + 1);
      if (!line.startsWith("data:")) continue;
      last = JSON.parse(line.slice(5).trim());
      if (TERMINAL_STATUSES.includes(last.status)) {
        try { await res.body.cancel(); } catch { /* already closed */ }
        return last;
      }
    }
  }
  if (last && TERMINAL_STATUSES.includes(last.status)) return last;
  throw new Error(`fetch event stream ended before job ${jobId} completed`);
}

/** stream one artifact of a done job into place: chunked range
 * pulls from the delegate store (store destination = uplink),
 * resume from offset when the connection dies, sha256-verify the
 * assembled file, then ack — delegate removes its copy after
 * successful forward, both delivery modes. mismatch deletes the
 * local file and never acks. */
export async function resultFetchJob(params, opts = {}) {
  const url = resolveFetchUrl({ params, ...opts });
  const fetchImpl = opts.fetchImpl || fetch;
  const view = await apiJson(fetchImpl,
    `${url}/jobs/${encodeURIComponent(params.job_id)}`);
  if (view.status !== "done") {
    return { ok: false, cmd: "result", job_id: view.job_id,
      status: view.status, error: view.error
        || `job ${view.job_id} is ${view.status}, no result yet`,
      failure_class: view.failure_class || null, instance_url: url };
  }
  const artifacts = view.result?.artifacts || [];
  const meta = params.name
    ? artifacts.find((a) => a.name === params.name) : artifacts[0];
  if (!meta)
    return { ok: false, cmd: "result", job_id: view.job_id,
      status: view.status, instance_url: url,
      error: params.name ? `no artifact named ${params.name}` : "job has no artifacts" };
  if (meta.removed)
    return { ok: false, cmd: "result", job_id: view.job_id,
      status: view.status, instance_url: url,
      error: `artifact ${meta.name} already removed after successful forward (acked)` };
  const out = resolve(opts.outDir || process.cwd(), params.out || meta.name);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, "");
  const artifactUrl = `${url}/jobs/${encodeURIComponent(params.job_id)}/artifacts/${encodeURIComponent(meta.name)}`;
  let offset = 0, resumes = 0, headerSha = null;
  const maxResumes = opts.maxResumes ?? 8;
  while (offset < meta.bytes) {
    let res;
    try {
      res = await fetchImpl(artifactUrl,
        { headers: offset ? { range: `bytes=${offset}-` } : {},
          signal: AbortSignal.timeout(opts.artifactTimeoutMs || 120000) });
    } catch (e) {
      if (++resumes > maxResumes)
        throw new Error(`fetch artifact stream unreachable at ${url} (offset ${offset}/${meta.bytes}, resumed ${resumes - 1}x): ${e.cause?.message || e.message || e}`);
      continue;
    }
    if (!res.ok && res.status !== 206)
      throw new Error(`fetch artifact ${meta.name} -> ${res.status}`);
    if (offset && res.status !== 206)
      throw new Error(`fetch artifact ${meta.name}: instance ignored range resume at offset ${offset} (http ${res.status})`);
    headerSha = res.headers?.get?.("x-artifact-sha256") || headerSha;
    try {
      for await (const chunk of res.body) {
        const buf = Buffer.from(chunk);
        appendFileSync(out, buf);
        offset += buf.length;
        if (offset > meta.bytes) break;
      }
    } catch (e) {
      if (offset >= meta.bytes) break;
      if (++resumes > maxResumes)
        throw new Error(`fetch artifact stream died at offset ${offset}/${meta.bytes}: ${e.message || e}`);
    }
    if (offset < meta.bytes && ++resumes > maxResumes)
      throw new Error(`fetch artifact stream ended early at offset ${offset}/${meta.bytes}`);
  }
  const bytes = readFileSync(out);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (bytes.length !== meta.bytes || sha256 !== meta.sha256
      || (headerSha && sha256 !== headerSha)) {
    rmSync(out, { force: true });
    return { ok: false, cmd: "result", job_id: view.job_id,
      status: view.status, instance_url: url, verified: false,
      error: `artifact ${meta.name} sha256 mismatch: got ${sha256}, job record ${meta.sha256}` };
  }
  // successful forward: ack, delegate removes its stored copy
  let acked = false;
  try {
    await apiJson(fetchImpl, `${artifactUrl}/ack`,
      { method: "POST", body: { sha256, bytes: bytes.length } });
    acked = true;
  } catch (e) {
    if (opts.requireAck) throw e;
  }
  return { ok: true, cmd: "result", job_id: view.job_id, status: view.status,
    kind: view.kind, fetched_by: view.fetched_by || view.result?.fetched_by || null,
    artifact: meta.name, path: out, sha256, bytes: bytes.length,
    verified: true, acked, delivery: view.delivery || "store", resumes,
    metadata: view.result?.metadata || null,
    instance_url: url };
}

/* ---- cli: dispatch table keyed by declared operation name ---- */
const HANDLERS = {
  "fetch.submit": async (params, opts) => {
    const view = await submitFetchJob(params, opts);
    return { ok: view.status !== "failed" && view.status !== "cancelled",
      cmd: "submit", ...view };
  },
  "fetch.status": async (params, opts) => {
    const view = await statusFetchJob(params, opts);
    return { ok: view.status !== "failed" && view.status !== "cancelled",
      cmd: "status", ...view };
  },
  "fetch.result": (params, opts) => resultFetchJob(params, opts),
  "fetch.list": async (params, opts) => {
    const out = fetchList(opts.registry || null);
    if (params.probe !== false) {
      const url = resolveFetchUrl({ params, ...opts });
      out.live = await probeFetchInstance(out.live?.name || "vm", url,
        { fetchImpl: opts.fetchImpl || fetch,
          timeoutMs: opts.probeTimeoutMs || 1500 });
      if (out.live.reachable && out.live.kinds.length)
        out.kinds = out.live.kinds;
    }
    return out;
  },
  "fetch.doctor": async (_params, opts) => fetchDoctor(opts.registry || null),
};

export async function fetchCli(args = [], opts = {}) {
  const cmd = args[0] || "list";
  const op = operationByCli(["fetch", cmd]);
  if (!op || !HANDLERS[op.name])
    return { ok: false, cmd, error: FETCH_USAGE, flags: [] };
  const { params, errors } = parseCliParams(op, args.slice(1));
  if (errors.length)
    return { ok: false, cmd, error: `${errors.join("; ")}\n${FETCH_USAGE}`,
      flags: [] };
  try {
    return await HANDLERS[op.name](params, opts);
  } catch (e) {
    return { ok: false, cmd, error: String(e.message || e), flags: [] };
  }
}

export function formatFetch(out) {
  const lines = [];
  if (out.cmd === "submit" || out.cmd === "status") {
    lines.push(`casu fetch ${out.cmd}: job=${out.job_id || "?"} kind=${out.kind || "?"} status=${out.status || "?"}`
      + (out.fetched_by ? ` fetched_by=${out.fetched_by}` : "")
      + (out.attempts != null ? ` attempts=${out.attempts}` : ""));
    for (const a of out.result?.artifacts || [])
      lines.push(`  artifact ${a.name} ${a.bytes}b sha256=${a.sha256}`);
    if (out.error) lines.push(`  ▲ ${out.failure_class || "error"}: ${out.error}`);
    return lines.join("\n");
  }
  if (out.cmd === "result") {
    if (out.ok)
      lines.push(`casu fetch result: job=${out.job_id} artifact=${out.artifact} ${out.bytes}b sha256=${out.sha256} verified=${out.verified}`,
        `  path: ${out.path}`);
    else lines.push(`casu fetch result: job=${out.job_id || "?"} status=${out.status || "?"} ▲ ${out.error || "no result"}`);
    return lines.join("\n");
  }
  lines.push(`casu fetch ${out.cmd}: registered=${out.registered} instances=${(out.instances || []).length}`);
  if (out.cmd === "list") {
    lines.push(`  kinds: ${(out.kinds || []).join(", ")}; planned: ${(out.planned_instances || []).join(", ")}`);
    if (out.live)
      lines.push(out.live.reachable
        ? `  live ${out.live.instance || out.live.name} v${out.live.version} at ${out.live.url}: kinds=${out.live.kinds.join(",")}`
          + (out.live.peers.length ? ` peers=${out.live.peers.join(",")}` : "")
          + (out.live.breakers.length
            ? ` breakers=${out.live.breakers.map((b) => `${b.source}:${b.state}`).join(",")}` : "")
        : `  ▲ live instance unreachable at ${out.live.url}: ${out.live.error}`);
  }
  for (const f of out.flags || [])
    lines.push(`  ▲ ${f.kind}: ${f.detail}`);
  if (out.error) lines.push(`  ${out.error}`);
  return lines.join("\n");
}
