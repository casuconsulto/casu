// casu harness verb: 343-harness http api from the generic cli
// (anything wired gets a verb). direct http rather than importing
// the sdk across repos; shapes mirror sdk/src/index.js in
// 343-harness (envelope: state ok|empty|partial, source,
// fetched_at; unavailable is its own answer, never empty).
// env: HARNESS_URL (default http://127.0.0.1:8085), HARNESS_TOKEN.

const base = () => (process.env.HARNESS_URL || "http://127.0.0.1:8085").replace(/\/+$/, "");

async function call(path, { method = "GET", body = null, fetchImpl = globalThis.fetch } = {}) {
  const source = `343-harness at ${base()}`;
  let resp;
  try {
    resp = await fetchImpl(`${base()}${path}`, {
      method,
      headers: {
        ...(body ? { "content-type": "application/json" } : {}),
        ...(process.env.HARNESS_TOKEN ? { authorization: `Bearer ${process.env.HARNESS_TOKEN}` } : {}),
        "x-harness-client": "casu",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    return { ok: false, state: "unavailable", source,
      fetched_at: new Date().toISOString(), error: `harness unavailable: ${e.message}` };
  }
  const text = await resp.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { /* raw */ }
  if (resp.status === 503)
    return { ok: false, state: "unavailable", source: parsed?.source || source,
      fetched_at: parsed?.fetched_at || new Date().toISOString(),
      error: parsed?.data?.error || parsed?.error || "surface unavailable" };
  if (!resp.ok && !(resp.status === 404 && parsed?.state === "empty"))
    return { ok: false, state: "error", source, status: resp.status,
      fetched_at: new Date().toISOString(),
      error: parsed?.error?.message || parsed?.error || `http ${resp.status}` };
  // archive endpoints return the envelope server-side.
  if (parsed && parsed.state && "data" in parsed)
    return { ok: true, state: parsed.state, source: parsed.source || source,
      fetched_at: parsed.fetched_at || new Date().toISOString(), data: parsed.data };
  return { ok: true, state: "ok", source, fetched_at: new Date().toISOString(), data: parsed };
}

const flag = (args, name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};

export async function harnessCli(args = [], { fetchImpl } = {}) {
  const cmd = args[0] || "doctor";
  const opts = fetchImpl ? { fetchImpl } : {};
  switch (cmd) {
    case "health": return { cmd, ...(await call("/health", opts)) };
    case "models": {
      const r = await call("/v1/models", opts);
      if (r.ok) { r.data = r.data?.data ?? []; r.state = r.data.length ? "ok" : "empty"; }
      return { cmd, ...r };
    }
    case "usage": {
      const q = new URLSearchParams();
      if (flag(args, "--period")) q.set("period", flag(args, "--period"));
      if (flag(args, "--provider")) q.set("provider", flag(args, "--provider"));
      return { cmd, ...(await call(`/usage${q.size ? `?${q}` : ""}`, opts)) };
    }
    case "quota": {
      const r = await call("/quota", opts);
      if (r.ok) { r.data = r.data?.quotas ?? []; r.state = r.data.length ? "ok" : "empty"; }
      return { cmd, ...r };
    }
    case "archive": {
      const sub = args[1];
      if (sub === "windows" && args[2])
        return { cmd: "archive windows", ...(await call(`/api/archive/windows?session_id=${encodeURIComponent(args[2])}`, opts)) };
      if (sub === "window" && args[2])
        return { cmd: "archive window", ...(await call(`/api/archive/window?window_id=${encodeURIComponent(args[2])}`, opts)) };
      if (sub === "search" && args[2]) {
        const q = new URLSearchParams({ value: args[2] });
        if (flag(args, "--kind")) q.set("kind", flag(args, "--kind"));
        return { cmd: "archive search", ...(await call(`/api/archive/search?${q}`, opts)) };
      }
      if (sub === "reconcile" && args[2])
        return { cmd: "archive reconcile", ...(await call(`/api/archive/reconcile?session_id=${encodeURIComponent(args[2])}`, opts)) };
      if (sub === "forget" && args[2])
        return { cmd: "archive forget", ...(await call("/api/archive/forget",
          { method: "POST", body: { needle: args[2] }, ...opts })) };
      return { ok: false, cmd: "archive", state: "error",
        error: "usage: casu harness archive windows|window|search|reconcile|forget <arg> [--kind k]" };
    }
    case "probe": {
      const sub = args[1] || "status";
      if (sub === "status") return { cmd: "probe status", ...(await call("/api/probe/status", opts)) };
      if (sub === "report") {
        const q = new URLSearchParams();
        if (flag(args, "--limit")) q.set("limit", flag(args, "--limit"));
        return { cmd: "probe report", ...(await call(`/api/probe/report${q.size ? `?${q}` : ""}`, opts)) };
      }
      if (sub === "tags") {
        const r = await call("/api/probe/report?limit=1", opts);
        if (r.ok) r.data = { tags: r.data?.tags ?? [] };
        return { cmd: "probe tags", ...r };
      }
      if (sub === "run")
        return { ok: false, cmd: "probe run", state: "error",
          error: "probe run executes on the harness host: harness probe run (weekly timer harness-probe.timer); status via casu harness probe status" };
      return { ok: false, cmd: "probe", state: "error",
        error: "usage: casu harness probe status|report|tags|run" };
    }
    case "doctor": {
      const health = await call("/health", opts);
      const flags = [];
      if (health.state === "unavailable") flags.push(`harness-unavailable: ${health.error}`);
      else if (!health.ok) flags.push(`harness-health-error: ${health.error}`);
      else if (health.data?.status !== "ok") flags.push(`harness-status-${health.data?.status || "unknown"}`);
      let archive = null;
      if (health.ok) {
        archive = await call("/api/archive/search?value=__casu_doctor_probe__", opts);
        if (archive.state === "unavailable") flags.push(`archive-unavailable: ${archive.error}`);
        else if (!archive.ok) flags.push(`archive-error: ${archive.error}`);
      }
      return { ok: flags.length === 0, cmd: "doctor", flags,
        state: health.state, source: health.source, fetched_at: health.fetched_at,
        health: health.data ?? null, archive_state: archive?.state ?? null };
    }
    default:
      return { ok: false, cmd, state: "error",
        error: "usage: casu harness health|models|usage|quota|archive|probe|doctor" };
  }
}

export function formatHarness(r) {
  const head = `casu harness ${r.cmd}: state=${r.state} source=${r.source || "?"} fetched_at=${r.fetched_at || "?"}`;
  if (!r.ok && r.cmd !== "doctor") return `${head}\n  ${r.error || "failed"}`;
  if (r.cmd === "doctor")
    return [head, ...(r.flags?.length ? r.flags.map((f) => `  flag: ${f}`)
      : [`  ok: status=${r.health?.status} providers=${r.health?.providers?.length ?? "?"} archive=${r.archive_state}`])].join("\n");
  const body = JSON.stringify(r.data, null, 2);
  return `${head}\n${body.length > 4000 ? body.slice(0, 4000) + "\n  … truncated, use --json" : body}`;
}
