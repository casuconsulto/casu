/**
 * casu problems/advisory + decision model — stage3 (oz approved order
 * 2026-12-19 17:29 cst; hybrid + ranking + portability decided
 * 2026-12-19 17:16-17:22 cst).
 *
 * problems service: hybrid. doctor debt ledger first (data exists),
 * log/process live adapter next (existing server casu endpoints
 * api.casuconsulto.click/casu/{status,structure,processes,stores,
 * logs}.json, read-only, inventory only — log content, process args
 * and secret values are never read). ranking, hard order:
 * live failure > prod/external debt > preview deadline > dev nag.
 * band bases are 100 apart and in-band score is capped below 100,
 * so no debt item can ever outrank a live failure by accumulation.
 *
 * advisory: fix assignments are records only. this module assigns
 * workpaths/routes/authority/proof; it executes nothing, flips no
 * canonical, touches no dns/secrets. authority: dev fixes autonomous
 * (inform milestones), preview fixes notice oz at start with no
 * confirmation generally unless flipped preview (prod-facing, then
 * confirmation), dev->preview promotion oz approves, preview->prod
 * only when clean (no blockers).
 *
 * decision model: portable rules + scores. pure functions over a
 * plain input object; rules are exported data (DECISION_RULES) so
 * they travel with kb/state to any environment. adapters per
 * environment feed inputs; no dependency on muse, antigravity, or
 * the q system (q not in use, oz 2026-12-19). inputs: type, tier,
 * env, live, debt, delegate, resource, authority, rollback,
 * history. outputs: route, action (fix/defer/escalate),
 * environment, proof, hard gates, score + breakdown, provenance,
 * audit record shape.
 */
import { createHash } from "node:crypto";
import { hostOf } from "./registry.js";

export const RULES_VERSION = "casu-decision-v1";
export const SERVER_BASE = process.env.CASU_SERVER_BASE ||
  "https://api.casuconsulto.click/casu";
export const SERVER_ENDPOINTS = ["status", "structure", "processes", "stores", "logs"];

/** ranking bands, hard order (oz 2026-12-19). lower band = sooner. */
export const RANK_BANDS = [
  { band: 0, name: "live-failure", base: 400 },
  { band: 1, name: "prod/external-debt", base: 300 },
  { band: 2, name: "preview-deadline", base: 200 },
  { band: 3, name: "dev-nag", base: 100 },
];

/** in-band kind weights, capped so bands never cross (max < 100). */
export const KIND_WEIGHTS = {
  "server-unreachable": 40, "server-status-not-ok": 38,
  "process-inventory-empty": 36, "structure-missing": 34,
  "disk-low": 32, "live-stale": 28, "process-missing": 30,
  "host-overloaded": 26, "memory-low": 30, "unit-failed": 34,
  "failing-tests": 30, "backend-name-leak": 28, "source-missing": 26,
  "missing-tests": 20, "missing-index": 18, "missing-docs": 18,
  "stale-docs": 16, "readme-stale": 14,
  "readme-dated-narration": 12, "readme-local-path": 12,
  "readme-status-before-subject": 12, "readme-undefined-jargon": 10, "not-in-git": 16, "type-signature-mismatch": 14,
  "missing-plugin": 12, "git-no-remote": 12, "log-growth": 12,
  "dns-canonical-nxdomain": 30, "dns-wildcard-missing": 28,
  "dns-unprovisioned": 24, "dns-covered-nxdomain": 16, "dns-unchecked": 6,
  "discord-git-logging-missing": 8, "git-unpushed": 8, "built-undeployed": 14,
  "log-problem": 34, "log-warning": 18,
  "mcp-candidate": 2,
  "vercel-residue": 6, "discord-git-logging-unverified": 4,
  "git-remote-mismatch": 10,
};
const TIER_WEIGHTS = {
  "shared": 20, "external": 20, "personal-canonical": 12,
  "personal": 8, "preview-only": 4, "archived": 0,
};

/** fix workpath per problem kind: block means go fix this, then retry. */
export const FIX_WORKPATHS = {
  "server-unreachable": "server casu read-only endpoints; check api host/unit/caddy, health proof, rollback declared",
  "server-status-not-ok": "server casu status; inspect structure/process inventory, fix unit, re-verify status.json ok",
  "process-inventory-empty": "process inventory; verify worker alive, not health-200 alone (casu explain server)",
  "process-missing": "process inventory; expected process absent, check unit/logs, restart through workpath with rollback",
  "structure-missing": "server structure; hosted layout drifted from registry, reconcile registry vs structure",
  "disk-low": "host disk; inventory stores/logs sizes, rotate/trim through workpath, never delete state unrecorded",
  "live-stale": "live freshness; server generated_at stale, check unit/clock/cache, re-fetch proof",
  "log-growth": "log inventory size/mtime only; rotate through workpath, content not read by casu v1",
  "host-overloaded": "host load/core saturated; offload heavy to vm/delegate, check migration trigger (casu workpath cloudzy-to-ec2)",
  "memory-low": "host memory available low; inventory rss by name, wave rss budget guardrail (casu explain delegates)",
  "unit-failed": "failed systemd units in inventory; inspect unit, restart through workpath with rollback",
  "failing-tests": "run test battery, read counts, fix failing tests (prod blocks until green)",
  "missing-tests": "scaffold tests from examples/<type>, counts read (casu explain examples)",
  "missing-index": "write index.md for the folder (casu explain index)",
  "missing-docs": "README form/function/rationale/use + docs/ + docgen (casu explain docs-tests)",
  "stale-docs": "rerun docgen, commit generated docs with source change",
  "readme-stale": "update readme, or record override with reason: casu readme override <project> --reason \"...\" (suppresses 30d, then reflags; kb readme-freshness)",
  "readme-dated-narration": "rewrite README timelessly; move history/rationale to docs/history.md and link it (casu workpath readme-lint)",
  "readme-local-path": "replace ~/workspace paths in README with repo-relative paths a fresh clone has (casu workpath readme-lint)",
  "readme-undefined-jargon": "gloss estate terms once in plain words in the README, or drop them (heuristic warn; casu workpath readme-lint)",
  "readme-status-before-subject": "lead README with what it is/what it does; status later, timelessly phrased (casu workpath readme-lint)",
  "missing-plugin": "vendor casu-plugin.js declaring type/workpaths/checks (casu explain manifest)",
  "backend-name-leak": "rename public host to property name, backend name hidden (casu explain environments)",
  "vercel-residue": "core migration: remove vercel residue, driver channel only, no vercel",
  "source-missing": "reconcile registry source_dir with disk; restore or retire entry, never invent",
  "type-signature-mismatch": "fix manifest type or structure so signature inference matches (casu explain examples)",
  "not-in-git": "git-enrollment workpath via gh",
  "git-no-remote": "git-enrollment workpath via gh (remote add / repo create)",
  "git-unpushed": "push batched feature set; local-only history is not done",
  "built-undeployed": "deploy through driver and verify token live, or name why held (kb built-undeployed)",
  "git-remote-mismatch": "verify origin owner ozmos343/tacitus343/casuconsulto, fix remote through git-enrollment",
  "discord-git-logging-missing": "discord git feed evaluation: #git-log registry vs #git-misc public, register + verify",
  "discord-git-logging-unverified": "verify casu-gitlog feed sources readable, then enrollment state",
  "dns-unprovisioned": "provision porkbun api credentials per kb dns (key + per-domain api access, ~/.config/casu/dns.env chmod 600; oz/parent step), then casu dns doctor provider-list passes",
  "dns-canonical-nxdomain": "create the named A record (casu dns ensure-host <host> --target <ip> --apply once provisioned, or porkbun ui), verify DoH resolves, casu doctor re-run clears it",
  "dns-wildcard-missing": "restore the named wildcard A record in porkbun; every dev/preview host under it is down until then",
  "dns-covered-nxdomain": "inspect zone for explicit record shadowing the wildcard (casu dns list once provisioned)",
  "dns-unchecked": "re-run casu doctor / casu dns doctor when DoH reachable; resolution unknown until then",
  "mcp-candidate": "advisory only, never blocks: casu mcp scan shows evidence; build a connector stub (casu new mcp-connector) or dismiss with reason: casu mcp dismiss <project> --reason <text> (kb mcp)",
  "log-problem": "central logs aggregate: open cited lines first (casu logs <property> --fingerprint F), mark cause PROVED/GUESS, fix, re-consult count stops rising (kb log-consult-practice)",
  "log-warning": "central logs aggregate (warning): open cited lines (casu logs <property> --fingerprint F), decide fix vs acknowledge kind (casu logs acknowledge --kind K)",
};

/** portable decision rules as data: they travel, adapters stay local. */
export const DECISION_RULES = {
  version: RULES_VERSION,
  ranking: RANK_BANDS.map((b) => b.name),
  authority: {
    dev: "autonomous fix, inform milestones, no confirmation",
    preview: "notice oz at start, no confirmation generally",
    "preview-flipped": "prod-facing: notice oz at start, confirmation required",
    "dev->preview": "oz approves promotion, approval recorded",
    "preview->prod": "allowed only clean: no blockers/debt for the project",
    prod: "live failure: autonomous rollback on verification failure if declared, oz informed immediately; otherwise escalate",
  },
  hard_gates: [
    "boundary: secrets values, canonical flip, dns, destructive state ops are never advisory-autonomous; escalate to oz",
    "promotion: dev->preview requires recorded oz approval",
    "promotion: preview->prod requires clean (zero blockers)",
    "resource: heavy work never routes to ec2 by accident; delegate/vm route or defer",
    "rollback: prod action requires declared rollback; undeclared escalates",
    "authority: flipped preview is prod-facing for notice/confirmation",
  ],
  portability: "rules/scores/state/kb travel; adapters per environment; no muse/antigravity/q dependency",
  provenance: "every decision carries rules_version, inputs hash, sources; audit append is the record",
};

const hash16 = (v) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);
const clampBandScore = (n) => Math.max(0, Math.min(99, Math.round(n)));

/** normalize a decision input; every field optional, defaults named. */
export function normalizeInput(input = {}) {
  const live = input.live || {};
  const debt = input.debt || {};
  return {
    project: input.project || "unknown",
    kind: input.kind || debt.kind || "unspecified",
    type: input.type || "static",
    tier: input.tier || "personal",
    env: input.env || input.environment || "dev",
    live: {
      failing: !!live.failing,
      flipped: !!live.flipped,
      health: live.health || null,
    },
    debt: {
      kind: debt.kind || input.kind || null,
      age_days: debt.age_days ?? null,
      deadline_days: debt.deadline_days ?? null,
      blockers: debt.blockers ?? 0,
    },
    delegate: {
      available: input.delegate?.available ?? null,
      class: input.delegate?.class || null,
    },
    resource: { class: input.resource?.class || "light" },
    authority: {
      actor: input.authority?.actor || "agent",
      oz_approved: !!input.authority?.oz_approved,
      promotion: input.authority?.promotion || null,
      boundary: input.authority?.boundary || null,
    },
    rollback: {
      declared: !!input.rollback?.declared,
      autonomous: !!input.rollback?.autonomous,
    },
    history: {
      attempts: input.history?.attempts ?? 0,
      last_outcome: input.history?.last_outcome || null,
      recurring: !!input.history?.recurring,
    },
  };
}

/** ranking band for an input: live > prod/external > preview > dev. */
export function bandFor(n) {
  if (n.live.failing || n.kind.startsWith("server-") ||
      ["process-inventory-empty", "process-missing", "structure-missing",
       "disk-low", "live-stale", "host-overloaded", "memory-low",
       "unit-failed"].includes(n.kind)) return RANK_BANDS[0];
  const external = /external|shared/.test(n.tier);
  if (n.env === "prod" || (external && n.env !== "dev")) return RANK_BANDS[1];
  if (n.env === "preview" || n.live.flipped) return RANK_BANDS[2];
  return RANK_BANDS[3];
}

/** score an input: band base + capped in-band weights. breakdown kept. */
export function scoreInput(n) {
  const band = bandFor(n);
  const kind = KIND_WEIGHTS[n.kind] ?? 10;
  const tier = TIER_WEIGHTS[n.tier] ??
    (/external|shared/.test(n.tier) ? 20 : 8);
  let deadline = 0;
  if (n.debt.deadline_days !== null) {
    deadline = n.debt.deadline_days <= 0 ? 15
      : n.debt.deadline_days <= 3 ? 10
      : n.debt.deadline_days <= 14 ? 5 : 0;
  }
  const history = Math.min(10, n.history.attempts * 3) +
    (n.history.recurring ? 5 : 0);
  const inBand = clampBandScore(kind + tier + deadline + history);
  return {
    band: band.band, band_name: band.name, score: band.base + inBand,
    breakdown: { band_base: band.base, kind, tier, deadline, history, in_band_capped: inBand },
  };
}

/**
 * decide one problem/work item. pure: same input, same output, any
 * environment. hard gates are evaluated always and named, blocked
 * or clear, so a refusal says exactly what to fix first.
 */
export function decide(input = {}, opts = {}) {
  const n = normalizeInput(input);
  const scored = scoreInput(n);
  const gates = [];
  const gate = (name, blocked, reason) => gates.push({ gate: name, blocked, reason });

  const boundary = n.authority.boundary ||
    (["secrets", "canonical-flip", "dns", "destructive"].includes(n.kind)
      ? n.kind : null);
  gate("boundary", !!boundary, boundary
    ? `${boundary} is never advisory-autonomous; oz authority`
    : "no secrets/canonical/dns/destructive boundary crossed");

  const promo = n.authority.promotion;
  gate("dev->preview-approval",
    promo === "dev->preview" && !n.authority.oz_approved,
    promo === "dev->preview"
      ? (n.authority.oz_approved
        ? "oz approval recorded" : "dev->preview promotion is oz-approved; record approval first")
      : "no dev->preview promotion in this decision");
  gate("preview->prod-clean",
    promo === "preview->prod" && n.debt.blockers > 0,
    promo === "preview->prod"
      ? (n.debt.blockers > 0
        ? `${n.debt.blockers} blocker(s); preview->prod allowed only clean, fix first`
        : "clean: preview->prod allowed, no blockers")
      : "no preview->prod promotion in this decision");

  const heavy = n.resource.class === "heavy" || n.type === "delegate-backed";
  gate("resource-route", heavy && n.delegate.available === false,
    heavy
      ? "heavy/delegate-backed work routes delegate/vm, never ec2 by accident" +
        (n.delegate.available === false ? "; no delegate available, defer/escalate" : "")
      : "light resource class, local route fine");

  const prodAction = n.env === "prod" || n.live.flipped;
  gate("rollback-declared", prodAction && n.live.failing && !n.rollback.declared,
    prodAction
      ? (n.rollback.declared
        ? "rollback declared" : "prod-facing action without declared rollback escalates")
      : "not prod-facing; rollback declared per workpath");

  gate("flipped-preview-authority", false, n.live.flipped
    ? "flipped preview is prod-facing: notice oz at start, confirmation required"
    : "not flipped; environment authority applies as named");

  const blockedGates = gates.filter((g) => g.blocked);
  const recurringFailure = n.history.attempts >= 3 &&
    n.history.last_outcome === "failed";

  let action, route;
  if (boundary) { action = "escalate"; route = "oz"; }
  else if (blockedGates.some((g) => g.gate === "dev->preview-approval")) {
    action = "escalate"; route = "oz";
  } else if (blockedGates.some((g) => g.gate === "preview->prod-clean")) {
    action = "fix"; route = "vm-local";
  } else if (heavy && n.delegate.available === false) {
    action = "defer"; route = "delegate";
  } else if (recurringFailure) { action = "escalate"; route = "oz"; }
  else if (n.live.failing && prodAction && !n.rollback.declared) {
    action = "escalate"; route = "oz";
  } else if (n.tier === "archived" && scored.band === 3) {
    action = "defer"; route = "vm-local";
  } else {
    action = "fix";
    route = heavy ? "delegate"
      : scored.band === 0 ? "server"
      : "vm-local";
  }

  const environment = n.live.flipped ? "preview-flipped" : n.env;
  const authority = {
    mode: boundary ? "oz-only"
      : environment === "dev" ? "autonomous"
      : environment === "preview" ? "notice-oz-start"
      : environment === "preview-flipped" ? "notice-oz-start+confirm"
      : n.live.failing && n.rollback.declared && n.rollback.autonomous
        ? "autonomous-rollback"
        : n.live.failing ? "notice-oz-immediately" : "notice-oz-start",
    notice_oz: environment === "dev" ? "milestones"
      : n.live.failing ? "immediately" : "at-start",
    confirm_required: !!boundary || environment === "preview-flipped" ||
      (promo === "dev->preview" && !n.authority.oz_approved),
    milestone_inform: true,
  };

  const proof = [
    "doctor re-run: flag cleared or debt count moved, counts read",
    scored.band === 0
      ? "live proof: server endpoint ok + generated_at fresh + health observed, not conclusion alone"
      : "artifact proof per workpath (tests counts / token observed / file present)",
    "audit record appended with inputs hash + rules version",
  ];
  if (promo) proof.push("promotion gate re-evaluated clean/approved before deploy verb runs");

  const inputsHash = hash16(n);
  return {
    project: n.project, kind: n.kind, type: n.type, tier: n.tier,
    ...scored, action, route, environment, authority,
    fix_workpath: FIX_WORKPATHS[n.kind] || "casu workpath query; fix, then retry",
    hard_gates: gates, blocked: blockedGates.map((g) => g.gate),
    proof,
    provenance: {
      rules_version: RULES_VERSION, inputs_hash: inputsHash,
      sources: opts.sources || ["decision-input"],
      portability: DECISION_RULES.portability,
    },
    audit: {
      verb: "decide", project: n.project, kind: n.kind,
      action, route, environment, score: scored.score,
      band: scored.band_name, blocked: blockedGates.map((g) => g.gate),
      inputs_hash: inputsHash, rules_version: RULES_VERSION,
    },
  };
}

/** environment for a registry project: prod host, else preview, else dev. */
export function envForProject(name, p = {}) {
  if (typeof name === "object") { p = name; name = ""; }
  if (hostOf(name, p, "prod")) return "prod";
  if (hostOf(name, p, "preview")) return "preview";
  return "dev";
}

/** one ranked problem record from a decision + source facts. */
function problemRecord({ project, kind, detail, source, input, sources }) {
  const d = decide(input, { sources });
  return {
    id: `${project}:${kind}:${d.provenance.inputs_hash.slice(0, 8)}`,
    project, kind, detail, source,
    type: d.type, tier: d.tier, environment: d.environment,
    band: d.band, band_name: d.band_name, score: d.score,
    breakdown: d.breakdown, action: d.action, route: d.route,
    authority: d.authority, fix_workpath: d.fix_workpath,
    hard_gates: d.hard_gates, proof: d.proof, provenance: d.provenance,
  };
}

/** doctor debt ledger -> ranked problems. hybrid source one.
 * dns standing debt (doctorResult.dns.flags, oz 2026-12-22) rides
 * the same surface: canonical NXDOMAIN is prod debt, provisioning
 * is a dns-boundary escalation (credentials are oz/parent step). */
export function doctorProblems(doctorResult, registry = { projects: {} }, opts = {}) {
  const out = [];
  for (const f of doctorResult?.dns?.flags || []) {
    out.push(problemRecord({
      project: "casu-dns", kind: f.kind, detail: f.detail,
      source: "doctor-dns-debt",
      sources: ["doctor-dns-debt", "registry", "cloudflare-doh"],
      input: {
        project: "casu-dns", kind: f.kind, type: "system",
        tier: "personal-canonical",
        env: f.kind === "dns-covered-nxdomain" ? "preview" : "prod",
        authority: { boundary: "dns" },
        debt: { kind: f.kind, blockers: doctorResult.dns.flags.length },
        history: opts.history?.[`casu-dns:${f.kind}`] || {},
      },
    }));
  }
  // mcp-candidate advisory (oz 2026-12-23): prompt, never
  // stall. dev band + lowest weight whatever the tier.
  for (const c of doctorResult?.mcp_scan?.candidates || []) {
    out.push(problemRecord({
      project: c.project, kind: "mcp-candidate",
      detail: `might benefit from an mcp connector (score ${c.score}): `
        + c.evidence.map((e) => `[${e.layer}] ${e.detail}`).join("; "),
      source: "mcp-scan-advisory",
      sources: ["casu mcp scan", "registry", "audit-log"],
      input: {
        project: c.project, kind: "mcp-candidate", type: "service",
        tier: "preview-only", env: "dev",
        debt: { kind: "mcp-candidate", blockers: 0 },
        history: opts.history?.[`${c.project}:mcp-candidate`] || {},
      },
    }));
  }
  for (const item of doctorResult?.items || []) {
    const entry = registry.projects?.[item.name] || {};
    const env = opts.env || (entry.components ? envForProject(item.name, entry)
      : item.canonical_host ? "prod" : item.preview_host ? "preview" : "dev");
    for (const f of item.flags || []) {
      out.push(problemRecord({
        project: item.name, kind: f.kind, detail: f.detail,
        source: "doctor-debt",
        sources: ["doctor-debt-ledger", "registry"],
        input: {
          project: item.name, kind: f.kind, type: item.type,
          tier: item.tier, env,
          debt: { kind: f.kind, blockers: (item.flags || []).length },
          history: opts.history?.[`${item.name}:${f.kind}`] || {},
        },
      }));
    }
  }
  return out;
}

/**
 * live log/process adapter over a server casu bundle (existing
 * endpoints, inventory only). bundle null / live=false is itself a
 * live failure, never silently dropped. thresholds are opts so
 * tests and other environments tune without code forks.
 */
export function liveProblems(bundle, opts = {}) {
  const now = opts.now ? new Date(opts.now) : new Date();
  const label = opts.label || bundle?.label || bundle?.status?.host_label || "ec2";
  const out = [];
  const mk = (kind, detail, extra = {}) => out.push(problemRecord({
    project: extra.project || `server-casu-${label}`, kind, detail,
    source: `live-server-adapter:${label}`,
    sources: [`${bundle?.endpoint || SERVER_BASE + "/status.json"}`, `${label} logs/process/unit inventory only`],
    input: {
      project: extra.project || `server-casu-${label}`, kind,
      type: "service", tier: "external", env: "prod",
      live: { failing: extra.failing !== false },
      rollback: { declared: !!extra.rollback_declared, autonomous: !!extra.rollback_declared },
      history: opts.history?.[kind] || {},
    },
  }));

  if (!bundle || bundle.live === false) {
    mk("server-unreachable",
      `${label} server casu bundle unavailable (${bundle?.error || "no bundle"}); attempted ${bundle?.fetched_at || "unknown"}`);
    return out;
  }
  const st = bundle.status || {};
  if (st.ok !== true) mk("server-status-not-ok", `status ok=${st.ok}`);
  if (st.generated_at) {
    const ageMin = (now - new Date(st.generated_at)) / 60000;
    if (ageMin > (opts.staleMinutes ?? 15)) {
      mk("live-stale", `server generated_at ${st.generated_at} is ${Math.round(ageMin)}m old`);
    }
  }
  const host = st.host || {};
  if (host.disk_total && host.disk_free / host.disk_total < (opts.diskFreeRatio ?? 0.1)) {
    mk("disk-low",
      `disk free ${host.disk_free}/${host.disk_total} (${Math.round(100 * host.disk_free / host.disk_total)}%)`);
  }
  if ((host.load_per_core ?? 0) > (opts.loadPerCore ?? 1.5)) {
    mk("host-overloaded",
      `${label} load_per_core=${host.load_per_core} on ${host.cpu_count} core(s), loadavg=${JSON.stringify(host.loadavg)}; migration trigger watch (casu workpath cloudzy-to-ec2)`);
  }
  if (host.mem_available_ratio != null && host.mem_available_ratio < (opts.memAvailableRatio ?? 0.10)) {
    mk("memory-low",
      `${label} mem_available_ratio=${host.mem_available_ratio} (${host.mem_available_kb}/${host.mem_total_kb} kB)`);
  }
  for (const unit of st.units_failed || bundle.units?.failed || []) {
    mk("unit-failed", `${label} failed unit ${unit} (name only)`);
  }
  const structure = bundle.structure || {};
  if (structure.exists === false || (structure.count ?? structure.items?.length ?? 0) === 0) {
    mk("structure-missing", "hosted structure empty/absent in server inventory");
  }
  const processes = bundle.processes || {};
  if (!processes.total || !Object.keys(processes.by_name || {}).length) {
    mk("process-inventory-empty", "no processes in /proc comm inventory; health green is not worker-alive proof");
  }
  for (const name of opts.expectedProcesses || []) {
    if (!(processes.by_name || {})[name]) {
      mk("process-missing", `expected process ${name} absent from inventory`);
    }
  }
  for (const log of bundle.logs?.items || []) {
    if ((log.bytes ?? 0) > (opts.logBytes ?? 50 * 1024 * 1024)) {
      mk("log-growth",
        `${log.project}/${log.file} ${log.bytes} bytes mtime ${log.mtime} (size/mtime only, content not read)`,
        { project: log.project, failing: false });
    }
  }
  return out;
}

/**
 * central logs aggregate -> ranked problems (spec central-logging
 * slice 2). aggregate shape = logs.problems() output. error-level
 * fingerprints on canonical properties rank as prod debt;
 * warning-only rank lower. detail cites fingerprint + count +
 * first/last so advisory briefs open lines, not paraphrases.
 */
export function logProblems(aggregate, registry = { projects: {} }, opts = {}) {
  const out = [];
  for (const p of aggregate?.problems || []) {
    const entry = registry.projects?.[p.property] || {};
    const isError = (p.levels || []).includes("error");
    const kind = isError ? "log-problem" : "log-warning";
    out.push(problemRecord({
      project: p.property, kind,
      detail: `${p.property}/${p.kind} ×${p.count} first ${String(p.first).slice(0, 10)} last ${String(p.last).slice(0, 10)} fp ${p.fingerprint}: ${p.sample || ""} — consult: casu logs ${p.property} --fingerprint ${p.fingerprint}`,
      source: "central-logs-aggregate",
      sources: ["casu logs problems aggregate", "registry"],
      input: {
        project: p.property, kind, type: "service",
        tier: hostOf(p.property, entry, "prod") ? "personal-canonical" : "personal",
        env: hostOf(p.property, entry, "prod") ? "prod" : "dev",
        debt: { kind, blockers: 0 },
        history: { recurring: p.count > 1,
          ...(opts.history?.[`${p.property}:${kind}`] || {}) },
      },
    }));
  }
  return out;
}

/** fetch the existing server casu endpoints. read-only GET, timeout. */
export async function fetchServerBundle(base = SERVER_BASE, fetchFn = fetch) {
  try {
    const entries = await Promise.all(SERVER_ENDPOINTS.map(async (name) => {
      const r = await fetchFn(`${base}/${name}.json`, {
        signal: AbortSignal.timeout(8000),
        headers: { "cache-control": "no-cache" },
      });
      if (!r.ok) throw new Error(`${name} ${r.status}`);
      return [name, await r.json()];
    }));
    return { ...Object.fromEntries(entries), endpoint: `${base}/status.json`,
      fetched_at: new Date().toISOString(), live: true };
  } catch (e) {
    return { endpoint: `${base}/status.json`,
      fetched_at: new Date().toISOString(), live: false,
      error: String(e?.message || e) };
  }
}

/** rank problems: band asc, score desc, project/kind stable tiebreak. */
export function rankProblems(problems) {
  return [...problems].sort((a, b) =>
    a.band - b.band || b.score - a.score ||
    a.project.localeCompare(b.project) || a.kind.localeCompare(b.kind));
}

/**
 * problems service: hybrid doctor debt + live adapter, ranked.
 * live bundle injectable; pass live:false to skip the adapter
 * (labeled in sources, never pretended checked).
 */
export function collectProblems({ doctorResult, registry, serverBundle, serverBundles, live = true, logAggregate = null, ...opts } = {}) {
  const debt = doctorProblems(doctorResult, registry, opts);
  const bundles = serverBundles || (serverBundle ? [serverBundle] : []);
  const liveList = live
    ? (bundles.length ? bundles.flatMap((b) => liveProblems(b, opts)) : liveProblems(null, opts))
    : [];
  const logList = logAggregate ? logProblems(logAggregate, registry, opts) : [];
  const ranked = rankProblems([...liveList, ...logList, ...debt]);
  const byBand = {}, byKind = {};
  for (const p of ranked) {
    byBand[p.band_name] = (byBand[p.band_name] || 0) + 1;
    byKind[p.kind] = (byKind[p.kind] || 0) + 1;
  }
  return {
    generated_at: new Date().toISOString(),
    ranking: RANK_BANDS.map((b) => b.name),
    rules_version: RULES_VERSION,
    sources: {
      doctor_debt: "doctor ledger (registry + disk + git/gh facts)",
      logs: logAggregate
        ? `central logs problems aggregate since ${logAggregate.since} (${logList.length} fingerprint(s))`
        : "central logs aggregate not supplied; log problems not checked, not claimed",
      live: live
        ? bundles.map((b) => `${b.label || b.status?.host_label || "ec2"} server casu ${b.endpoint || SERVER_BASE + "/status.json"} inventory only, fetched_at=${b.fetched_at || "injected"} live=${b.live ?? "injected"}`).join("; ") || "server casu bundle missing"
        : "skipped by caller (--no-live); live state not checked, not claimed",
    },
    counts: { total: ranked.length, doctor_debt: debt.length, live: liveList.length, log_problems: logList.length, by_band: byBand, by_kind: byKind },
    problems: ranked,
  };
}

/**
 * advisory fix assignments from ranked problems. records only:
 * assignment names workpath/route/authority/proof/milestones and
 * status assigned-record-only. executing an assignment is a
 * separate workpath run under its own gates; advisory itself
 * performs no action beyond the audit record the caller appends.
 */
export function advisoryAssignments(problemsResult, opts = {}) {
  const limit = opts.limit ?? 25;
  const assignments = (problemsResult.problems || []).slice(0, limit).map((p, i) => ({
    assignment_id: `adv-${hash16([p.id, RULES_VERSION]).slice(0, 12)}`,
    rank: i + 1, problem_id: p.id, project: p.project, kind: p.kind,
    band_name: p.band_name, score: p.score,
    action: p.action, route: p.route, environment: p.environment,
    fix_workpath: p.fix_workpath, authority: p.authority,
    milestones: ["assigned (this record)",
      p.authority.notice_oz === "milestones"
        ? "fix autonomous in dev; inform oz at milestones"
        : p.authority.notice_oz === "at-start"
          ? "notice oz at fix start" + (p.authority.confirm_required ? "; confirmation required (flipped/boundary)" : "; no confirmation generally")
          : "inform oz immediately (prod/live)",
      "proof gathered", "doctor/live re-check", "audit outcome"],
    proof: p.proof, hard_gates: p.hard_gates,
    status: "assigned-record-only",
    provenance: p.provenance,
  }));
  return {
    generated_at: new Date().toISOString(),
    mode: "advisory assignments are records only; no execution, canonical, dns, or secrets action",
    rules_version: RULES_VERSION,
    authority_policy: DECISION_RULES.authority,
    counts: { assigned: assignments.length, total_problems: problemsResult.counts?.total ?? assignments.length },
    assignments,
  };
}
