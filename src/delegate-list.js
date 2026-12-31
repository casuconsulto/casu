/**
 * casu delegate list (oz 2026-12-28): enumerate delegates and
 * their capabilities. knowledge surface, not a delegation
 * trigger — status|doctor|ingest (src/delegate.js) judge the
 * host-report delegates; this lists who exists and what they
 * advertise:
 *   - fetch instances: planned (spec), registry-recorded, and
 *     peers the local instance advertises; reachable ones are
 *     capability-probed live (short timeout), unreachable ones
 *     named with the error, never hidden. version, kinds,
 *     capabilities, breaker/wall state ride the probe.
 *   - host-report delegates (cloudzy, ec2): presence from the
 *     cached signed report age, capability host-report.
 *   - tailnet peers when `tailscale status` is readable here;
 *     when it is not, that is named too.
 * operation declared in src/fetch-operations.js (delegate.list).
 * separate file because src/delegate.js ships standalone to
 * delegate hosts and must not import the fetch client.
 */
import { execFileSync } from "node:child_process";
import { DELEGATE_HOSTS, loadCachedReport } from "./delegate.js";
import {
  FETCH_PLANNED_INSTANCES, probeFetchInstance, registryInstances,
  resolveFetchUrl,
} from "./fetch.js";
import { egressRoutedFetch } from "./egress-proxy.js";

/** known fetch instance urls. vm is loopback here; flyusa-32 and
 * cloud are tailnet addresses from the vm instance peer config
 * (2026-12-28, both unreachable then: lenovo local-agent 502,
 * cloud fetch not installed). registry instance urls override. */
export const KNOWN_FETCH_URLS = {
  vm: "http://127.0.0.1:47835",
  "flyusa-32": "http://100.83.193.83:47835",
  cloud: "http://100.67.106.48:47835",
};

/** tailnet peers from `tailscale status` text. pure. the vm shim
 * prints no peer table; a real tailscale prints
 * "<100.x ip> <name> <user> <os> <state>". */
export function parseTailnetStatus(text) {
  const peers = [];
  for (const line of String(text || "").split("\n")) {
    const m = line.trim().match(/^(100\.\d+\.\d+\.\d+)\s+(\S+)\s+\S+\s+\S+\s+(\S.*)$/);
    if (m) peers.push({ ip: m[1], name: m[2], state: m[3].trim() });
  }
  return peers;
}

export function readTailnet(run = execFileSync) {
  try {
    const text = run("tailscale", ["status"],
      { encoding: "utf8", timeout: 3000 });
    const peers = parseTailnetStatus(text);
    return peers.length
      ? { readable: true, peers }
      : { readable: false, peers: [],
          detail: "tailscale status readable but carries no peer table here" };
  } catch (e) {
    return { readable: false, peers: [],
      detail: `tailscale status unreadable: ${String(e.message || e).slice(0, 160)}` };
  }
}

export async function delegateList(opts = {}) {
  const { registry = null, timeoutMs = 1500,
    probe = true, now = new Date() } = opts;
  // tailnet probes route through the egress whitelist instead of
  // direct (direct = platform approval card per new host). an
  // injected fetchImpl is used as-is (tests); loopback stays
  // direct either way. route named in the result, never silent.
  const fetchImpl = opts.fetchImpl || egressRoutedFetch({
    env: opts.env, timeoutMs: timeoutMs + 5000,
    context: { actor: "casu", task: "delegate-list",
      reason: "tailnet delegate capability probe" } });
  const tailnetRoute = opts.fetchImpl ? "injected"
    : fetchImpl.egressConfigured ? "egress-proxy" : "direct-unconfigured";
  const recorded = registryInstances(registry);
  const byName = new Map();
  const ensure = (name) => {
    if (!byName.has(name)) byName.set(name, {
      name, kind: "fetch-instance", presence: "planned",
      url: KNOWN_FETCH_URLS[name] || null, sources: [],
      version: null, kinds: [], capabilities: [], breakers: [],
      peers: [], error: null });
    return byName.get(name);
  };
  for (const name of FETCH_PLANNED_INSTANCES)
    ensure(name).sources.push("planned");
  for (const inst of recorded) {
    const d = ensure(inst.name);
    d.sources.push("registry");
    if (inst.url) d.url = inst.url;
    d.presence = "recorded";
  }
  // local instance first: its advertised peers join the list even
  // when neither planned nor recorded yet.
  const localUrl = resolveFetchUrl({ registry, baseUrl: opts.baseUrl });
  const localName = recorded.find((i) => i.url === localUrl)?.name
    || Object.entries(KNOWN_FETCH_URLS).find(([, u]) => u === localUrl)?.[0]
    || "vm";
  const probed = new Map();
  if (probe) {
    const first = await probeFetchInstance(localName, localUrl,
      { fetchImpl, timeoutMs });
    probed.set(localName, first);
    for (const peer of first.peers) {
      const d = ensure(peer);
      if (!d.sources.includes("peer-advertised"))
        d.sources.push("peer-advertised");
    }
  }
  const delegates = [];
  for (const d of byName.values()) {
    if (probe && d.url && !probed.has(d.name))
      probed.set(d.name, await probeFetchInstance(d.name, d.url,
        { fetchImpl, timeoutMs }));
    const p = probed.get(d.name);
    if (p) {
      d.presence = p.reachable ? "reachable" : "unreachable";
      d.version = p.version;
      d.instance = p.instance;
      d.protocol_version = p.protocol_version;
      d.kinds = p.kinds;
      d.kind_details = p.kind_details;
      d.capabilities = p.capabilities;
      d.breakers = p.breakers;
      d.peers = p.peers;
      d.error = p.error;
    } else if (!d.url) {
      d.presence = d.sources.includes("registry") ? "recorded" : "planned";
      d.error = "no url known; not installed or not recorded";
    }
    delegates.push(d);
  }
  // host-report delegates: presence = cached signed report age.
  for (const host of Object.keys(DELEGATE_HOSTS)) {
    let report = null;
    try {
      report = opts.reportFor ? opts.reportFor(host)
        : loadCachedReport(host, opts.cacheDir);
    } catch { report = null; }
    const ageS = report?.generated_at
      ? Math.round((now - Date.parse(report.generated_at)) / 1000) : null;
    delegates.push({
      name: host, kind: "host-report",
      presence: report ? "reporting" : "no-report",
      url: null, sources: ["delegate-model-v1"],
      version: report?.version ?? null,
      kinds: [], capabilities: [{ name: "host-report",
        version: report?.version ?? null,
        attributes: { sections: (report?.sections || []).map((s) => s.type) } }],
      breakers: [], peers: [],
      report_generated_at: report?.generated_at || null,
      report_age_seconds: ageS,
      error: report ? null : "no cached report; casu delegate ingest refreshes",
    });
  }
  const tailnet = opts.tailnet || readTailnet(opts.tailnetRunner);
  const reachable = delegates.filter((d) => d.presence === "reachable");
  return {
    ok: true, verb: "delegate", cmd: "list",
    delegates, tailnet, tailnet_route: tailnetRoute,
    reachable_count: reachable.length,
    flags: delegates
      .filter((d) => d.kind === "fetch-instance" && d.presence !== "reachable")
      .map((d) => ({ kind: `delegate-${d.presence}`,
        detail: `${d.name}: ${d.error || d.presence}` })),
  };
}

export function formatDelegateList(out) {
  const lines = [`casu delegate list: ${out.delegates.length} delegates, ${out.reachable_count} fetch instance(s) reachable`];
  for (const d of out.delegates) {
    if (d.kind === "fetch-instance") {
      lines.push(`  ${d.name} [fetch] presence=${d.presence}`
        + (d.version ? ` v${d.version}` : "")
        + (d.kinds?.length ? ` kinds=${d.kinds.join(",")}` : "")
        + (d.url ? ` url=${d.url}` : "")
        + ` sources=${d.sources.join("+")}`);
      for (const b of d.breakers || [])
        lines.push(`    breaker ${b.source}: state=${b.state} streak=${b.streak}`
          + (b.pause_until ? ` pause_until=${b.pause_until}` : ""));
      if (d.presence !== "reachable" && d.error)
        lines.push(`    ▲ ${d.error}`);
    } else {
      lines.push(`  ${d.name} [host-report] presence=${d.presence}`
        + (d.report_age_seconds != null ? ` report_age=${d.report_age_seconds}s` : "")
        + (d.error ? ` ▲ ${d.error}` : ""));
    }
  }
  lines.push(out.tailnet.readable
    ? `  tailnet peers: ${out.tailnet.peers.map((p) => `${p.name} ${p.ip} ${p.state}`).join("; ")}`
    : `  tailnet: ${out.tailnet.detail}`);
  return lines.join("\n");
}
