#!/usr/bin/env bun
/**
 * casu admin panel — read/audit web representation interfacing casu core.
 * hosted: login required (oz 2026-12-22) — /login own page,
 * sensitive sections/payloads absent logged out, server
 * scripts/preview-server.py gates; local bun panel is loopback
 * read/audit only and says so. actions (oz 2026-12-21, wiring
 * oz 2026-12-22): gated catalog (PANEL_ACTIONS) — panel-side
 * immediate, vm-bound signed queue, schedules — login + confirm
 * step, audit-logged server-side, result in place, queue/results/
 * schedules/reports shown. no raw deploy/dns/secrets/canonical.
 * harness ledger audit tenant (oz 2026-12-22): explorer over the
 * harness infra report + ledger via session-gated
 * /api/harness-ledger.json; ui never holds a harness token.
 * agent settings (oz 2026-12-24): centralized configure section
 * for the local-agent node — persistent live ssh cap, ssh ttl
 * default/max, proposal expiry, queue limit/expiry — read/written
 * same-origin via GET/PUT /page/settings/<node>, session-gated
 * server-side (scripts/preview-server.py proxies to the casu-mcp
 * relay settings endpoint; contract {node_id, settings:{...},
 * updated_at, updated_by}). values render only from a live read,
 * never from defaults dressed as current.
 * data comes from casu library functions: status, doctor, explain/kb, workpaths.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { AUDIT_LOG, ROOT, WORKPATHS, doctor, explain, kbTopics, loadRegistry, status } from "./casu.js";
import { advisoryAssignments, collectProblems } from "./problems.js";
import { dnsReport, dnsSummarySync, loadProvider } from "./dns.js";
import { migrationPlan, WATCH_THRESHOLDS } from "./migration.js";
import { AUDIT_CSS, AUDIT_VIEWER_JS, renderAuditSection, setUnknownCollectorSink, sparkText } from "./audit-viewers.js";
export { renderAuditSection, sparkText };
import { esc, searchAttrs, unitSection, unitTabs, catalogReader, renderComponent, enhanceCatalog } from "./components.js";
import { createPanelSectionRegistry } from "./panel-sections.js";
import { list as queueList, counts as queueCounts } from "./queue.js";
import { listLimits } from "./limits.js";
import { list as progressList, aggregate as progressAggregate } from "./progress.js";

// progress aggregate (oz 2026-12-30): infra reads central
// records only — tx/doctor feed in as records, never read
// directly here. machine rows direct-query/push labeled,
// agent rows last-known + age. collapsible groups, paginated
// at 20 with the rest in a details fold; poll same-origin
// /api/progress.json only while the section is visible.
export function renderProgressSection(rows) {
  const agg = progressAggregate(rows || []);
  const page = (list) => list.slice(0, 20)
    .map((r) => renderComponent("progress-viewer", { report: r })).join("")
    + (list.length > 20
      ? `<details><summary>▸ ${list.length - 20} more</summary>${list.slice(20).map((r) => renderComponent("progress-viewer", { report: r })).join("")}</details>`
      : "");
  const group = (title, list, open) =>
    `<details${open ? " open" : ""}><summary>${title} (${list.length})</summary>${list.length ? page(list) : "<p>■ none</p>"}</details>`;
  return `<div data-progress-aggregate><p>■ ${agg.total} producers · ◆ machine ${agg.machine.length} · ■ agent ${agg.agent.length} · ● terminal ${agg.terminal.length}${agg.stale ? ` · ◆ stale ${agg.stale}` : ""} <span class="muted" data-progress-live></span></p>`
    + group("◆ machine — realtime/direct-query", agg.machine, true)
    + group("■ agent — last-known", agg.agent, true)
    + group("● terminal", agg.terminal, false)
    + `<script>(function(){var el=document.querySelector("[data-progress-live]");if(!el)return;var t=null;function poll(){if(document.hidden)return;fetch("/api/progress.json").then(function(r){return r.json()}).then(function(d){if(d&&d.ok){el.textContent="· central "+d.records.length+" records, fetched "+new Date().toLocaleTimeString()}}).catch(function(){el.textContent="· central unreachable, showing build snapshot"})}
var sec=el.closest("[data-panel-section]");function arm(){if(t)return;t=setInterval(poll,15000);poll()}
if(sec&&"IntersectionObserver" in window){new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting)arm();else if(t){clearInterval(t);t=null}})}).observe(sec)}else arm()})()</script></div>`;
}
import { PANEL_ACTION_REGISTRY } from "./panel-actions.js";
import { renderErrorsSection, report as reportError } from "./errors.js";
import { renderLogsSection } from "./logs.js";
// unknown collector: loud notice + failover (oz 2026-12-28);
// server side also lands in central errors store as warning.
setUnknownCollectorSink((message) =>
  reportError({ surface: "panel-audit", kind: "unknown-collector", message, severity: "warning" }));
import { renderLifecycleSection } from "./tx-lifecycle.js";
import { list as txList } from "./transactions.js";
import { dashboardSummary, renderDashboardSection } from "./dashboard.js";
import { renderEstateSection, renderAdminMountSection } from "./estate.js";
import { AWS_PANEL_JS, renderAwsSection } from "./aws-panel.js";
export { createPanelSectionRegistry };
export { esc, searchAttrs, unitSection, unitTabs, catalogReader };

/** environment/gate policy summary, spec section 8. casu enforces, projects do not move goalposts. */
export const ENVIRONMENTS = [
  { name: "development/dev", deploys: "unlimited", tests: "minor nag flag", docs: "minor nag flag", promotion: "dev to preview: oz approves" },
  { name: "preview", deploys: "candidate", tests: "flag, generous deadline", docs: "flag, generous deadline", promotion: "preview to prod: allowed, no blockers" },
  { name: "production/prod", deploys: "canonical, strict", tests: "failing tests always block", docs: "missing/stale docs + embed/og metadata immediate block", promotion: "flipped preview is prod-facing" },
];

/** tab layout (oz 2026-12-21, cpanel-like): sections are tabs,
 * cards inside tabs; slug per tab, spa pushState routing, mobile
 * slide-in hamburger nav. search spans all tabs. full app shell
 * (oz 2026-12-21 00:38 cst): 100vw x 100vh, left tab bar anchored
 * full height with search at its top, content fills the rest.
 * sections are registry declarations (PANEL_SECTIONS manifest
 * below, infra seed 1 slice 2); menu/routing/search derive. */


/** generated time in oz local time (america/chicago), plain label
 * for header/footer chrome (oz 2026-12-22: no snapshot/registry/
 * filesystem narration in production ui). */
export function localTimeLabel(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "unknown";
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago",
    month: "short", day: "numeric", year: "numeric", hour: "numeric",
    minute: "2-digit", timeZoneName: "short" }).format(d).toLowerCase();
}

/** bytes -> human size for rendered tables/cards. */
export function humanBytes(n) {
  if (typeof n !== "number" || !isFinite(n)) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = Math.abs(n), i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${n < 0 ? "-" : ""}${i === 0 ? Math.round(v) : v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}
/** meminfo value ("931292 kB") or kibibytes -> human size. */
export function humanKb(v) {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return isFinite(n) ? humanBytes(n * 1024) : "—";
}

/** kb entry: frontmatter title/summary when present, else first
 * heading / first paragraph. body excludes the frontmatter block. */
export function kbEntry(topic, text) {
  let body = String(text || ""), title = "", summary = "";
  const fm = body.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fm) {
    body = body.slice(fm[0].length);
    const field = (name) => {
      const m = fm[1].match(new RegExp(`^${name}:\\s*(.*(?:\n[ \\t]+.*)*)`, "m"));
      return m ? m[1].replace(/\n[ \t]+/g, " ").trim().replace(/^['"]|['"]$/g, "") : "";
    };
    title = field("title"); summary = field("summary");
  }
  const heading = body.match(/^#\s+(.+)$/m);
  if (!title) title = heading ? heading[1].trim() : topic.replace(/-/g, " ");
  if (heading && heading[1].trim() === title)
    body = body.replace(heading[0], "").replace(/^\n+/, "");
  if (!summary) {
    const para = body.split(/\n\s*\n/).map((x) => x.trim())
      .find((x) => x && !x.startsWith("#") && !x.startsWith("```") && !x.startsWith("|"));
    summary = para ? para.replace(/\s+/g, " ").replace(/[*_`]/g, "") : "";
  }
  if (summary.length > 180) summary = summary.slice(0, 177).trimEnd() + "…";
  return { topic, title, summary, body };
}

/** small safe markdown subset for the kb reader: escape first,
 * then headings/lists/tables/code fences/blockquote/hr + inline
 * code/bold/italic/links (http/https/mailto/root/hash only). */
export function renderMarkdown(md) {
  const inline = (t) => esc(t)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+|mailto:[^)\s]+|\/#?[^)\s]*|#[^)\s]*)\)/g,
      '<a href="$2">$1</a>');
  const lines = String(md || "").split("\n");
  const out = []; let i = 0;
  const isTableRow = (l) => /^\s*\|.*\|\s*$/.test(l);
  const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      const buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++; out.push(`<pre>${esc(buf.join("\n"))}</pre>`); continue;
    }
    if (!line.trim()) { i++; continue; }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) { const n = Math.min(6, h[1].length + 2);
      out.push(`<h${n}>${inline(h[2].trim())}</h${n}>`); i++; continue; }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { out.push("<hr>"); i++; continue; }
    if (isTableRow(line) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      const head = cells(line); i += 2; const rows = [];
      while (i < lines.length && isTableRow(lines[i])) rows.push(cells(lines[i++]));
      out.push(`<div class="table-scroll" role="region" aria-label="table, scrolls in place if needed" tabindex="0"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td data-label="${esc(head[r.indexOf(c)] || "")}">${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line); const items = [];
      while (i < lines.length && (/^\s*[-*+]\s+/.test(lines[i]) || /^\s*\d+[.)]\s+/.test(lines[i]) || /^\s{2,}\S/.test(lines[i]))) {
        if (/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]))
          items.push(lines[i].replace(/^\s*([-*+]|\d+[.)])\s+/, ""));
        else if (items.length) items[items.length - 1] += " " + lines[i].trim();
        i++;
      }
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag}>${items.map((x) => `<li>${inline(x)}</li>`).join("")}</${tag}>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ""));
      out.push(`<blockquote>${inline(buf.join(" "))}</blockquote>`); continue;
    }
    const buf = [line.trim()]; i++;
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|>\s?|\s*[-*+]\s|\s*\d+[.)]\s)/.test(lines[i]) && !isTableRow(lines[i]))
      buf.push(lines[i++].trim());
    out.push(`<p>${inline(buf.join(" "))}</p>`);
  }
  return out.join("\n");
}


/** read last audit records from append-only jsonl. malformed lines skipped, counted. */
export function readAudit(log = AUDIT_LOG, limit = 50) {
  if (!existsSync(log)) return { entries: [], malformed: 0 };
  let malformed = 0;
  const entries = [];
  for (const line of readFileSync(log, "utf8").split("\n").filter(Boolean)) {
    try { entries.push(JSON.parse(line)); } catch { malformed++; }
  }
  return { entries: entries.slice(-limit).reverse(), malformed };
}

/**
 * collect panel data from casu core functions. injectable registry/audit for tests.
 * read-only: doctor audit append is not requested here.
 */
export function collectPanelData(opts = {}) {
  const registry = opts.registry || loadRegistry(opts.registryPath);
  const doc = doctor(registry, opts.doctorOpts || {});
  const gitDiscordKinds = ["not-in-git", "git-no-remote", "git-unpushed", "git-remote-mismatch", "discord-git-logging-unverified", "discord-git-logging-missing"];
  return {
    generated_at: new Date().toISOString(),
    mode: "login required",
    status: status(registry),
    doctor: doc,
    // dns read/report (oz 2026-12-22): handler/publish pass the
    // async dnsReport; sync collect labels resolution unchecked.
    dns: opts.dns || dnsSummarySync({ projects: registry.projects }),
    gitDiscord: doc.ledger.filter((l) => gitDiscordKinds.includes(l.kind)),
    workpaths: Object.entries(WORKPATHS).map(([name, w]) => ({ name, ...w })),
    kb: kbTopics().map((topic) => ({ topic, text: explain(topic).text || "" })),
    audit: readAudit(opts.auditLog || AUDIT_LOG, opts.auditLimit || 50),
    progress: opts.progress ?? (() => { try { return progressList(); } catch { return []; } })(),
    environments: ENVIRONMENTS,
    rag: (() => { // public-safe: casu corpus counts only, never wiki titles/counts
      try {
        const idx = JSON.parse(readFileSync(opts.ragIndex || process.env.CASU_RAG_INDEX || join(homedir(), ".cache/casu/rag-index.json"), "utf8"));
        return { indexed_at: idx.meta?.indexed_at || idx.indexed_at || null,
          casu_nodes: idx.meta?.counts?.casu ?? idx.counts?.casu ?? null,
          embeddings: idx.meta?.embeddings?.status || idx.embeddings?.status || "unknown",
          model: idx.meta?.embeddings?.model || idx.embeddings?.model || null };
      } catch { return { indexed_at: null, casu_nodes: null, embeddings: "unavailable", model: null }; }
    })(),
    watch_thresholds: WATCH_THRESHOLDS,
    actions: PANEL_ACTIONS.map((a) => a.id),
    hostAudit: opts.hostAudit || null,
    registryDoctor: opts.registryDoctor || null,
    aws: opts.aws ?? (() => { // build fallback; hosted panel fetches live at request time
      try { return JSON.parse(readFileSync(opts.awsBudgetFile || process.env.CASU_AWS_BUDGET_FILE || join(homedir(), ".cache/casu/aws-budget.json"), "utf8")); }
      catch { return null; } })(),
    server: opts.server || null,
    server_cloudzy: opts.serverCloudzy || null,
    migration: migrationPlan(registry, { ec2: opts.server || null, cloudzy: opts.serverCloudzy || null }),
    problems: (() => { const bundles = [opts.server, opts.serverCloudzy].filter(Boolean);
      const r = collectProblems({ doctorResult: doc, registry, serverBundles: bundles, live: bundles.length > 0 });
      return { ...r, readme_freshness: doc.readme_freshness || null, readme_lint: doc.readme_lint || null, problems: r.problems.slice(0, 25), shown: Math.min(25, r.problems.length),
        advisory: advisoryAssignments(r, { limit: 10 }) }; })(),
  };
}

const list = (items) => `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`;
const counts = (obj) => Object.entries(obj || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v}`).join(" · ") || "none";


/** render live server bundle: plain status line + cards + expandable
 * tables. data oz acts on only — no endpoint/source/auth narration,
 * whatever strings the bundle carries (oz 2026-12-23). */
export function renderLiveServer(server, label = "ec2") {
  if (!server) return `<p class="muted">▲ ${esc(label)} unavailable</p>`;
  const st = server.status || server;
  const structure = server.structure?.items || [];
  const processes = Object.entries(server.processes?.by_name || {}).sort((a,b)=>b[1]-a[1]).slice(0,20);
  const stores = server.stores?.items || [];
  const logs = server.logs?.items || [];
  const host = st.host || {};
  const mem = host.memory || {};
  const failed = st.units_failed || [];
  const when = st.generated_at || server.fetched_at || "";
  const fileCatalog = (items, kind) => catalogReader(`${label}-${kind}`, items.map((i) => ({
    id: `${i.project}/${i.file}`, title: i.file,
    summary: `${i.project} · ${humanBytes(i.bytes)}`,
    search: `${label} ${kind}`,
    body: `<div class="compact-detail"><div><b>project</b>${esc(i.project)}</div><div><b>size</b>${esc(humanBytes(i.bytes))}</div><div><b>updated</b>${esc(i.mtime ? localTimeLabel(i.mtime) : "—")}</div></div>`,
  })));
  return `<p>● live${when ? ` · ${esc(localTimeLabel(when))}` : ""} · load/core ${esc(typeof host.load_per_core === "number" ? Math.round(host.load_per_core * 100) + "%" : "—")} · units running ${esc(st.units_running ?? "—")} · ${failed.length ? `▲ failed: ${esc(failed.join(", "))}` : "● no failed units"}</p>
<div class="stat-strip">
<div class="stat"><b>${esc(st.structure_count ?? structure.length)}</b><span>hosted structure</span></div>
<div class="stat"><b>${esc(st.processes_total ?? server.processes?.total ?? "")}</b><span>processes</span></div>
<div class="stat"><b>${esc(st.stores_count ?? stores.length)}</b><span>state stores</span></div>
<div class="stat"><b>${esc(st.logs_count ?? logs.length)}</b><span>log files</span></div>
<div class="stat"><b>${esc((host.loadavg||[]).map((n)=>Number(n).toFixed(2)).join(" · "))}</b><span>host load · disk free ${esc(typeof host.disk_free_ratio === "number" ? Math.round(host.disk_free_ratio * 100) + "%" : "—")}</span></div>
<div class="stat"><b>${esc(humanKb(host.mem_available_kb ?? mem.MemAvailable))}</b><span>memory available of ${esc(humanKb(host.mem_total_kb ?? mem.MemTotal))} · ${esc(humanKb(mem.MemFree))} free</span></div></div>
${unitTabs(label, [
    { id: "structure", label: `structure (${structure.length})`, body: catalogReader(`${label}-structure`, structure.map((i) => ({
      id: i.name, title: i.name, summary: (i.units || []).join(", ") || (i.markers || []).join(", "),
      search: `${label} structure ${(i.markers||[]).join(" ")} ${(i.units||[]).join(" ")}`,
      body: `<div class="compact-detail"><div><b>markers</b>${esc((i.markers||[]).join(", ") || "—")}</div><div><b>units</b>${esc((i.units||[]).join(", ") || "—")}</div><div><b>data</b>${i.has_data?"● yes":"—"}</div></div>`,
    }))) },
    { id: "processes", label: `processes (top ${processes.length})`, body: catalogReader(`${label}-processes`, processes.map(([k,v]) => ({
      id: k, title: k, summary: `${v}`, search: `${label} process`,
      body: `<p>${v} processes</p>`,
    }))) },
    { id: "stores", label: `stores (${stores.length})`, body: fileCatalog(stores, "store") },
    { id: "logs", label: `logs (${logs.length})`, body: fileCatalog(logs, "log") },
  ])}`;
}


/** render ranked problems/advisory section. records only, no actions; shape+text labels. */
export function renderProblems(problems) {
  if (!problems) return `<p class="muted">▲ problems unavailable</p>`;
  const ranked = catalogReader("problems", (problems.problems || []).map((p, i) => ({
    id: `${i}-${p.project}-${p.kind}`, title: `${p.project} · ▲ ${p.kind}`,
    summary: `band ${p.band} ${p.band_name} · score ${p.score}`,
    search: `problem ${p.action} ${p.route} ${p.fix_workpath}`,
    body: `<div class="compact-detail"><div><b>detail</b>${esc(p.detail || "—")}</div><div><b>action/route</b>${esc(p.action)}/${esc(p.route)}</div><div><b>authority</b>${esc(p.authority?.mode || "—")}</div><div><b>fix workpath</b>${esc(p.fix_workpath)}</div></div>`,
  })));
  const adv = (problems.advisory?.assignments || []).map((a) => `<li ${searchAttrs(`advisory ${a.project} ${a.kind} ${a.action} ${a.route} ${a.status}`)}>#${a.rank} ${esc(a.assignment_id)} ${esc(a.project)} ${esc(a.kind)} → ${esc(a.action)}/${esc(a.route)} (${esc(a.authority.mode)}, notice ${esc(a.authority.notice_oz)}${a.authority.confirm_required ? ", confirm" : ""}) · ${esc(a.status)}</li>`).join("");
  const rf = problems.readme_freshness;
  const rl = problems.readme_lint;
  const lintLine = rl ? `<p>◆ readme lint: ${rl.checked} checked · ${rl.clean} clean (${rl.clean_percent}%)${rl.flagged ? ` · ▲ ${rl.flagged} flagged (${rl.flagged_percent}%) · ${esc(counts(rl.by_rule))}` : ""}</p>` : "";
  const readmeLine = rf ? `<p>◆ readme freshness: ${rf.checked} checked · ${rf.fresh} fresh (${rf.fresh_percent}%)${rf.stale ? ` · ▲ ${rf.stale} stale (${rf.stale_percent}%)` : ""}${rf.overridden ? ` · ${rf.overridden} overridden` : ""}${rf.missing ? ` · ▲ ${rf.missing} missing` : ""}</p>` : "";
  return `${readmeLine}${lintLine}<p>${problems.counts.total} problems · doctor debt ${problems.counts.doctor_debt} · live ${problems.counts.live} · bands ${esc(counts(problems.counts.by_band))}</p>
${unitTabs("problems", [
    { id: "ranked", label: `top ${problems.shown}`, body: ranked },
    { id: "advisory", label: `advisory (${(problems.advisory?.assignments || []).length})`, body: `<ul>${adv}</ul>` },
  ])}`;
}

/** render dns read/report section (oz 2026-12-22): zone vs
 * registry expected, missing/conflict by name, unprovisioned
 * state. read-only; mutations stay cli/driver gated. */
export function renderDns(dns) {
  if (!dns) return `<p class="muted">▲ dns report unavailable</p>`;
  const c = dns.counts || {};
  const mark = { present: "● present", missing: "▲ missing",
    conflict: "▲ conflict", unchecked: "◆ unchecked" };
  const records = catalogReader("dns-records", (dns.rows || []).map((r) => ({
    id: `${r.name}-${r.type}`, title: r.name,
    summary: `${r.type} · ${mark[r.status] || r.status}`,
    search: `dns ${r.expected}`,
    body: `<div class="compact-detail"><div><b>expected</b>${esc(r.expected)}</div><div><b>actual</b>${esc((r.actual || []).join(", ") || "—")}</div><div><b>status</b>${esc(mark[r.status] || r.status)}</div></div>`,
  })));
  const extra = dns.extra == null
    ? `<p class="muted">◆ other zone records unknown — zone unchecked</p>`
    : catalogReader("dns-extra", dns.extra.map((r) => ({
        id: `${r.name}-${r.type}-${r.value}`, title: r.name,
        summary: `${r.type} · ttl ${r.ttl}`, search: "dns other",
        body: `<div class="compact-detail"><div><b>value</b>${esc(r.value)}</div><div><b>ttl</b>${esc(r.ttl)}</div></div>`,
      })));
  return `<p ${searchAttrs("dns provisioned porkbun credentials zone")}>${dns.provisioned
      ? `● dns provisioned via ${esc(dns.provider || "porkbun")}`
      : `▲ dns unprovisioned — no porkbun credentials; zone unchecked`} · zone ${esc(dns.zone)} · ${esc(c.expected ?? "?")} expected records · ● ${esc(c.present ?? "?")} present · ▲ ${esc(c.missing ?? "?")} missing · ▲ ${esc(c.conflict ?? "?")} conflict · ◆ ${esc(c.unchecked ?? "?")} unchecked · ${esc(c.wildcard_covered ?? "?")} dev/preview hosts wildcard-covered${c.zone_records != null ? ` · ${esc(c.zone_records)} zone records` : ""}</p>
${dns.provider_error ? `<p class="muted">▲ provider error: ${esc(dns.provider_error)}</p>` : ""}
${unitTabs("dns", [
    { id: "records", label: `expected by registry (${(dns.rows || []).length})`, body: records },
    { id: "extra", label: dns.extra == null ? "everything else in zone" : `everything else in zone (${dns.extra.length})`, body: extra },
    { id: "edit", label: "edit zone records", body: `<p id="dns-status">◆ loading zone records…</p><p><button type="button" id="dns-refresh">◆ refresh</button></p><div id="dns-editor"></div>` },
  ])}`;
}

/** render stage4 hosts/migration section. plan only, source labels, triggers/guardrails. */
export function renderMigration(mig) {
  if (!mig) return `<p class="muted">▲ migration plan unavailable</p>`;
  const waves = catalogReader("migration-waves", mig.waves.map((w) => ({
    id: String(w.wave), title: `${w.wave} · ${w.name}`,
    summary: Array.isArray(w.items) ? `${w.items.length} items` : String(w.items),
    search: `migration wave ${Array.isArray(w.items) ? w.items.join(" ") : w.items}`,
    body: `<div class="compact-detail"><div><b>items</b>${esc(Array.isArray(w.items) ? w.items.join(", ") : w.items)}</div><div><b>proof</b>${esc(w.proof)}</div></div>`,
  })));
  const te = mig.trigger_evaluation;
  const guard = (te.ec2_guardrails?.checks || []).map((c) => `<li ${searchAttrs(`guardrail ${c.id} ${c.detail}`)}>${c.ok ? "●" : "▲"} ${esc(c.id)}: ${esc(c.detail)}</li>`).join("");
  const fired = (te.fired || []).map((f) => typeof f === "string" ? f : f.id || JSON.stringify(f));
  const watch = (te.watch || []).map((f) => typeof f === "string" ? f : f.id || JSON.stringify(f));
  return `<p>hosting ${esc(counts(mig.inventory.counts))}</p>
<p><strong>trigger:</strong> ${esc(te.verdict)}${fired.length ? ` · ▲ fired: ${esc(fired.join(", "))}` : ""}${watch.length ? ` · ◆ watch: ${esc(watch.join(", "))}` : ""}</p>
${unitTabs("migration", [
    { id: "waves", label: "waves", body: waves },
    { id: "guardrails", label: "ec2 guardrails", body: `<ul>${guard || "<li>▲ ec2 status unavailable</li>"}</ul>` },
  ])}
<p class="muted">rollback: ${esc(mig.rollback)}</p>`;
}



/** auth ui state matrix (oz 2026-12-19 19:28 cst; revised oz
 * 2026-12-22 iphone): enrolled is a store-wide count, not this
 * device — 2 enrolled elsewhere hid enroll on the phone and the
 * allowlist picker offered nothing selectable. logged in: enroll
 * (this device) + log out always, passcode field hidden entirely.
 * logged out: discoverable passkey login (empty allowCredentials,
 * platform offers only this host's passkey; rp is the property host, oz 2026-12-22) + passcode
 * fallback, regardless of store count. self-contained: source is
 * inlined into panel + login scripts verbatim. */
export function authUiState(authed, enrolled, configured) {
  if (configured === false) return { showPasscodeField: false, buttons: [], status: "▲ auth not configured" };
  if (authed) return { showPasscodeField: false, buttons: ["enroll", "logout"],
    status: enrolled > 0 ? `● logged in · ${enrolled} passkey${enrolled === 1 ? "" : "s"} enrolled for this host` : "● logged in · no passkey enrolled for this host" };
  return { showPasscodeField: true, buttons: ["passcode", "passkey"], status: "▲ locked" }; // oz 2026-12-22 login order: passcode entry, unlock passcode beneath, passkey second
}

/** auth section: state-aware controls, all hidden until status known
 * so no wrong-state flash. hosted panel + payloads login-gated
 * server-side (oz 2026-12-22); this section is the login surface. */
export function renderAuthSection() {
  return `<section aria-label="auth"><h2>◆ auth</h2>
<p class="muted">status: <strong id="auth-status">checking…</strong></p>
<div id="auth-passcode-field" hidden>
<label class="auth-label" for="auth-passcode">passcode</label>
<input id="auth-passcode" type="password" autocomplete="current-password" placeholder="passcode" enterkeyhint="go">
</div>
<div class="auth-actions">
<button id="auth-passcode-login" type="button" hidden>◆ unlock with passcode</button>
<button id="auth-passkey-login" type="button" hidden>◆ unlock with passkey</button>
<button id="auth-passkey-enroll" type="button" hidden>◆ enroll passkey on this device</button>
<button id="auth-logout" type="button" hidden>◆ log out</button>
</div>
<p class="auth-note" id="auth-note" role="status" aria-live="polite"></p></section>`;
}

/** login page (oz 2026-12-22): own /login slug, the only surface
 * served logged out — no sensitive sections, no panel payload.
 * discoverable passkey login + passcode fallback; logged in here
 * shows enroll-this-device + log out + open panel. ?next=<tab>
 * returns to that tab after login (slug allowlisted client-side,
 * server only ever redirects to /login?next=<tab slug>). */
export function renderLoginHtml(opts = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>casu admin panel — login</title>
<meta name="description" content="casu admin panel login: passkey or passcode.">
<link rel="canonical" href="https://infra.casuconsulto.click/login">
<meta property="og:title" content="casu admin panel — login">
<meta property="og:description" content="casu admin panel login: passkey or passcode.">
<meta property="og:url" content="https://infra.casuconsulto.click/login">
<meta property="og:image" content="https://infra.casuconsulto.click/assets/og.png">
<meta property="og:image:alt" content="casu admin panel wordmark on dark glitch-dot grid">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="casu admin panel — login">
<meta name="twitter:description" content="casu admin panel login: passkey or passcode.">
<meta name="twitter:image" content="https://infra.casuconsulto.click/assets/og.png">
<meta name="twitter:image:alt" content="casu admin panel wordmark on dark glitch-dot grid">
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/assets/icon-192.png">
<link rel="manifest" href="/assets/manifest.webmanifest">
<meta name="theme-color" content="#0d1014">
<style>
*{box-sizing:border-box}[hidden]{display:none!important}
html,body{max-width:100%;overflow-x:hidden}
body{margin:0;background:#0d1014;color:#eee;font:16px/1.5 system-ui,sans-serif}
main{width:min(560px,100vw);margin:0 auto;padding:28px 18px 48px}
h1{font-size:28px;overflow-wrap:normal;word-break:normal}
.muted{opacity:.75}
.auth-label{display:block;font-weight:700;margin:18px 0 8px}
#auth-passcode{width:100%;min-height:58px;padding:14px 16px;font-size:18px;border:2px solid #555;border-radius:12px;background:#181818;color:#eee}
.auth-actions{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;margin:16px 0}
.auth-actions button,.open-panel{display:block;width:100%;max-width:100%;min-height:58px;padding:14px 18px;font:inherit;font-size:18px;font-weight:700;text-align:left;cursor:pointer;background:#0f8;color:#06130c;border:2px solid #0f8;border-radius:12px;touch-action:manipulation;overflow-wrap:normal;word-break:normal;text-decoration:none}
.auth-actions button:disabled{cursor:not-allowed;opacity:.45;background:#333;color:#eee;border-color:#777}
.auth-actions button:focus-visible,#auth-passcode:focus-visible,.open-panel:focus-visible{outline:3px solid #ff0;outline-offset:3px}
.auth-note{min-height:1.5em;font-weight:700}
.under-dev{margin:0 0 18px;padding:10px 14px;border:2px dashed #0f8;border-radius:12px;font-weight:700}
@media(prefers-color-scheme:light){body{background:#f7f7f2;color:#111}#auth-passcode{background:#fff;color:#111}}
</style></head><body><main>
${opts.preview ? `<div class="under-dev" aria-label="preview">◆ preview</div>` : ""}
<h1>casu admin panel — login</h1>
${renderAuthSection()}
<a class="open-panel" id="open-panel" href="/overview" hidden>■ open panel</a>
</main><script>
const $=id=>document.querySelector(id);
const authNote=$('#auth-note'),authStatusEl=$('#auth-status');
const authButtons={passcode:$('#auth-passcode-login'),passkey:$('#auth-passkey-login'),enroll:$('#auth-passkey-enroll'),logout:$('#auth-logout')};
let authed=false,enrolled=0,configured=true,statusKnown=false;
const authUiState=${authUiState.toString()};
const TAB_IDS=${JSON.stringify(PANEL_TAB_IDS)};
const nextTab=(()=>{const n=new URLSearchParams(location.search).get('next')||'';const legacy={environments:'reference',workpaths:'reference',kb:'reference'};return TAB_IDS.includes(n)?n:(legacy[n]||'overview');})();
$('#open-panel').href='/'+nextTab;
const b64uToBuf=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0)).buffer;
const bufToB64u=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
function setAuthButtons(busy=false){
  const st=statusKnown?authUiState(authed,enrolled,configured):{showPasscodeField:false,buttons:[]};
  $('#auth-passcode-field').hidden=!st.showPasscodeField;
  for(const name of Object.keys(authButtons)){
    const b=authButtons[name],show=st.buttons.includes(name);
    b.hidden=!show;b.disabled=busy||!show;b.setAttribute('aria-busy',busy?'true':'false');
  }
  $('#open-panel').hidden=!(statusKnown&&authed);
}
async function fetchJson(url,opts={},timeoutMs=10000){
  const ctl=new AbortController();const timer=setTimeout(()=>ctl.abort(),timeoutMs);
  try{const r=await fetch(url,{...opts,signal:ctl.signal});let d={};try{d=await r.json();}catch(e){}
    return {r,d};}finally{clearTimeout(timer);}
}
async function authStatus(){
  try{const {r,d}=await fetchJson('/api/auth');
    if(!r.ok)throw new Error('auth status HTTP '+r.status);
    authed=!!d.authed;enrolled=Number(d.auth&&d.auth.enrolled_by_rp&&d.auth.enrolled_by_rp[location.hostname]||0);configured=!!(d.auth&&d.auth.configured);statusKnown=true;
    authStatusEl.textContent=authUiState(authed,enrolled,configured).status;
  }catch(e){authed=false;configured=true;statusKnown=true;authStatusEl.textContent='▲ status unavailable: '+(e.name==='AbortError'?'request timed out':e.message);}
  setAuthButtons(false);
}
async function passkeyCall(action,extra={}){const {r,d}=await fetchJson('/api/auth/passkey',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,...extra})});
  if(!r.ok)throw new Error(d.error||('HTTP '+r.status));return d;}
async function passcodeLogin(){
  const code=$('#auth-passcode').value.trim();
  if(!code){authNote.textContent='▲ enter passcode first';$('#auth-passcode').focus();return;}
  setAuthButtons(true);authNote.textContent='◆ checking passcode…';
  try{const {r,d}=await fetchJson('/api/auth',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({passcode:code})});
    if(r.ok){authNote.textContent='● logged in';$('#auth-passcode').value='';location.assign('/'+nextTab);return;}
    authNote.textContent='▲ unauthorized — passcode not accepted (HTTP '+r.status+(d.error?': '+d.error:'')+')';
  }catch(e){authNote.textContent='▲ passcode request failed: '+(e.name==='AbortError'?'request timed out':e.message);}
  await authStatus();
}
$('#auth-passcode-login').addEventListener('click',passcodeLogin);
$('#auth-passcode').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();passcodeLogin();}});
$('#auth-passkey-login').addEventListener('click',async()=>{setAuthButtons(true);authNote.textContent='◆ waiting for passkey…';try{
  const d=await passkeyCall('login-options');const o=d.options;
  o.challenge=b64uToBuf(o.challenge);o.allowCredentials=(o.allowCredentials||[]).map(c=>({type:c.type,id:b64uToBuf(c.id),transports:c.transports||['internal','hybrid']}));
  const cred=await navigator.credentials.get({publicKey:o});
  await passkeyCall('login',{token:d.token,credential:{id:cred.id,response:{clientDataJSON:bufToB64u(cred.response.clientDataJSON),authenticatorData:bufToB64u(cred.response.authenticatorData),signature:bufToB64u(cred.response.signature)}}});
  authNote.textContent='● logged in';location.assign('/'+nextTab);return;
}catch(e){authNote.textContent='▲ passkey login failed: '+e.message;}await authStatus();});
$('#auth-passkey-enroll').addEventListener('click',async()=>{setAuthButtons(true);authNote.textContent='◆ waiting to enroll passkey…';try{
  const d=await passkeyCall('register-options');const o=d.options;
  o.challenge=b64uToBuf(o.challenge);o.user.id=b64uToBuf(o.user.id);
  o.excludeCredentials=(o.excludeCredentials||[]).map(c=>({type:c.type,id:b64uToBuf(c.id),transports:c.transports||['internal','hybrid']}));
  const cred=await navigator.credentials.create({publicKey:o});
  const out=await passkeyCall('register',{token:d.token,label:navigator.platform||'',transports:(cred.response.getTransports?cred.response.getTransports():[]),credential:{id:cred.id,response:{clientDataJSON:bufToB64u(cred.response.clientDataJSON),attestationObject:bufToB64u(cred.response.attestationObject)}}});
  authNote.textContent=out.already?'● that passkey is already enrolled':'● passkey enrolled on this device';
}catch(e){authNote.textContent='▲ enroll failed: '+e.message+' — if this device/provider already holds an enrolled passkey, it cannot enroll twice';}await authStatus();});
$('#auth-logout').addEventListener('click',async()=>{setAuthButtons(true);try{
  const {r}=await fetchJson('/api/auth',{method:'DELETE'});
  authNote.textContent=r.ok?'◆ logged out':'▲ log out failed (HTTP '+r.status+')';
}catch(e){authNote.textContent='▲ log out failed: '+e.message;}await authStatus();});
setAuthButtons(false);
authStatus();
</script></body></html>`;
}

/** actions catalog (oz 2026-12-21, wiring oz 2026-12-22): dispatch
 * table in panel-actions.js (seed 1 slice 3); ids mirror
 * scripts/preview-server.py ACTION_CATALOG (tests pin both lists).
 * kind panel = immediate on the panel host, vm = signed request
 * queued for the vm runner, schedule = panel-side schedule
 * management. login + confirm required, audit-logged server-side. */
export const PANEL_ACTIONS = PANEL_ACTION_REGISTRY.actions;
export const ACTION_TAB_LABELS = Object.fromEntries(PANEL_ACTIONS.map((a) => [a.id, a.tabLabel || a.id]));
export const PANEL_SCHEDULABLE = PANEL_ACTIONS.filter((a) => a.scheduleOrder)
  .sort((a, b) => a.scheduleOrder - b.scheduleOrder).map((a) => a.id);
export const PANEL_COLLECTORS = ["specs", "memory", "cpu", "load", "uptime", "storage", "storage-audit", "historical"];
export const getPanelAction = (id) => PANEL_ACTION_REGISTRY.get(id);
export const dispatchPanelAction = (id, ctx, role) => PANEL_ACTION_REGISTRY.dispatch(id, ctx, role);

/** actions tab: cards inside tab, confirm step per action, result in
 * place (aria-live). buttons start disabled until auth status known
 * and logged in; server enforces login + confirm regardless.
 * queue/results/schedules/reports load from GET /api/actions. */
export function renderActionsSection() {
  const collectorBoxes = PANEL_COLLECTORS.map((c) =>
    `<label class="action-check"><input type="checkbox" data-action-collector value="${c}"${c === "storage-audit" ? "" : " checked"}> ${c}${c === "storage-audit" ? " ▲ heavy" : ""}</label>`).join("");
  const card = (a, extra = "") => `<div class="card wide action-card${a.id === "audit-run" ? " action-active" : ""}" data-action-card="${a.id}" ${searchAttrs(`action ${a.id} ${a.label} ${a.detail}`)}>
<h3>${esc(a.label)}</h3><p>${esc(a.detail)}</p>${extra}
<div class="action-actions">
<button type="button" class="action-run" data-action-run="${a.id}" disabled>◆ ${esc(a.id)}…</button>
</div>
<div class="action-confirm" data-action-confirm="${a.id}" hidden>
<p><strong>confirm:</strong> <span data-action-confirm-text="${a.id}"></span></p>
<div class="action-actions">
<button type="button" class="action-go" data-action-go="${a.id}">● confirm and run</button>
<button type="button" class="action-cancel" data-action-cancel="${a.id}">▲ cancel</button>
</div></div>
<p class="action-result" data-action-result="${a.id}" role="status" aria-live="polite"></p>
</div>`;
  const hostSelect = (id, both) => `<select id="${id}"><option value="cloudzy">cloudzy</option><option value="ec2">ec2</option>${both ? `<option value="both">both</option>` : ""}</select>`;
  return `<div class="unit-tabbar action-tabbar" role="tablist" aria-label="actions">${PANEL_ACTIONS.map((a) => `<button type="button" role="tab" data-action-tab="${a.id}" title="${esc(a.id)}" aria-selected="${a.id === "audit-run"}">${esc(ACTION_TAB_LABELS[a.id] || a.id)}</button>`).join("")}</div>
<p class="muted unit-auth-state" id="actions-auth-state" role="status">▲ checking login…</p>
<div class="cards action-cards">
${PANEL_ACTIONS.map((act) => card(act, dispatchPanelAction(act.id, { hostSelect, collectorBoxes, schedulable: PANEL_SCHEDULABLE }))).join("\n")}
</div>
<details ${searchAttrs("actions queue pending requests")}><summary>◆ queue</summary>
<p class="action-result" id="actions-queue" role="status" aria-live="polite">▲ login required</p></details>
<details ${searchAttrs("actions results completed")}><summary>● results</summary>
<p class="action-result" id="actions-results" role="status" aria-live="polite">▲ login required</p></details>
<details ${searchAttrs("actions schedules scheduled next run cadence")} open><summary>◆ schedules</summary>
<div id="actions-schedules" role="status" aria-live="polite"><p class="action-result">▲ login required</p></div></details>
<details ${searchAttrs("actions reports infra report generate")}><summary>■ reports</summary>
<p class="action-result" id="actions-reports" role="status" aria-live="polite">▲ login required</p></details>
<details ${searchAttrs("actions audit log recent panel-action")}><summary>■ recent action audit</summary>
<p class="action-result" id="actions-audit" role="status" aria-live="polite">▲ login required</p></details>`;
}

/** agent settings fields (oz 2026-12-24): the relay contract's
 * settings object, grouped for the expandable settings pattern
 * (details groups, one save for the whole node). ranges are the
 * panel-side sanity bounds; the relay/agent remains the final
 * validator and its refusal renders as-is. default is the value
 * a fresh node starts from (live ssh cap 3, oz 2026-12-24) —
 * shown as a hint only, never prefilled as if current. */
export const AGENT_SETTINGS_GROUPS = [
  { id: "ssh", label: "◆ ssh grants", fields: [
    { id: "max_live_ssh", label: "live ssh grants at once", unit: "grants",
      min: 1, max: 8, step: 1, default: 3 },
    { id: "ssh_ttl_default_seconds", label: "ssh grant ttl, default", unit: "seconds",
      min: 60, max: 86400, step: 60 },
    { id: "ssh_ttl_max_seconds", label: "ssh grant ttl, max", unit: "seconds",
      min: 60, max: 604800, step: 60 },
  ] },
  { id: "queue", label: "◆ proposals + queue", fields: [
    { id: "proposal_expiry_seconds", label: "signable proposal expiry", unit: "seconds",
      min: 60, max: 86400, step: 60 },
    { id: "queue_max_queued", label: "queued proposals at once", unit: "proposals",
      min: 1, max: 64, step: 1, default: 8 },
    { id: "queued_ttl_seconds", label: "queued proposal ttl", unit: "seconds",
      min: 60, max: 604800, step: 60 },
  ] },
];
export const AGENT_SETTINGS_FIELDS = AGENT_SETTINGS_GROUPS.flatMap((g) => g.fields);

/** validate a settings object against the field bounds + the one
 * cross-field rule (ttl default never above ttl max). returns a
 * list of plain refusal lines; empty = saveable. self-contained:
 * source is inlined into the panel script verbatim, so it may
 * only reference AGENT_SETTINGS_FIELDS (also inlined). */
export function validateAgentSettings(settings) {
  const errors = [];
  for (const f of AGENT_SETTINGS_FIELDS) {
    const v = settings ? settings[f.id] : undefined;
    if (!Number.isInteger(v)) { errors.push(`${f.label}: whole number required`); continue; }
    if (v < f.min || v > f.max) errors.push(`${f.label}: ${f.min}–${f.max} ${f.unit}`);
  }
  if (!errors.length && settings.ssh_ttl_default_seconds > settings.ssh_ttl_max_seconds)
    errors.push("ssh grant ttl, default: above the max ttl");
  return errors;
}

/** settings tab (oz 2026-12-24): node picker + expandable groups,
 * fields empty and save disabled until a live read lands; save
 * goes through a confirm step naming every changed field. */
export function renderSettingsSection() {
  const field = (f) => `<div class="settings-field" ${searchAttrs(`settings ${f.id} ${f.label}`)}>
<label class="auth-label" for="settings-${f.id}">${esc(f.label)}</label>
<input id="settings-${f.id}" data-settings-field="${f.id}" type="number" inputmode="numeric" min="${f.min}" max="${f.max}" step="${f.step}" disabled>
<p class="muted settings-hint">${f.min}–${f.max} ${esc(f.unit)}${f.default != null ? ` · fresh node starts at ${f.default}` : ""} <span data-settings-human="${f.id}"></span></p>
</div>`;
  const groups = AGENT_SETTINGS_GROUPS.map((g) =>
    `<details ${searchAttrs(`settings ${g.label}`)}><summary>${esc(g.label)}</summary>${g.fields.map(field).join("")}</details>`).join("");
  return `<p class="muted unit-auth-state" id="settings-status" role="status" aria-live="polite">▲ enter a node and load its settings</p>
<label class="auth-label" for="settings-node">node</label>
<input id="settings-node" type="text" placeholder="node id" enterkeyhint="go">
<div class="action-actions">
<button type="button" id="settings-load">◆ load settings</button>
</div>
${groups}
<p class="muted" id="settings-updated"></p>
<div class="action-actions">
<button type="button" id="settings-save" disabled>◆ save settings…</button>
</div>
<div class="action-confirm" id="settings-confirm" hidden>
<p><strong>confirm:</strong></p>
<ul id="settings-confirm-list"></ul>
<div class="action-actions">
<button type="button" id="settings-confirm-go">● confirm and save</button>
<button type="button" class="action-cancel" id="settings-confirm-no">▲ cancel</button>
</div></div>
<p class="action-result" id="settings-result" role="status" aria-live="polite"></p>`;
}


/** limits section (seed 3 browse): registry entries grouped by
 * owner, live/drift state, rationale + change route. no edit
 * controls — browse slice; configurable entries name their
 * owner's write path. */
export function renderLimitsSection() {
  const f = Object.fromEntries(AGENT_SETTINGS_FIELDS.map((x) => [x.id, x]));
  const rows = listLimits({ liveValues: {
    "panel-max-live-ssh-default": f.max_live_ssh.default,
    "panel-queue-max-queued-default": f.queue_max_queued.default,
    "panel-ssh-ttl-max-bound": f.ssh_ttl_max_seconds.max,
    "panel-proposal-expiry-bound": f.proposal_expiry_seconds.max,
  } });
  const owners = [...new Set(rows.map((r) => r.owner))];
  const glyph = { ok: "●", drift: "▲ drift", unreadable: "▸ unreadable" };
  return `<p>${rows.length} limits · ${rows.filter((r) => r.drift === "drift").length} drift · browse only, edits through owning system</p>` +
    owners.map((o) => `<section ${searchAttrs(`limits ${o}`)}><h3>◆ ${esc(o)}</h3>` +
      rows.filter((r) => r.owner === o).map((r) =>
        `<div ${searchAttrs(`limit ${r.id} ${r.owner} ${r.unit}`)}><strong>${esc(r.id)}</strong> ${r.value} ${esc(r.unit)}${r.configurable ? " · configurable" : ""} · live ${r.live ?? "unreadable"} ${glyph[r.drift]}<br><span class="muted">${esc(r.rationale)}<br>source: ${esc(r.source)} · change: ${esc(r.changeRoute)}</span></div>`).join("") +
      `</section>`).join("");
}

/** section registry manifest (infra seed 1 slice 2): one entry
 * per section {id,label,order,group,auth,render,actions,search};
 * menu, routing ids, and search index derive from PANEL_SECTIONS.
 * new section = one entry here, no menu/routing/search edits.
 * render(ctx) returns the full pane markup; ctx carries the
 * precomputed catalogs/summaries from renderPanelHtml. auth:
 * panel is login-gated, actions/settings admin. */
export const PANEL_SECTIONS = createPanelSectionRegistry([
  { id: "overview", label: "■ overview", order: 10, group: "state", auth: "authed", actions: [], search: "status auth projects types tiers github",
    render: ({ data }) => `<div class="tab-panel" id="tab-panel-overview" role="tabpanel" aria-labelledby="tab-btn-overview" data-tab-panel="overview">
<section aria-label="status"><h2>■ status</h2><p class="muted"><!--casu-registry-doctor-source:start-->▲ registry/doctor stale · generated ${esc(localTimeLabel(data.snapshot_generated_at || data.generated_at))}<!--casu-registry-doctor-source:end--></p><!--casu-status:start--><div class="cards">
<div class="card"><div class="big">${data.status.projects}</div>projects</div>
<div class="card"><strong>types</strong><br>${esc(counts(data.status.byType))}</div>
<div class="card"><strong>tiers</strong><br>${esc(counts(data.status.byTier))}</div>
<div class="card"><strong>github</strong><br>${data.status.gh.authed ? "● logged in" : data.status.gh.available ? "▲ not logged in" : "▲ unavailable"}</div>
</div><!--casu-status:end--></section>
${renderAuthSection()}
</div>` },
  { id: "dashboard", label: "■ dashboard", order: 15, group: "state", auth: "authed", actions: [], search: "dashboard progress limits errors queue doctor archive summary",
    render: (c) => unitSection("dashboard", "dashboard", renderDashboardSection(dashboardSummary({ doctorLedger: c.data.doctor.ledger, archiveEligible: c.data.archive?.eligible ?? null, progress: c.data.progress ?? null }))) },
  { id: "doctor", label: "▲ doctor", order: 20, group: "state", auth: "authed", actions: [], search: "flags debt readme freshness lint ledger",
    render: (c) => unitSection("doctor", "doctor", `<!--casu-doctor:start--><p>${c.data.doctor.ledger.length} flags</p>` + c.readmeSummary + c.lintSummary + c.debtCatalog + `<!--casu-doctor:end-->`) },
  { id: "git-discord", label: "◆ git / discord", order: 30, group: "state", auth: "authed", actions: [], search: "git discord remote unpushed logging",
    render: (c) => unitSection("git-discord", "git / discord", `<!--casu-git-discord:start--><p>${c.data.gitDiscord.length} flags</p>` + c.gitCatalog + `<!--casu-git-discord:end-->`) },
  { id: "projects", label: "■ projects", order: 40, group: "state", auth: "authed", actions: [], search: "projects registry hosting tier canonical preview",
    render: (c) => unitSection("projects", "projects", `<!--casu-projects:start--><p>${c.data.doctor.items.length} projects</p><div class="project-filter"><input id="project-filter" type="search" aria-label="filter projects" placeholder="filter projects"><select id="project-host-filter" aria-label="hosting"><option value="">all hosts</option>${c.projectHosts.map((h) => `<option value="${esc(h)}">${esc(h)}</option>`).join("")}</select><select id="project-flag-filter" aria-label="flags"><option value="">all</option><option value="1">▲ flagged</option><option value="0">● clear</option></select></div>` + c.projectCatalog + `<!--casu-projects:end-->`) },
  { id: "problems", label: "▲ problems", order: 50, group: "state", auth: "authed", actions: [], search: "problems advisory assignments routes",
    render: (c) => unitSection("problems", "problems", `<!--casu-problems:start-->${renderProblems(c.data.problems)}<!--casu-problems:end-->`) },
  { id: "estate", label: "◆ estate modules", order: 55, group: "infra", auth: "authed", actions: [], search: "estate modules enumeration bun router tenants paste isolation caps operations",
    render: () => unitSection("estate", "estate modules", renderEstateSection(esc)) },
  { id: "admin", label: "◆ admin", order: 56, group: "infra", auth: "authed", actions: [], search: "admin property extension sections vendored mount",
    render: () => unitSection("admin", "admin", renderAdminMountSection(esc, "admin")) },
  { id: "datastore", label: "◆ datastore", order: 57, group: "infra", auth: "authed", actions: [], search: "datastore store sqlite tables rows schema sql browser property",
    render: () => unitSection("datastore", "datastore", renderAdminMountSection(esc, "datastore")) },
  { id: "dns", label: "▲ dns", order: 60, group: "infra", auth: "authed", actions: [], search: "dns porkbun records zone provisioned",
    render: (c) => unitSection("dns", "dns", `<!--casu-dns:start-->${renderDns(c.data.dns)}<!--casu-dns:end-->`) },
  { id: "server-ec2", label: "◆ server ec2", order: 70, group: "infra", auth: "authed", actions: [], search: "server ec2 host units process storage",
    render: (c) => unitSection("server-ec2", "server ec2", `<!--casu-live-server:start-->${renderLiveServer(c.data.server, "ec2")}<!--casu-live-server:end-->`) },
  { id: "aws", label: "◆ aws", order: 75, group: "infra", auth: "authed", actions: [], search: "aws budget credits runway egress spot on-demand spend free plan",
    render: (c) => unitSection("aws", "aws", renderAwsSection(c.data.aws)) },
  { id: "server-cloudzy", label: "◆ server cloudzy", order: 80, group: "infra", auth: "authed", actions: [], search: "server cloudzy host units process storage",
    render: (c) => unitSection("server-cloudzy", "server cloudzy", `<!--casu-live-cloudzy:start-->${renderLiveServer(c.data.server_cloudzy, "cloudzy")}<!--casu-live-cloudzy:end-->`) },
  { id: "migration", label: "◆ migration", order: 90, group: "infra", auth: "authed", actions: [], search: "migration waves guardrails tripwires",
    render: (c) => unitSection("migration", "migration", renderMigration(c.data.migration)) },
  { id: "host-audit", label: "◆ host audit", order: 100, group: "infra", auth: "authed", actions: [], search: "host audit collectors harness ledger",
    render: (c) => unitSection("host-audit", "host audit", `<!--casu-audit:start--><div id="audit-live">${renderAuditSection(c.data.hostAudit, null, null, c.data.dns)}</div><!--casu-audit:end-->`) },
  { id: "actions", label: "◆ actions", order: 110, group: "operate", auth: "admin", actions: PANEL_ACTIONS.map((a) => a.id), search: "actions queue schedules reports run audit",
    render: () => unitSection("actions", "actions", renderActionsSection()) },
  { id: "settings", label: "◆ settings", order: 120, group: "operate", auth: "admin", actions: [], search: "settings agent node ssh ttl queue expiry",
    render: () => unitSection("settings", "settings", renderSettingsSection()) },
  { id: "rag", label: "◆ rag", order: 130, group: "operate", auth: "authed", actions: [], search: "rag index embeddings nodes retrieval",
    render: (c) => unitSection("rag", "rag", `<p>${c.data.rag?.casu_nodes != null ? `${c.data.rag.casu_nodes} casu nodes` : "▲ index unavailable"}${c.data.rag?.indexed_at ? ` · indexed ${esc(localTimeLabel(c.data.rag.indexed_at))}` : ""} · embeddings ${esc(c.data.rag?.embeddings || "unknown")}${c.data.rag?.model ? ` (${esc(c.data.rag.model)})` : ""}</p>`) },
  { id: "audit", label: "■ audit log", order: 140, group: "operate", auth: "authed", actions: [], search: "audit log entries verb agent hash",
    render: (c) => unitSection("audit", "audit log", `<p>${c.data.audit.entries.length} entries${c.data.audit.malformed ? ` · ▲ ${c.data.audit.malformed} malformed` : ""}</p>` + c.auditCatalog) },
  { id: "limits", label: "◆ limits", order: 145, group: "operate", auth: "authed", actions: [], search: "limits bounds caps thresholds rationale drift configurable",
    render: () => unitSection("limits", "limits", renderLimitsSection()) },
  { id: "errors", label: "▲ errors", order: 146, group: "operate", auth: "authed", actions: [], search: "errors central intake fingerprint surface kind severity",
    render: () => unitSection("errors", "errors", renderErrorsSection()) },
  // oz 2026-12-24: reference material lives in one reference
  // section; every other tab is live state or an action surface.
  { id: "progress", label: "■ progress", order: 144, group: "operate", auth: "authed", actions: [], search: "progress producers machine agent stale terminal tx doctor central",
    render: (c) => unitSection("progress", "progress", renderProgressSection(c.data.progress || [])) },
  { id: "logs", label: "▲ logs", order: 147, group: "operate", auth: "authed", actions: [], search: "logs central structured logging problems aggregate kinds fingerprint consult retention",
    render: () => unitSection("logs", "logs", renderLogsSection()) },
  { id: "queue", label: "◆ queue", order: 148, group: "operate", auth: "authed", actions: [], search: "queue tracker open parked held done items waiting blocked",
    render: () => { const c = queueCounts(); const items = queueList(); const glyph = { open: "■ open", parked: "▸ parked (explicit not now)", held: "◆ held (blocked uncontrollable)", done: "● done" };
      return unitSection("queue", "queue", `<p>${Object.entries(c).map(([k,v]) => `${glyph[k]} ${v}`).join(" · ")}</p>` + ["open","held","parked","done"].map((st) => items.filter((i) => i.state === st).map((i) => `<div ${searchAttrs(`queue ${i.state} ${i.title}`)}><strong>${esc(i.id)}</strong> ${glyph[i.state]} ${esc(i.title)}${i.owner ? ` · ${esc(i.owner)}` : ""} · ${i.events.length} events</div>`).join("")).join("")); } },
  { id: "lifecycle", label: "◆ lifecycle", order: 149, group: "operate", auth: "authed", actions: [], search: "lifecycle tx stale hooks conditions actions latency jobs",
    render: () => unitSection("lifecycle", "lifecycle", renderLifecycleSection(esc, { txs: txList() })) },
  { id: "reference", label: "▸ reference", order: 150, group: "reference", auth: "authed", actions: [], search: "reference environments workpaths kb rag gates promotion",
    render: (c) => c.referenceSection },
]);
/** derived views, kept for existing consumers (tests, slug sync). */
export const PANEL_TABS = PANEL_SECTIONS.sections.map((t) => ({ id: t.id, label: t.label }));
export const PANEL_TAB_IDS = PANEL_SECTIONS.ids;
export const getPanelSection = (id) => PANEL_SECTIONS.get(id);
export const panelSearchIndex = (role) => PANEL_SECTIONS.searchIndex(role);

/** render panel html. expandable sections, text/shape labels not color alone. */
export function renderPanelHtml(data, opts = {}) {
  const flagCatalog = (kind, ledger) => catalogReader(kind, ledger.map((l) => ({
    id: l.kind, title: `▲ ${l.kind}`,
    summary: `${l.count}${l.percent != null ? ` · ${l.percent}%` : ""}`,
    search: `flag ${l.deadline}`,
    body: `<div class="compact-detail"><div><b>count</b>${l.count}</div>${l.percent != null ? `<div><b>share</b>${l.percent}%</div>` : ""}<div><b>deadline / gate</b>${esc(l.deadline)}</div></div>`,
  })));
  const debtCatalog = flagCatalog("doctor-flags", data.doctor.ledger);
  const rf = data.doctor.readme_freshness;
  const readmeSummary = rf ? `<p ${searchAttrs("readme freshness stale overridden missing")}>◆ readme freshness: ${rf.checked} checked · ${rf.fresh} fresh (${rf.fresh_percent}%)${rf.stale ? ` · ▲ ${rf.stale} stale (${rf.stale_percent}%)` : ""}${rf.overridden ? ` · ${rf.overridden} overridden` : ""}${rf.missing ? ` · ▲ ${rf.missing} missing` : ""}</p>` : "";
  const rl = data.doctor.readme_lint;
  const lintSummary = rl ? `<p ${searchAttrs("readme lint flagged")}>◆ readme lint: ${rl.checked} checked · ${rl.clean} clean (${rl.clean_percent}%)${rl.flagged ? ` · ▲ ${rl.flagged} flagged (${rl.flagged_percent}%) · ${esc(counts(rl.by_rule))}` : ""}</p>` : "";
  // registry (oz 2026-12-24): compact rows, filter in place, tap
  // opens the project detail pane — never a card per project.
  const projectCatalog = catalogReader("projects", data.doctor.items.map((p) => ({
    id: p.name, title: p.name,
    summary: [p.type, p.hosting, p.flags.length ? `▲ ${p.flags.map((f) => f.kind).join(", ")}` : "● clear"].filter(Boolean).join(" · "),
    search: `${p.tier} ${p.canonical_host || ""} ${p.preview_host || ""}`,
    attrs: `data-project-row data-hosting="${esc(p.hosting || "")}" data-flagged="${p.flags.length ? "1" : "0"}"`,
    body: `<div class="compact-detail">
<div><b>type</b>${esc(p.type)}</div><div><b>tier</b>${esc(p.tier)}</div>
<div><b>hosting</b>${esc(p.hosting || "—")}</div>
<div><b>canonical</b>${esc(p.canonical_host || "—")}</div>
<div><b>preview</b>${esc(p.preview_host || "—")}</div>
<div><b>flags</b>${p.flags.length ? p.flags.map((f) => `▲ ${esc(f.kind)}`).join("<br>") : "● clear"}</div></div>`,
  })));
  const projectHosts = [...new Set(data.doctor.items.map((p) => p.hosting).filter(Boolean))].sort();
  const workpaths = catalogReader("workpaths", data.workpaths.map((w) => ({
    id: w.name, title: w.name, summary: w.purpose,
    search: `${w.route} ${w.steps.join(" ")}`,
    body: `<p><strong>route:</strong> ${esc(w.route)}<br><strong>verification:</strong> ${esc(w.verification)}<br><strong>audit:</strong> ${esc(w.audit)}<br><strong>rollback:</strong> ${esc(w.rollback)}</p><h4>prerequisites</h4>${list(w.prerequisites)}<h4>steps</h4><ol>${w.steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>`,
  })));
  const kb = catalogReader("kb", data.kb.map((k) => {
    const e = kbEntry(k.topic, k.text);
    return { id: e.topic, title: e.title, summary: e.summary,
      search: e.body.slice(0, 4000), body: renderMarkdown(e.body) };
  }));
  const auditCatalog = catalogReader("audit-log", data.audit.entries.map((e, i) => ({
    id: `${i}-${e.hash || e.ts || ""}`, title: `${e.verb || ""} · ${e.agent || ""}`,
    summary: e.ts ? localTimeLabel(e.ts) : "",
    search: `audit ${e.hash || ""}`,
    body: `<div class="compact-detail"><div><b>time</b>${esc(e.ts ? localTimeLabel(e.ts) : "—")}</div><div><b>projects</b>${esc(e.projects ?? "—")}</div><div><b>hash</b>${esc(e.hash || "—")}</div><div><b>debt</b><code>${esc(JSON.stringify(e.debt || {}))}</code></div></div>`,
  })));
  const envRows = data.environments.map((e) => `<tr ${searchAttrs(`environment gate ${e.name} ${e.deploys} ${e.tests} ${e.docs} ${e.promotion}`)}><td data-label="environment"><strong>${esc(e.name)}</strong></td><td data-label="deploys">${esc(e.deploys)}</td><td data-label="tests">${esc(e.tests)}</td><td data-label="docs">${esc(e.docs)}</td><td data-label="promotion">${esc(e.promotion)}</td></tr>`).join("");
  const gitCatalog = data.gitDiscord.length ? flagCatalog("git-discord-flags", data.gitDiscord) : `<p>● clear</p>`;
  const envUnits = unitTabs("environments", [
    { id: "environments", label: "dev / preview / prod", body: `<div class="table-scroll" role="region" aria-label="table, scrolls in place if needed" tabindex="0"><table><thead><tr><th>environment</th><th>deploys</th><th>tests</th><th>docs</th><th>promotion</th></tr></thead><tbody>${envRows}</tbody></table></div>` },
    { id: "gates", label: "deploy gates", body: `<ul>
<li ${searchAttrs("gate tests dev minor nag preview flag deadline prod failing tests always block")}>▲ tests: dev minor nag · preview flag + generous deadline · prod failing tests always block</li>
<li ${searchAttrs("gate docs index dev minor nag preview flag deadline prod missing stale immediate block")}>▲ docs/index: dev minor nag · preview flag + generous deadline · prod missing/stale immediate block</li>
<li ${searchAttrs("gate embed og twitter favicon theme manifest prod immediate block public web")}>▲ embed/og identity: declared in manifest, rendered metadata validated; prod immediate block for public web</li>
<li ${searchAttrs("gate doctor debt flags deadline casu enforces goalposts")}>▲ doctor debt: casu enforces deadlines/gates, projects do not move goalposts</li>
</ul>` },
    { id: "promotion", label: "promotion", body: `<ul>
<li ${searchAttrs("promotion dev preview oz approves")}>◆ dev → preview: oz approves</li>
<li ${searchAttrs("promotion preview prod allowed no blockers clean")}>◆ preview → prod: allowed when no blockers</li>
<li ${searchAttrs("promotion flipped preview prod-facing notice authority")}>◆ flipped preview is prod-facing (notice + authority)</li>
<li ${searchAttrs("rollback dev preview autonomous prod verification failure oz informed")}>◆ rollback: autonomous dev/preview and prod verification failure, oz informed immediately</li>
</ul>` },
  ]);
  const referenceSection = unitSection("reference", "reference", unitTabs("reference", [
    { id: "environments", label: "environments", body: envUnits },
    { id: "workpaths", label: "workpaths", body: `<!--casu-workpaths:start--><p>${data.workpaths.length} workpaths</p>` + workpaths + `<!--casu-workpaths:end-->` },
    { id: "kb", label: "kb", body: `<!--casu-kb:start--><p>${data.kb.length} topics</p>` + kb + `<!--casu-kb:end-->` },
    { id: "rag", label: "rag", body: `<ul>
<li ${searchAttrs("rag search related node bootstrap propose doctor casu rag")}>◆ verbs: <code>casu rag index|search|related|node|bootstrap|propose|exclude|exclusions|doctor</code></li>
<li ${searchAttrs("rag retrieval bm25 graph semantic")}>● retrieval: BM25 + graph, embeddings additive</li>
</ul>` },
  ]));
  const ctx = { data, opts, debtCatalog, readmeSummary, lintSummary, projectCatalog, projectHosts, gitCatalog, auditCatalog, referenceSection };
  const table = (head, rows) => `<div class="table-scroll" role="region" aria-label="table, scrolls in place if needed" tabindex="0"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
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
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/assets/icon-192.png">
<meta name="theme-color" content="#0d1014">
<link rel="manifest" href="/assets/manifest.webmanifest">
<style>
*{box-sizing:border-box}
:root{color-scheme:dark light}
html,body{height:100%;max-width:100%;overflow:hidden}
body{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:16px;margin:0;background:#111;color:#eee;line-height:1.45;word-break:normal;overflow-wrap:normal}
main.app-shell{width:100vw;height:100vh;height:100dvh;max-width:none;margin:0;padding:0;min-width:0;display:grid;grid-template-columns:clamp(248px,18vw,320px) minmax(0,1fr)}
section,header,footer,details,.card{min-width:0;max-width:100%}
/* type scale (kb visual-standards; oz 2026-12-20): headings wrap at
   word boundaries only, never mid-word; badges/labels never split.
   overflow-wrap:anywhere is reserved for code + table-cell
   identifiers, the one place unbroken strings must not widen page. */
h1{font-size:clamp(22px,6vw,28px);line-height:1.15;margin:0;text-wrap:balance}
h2{font-size:clamp(18px,5vw,22px);line-height:1.2;margin-top:32px;border-bottom:2px solid #0f8;padding-bottom:6px;text-wrap:balance}
h3{font-size:clamp(16px,4.5vw,19px);line-height:1.25;text-wrap:balance}
h4{font-size:15px;line-height:1.3}
h1,h2,h3,h4,summary,button,label{overflow-wrap:normal;word-break:normal;hyphens:none}
p,li,a{overflow-wrap:break-word}
td,code{overflow-wrap:anywhere}
th{white-space:nowrap;overflow-wrap:normal;word-break:normal}
ul,ol{padding-left:1.4em}
.muted{opacity:.75}
.panel-section{padding:0 14px}
.panel-section>summary{font-size:clamp(17px,4.8vw,22px);line-height:1.25;border-bottom:2px solid #0f8;padding:10px 0;justify-content:space-between;flex-wrap:wrap;column-gap:12px;row-gap:4px}
.section-title{flex:1 1 14ch;min-width:min(14ch,100%);overflow-wrap:normal;word-break:normal}
.section-count{flex:0 0 auto;white-space:nowrap;overflow-wrap:normal;word-break:normal;font-size:13px;font-weight:400;opacity:.85;border:1px solid #666;border-radius:999px;padding:2px 10px;line-height:1.5}
.global-search label{display:block;font-weight:700;margin:12px 0}
.global-search{border-bottom:1px solid #444;padding:10px 12px;background:#181818;flex:0 0 auto}
.search-row{display:flex;gap:6px;align-items:stretch}
.search-row input{flex:1 1 auto;min-width:0;min-height:44px}
.search-row button{flex:0 0 auto;min-height:44px;min-width:44px;padding:6px 10px;font:inherit;font-weight:700;cursor:pointer;background:#222;color:#eee;border:2px solid #555;border-radius:8px;touch-action:manipulation}
.search-row button:focus-visible{outline:3px solid #ff0;outline-offset:2px}
.search-actions{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;margin:10px 0}
.search-actions button{min-height:44px;padding:8px 12px;font:inherit;font-weight:700;cursor:pointer;background:#222;color:#eee;border:2px solid #777;border-radius:10px;touch-action:manipulation}
.search-actions button:focus-visible,input:focus-visible{outline:3px solid #ff0;outline-offset:3px}
.no-results{font-weight:700}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(210px,100%),1fr));gap:12px}
.card{border:1px solid #555;border-radius:10px;padding:14px;background:#1a1a1a}
.big{font-size:30px;font-weight:700}
.table-scroll{max-width:100%;overflow-x:auto;overscroll-behavior-x:contain;-webkit-overflow-scrolling:touch;margin:12px 0}
.table-scroll:focus-visible{outline:3px solid #ff0;outline-offset:2px}
table{border-collapse:collapse;width:100%;margin:0}
th,td{border:1px solid #444;padding:7px;text-align:left;vertical-align:top}
th{background:#222}
details{border:1px solid #444;border-radius:8px;padding:10px 14px;margin:8px 0;background:#181818}
summary{cursor:pointer;font-weight:700;font-size:16px;line-height:1.3;min-height:48px;display:flex;align-items:center;gap:8px;padding:6px 0;touch-action:manipulation}
pre{max-width:100%;white-space:pre-wrap;overflow-x:auto;overflow-wrap:anywhere}
code{white-space:pre-wrap}
img{max-width:100%;height:auto}
input{width:100%;max-width:100%;min-height:52px;padding:10px;font:inherit;font-size:16px;background:#000;color:#fff;border:1px solid #777;border-radius:8px}
.auth-label{display:block;font-weight:700;margin:18px 0 8px}
#auth-passcode{min-height:58px;padding:14px 16px;font-size:18px;border-width:2px;border-radius:12px}
.auth-actions{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;margin:16px 0}
.auth-actions button{display:block;width:100%;max-width:100%;min-height:58px;padding:14px 18px;font:inherit;font-size:18px;font-weight:700;text-align:left;cursor:pointer;background:#0f8;color:#06130c;border:2px solid #0f8;border-radius:12px;touch-action:manipulation;overflow-wrap:normal;word-break:normal}
.auth-actions button:active{transform:translateY(1px)}
.auth-actions button:focus-visible,#auth-passcode:focus-visible{outline:3px solid #ff0;outline-offset:3px}
.auth-actions button:disabled{cursor:not-allowed;opacity:.45;background:#333;color:#eee;border-color:#777}
.auth-note{min-height:1.5em;font-weight:700}
.action-actions{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;margin:14px 0}
.action-actions button{display:block;width:100%;max-width:100%;min-height:58px;padding:14px 18px;font:inherit;font-size:18px;font-weight:700;text-align:left;cursor:pointer;background:#0f8;color:#06130c;border:2px solid #0f8;border-radius:12px;touch-action:manipulation;overflow-wrap:normal;word-break:normal}
.action-actions button.action-cancel{background:#333;color:#eee;border-color:#777}
.action-actions button:disabled{cursor:not-allowed;opacity:.45;background:#333;color:#eee;border-color:#777}
.action-actions button:focus-visible,select:focus-visible{outline:3px solid #ff0;outline-offset:3px}
.action-confirm{border:2px solid #ff0;border-radius:10px;padding:12px 14px;margin:12px 0}
.action-result{white-space:pre-wrap;overflow-wrap:break-word;font-weight:700;min-height:1.5em}
.action-collectors{border:1px solid #555;border-radius:10px;padding:10px 14px;margin:12px 0;display:grid;gap:8px}
.action-check{display:flex;gap:10px;align-items:center;min-height:44px;font-weight:700}
.action-check input{width:24px;height:24px;min-height:24px;flex:0 0 auto}
select{width:100%;max-width:100%;min-width:0;min-height:52px;padding:10px;font:inherit;font-size:16px;background:#000;color:#fff;border:1px solid #777;border-radius:8px}
input{min-width:0}
/* harness ledger tenant: filter grid stacks on narrow, controls
   full-width tap targets in cell; page never scrolls sideways */
.hl-filters{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr));gap:12px;margin:12px 0}
.hl-field{display:block;font-weight:700;min-width:0}
.hl-field select,.hl-field input{margin-top:6px}
.hl-search{grid-column:1/-1}
.hl-strip{margin:12px 0}
.hl-entry{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:baseline;padding:4px 0}
.hl-entry .section-count{margin-left:auto}
.stat-strip{display:flex;flex-wrap:wrap;gap:8px 22px;margin:10px 0}
.stat-strip .stat b{font-size:22px;display:block;line-height:1.15}
.stat-strip .stat span{font-size:12px;opacity:.75}
.aws-bar{height:10px;border:1px solid currentColor;border-radius:5px;overflow:hidden;margin:8px 0;max-width:560px}
.aws-bar span{display:block;height:100%;background:repeating-linear-gradient(45deg,currentColor 0 6px,transparent 6px 12px)}
.compact-rows{display:grid;gap:0;border-top:1px solid #444}
.compact-row{border:0;border-bottom:1px solid #333;border-radius:0;padding:0;margin:0;background:transparent}
.compact-row>summary{min-height:44px;padding:7px 2px;font-size:14px;font-weight:400;display:flex;flex-wrap:wrap;gap:2px 12px;align-items:baseline}
.compact-row>summary .grow{flex:1 1 12ch;min-width:0;overflow-wrap:anywhere}
.compact-row>summary .num{white-space:nowrap;font-variant-numeric:tabular-nums}
.compact-detail{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));gap:4px 16px;padding:4px 2px 12px;font-size:13px}
.compact-detail div{min-width:0;overflow-wrap:anywhere}
.compact-detail b{display:block;font-size:11px;text-transform:uppercase;letter-spacing:.04em;opacity:.72}
.fam-row{display:flex;flex-wrap:wrap;gap:2px 12px;padding:6px 2px;border-bottom:1px solid #333;font-size:14px}
.fam-row .grow{flex:1 1 10ch;min-width:0}
/* oz 2026-12-22: ios datetime-local intrinsic width overflows card;
   constrain to container */
input[type="datetime-local"]{display:block;width:100%;max-width:100%;min-width:0;-webkit-appearance:none;appearance:none;text-align:left}
.unit-section{padding:0 2px}
.mount-pane{display:grid;gap:10px;min-width:0}
.mount-field{display:block;font-weight:700;min-width:0}
.mount-field select{margin-top:6px}
.mount-status{margin:0;font-weight:700;overflow-wrap:anywhere}
.mount-pane p{margin:0}
.mount-frame{width:100%;max-width:100%;height:min(72dvh,900px);min-height:320px;border:2px solid #555;border-radius:10px;background:#111}
body.searching [data-unit-pane]{display:block!important}
.catalog{display:grid;gap:1px}
.project-filter{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:8px;margin:10px 0}
.project-filter select{width:auto;min-height:52px}
@media(max-width:560px){.project-filter{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.project-filter input{grid-column:1/-1}}
.catalog-row{display:grid;gap:2px;width:100%;min-height:52px;padding:10px 12px;font:inherit;text-align:left;cursor:pointer;background:transparent;color:#eee;border:0;border-left:4px solid transparent;border-bottom:1px solid #333;border-radius:6px;touch-action:manipulation;overflow-wrap:normal;word-break:normal}
.catalog-row:hover,.catalog-row:focus-visible{background:#1d1d1d;border-left-color:#0f8;outline:none}
.catalog-title{font-weight:700}
.catalog-summary{font-size:13px;line-height:1.4}
.reader{max-width:78ch}
.reader-back{min-height:48px;padding:8px 14px;font:inherit;font-weight:700;cursor:pointer;background:#222;color:#eee;border:2px solid #777;border-radius:10px;touch-action:manipulation}
.reader pre{border:1px solid #444;border-radius:8px;padding:10px;background:#181818}
.reader blockquote{border-left:4px solid #0f8;margin:12px 0;padding:4px 14px}
.settings-field{margin:4px 0 14px}
.settings-hint{font-size:13px;margin:6px 0 0}
.unit-title{margin-top:6px}
.unit-auth-state{font-size:13px;margin:6px 0}
.unit-tabbar{display:flex;gap:2px;overflow-x:auto;overscroll-behavior-x:contain;-webkit-overflow-scrolling:touch;max-width:100%;border-bottom:3px solid #0f8;padding:2px 2px 0;scrollbar-width:thin}
.unit-tabbar button{flex:0 0 auto;white-space:nowrap;min-height:48px;padding:10px 14px;font:inherit;font-weight:700;cursor:pointer;background:#181818;color:#eee;border:2px solid #444;border-bottom:0;border-radius:10px 10px 0 0;touch-action:manipulation}
.unit-tabbar button::before{content:"○ "}
.unit-tabbar button[aria-selected="true"]{background:#0f8;color:#06130c;border-color:#0f8;box-shadow:inset 0 -5px 0 #06130c}
.unit-tabbar button[aria-selected="true"]::before{content:"● "}
.unit-tabbar button:focus-visible{outline:3px solid #ff0;outline-offset:-3px}
.action-cards{display:block}
.action-card{display:none}
.action-card.action-active{display:block}
body.searching .action-card{display:block;margin-bottom:12px}
.under-dev{position:fixed;right:14px;bottom:14px;max-width:calc(100vw - 28px);background:#ff0;color:#111;border:2px solid #111;border-radius:999px;padding:6px 12px;font-weight:700;text-align:center;overflow-wrap:normal;word-break:normal;z-index:10}
[hidden]{display:none!important}

/* full app shell (oz 2026-12-21 00:38 cst): 100vw x 100vh, left tab
   bar anchored full height like a side-chat bar, search at top of
   the bar, content fills all remaining real estate and scrolls
   independently. no centered ceiling. mobile: bar becomes the
   slide-in hamburger drawer, content full viewport. */
.topbar{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.hamburger{display:none;min-height:52px;min-width:52px;padding:10px;font:inherit;font-size:22px;line-height:1;font-weight:700;cursor:pointer;background:#222;color:#eee;border:2px solid #777;border-radius:10px;touch-action:manipulation}
.hamburger:focus-visible,.tab-nav button:focus-visible{outline:3px solid #ff0;outline-offset:2px}
.tab-rail{height:100vh;height:100dvh;min-height:0;display:flex;flex-direction:column;background:#141414;border-right:2px solid #444;overflow:hidden}
.global-search h2{font-size:16px;margin:0 0 4px;border-bottom:0;padding-bottom:0}
.global-search label{margin:8px 0}
.global-search input{min-height:48px}
#search-status{font-size:13px;margin:8px 0}
.search-actions button{text-align:left;overflow-wrap:normal;word-break:normal}
.tab-nav{display:grid;gap:1px;flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:6px 8px 12px;align-content:start}
.tab-nav button{display:flex;justify-content:space-between;gap:8px;align-items:center;width:100%;min-height:44px;padding:7px 10px;font:inherit;font-weight:700;text-align:left;cursor:pointer;background:transparent;color:#eee;border:0;border-left:4px solid transparent;border-radius:6px;touch-action:manipulation;overflow-wrap:normal;word-break:normal}
.tab-nav button[aria-selected="true"]{background:#0f8;color:#06130c;border-left-color:#06130c}
.tab-badge{flex:0 0 auto;white-space:nowrap;font-size:12px;border:1px solid currentColor;border-radius:999px;padding:1px 8px}
.content{height:100vh;height:100dvh;min-width:0;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:24px clamp(20px,2.5vw,44px) 64px}
.content>header{margin-bottom:8px}
.tab-panels{min-width:0}
.tab-panel[hidden]{display:none!important}
body.searching .tab-panel{display:block!important}
.drawer-scrim{display:none}
@media(max-width:860px){
  main.app-shell{grid-template-columns:minmax(0,1fr)}
  /* oz 2026-12-22 (revised same day): hamburger bound at the top
     in the topbar, icon only, no menu wording; not fixed, does
     not follow scroll */
  .hamburger{display:block;width:52px;height:52px;flex:0 0 auto}
  .tab-rail{position:fixed;top:0;left:0;bottom:0;width:min(320px,88vw);z-index:30;border-right:2px solid #555;transform:translateX(-105%);transition:transform .2s ease}
  body.nav-open .tab-rail{transform:translateX(0)}
  body.nav-open .drawer-scrim{display:block;position:fixed;inset:0;z-index:29;background:rgba(0,0,0,.6)}
  .tab-nav button{min-height:48px}
  .content{padding:16px 12px 76px}
}
@media(prefers-color-scheme:light){.catalog-row{color:#111}.reader-back{background:#eee;color:#111}.hamburger,.tab-nav button,.unit-tabbar button{background:#fff;color:#111}.unit-tabbar button[aria-selected="true"]{background:#0f8;color:#06130c}.tab-rail{background:#fff}}
${AUDIT_CSS}
@media(max-width:760px){
  h2{margin-top:26px}
  .cards{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
  .card{padding:12px}
  .card.wide{grid-column:1/-1}
  .big{font-size:26px}
  details{padding:8px 10px}
  .table-scroll{overflow-x:visible}
  table{position:relative}table,thead,tbody,tr,td{display:block;width:100%;max-width:100%}
  thead{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
  tbody{display:grid;gap:0}
  /* oz 2026-12-24: dense lists are compact rows, not cards */
  tr{border:0;border-bottom:1px solid #444;border-radius:0;padding:5px 2px;background:transparent}
  td{border:0;padding:1px 0;display:grid;grid-template-columns:minmax(76px,30%) minmax(0,1fr);gap:10px;align-items:baseline;font-size:14px}
  td::before{content:attr(data-label);font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;opacity:.72;overflow-wrap:normal;word-break:normal}
  /* narrow: title takes the full row, badge stacks below it whole */
  .section-title{flex-basis:100%}
  .section-count{margin-top:2px}
  .search-actions{flex-direction:column}
  .search-actions button{display:block;width:100%;max-width:100%;text-align:left;overflow-wrap:normal;word-break:normal}
  details .table-scroll{margin:0}
  details tr{background:transparent;border:0;border-bottom:1px solid #444;border-radius:0;padding:8px 0}
  td:first-child{font-size:17px;padding-top:0}
  td:first-child::before{font-size:11px}
  pre{font-size:13px}
  .under-dev{left:14px;right:14px;border-radius:16px}
}
@media(max-width:380px){
  .cards{grid-template-columns:minmax(0,1fr)}
  .card.wide{grid-column:auto}
}
@media(prefers-color-scheme:light){body{background:#f7f7f2;color:#111}.card,details,tr,.global-search{background:#fff}.search-actions button{background:#eee;color:#111}th{background:#e8e8e0}input{background:#fff;color:#111}}
</style></head><body><main class="app-shell">
${opts.preview ? `<div class="under-dev" aria-label="preview">◆ preview</div>` : ""}
<aside class="tab-rail" id="tab-rail" aria-label="panel navigation">
<section class="global-search" aria-label="search panel">
<div class="search-row"><input id="global-search" type="search" aria-label="search" placeholder="search"><button id="search-clear" type="button" aria-label="clear search" title="clear search">×</button><button id="expand-toggle" type="button" aria-pressed="false">▸ expand all</button></div>
<p id="search-status" role="status" aria-live="polite" hidden></p>
<p class="no-results" id="global-no-results" hidden>▲ no results anywhere for current search</p></section>
<nav class="tab-nav" id="tab-nav" role="tablist" aria-label="panel sections">
${PANEL_SECTIONS.menu(opts.role || "admin")}
</nav>
</aside>
<div class="drawer-scrim" id="drawer-scrim" hidden></div>
<div class="content" id="content">
<header><div class="topbar"><button id="nav-toggle" class="hamburger" type="button" aria-label="open navigation" aria-expanded="false" aria-controls="tab-rail">☰</button><h1>casu admin panel</h1><span class="muted">${opts.preview ? "preview" : "canonical"}</span></div></header>
<div class="tab-panels">
${PANEL_SECTIONS.renderAll(ctx, opts.role || "admin")}
</div>
<footer class="muted">${opts.preview ? "preview" : "canonical"} · generated ${esc(localTimeLabel(data.generated_at))}</footer>
</div></main><script>
${AUDIT_VIEWER_JS}
${AWS_PANEL_JS}
const globalSearch=document.querySelector('#global-search');
const panelSections=[...document.querySelectorAll('[data-panel-section]')];
const tabPanels=[...document.querySelectorAll('[data-tab-panel]')];
const tabButtons=[...document.querySelectorAll('[data-tab]')];
const TAB_IDS=tabButtons.map(b=>b.dataset.tab);
let activeTab='overview';
let searchItems=[...document.querySelectorAll('[data-search-item]')];
const refreshSearchItems=()=>{searchItems=[...document.querySelectorAll('[data-search-item]')];};
const matches=(item,q)=>!q||q.split(/\s+/).filter(Boolean).every(t=>(item.dataset.search||item.textContent.toLowerCase()).includes(t));
function closeNav(){document.body.classList.remove('nav-open');
  const t=document.querySelector('#nav-toggle');if(t){t.setAttribute('aria-expanded','false');t.setAttribute('aria-label','open navigation');}
  const sc=document.querySelector('#drawer-scrim');if(sc)sc.hidden=true;}
const LEGACY_TABS={environments:'reference',workpaths:'reference',kb:'reference'};
function mountHash(id){const sel=document.querySelector('[data-admin-mount="'+id+'"]');
  return sel&&sel.value?'#'+id+'/'+encodeURIComponent(sel.value):'';}
function activateTab(id,push=true){
  id=LEGACY_TABS[id]||id;
  if(!TAB_IDS.includes(id))id='overview';
  activeTab=id;
  for(const panel of tabPanels)panel.hidden=panel.dataset.tabPanel!==id;
  for(const b of tabButtons)b.setAttribute('aria-selected',String(b.dataset.tab===id));
  document.title='casu admin panel — '+id;
  if(push&&location.pathname!=='/'+id)history.pushState({tab:id},'', '/'+id+mountHash(id));
  const content=document.querySelector('#content');if(content)content.scrollTop=0;
  closeNav();
}
for(const b of tabButtons)b.addEventListener('click',()=>activateTab(b.dataset.tab));
addEventListener('popstate',e=>{activateTab((e.state&&e.state.tab)||location.pathname.replace(/^\\//,'')||'overview',false);applyMountHash();});
document.querySelector('#nav-toggle').addEventListener('click',()=>{
  const open=document.body.classList.toggle('nav-open');
  const t=document.querySelector('#nav-toggle');
  t.setAttribute('aria-expanded',String(open));t.setAttribute('aria-label',open?'close navigation':'open navigation');
  document.querySelector('#drawer-scrim').hidden=!open;
});
document.querySelector('#drawer-scrim').addEventListener('click',closeNav);
addEventListener('keydown',e=>{if(e.key==='Escape')closeNav();});
function applySearch(){
  const q=globalSearch.value.trim().toLowerCase();
  const filtering=!!q;
  document.body.classList.toggle('searching',filtering);
  let total=0;const perTab={};
  for(const item of searchItems){
    const sec=item.closest('[data-panel-section]');
    const show=matches(item,q);
    item.hidden=!show;
    if(show){total++;const tp=item.closest('[data-tab-panel]');
      if(tp)perTab[tp.dataset.tabPanel]=(perTab[tp.dataset.tabPanel]||0)+1;}
  }
  for(const sec of panelSections){
    const items=[...sec.querySelectorAll('[data-search-item]')];
    const visible=items.filter(i=>!i.hidden).length;
    const secFiltering=!!q;
    sec.hidden=secFiltering&&visible===0;
    const none=sec.querySelector('[data-no-results]');if(none)none.hidden=!(secFiltering&&visible===0);
    if(secFiltering&&visible>0){sec.open=true;for(const item of items)if(!item.hidden){let n=item.parentElement;while(n&&n!==sec){if(n.tagName==='DETAILS')n.open=true;n=n.parentElement;}}}
  }
  for(const panel of tabPanels){
    if(filtering)panel.hidden=!(perTab[panel.dataset.tabPanel]>0);
  }
  for(const badge of document.querySelectorAll('[data-tab-badge]')){
    const n=perTab[badge.dataset.tabBadge]||0;
    badge.hidden=!filtering||n===0;badge.textContent=n?String(n):'';
  }
  const ss=document.querySelector('#search-status');ss.hidden=!filtering;ss.textContent=filtering?('● '+total+' match'+(total===1?'':'es')):'';
  document.querySelector('#global-no-results').hidden=!(filtering&&total===0);
  if(!filtering)activateTab(activeTab,false);
}
globalSearch.addEventListener('input',applySearch);
document.querySelector('#search-clear').addEventListener('click',()=>{globalSearch.value='';applySearch();globalSearch.focus();});
document.querySelector('#expand-toggle').addEventListener('click',(e)=>{
  const expand=e.currentTarget.getAttribute('aria-pressed')!=='true';
  e.currentTarget.setAttribute('aria-pressed',String(expand));
  e.currentTarget.textContent=expand?'▾ collapse all':'▸ expand all';
  for(const d of document.querySelectorAll('.tab-panels details'))d.open=expand;
});
// unit tabs + catalog/reader switching (oz 2026-12-23)
document.addEventListener('click',e=>{
  const t=e.target.closest('[data-unit-tab]');
  if(t){const wrap=t.closest('[data-unit-tabs]');
    for(const b of wrap.querySelectorAll('[data-unit-tab]'))b.setAttribute('aria-selected',String(b===t));
    for(const pane of wrap.querySelectorAll('[data-unit-pane]'))pane.hidden=pane.dataset.unitPane!==t.dataset.unitTab;
    return;}
});
// catalog wiring via component enhanceCatalog+onOpen (seed 10);
// panel keeps routing: unit pane, tab path, hash, scroll.
${enhanceCatalog.toString()}
let catalogPush=true;
const catalogCtl=enhanceCatalog(document,{onOpen:(kind,id,wrap)=>{
  const pane=wrap.closest('[data-unit-pane]');
  if(pane){const outer=pane.closest('[data-unit-tabs]');
    if(outer){for(const b of outer.querySelectorAll(':scope > .unit-tabbar [data-unit-tab]'))b.setAttribute('aria-selected',String(b.dataset.unitTab===pane.dataset.unitPane));
    for(const p2 of outer.querySelectorAll(':scope > [data-unit-pane]'))p2.hidden=p2!==pane;}}
  const tab=(wrap.closest('[data-tab-panel]')||{}).dataset?.tabPanel||'overview';
  if(catalogPush)history.replaceState(null,'','/'+tab+(id&&['kb','workpaths','projects'].includes(kind)?'#'+kind+'/'+id:''));
  const content=document.querySelector('#content');if(content)content.scrollTop=0;
}});
function catalogOpen(key,push){
  const [kind,id]=[key.slice(0,key.indexOf(':')),key.slice(key.indexOf(':')+1)];
  catalogPush=push;
  const found=catalogCtl.open(kind,id);
  catalogPush=true;
  return found;
}
// admin/datastore mounts (oz 2026-12-28): selector loads the
// estate-aggregated surface (api face, host-router) in the pane iframe;
// selection lives in the hash, #admin/<property> resp
// #datastore/<property>, catalog hash convention.
const mountSelects=[...document.querySelectorAll('[data-admin-mount]')];
function mountLoad(sel,push=true){
  const kind=sel.dataset.adminMount,prop=sel.value;
  const frame=document.querySelector('[data-mount-frame="'+kind+'"]');
  const status=document.querySelector('[data-mount-status="'+kind+'"]');
  const open=document.querySelector('[data-mount-open="'+kind+'"]');
  if(!prop){frame.hidden=true;frame.removeAttribute('src');open.hidden=true;
    status.textContent='▸ no property selected';
    if(push)history.replaceState(null,'','/'+kind);return;}
  const url=sel.dataset.mountPath+'?property='+encodeURIComponent(prop);
  frame.src=url;frame.hidden=false;frame.title=kind+' — '+prop;
  open.href=url;open.hidden=false;
  status.textContent='● '+prop+' · '+url;
  if(push)history.replaceState(null,'','/'+kind+'#'+kind+'/'+encodeURIComponent(prop));
}
for(const sel of mountSelects)sel.addEventListener('change',()=>mountLoad(sel));
function applyMountHash(){
  const m=(location.hash||'').replace(/^#/,'').match(/^(admin|datastore)\\/(.+)$/);
  if(!m)return false;
  const sel=mountSelects.find(s=>s.dataset.adminMount===m[1]);
  if(!sel)return false;
  const prop=decodeURIComponent(m[2]);
  if(![...sel.options].some(o=>o.value===prop))return false;
  sel.value=prop;mountLoad(sel,false);activateTab(m[1],false);return true;
}
activateTab(location.pathname.replace(/^\\//,'')||'overview',false);
applyMountHash();
(()=>{const m=(location.hash||'').replace(/^#/,'').match(/^(kb|workpaths|projects)\\/(.+)$/);
  if(m&&catalogOpen(m[1]+':'+decodeURIComponent(m[2]),false))activateTab(m[1]==='projects'?'projects':'reference',false);})();
// project filter (oz 2026-12-24): text + hosting + flagged, rows only
(()=>{const q=document.querySelector('#project-filter'),host=document.querySelector('#project-host-filter'),flag=document.querySelector('#project-flag-filter');
  if(!q)return;
  const apply=()=>{const needle=q.value.trim().toLowerCase();
    for(const row of document.querySelectorAll('[data-project-row]'))
      row.hidden=!!((needle&&!(row.dataset.search||'').includes(needle))||(host.value&&row.dataset.hosting!==host.value)||(flag.value!==''&&row.dataset.flagged!==flag.value));};
  q.addEventListener('input',apply);host.addEventListener('change',apply);flag.addEventListener('change',apply);})();
if(location.pathname==='/'||!TAB_IDS.includes(location.pathname.replace(/^\\//,'')))history.replaceState({tab:activeTab},'', '/'+activeTab);
async function runAuditFromPanel(collectors,host,btn){
  const status=document.querySelector('#audit-status');
  if(btn)btn.disabled=true;
  if(status)status.textContent='◆ running '+collectors+' on '+host+'…';
  try{
    const r=await fetch('/api/audit/run',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({host,collectors:collectors==='full'?'full':collectors.split(',')})});
    const d=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(d.error||('HTTP '+r.status));
    if(d.audit){auditData=d.audit;auditRender();}
    else if(d.html){const el=document.querySelector('#audit-live');if(el)el.innerHTML=d.html;refreshSearchItems();}
    const st2=document.querySelector('#audit-status');
    if(st2)st2.textContent='● audit run complete: '+collectors+' on '+host+(d.cached?' (cached within cooldown, labeled)':'');
    applySearch();
  }catch(err){const st2=document.querySelector('#audit-status');
    if(st2)st2.textContent='▲ audit run failed: '+err.message;}
  if(btn)btn.disabled=false;
}
document.addEventListener('click',e=>{
  const sel=e.target.closest('[data-audit-run-selected]');
  if(sel){
    const host=sel.dataset.auditRunSelected;
    const picked=[...document.querySelectorAll('[data-audit-select="'+host+'"]:checked')].map(i=>i.value);
    if(!picked.length){const st=document.querySelector('#audit-status');
      if(st)st.textContent='▲ select at least one collector for '+host+', or use the partial preset';return;}
    runAuditFromPanel(picked.join(','),host,sel);return;
  }
  const b=e.target.closest('[data-audit-run]');if(!b)return;
  runAuditFromPanel(b.dataset.auditRun,b.dataset.auditHost,b);
});
// harness ledger tenant client (oz 2026-12-22): loads the
// session-gated /api/harness-ledger.json when the audit pane
// mounts, on filter change, and
// load-more paging by offset. summary/by-family aggregate the
// loaded rows beside the server total; provider strip renders the
// report families. named error states render as-is, no rows invented.
let hlLoaded=false,hlLoading=false,hlRows=[],hlTotal=0,hlReport=null,hlStarted=0;
const hlState={q:'',family:'',status:'',turn:'',window:''};
const HL_PAGE=100;
const hlKnown={family:new Set(),status:new Set(),turn_type:new Set()};
const hlEl=id=>document.querySelector(id);
const hlNum=n=>Number(n||0).toLocaleString('en-US');
const hlCost=n=>'$'+Number(n||0).toFixed(4);
function hlTime(ts){const d=new Date(ts);return isNaN(d.getTime())?String(ts||'—'):d.toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}).toLowerCase();}
function hlIsError(row){return /error|fail/i.test(String(row.status||''))||!!row.error;}
function hlOutcome(row){const s=String(row.status||'unknown');
  return (/^(ok|success|succeeded|complete|completed)$/i.test(s)?'●':hlIsError(row)?'▲':'◆')+' '+s;}
function hlTokens(row){return Number(row.total_tokens!=null?row.total_tokens:(Number(row.prompt_tokens||0)+Number(row.completion_tokens||0)));}
function hlFilters(offset){
  const p=new URLSearchParams({limit:String(HL_PAGE),offset:String(offset)});
  const family=hlState.family,status=hlState.status,turn=hlState.turn,q=hlState.q.trim(),win=hlState.window;
  if(family)p.set('family',family);
  if(status)p.set('status',status);
  if(turn)p.set('turn_type',turn);
  if(q)p.set('q',q);
  if(win)p.set('since',new Date(Date.now()-Number(win)*3600000).toISOString());
  return p;
}
function hlFillOptions(sel,values,allLabel){
  const cur=sel.value;
  const opts=[''].concat([...values].sort());
  if(cur&&!opts.includes(cur))opts.push(cur);
  sel.innerHTML=opts.map(v=>'<option value="'+escHtml(v)+'">'+escHtml(v||allLabel)+'</option>').join('');
  sel.value=cur;
}
function hlRenderSummary(){
  const el=hlEl('#hl-summary');if(!el)return;
  if(!hlRows.length&&!hlTotal){el.innerHTML='';return;}
  const tokens=hlRows.reduce((a,r)=>a+hlTokens(r),0);
  const cost=hlRows.reduce((a,r)=>a+Number(r.cost_usd||0),0);
  const errors=hlRows.filter(hlIsError).length;
  const errPct=hlRows.length?Math.round(errors/hlRows.length*100):0;
  const byFamily={};
  for(const r of hlRows){const f=r.family||r.provider_entry||'unknown';
    const b=byFamily[f]=byFamily[f]||{calls:0,tokens:0,cost:0,errors:0};
    b.calls++;b.tokens+=hlTokens(r);b.cost+=Number(r.cost_usd||0);if(hlIsError(r))b.errors++;}
  const famRows=Object.entries(byFamily).sort((a,b)=>b[1].calls-a[1].calls).map(([f,b])=>
    '<div class="fam-row" data-search-item data-search="'+escHtml(('harness ledger family '+f).toLowerCase())+'"><strong class="grow">'+escHtml(f)+'</strong><span>'+hlNum(b.calls)+' calls</span><span>'+hlNum(b.tokens)+' tok</span><span>'+hlCost(b.cost)+'</span><span>'+(b.errors?'▲ ':'● ')+hlNum(b.errors)+' err</span></div>').join('');
  el.innerHTML='<div class="stat-strip">'
    +'<div class="stat"><b>'+hlNum(hlTotal)+'</b><span>calls</span></div>'
    +'<div class="stat"><b>'+hlNum(tokens)+'</b><span>tokens loaded</span></div>'
    +'<div class="stat"><b>'+hlCost(cost)+'</b><span>cost loaded</span></div>'
    +'<div class="stat"><b>'+(errors?'▲ ':'● ')+hlNum(errors)+'</b><span>errors loaded '+errPct+'%</span></div>'
    +'<div class="stat"><b>'+hlNum(hlRows.length)+'</b><span>of '+hlNum(hlTotal)+' shown</span></div></div>'
    +(famRows?'<details class="compact-row"><summary>◆ by family (loaded rows)</summary>'+famRows+'</details>':'');
}
function hlEntryState(e){
  if(e.configured===false)return '▲ not configured';
  if(e.paused)return '▲ paused';
  if(e.cooling_down)return '▲ cooling down'+(e.cooldown_remaining_secs!=null?' ('+Math.round(e.cooldown_remaining_secs)+'s left)':'');
  if(e.in_rotation)return '● in rotation';
  return '◆ out of rotation';
}
function hlRenderProviders(){
  const el=hlEl('#hl-providers');if(!el)return;
  const families=(hlReport&&hlReport.providers)||[];
  if(!families.length){el.innerHTML='';return;}
  el.innerHTML='<h3>◆ providers</h3><div class="compact-rows">'+families.map(fam=>{
    const entries=fam.entries||[];
    const lines=entries.map(e=>{
      const meta=[(e.lanes||[]).join('/'),(e.capabilities||[]).join('/'),
        e.model_pin?'pin '+e.model_pin:''].filter(Boolean).join(' · ');
      return '<div class="hl-entry" data-search-item data-search="'+escHtml(('harness provider '+fam.family+' '+e.name+' '+hlEntryState(e)).toLowerCase())+'"><span>'+escHtml(hlEntryState(e))+'</span><strong>'+escHtml(e.name)+'</strong>'+(meta?'<span class="muted">'+escHtml(meta)+'</span>':'')+'</div>';
    }).join('');
    return '<details class="compact-row"><summary><strong class="grow">◆ '+escHtml(fam.family)+'</strong><span class="num">'+entries.length+' entr'+(entries.length===1?'y':'ies')+'</span></summary>'+lines+'</details>';
  }).join('')+'</div>';
}
function hlRenderRows(){
  const el=hlEl('#hl-rows');if(!el)return;
  if(!hlRows.length){el.innerHTML='<p class="muted">● no rows match</p>';return;}
  const detail=(label,value)=>'<div><b>'+label+'</b>'+value+'</div>';
  el.innerHTML='<div class="compact-rows">'+hlRows.map(r=>{
    const model=r.served_model||r.model||r.requested_model||'—';
    const who=[r.client,r.user].filter(Boolean).join(' · ')||'—';
    const dur=r.duration_ms==null?'—':(r.duration_ms>=1000?(r.duration_ms/1000).toFixed(1)+'s':Math.round(r.duration_ms)+'ms');
    const search=('harness ledger '+[r.family,r.provider_entry,r.model,r.requested_model,r.served_model,r.client,r.user,r.status,r.turn_type,r.key_alias].filter(Boolean).join(' ')).toLowerCase();
    return '<details class="compact-row" data-search-item data-search="'+escHtml(search)+'"><summary>'
      +'<span class="num">'+escHtml(hlTime(r.timestamp))+'</span>'
      +'<span>'+escHtml(hlOutcome(r))+'</span>'
      +'<strong class="grow">'+escHtml(model)+'</strong>'
      +'<span class="num">'+hlNum(hlTokens(r))+' tok</span>'
      +'<span class="num">'+hlCost(r.cost_usd)+'</span>'
      +'<span class="num">'+escHtml(dur)+'</span></summary>'
      +'<div class="compact-detail">'
      +detail('family / entry','<strong>'+escHtml(r.family||'—')+'</strong> '+escHtml(r.provider_entry||'')+(r.key_alias?' · '+escHtml(r.key_alias):''))
      +detail('client',escHtml(who))
      +detail('tokens',hlNum(r.prompt_tokens)+' + '+hlNum(r.completion_tokens))
      +detail('turn type',escHtml(r.turn_type||'—'))
      +(r.requested_model&&r.requested_model!==model?detail('requested',escHtml(r.requested_model)):'')
      +(r.error?detail('error',escHtml(r.error)):'')
      +'</div></details>';
  }).join('')+'</div>';
}
function hlRenderAll(){
  if(!hlEl('#hl-status'))return;
  hlFillOptions(hlEl('#hl-family'),hlKnown.family,'all families');
  hlFillOptions(hlEl('#hl-status-filter'),hlKnown.status,'all statuses');
  hlFillOptions(hlEl('#hl-turn-type'),hlKnown.turn_type,'all turn types');
  hlRenderSummary();hlRenderProviders();hlRenderRows();
  const more=hlEl('#hl-more');
  more.hidden=hlRows.length>=hlTotal;
  more.textContent='◆ load more rows ('+hlNum(hlRows.length)+' of '+hlNum(hlTotal)+')';
  refreshSearchItems();
  if(globalSearch.value.trim())applySearch();
}
async function loadHarnessLedger(append=false){
  if(hlLoading&&Date.now()-hlStarted<25000)return;hlLoading=true;hlStarted=Date.now();
  const status=hlEl('#hl-status');if(!status)return;
  status.textContent='◆ loading harness ledger…';
  try{
    const {r,d}=await fetchJson('/api/harness-ledger.json?'+hlFilters(append?hlRows.length:0).toString(),{},20000);
    if(r.status===401){if(hlEl('#hl-status'))status.textContent='▲ login required';hlLoaded=false;return;}
    if(!r.ok)throw new Error('http '+r.status);
    hlReport=d.report||null;
    for(const fam of ((hlReport&&hlReport.providers)||[]))if(fam.family)hlKnown.family.add(fam.family);
    if(d.ledger){
      const rows=d.ledger.rows||[];
      hlRows=append?hlRows.concat(rows):rows;
      hlTotal=Number(d.ledger.total!=null?d.ledger.total:hlRows.length);
      for(const row of rows){
        if(row.family)hlKnown.family.add(row.family);
        if(row.status)hlKnown.status.add(row.status);
        if(row.turn_type)hlKnown.turn_type.add(row.turn_type);
      }
    }else if(!append){hlRows=[];hlTotal=0;}
    hlLoaded=true;
    if(d.error){
      status.textContent='▲ '+String(d.error).replaceAll('_',' ')+(d.detail?' — '+d.detail:'');
    }else{
      status.textContent='● harness ledger · '+hlNum(hlTotal)+' rows'+(hlReport&&hlReport.generated_at?' · report '+hlTime(hlReport.generated_at):'');
    }
    hlRenderAll();
  }catch(e){
    status.textContent='▲ harness ledger unavailable: '+(e.name==='AbortError'?'request timed out':e.message)+' — tap refresh to retry';
    hlLoaded=false;
  }finally{hlLoading=false;}
}
function hlMount(){
  const pane=hlEl('#hl-status');if(!pane)return;
  if(pane.dataset.bound){if(hlLoaded)hlRenderAll();return;}
  pane.dataset.bound='1';
  hlEl('#hl-q').value=hlState.q;hlEl('#hl-window').value=hlState.window;
  hlFillOptions(hlEl('#hl-family'),hlKnown.family,'all families');
  hlFillOptions(hlEl('#hl-status-filter'),hlKnown.status,'all statuses');
  hlFillOptions(hlEl('#hl-turn-type'),hlKnown.turn_type,'all turn types');
  hlEl('#hl-family').value=hlState.family;
  hlEl('#hl-status-filter').value=hlState.status;
  hlEl('#hl-turn-type').value=hlState.turn;
  hlEl('#hl-refresh').addEventListener('click',()=>loadHarnessLedger(false));
  hlEl('#hl-clear').addEventListener('click',()=>{
    hlState.q=hlState.family=hlState.status=hlState.turn=hlState.window='';
    hlEl('#hl-q').value='';hlEl('#hl-family').value='';hlEl('#hl-status-filter').value='';
    hlEl('#hl-turn-type').value='';hlEl('#hl-window').value='';loadHarnessLedger(false);});
  hlEl('#hl-more').addEventListener('click',()=>loadHarnessLedger(true));
  hlEl('#hl-family').addEventListener('change',e=>{hlState.family=e.target.value;loadHarnessLedger(false);});
  hlEl('#hl-status-filter').addEventListener('change',e=>{hlState.status=e.target.value;loadHarnessLedger(false);});
  hlEl('#hl-turn-type').addEventListener('change',e=>{hlState.turn=e.target.value;loadHarnessLedger(false);});
  hlEl('#hl-window').addEventListener('change',e=>{hlState.window=e.target.value;loadHarnessLedger(false);});
  let hlSearchTimer=null;
  hlEl('#hl-q').addEventListener('input',e=>{hlState.q=e.target.value;
    clearTimeout(hlSearchTimer);hlSearchTimer=setTimeout(()=>loadHarnessLedger(false),400);});
  if(hlLoaded)hlRenderAll();else loadHarnessLedger(false);
}

// elicit tenant client (oz 2026-12-23): read-only sessions list
// from session-gated /api/elicit.json on pane mount + refresh.
// named error states render as-is, no sessions invented.
let elLoaded=false,elLoading=false,elSessions=[],elStarted=0;
async function loadElicit(){
  if(elLoading&&Date.now()-elStarted<25000)return;elLoading=true;elStarted=Date.now();
  const status=hlEl('#el-status');if(!status){elLoading=false;return;}
  status.textContent='◆ loading elicit sessions…';
  try{
    const {r,d}=await fetchJson('/api/elicit.json',{},20000);
    if(r.status===401){status.textContent='▲ login required';elLoaded=false;return;}
    if(!r.ok)throw new Error('http '+r.status);
    elSessions=d.sessions||[];
    elLoaded=true;
    const open=elSessions.filter(x=>x.status==='open').length;
    status.textContent=d.error?('▲ '+String(d.error).replaceAll('_',' ')+(d.detail?' — '+d.detail:''))
      :('● elicit · '+open+' open / '+elSessions.length+' sessions'+(d.health&&d.health.channel?' · channel '+d.health.channel:''));
    const el=hlEl('#el-sessions');if(!el)return;
    if(!elSessions.length){el.innerHTML='<p class="muted">● no sessions</p>';return;}
    el.innerHTML='<div class="compact-rows">'+elSessions.map(x=>{
      const prog=x.progress||{};
      const search=('elicit session '+[x.id,x.title,x.status,x.created_by].filter(Boolean).join(' ')).toLowerCase();
      return '<details class="compact-row" data-search-item data-search="'+escHtml(search)+'"><summary>'
        +'<span>'+(x.status==='open'?'● ':'◆ ')+escHtml(x.status||'—')+'</span>'
        +'<strong class="grow">'+escHtml(x.title||x.id)+'</strong>'
        +'<span class="num">'+escHtml(prog.answered!=null?prog.answered:'?')+' / '+escHtml(prog.total!=null?prog.total:'?')+'</span></summary>'
        +'<div class="compact-detail"><div><b>session</b><a href="https://elicit.casuconsulto.click/s/'+escHtml(x.id)+'" target="_blank" rel="noopener">'+escHtml(x.id)+'</a></div>'
        +'<div><b>created by</b>'+escHtml(x.created_by||'—')+'</div></div></details>';
    }).join('')+'</div>';
    refreshSearchItems();
    if(globalSearch.value.trim())applySearch();
  }catch(e){
    status.textContent='▲ elicit unavailable: '+(e.name==='AbortError'?'request timed out':e.message)+' — tap refresh to retry';
    elLoaded=false;
  }finally{elLoading=false;}
}
function elMount(){
  const pane=hlEl('#el-status');if(!pane)return;
  if(pane.dataset.bound)return;
  pane.dataset.bound='1';
  hlEl('#el-refresh').addEventListener('click',()=>loadElicit());
  loadElicit();
}

// vault tenant client (oz 2026-12-23): read-only request
// metadata from session-gated /api/vault.json on pane mount +
// refresh. named error states render as-is, nothing invented.
let vaLoaded=false,vaLoading=false,vaRequests=[],vaStarted=0;
async function loadVault(){
  if(vaLoading&&Date.now()-vaStarted<25000)return;vaLoading=true;vaStarted=Date.now();
  const status=hlEl('#va-status');if(!status){vaLoading=false;return;}
  status.textContent='◆ loading vault requests…';
  try{
    const {r,d}=await fetchJson('/api/vault.json',{},20000);
    if(r.status===401){status.textContent='▲ login required';vaLoaded=false;return;}
    if(!r.ok)throw new Error('http '+r.status);
    vaRequests=d.requests||[];
    vaLoaded=true;
    const pending=vaRequests.filter(x=>x.status!=='filled'&&x.status!=='expired').length;
    status.textContent=d.error?('▲ '+String(d.error).replaceAll('_',' ')+(d.detail?' — '+d.detail:''))
      :('● vault · '+pending+' pending / '+vaRequests.length+' requests');
    const el=hlEl('#va-requests');if(!el)return;
    if(!vaRequests.length){el.innerHTML='<p class="muted">● no requests</p>';return;}
    el.innerHTML='<div class="compact-rows">'+vaRequests.map(x=>{
      const fields=(x.fields||[]).map(f=>f.name).join(',');
      const search=('vault request '+[x.id,x.name,x.status,x.recipient].filter(Boolean).join(' ')).toLowerCase();
      return '<details class="compact-row" data-search-item data-search="'+escHtml(search)+'"><summary>'
        +'<span>'+(x.status==='filled'?'● ':'◆ ')+escHtml(x.status||'—')+'</span>'
        +'<strong class="grow">'+escHtml(x.name||x.id)+'</strong>'
        +'<span class="num">'+escHtml(x.recipient||'—')+'</span></summary>'
        +'<div class="compact-detail"><div><b>request</b>'+escHtml(x.id)+'</div>'
        +'<div><b>fields</b>'+escHtml(fields||'—')+'</div>'
        +'<div><b>expires</b>'+escHtml(x.expires_at||'—')+'</div></div></details>';
    }).join('')+'</div>';
    refreshSearchItems();
    if(globalSearch.value.trim())applySearch();
  }catch(e){
    status.textContent='▲ vault unavailable: '+(e.name==='AbortError'?'request timed out':e.message)+' — tap refresh to retry';
    vaLoaded=false;
  }finally{vaLoading=false;}
}
function vaMount(){
  const pane=hlEl('#va-status');if(!pane)return;
  if(pane.dataset.bound)return;
  pane.dataset.bound='1';
  hlEl('#va-refresh').addEventListener('click',()=>loadVault());
  loadVault();
}

// go tenant client: read-only health/auth status from
// session-gated /api/go.json on pane mount + refresh. named
// error states render as-is, no links invented (oz-session
// only in the service, no token held panel-side).
let goLoading=false,goStarted=0;
async function loadGo(){
  if(goLoading&&Date.now()-goStarted<25000)return;goLoading=true;goStarted=Date.now();
  const status=hlEl('#go-status');if(!status){goLoading=false;return;}
  status.textContent='◆ loading go status…';
  try{
    const {r,d}=await fetchJson('/api/go.json',{},20000);
    if(r.status===401){status.textContent='▲ login required';return;}
    if(!r.ok)throw new Error('http '+r.status);
    const enrolled=d.auth&&d.auth.enrolled_by_rp?Object.values(d.auth.enrolled_by_rp).reduce((n,v)=>n+(Number(v)||0),0):null;
    status.textContent=d.error?('▲ '+String(d.error).replaceAll('_',' ')+(d.detail?' — '+d.detail:''))
      :('● go · auth '+(d.health&&d.health.auth_configured?'configured':'▲ unconfigured')+' · passkeys enrolled '+(enrolled==null?'?':enrolled));
    const el=hlEl('#go-detail');if(!el)return;
    if(d.error){el.innerHTML='';return;}
    const rps=d.auth&&d.auth.enrolled_by_rp?Object.entries(d.auth.enrolled_by_rp):[];
    el.innerHTML='<div class="compact-rows">'+rps.map(([rp,n])=>{
      const search=('go passkey enrolled '+rp).toLowerCase();
      return '<div class="compact-row" data-search-item data-search="'+escHtml(search)+'">'
        +'<span>'+(n>0?'● ':'▲ ')+'enrolled</span>'
        +'<strong class="grow">'+escHtml(rp)+'</strong>'
        +'<span class="num">'+escHtml(n)+'</span></div>';
    }).join('')+'</div>'+(enrolled===0?'<p class="muted">▲ no passkey enrolled on any rp — oz enrolls from an authenticated session</p>':'');
    refreshSearchItems();
    if(globalSearch.value.trim())applySearch();
  }catch(e){
    status.textContent='▲ go unavailable: '+(e.name==='AbortError'?'request timed out':e.message)+' — tap refresh to retry';
  }finally{goLoading=false;}
}
function goMount(){
  const pane=hlEl('#go-status');if(!pane)return;
  if(pane.dataset.bound)return;
  pane.dataset.bound='1';
  hlEl('#go-refresh').addEventListener('click',()=>loadGo());
  loadGo();
}


// dns editor client (oz 2026-12-23): live zone records from
// session-gated /api/dns.json; create/edit/delete via POST
// /api/dns, confirm step on edit/delete, keys never client-side.
let dnsLoaded=false,dnsLoading=false,dnsRecords=[],dnsStarted=0;
async function dnsPost(body){
  const {r,d}=await fetchJson('/api/dns',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)},30000);
  if(!r.ok)throw new Error(d.error||('http '+r.status));
  return d;
}
function dnsRenderEditor(){
  const el=hlEl('#dns-editor');if(!el)return;
  const types=['A','AAAA','CNAME','TXT','MX','NS','ALIAS','SRV','CAA'];
  const opts=types.map(t=>'<option>'+t+'</option>').join('');
  const rows=dnsRecords.map((x,i)=>'<tr data-search-item data-search="'+escHtml(('dns record '+x.name+' '+x.type+' '+x.value).toLowerCase())+'">'
    +'<td data-label="name"><strong>'+escHtml(x.name)+'</strong></td>'
    +'<td data-label="type">'+escHtml(x.type)+'</td>'
    +'<td data-label="value">'+escHtml(x.value)+'</td>'
    +'<td data-label="ttl">'+escHtml(x.ttl)+'</td>'
    +'<td data-label="actions"><button type="button" data-dns-edit="'+i+'">edit</button> <button type="button" data-dns-delete="'+i+'">delete</button></td></tr>').join('');
  el.innerHTML='<h3>new record</h3><p><label>name <input id="dns-new-name" placeholder="label or @"></label> '
    +'<label>type <select id="dns-new-type">'+opts+'</select></label> '
    +'<label>value <input id="dns-new-value"></label> '
    +'<label>ttl <input id="dns-new-ttl" type="number" value="600" min="600"></label> '
    +'<button type="button" id="dns-create">create</button></p>'
    +'<div id="dns-confirm" hidden></div>'
    +'<div class="table-scroll" role="region" aria-label="table, scrolls in place if needed" tabindex="0"><table><thead><tr><th>name</th><th>type</th><th>value</th><th>ttl</th><th>actions</th></tr></thead><tbody>'+rows+'</tbody></table></div>';
  const status=hlEl('#dns-status');
  const confirmBox=(html,fn)=>{const c=hlEl('#dns-confirm');c.hidden=false;
    c.innerHTML=html+' <button type="button" id="dns-confirm-go">confirm</button> <button type="button" id="dns-confirm-no">cancel</button>';
    hlEl('#dns-confirm-no').addEventListener('click',()=>{c.hidden=true;});
    hlEl('#dns-confirm-go').addEventListener('click',async()=>{c.hidden=true;
      try{await fn();status.textContent='● saved';await loadDns();}
      catch(e){status.textContent='▲ '+e.message;}});};
  hlEl('#dns-create').addEventListener('click',async()=>{
    try{await dnsPost({action:'create',name:hlEl('#dns-new-name').value,type:hlEl('#dns-new-type').value,
      value:hlEl('#dns-new-value').value,ttl:Number(hlEl('#dns-new-ttl').value)});
      status.textContent='● created';await loadDns();}
    catch(e){status.textContent='▲ '+e.message;}});
  for(const b of el.querySelectorAll('[data-dns-delete]'))b.addEventListener('click',()=>{
    const x=dnsRecords[Number(b.dataset.dnsDelete)];
    confirmBox('▲ delete '+escHtml(x.name)+' '+escHtml(x.type)+' '+escHtml(x.value)+'?',
      ()=>dnsPost({action:'delete',id:x.id,confirm:true}));});
  for(const b of el.querySelectorAll('[data-dns-edit]'))b.addEventListener('click',()=>{
    const x=dnsRecords[Number(b.dataset.dnsEdit)];
    const c=hlEl('#dns-confirm');c.hidden=false;
    c.innerHTML='<label>name <input id="dns-edit-name" value="'+escHtml(x.label!=null?x.label:x.name)+'"></label> '
      +'<label>type <select id="dns-edit-type">'+types.map(t=>'<option'+(t===x.type?' selected':'')+'>'+t+'</option>').join('')+'</select></label> '
      +'<label>value <input id="dns-edit-value" value="'+escHtml(x.value)+'"></label> '
      +'<label>ttl <input id="dns-edit-ttl" type="number" min="600" value="'+escHtml(x.ttl)+'"></label> '
      +'<button type="button" id="dns-edit-go">confirm edit</button> <button type="button" id="dns-edit-no">cancel</button>';
    hlEl('#dns-edit-no').addEventListener('click',()=>{c.hidden=true;});
    hlEl('#dns-edit-go').addEventListener('click',async()=>{c.hidden=true;
      try{await dnsPost({action:'edit',id:x.id,confirm:true,name:hlEl('#dns-edit-name').value,
        type:hlEl('#dns-edit-type').value,value:hlEl('#dns-edit-value').value,
        ttl:Number(hlEl('#dns-edit-ttl').value)});status.textContent='● saved';await loadDns();}
      catch(e){status.textContent='▲ '+e.message;}});});
  refreshSearchItems();if(globalSearch.value.trim())applySearch();
}
async function loadDns(){
  if(dnsLoading&&Date.now()-dnsStarted<25000)return;dnsLoading=true;dnsStarted=Date.now();
  const status=hlEl('#dns-status');if(!status){dnsLoading=false;return;}
  status.textContent='◆ loading zone records…';
  try{
    const {r,d}=await fetchJson('/api/dns.json',{},20000);
    if(r.status===401){status.textContent='▲ login required';dnsLoaded=false;return;}
    if(!r.ok)throw new Error(d.error||('http '+r.status));
    dnsRecords=d.records||[];dnsLoaded=true;
    status.textContent=d.error?('▲ '+String(d.error).replaceAll('_',' ')+(d.detail?' — '+d.detail:''))
      :('● '+(d.zone||'')+' · '+dnsRecords.length+' zone records');
    dnsRenderEditor();
  }catch(e){status.textContent='▲ dns unavailable: '+(e.name==='AbortError'?'request timed out':e.message)+' — tap refresh to retry';dnsLoaded=false;}
  finally{dnsLoading=false;}
}
function dnsMount(){
  const pane=hlEl('#dns-status');if(!pane||pane.dataset.bound)return;
  pane.dataset.bound='1';
  hlEl('#dns-refresh').addEventListener('click',()=>loadDns());
  loadDns();
}

// agent settings client (oz 2026-12-24): same-origin GET/PUT
// /page/settings/<node>, session-gated server-side; the panel
// server proxies to the casu-mcp relay. fields stay empty and
// save disabled until a live read lands — defaults are hints in
// the markup, never values dressed as current. save confirms
// with every changed field named, then re-reads from the PUT
// response (the relay's stored truth, incl. updated_at/by).
const AGENT_SETTINGS_FIELDS=${JSON.stringify(AGENT_SETTINGS_FIELDS)};
const validateAgentSettings=${validateAgentSettings.toString()};
let settingsLoaded=null,settingsNode='';
function settingsHuman(field,v){
  if(!Number.isInteger(v)||field.unit!=='seconds')return '';
  if(v%86400===0)return '· '+(v/86400)+'d';
  if(v%3600===0)return '· '+(v/3600)+'h';
  if(v%60===0)return '· '+(v/60)+'m';
  return '';
}
function settingsReadForm(){
  const out={};
  for(const f of AGENT_SETTINGS_FIELDS){
    const el=hlEl('#settings-'+f.id);
    out[f.id]=el&&el.value.trim()!==''?Number(el.value):NaN;
  }
  return out;
}
function settingsRefresh(){
  for(const f of AGENT_SETTINGS_FIELDS){
    const el=hlEl('#settings-'+f.id);if(!el)continue;
    el.disabled=!settingsLoaded;
    const hint=document.querySelector('[data-settings-human="'+f.id+'"]');
    if(hint)hint.textContent=settingsHuman(f,Number(el.value));
  }
  const save=hlEl('#settings-save');if(!save)return;
  if(!settingsLoaded){save.disabled=true;return;}
  const cur=settingsReadForm();
  const dirty=AGENT_SETTINGS_FIELDS.some(f=>cur[f.id]!==settingsLoaded[f.id]);
  save.disabled=!dirty||validateAgentSettings(cur).length>0;
}
function settingsApply(d){
  settingsLoaded={};
  for(const f of AGENT_SETTINGS_FIELDS){
    settingsLoaded[f.id]=d.settings?d.settings[f.id]:undefined;
    const el=hlEl('#settings-'+f.id);
    if(el)el.value=settingsLoaded[f.id]!=null?String(settingsLoaded[f.id]):'';
  }
  const upd=hlEl('#settings-updated');
  if(upd)upd.textContent=d.updated_at?('updated '+hlTime(d.updated_at)+(d.updated_by?' by '+d.updated_by:'')):'';
  hlEl('#settings-confirm').hidden=true;
  settingsRefresh();
}
async function loadSettings(){
  const status=hlEl('#settings-status');if(!status)return;
  const node=hlEl('#settings-node').value.trim();
  if(!node){status.textContent='▲ enter a node id first';hlEl('#settings-node').focus();return;}
  status.textContent='◆ loading settings for '+node+'…';
  try{
    const {r,d}=await fetchJson('/page/settings/'+encodeURIComponent(node),{},20000);
    if(r.status===401){status.textContent='▲ login required';settingsLoaded=null;settingsRefresh();return;}
    if(!r.ok)throw new Error(d.error||('http '+r.status));
    settingsNode=node;
    try{localStorage.setItem('casu-settings-node',node);}catch(e){}
    settingsApply(d);
    status.textContent='● settings · '+node;
    hlEl('#settings-result').textContent='';
  }catch(e){
    settingsLoaded=null;settingsRefresh();
    status.textContent='▲ settings unavailable for '+node+': '+(e.name==='AbortError'?'request timed out':e.message);
  }
}
async function saveSettings(){
  const result=hlEl('#settings-result');
  const cur=settingsReadForm();
  const errors=validateAgentSettings(cur);
  if(errors.length){result.textContent='▲ '+errors.join('; ');return;}
  result.textContent='◆ saving settings for '+settingsNode+'…';
  try{
    const {r,d}=await fetchJson('/page/settings/'+encodeURIComponent(settingsNode),
      {method:'PUT',headers:{'content-type':'application/json'},
       body:JSON.stringify({node_id:settingsNode,settings:cur})},20000);
    if(r.status===401){result.textContent='▲ login required';return;}
    if(!r.ok)throw new Error(d.error||('http '+r.status));
    settingsApply(d);
    hlEl('#settings-status').textContent='● settings · '+settingsNode;
    result.textContent='● saved';
  }catch(e){result.textContent='▲ save failed: '+(e.name==='AbortError'?'request timed out':e.message);}
}
function settingsMount(){
  const pane=hlEl('#settings-status');if(!pane||pane.dataset.bound)return;
  pane.dataset.bound='1';
  try{const remembered=localStorage.getItem('casu-settings-node');
    if(remembered)hlEl('#settings-node').value=remembered;}catch(e){}
  hlEl('#settings-load').addEventListener('click',loadSettings);
  hlEl('#settings-node').addEventListener('keydown',e=>{
    if(e.key==='Enter'){e.preventDefault();loadSettings();}});
  for(const f of AGENT_SETTINGS_FIELDS)
    hlEl('#settings-'+f.id).addEventListener('input',settingsRefresh);
  hlEl('#settings-save').addEventListener('click',()=>{
    const cur=settingsReadForm();
    const changed=AGENT_SETTINGS_FIELDS.filter(f=>cur[f.id]!==settingsLoaded[f.id]);
    if(!changed.length)return;
    hlEl('#settings-confirm-list').innerHTML=changed.map(f=>
      '<li>'+escHtml(f.label)+': '+escHtml(settingsLoaded[f.id])+' → '+escHtml(cur[f.id])+' '+escHtml(f.unit)+'</li>').join('');
    hlEl('#settings-confirm').hidden=false;
  });
  hlEl('#settings-confirm-no').addEventListener('click',()=>{
    hlEl('#settings-confirm').hidden=true;});
  hlEl('#settings-confirm-go').addEventListener('click',()=>{
    hlEl('#settings-confirm').hidden=true;saveSettings();});
  settingsRefresh();
  if(hlEl('#settings-node').value.trim())loadSettings();
}

auditInit(()=>{refreshSearchItems();applySearch();hlMount();elMount();vaMount();goMount();dnsMount();settingsMount();});
document.addEventListener('visibilitychange',()=>{if(document.hidden)return;
  if(hlEl('#hl-status')&&!hlLoaded)loadHarnessLedger(false);
  if(hlEl('#el-status')&&!elLoaded)loadElicit();
  if(hlEl('#va-status')&&!vaLoaded)loadVault();
  if(hlEl('#dns-status')&&!dnsLoaded)loadDns();});
const $=id=>document.querySelector(id);
const authNote=$('#auth-note'),authStatusEl=$('#auth-status');
const authButtons={passcode:$('#auth-passcode-login'),passkey:$('#auth-passkey-login'),enroll:$('#auth-passkey-enroll'),logout:$('#auth-logout')};
let authed=false,enrolled=0,configured=true,statusKnown=false;
const authUiState=${authUiState.toString()};
const b64uToBuf=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0)).buffer;
const bufToB64u=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
function setAuthButtons(busy=false){
  const st=statusKnown?authUiState(authed,enrolled,configured):{showPasscodeField:false,buttons:[]};
  $('#auth-passcode-field').hidden=!st.showPasscodeField;
  for(const name of Object.keys(authButtons)){
    const b=authButtons[name],show=st.buttons.includes(name);
    b.hidden=!show;b.disabled=busy||!show;b.setAttribute('aria-busy',busy?'true':'false');
  }
  if(typeof setActionButtons==='function')setActionButtons();
}
async function fetchJson(url,opts={},timeoutMs=10000){
  const ctl=new AbortController();const timer=setTimeout(()=>ctl.abort(),timeoutMs);
  try{const r=await fetch(url,{...opts,signal:ctl.signal});let d={};try{d=await r.json();}catch(e){}
    return {r,d};}finally{clearTimeout(timer);}
}
async function authStatus(){
  try{const {r,d}=await fetchJson('/api/auth');
    if(!r.ok)throw new Error('auth status HTTP '+r.status);
    authed=!!d.authed;enrolled=Number(d.auth&&d.auth.enrolled_by_rp&&d.auth.enrolled_by_rp[location.hostname]||0);configured=!!(d.auth&&d.auth.configured);statusKnown=true;
    authStatusEl.textContent=authUiState(authed,enrolled,configured).status;
  }catch(e){authed=false;configured=true;statusKnown=true;authStatusEl.textContent='▲ status unavailable: '+(e.name==='AbortError'?'request timed out':e.message);}
  setAuthButtons(false);
}
async function passkeyCall(action,extra={}){const {r,d}=await fetchJson('/api/auth/passkey',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,...extra})});
  if(!r.ok)throw new Error(d.error||('HTTP '+r.status));return d;}
async function passcodeLogin(){
  const code=$('#auth-passcode').value.trim();
  if(!code){authNote.textContent='▲ enter passcode first';$('#auth-passcode').focus();return;}
  setAuthButtons(true);authNote.textContent='◆ checking passcode…';
  try{const {r,d}=await fetchJson('/api/auth',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({passcode:code})});
    if(r.ok){authNote.textContent='● logged in';$('#auth-passcode').value='';location.reload();return;}
    else authNote.textContent='▲ unauthorized — passcode not accepted (HTTP '+r.status+(d.error?': '+d.error:'')+')';
  }catch(e){authNote.textContent='▲ passcode request failed: '+(e.name==='AbortError'?'request timed out':e.message);}
  await authStatus();
}
$('#auth-passcode-login').addEventListener('click',passcodeLogin);
$('#auth-passcode').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();passcodeLogin();}});
$('#auth-passkey-login').addEventListener('click',async()=>{setAuthButtons(true);authNote.textContent='◆ waiting for passkey…';try{
  const d=await passkeyCall('login-options');const o=d.options;
  o.challenge=b64uToBuf(o.challenge);o.allowCredentials=(o.allowCredentials||[]).map(c=>({type:c.type,id:b64uToBuf(c.id),transports:c.transports||['internal','hybrid']}));
  const cred=await navigator.credentials.get({publicKey:o});
  await passkeyCall('login',{token:d.token,credential:{id:cred.id,response:{clientDataJSON:bufToB64u(cred.response.clientDataJSON),authenticatorData:bufToB64u(cred.response.authenticatorData),signature:bufToB64u(cred.response.signature)}}});
  authNote.textContent='● logged in';location.reload();return;
}catch(e){authNote.textContent='▲ passkey login failed: '+e.message;}await authStatus();});
$('#auth-passkey-enroll').addEventListener('click',async()=>{setAuthButtons(true);authNote.textContent='◆ waiting to enroll passkey…';try{
  const d=await passkeyCall('register-options');const o=d.options;
  o.challenge=b64uToBuf(o.challenge);o.user.id=b64uToBuf(o.user.id);
  o.excludeCredentials=(o.excludeCredentials||[]).map(c=>({type:c.type,id:b64uToBuf(c.id),transports:c.transports||['internal','hybrid']}));
  const cred=await navigator.credentials.create({publicKey:o});
  const out=await passkeyCall('register',{token:d.token,label:navigator.platform||'',transports:(cred.response.getTransports?cred.response.getTransports():[]),credential:{id:cred.id,response:{clientDataJSON:bufToB64u(cred.response.clientDataJSON),attestationObject:bufToB64u(cred.response.attestationObject)}}});
  authNote.textContent=out.already?'● that passkey is already enrolled':'● passkey enrolled on this device';
}catch(e){authNote.textContent='▲ enroll failed: '+e.message+' — if this device/provider already holds an enrolled passkey, it cannot enroll twice';}await authStatus();});
$('#auth-logout').addEventListener('click',async()=>{setAuthButtons(true);try{
  const {r}=await fetchJson('/api/auth',{method:'DELETE'});
  if(r.ok){location.assign('/login');return;}
  authNote.textContent='▲ log out failed (HTTP '+r.status+')';
}catch(e){authNote.textContent='▲ log out failed: '+e.message;}await authStatus();});

// actions client: login-gated, confirm step, result in place,
// queue/results/schedules/reports from GET /api/actions.
// server enforces login + confirm:true + audit log regardless of ui.
// mobile (oz 2026-12-22): horizontal action tab bar, one body at a
// time (css hides the rest; desktop shows all cards).
function activateAction(id){
  for(const b of document.querySelectorAll('[data-action-tab]'))b.setAttribute('aria-selected',String(b.dataset.actionTab===id));
  for(const c of document.querySelectorAll('[data-action-card]'))c.classList.toggle('action-active',c.dataset.actionCard===id);
}
for(const b of document.querySelectorAll('[data-action-tab]')){
  b.addEventListener('click',()=>{activateAction(b.dataset.actionTab);
    b.scrollIntoView({block:'nearest',inline:'center',behavior:'smooth'});});
}
// conditional schedule fields (oz 2026-12-22): interval only for
// interval cadence; embed only rag-reindex; host only
// delegate-ingest/audit-run.
function syncScheduleFields(){
  const target=document.querySelector('#action-schedule-action');
  const cadence=document.querySelector('#action-schedule-cadence');
  if(!target||!cadence)return;
  const show={interval:cadence.value==='interval',
    embed:target.value==='rag-reindex',
    host:target.value==='delegate-ingest'||target.value==='audit-run'};
  for(const el of document.querySelectorAll('[data-schedule-field]'))
    el.hidden=!show[el.dataset.scheduleField];
}
for(const id of ['#action-schedule-action','#action-schedule-cadence']){
  const el=document.querySelector(id);
  if(el)el.addEventListener('change',syncScheduleFields);
}
syncScheduleFields();
function setActionButtons(){
  const state=document.querySelector('#actions-auth-state');
  if(state){state.hidden=!!(statusKnown&&authed);state.textContent=!statusKnown?'▲ checking login…':'▲ login required';}
  for(const b of document.querySelectorAll('[data-action-run]'))b.disabled=!(statusKnown&&authed);
  if(statusKnown&&authed)loadActionsState();
}
let actionsStateLoaded=false;
const escHtml=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function loadActionsState(){
  if(actionsStateLoaded)return;actionsStateLoaded=true;
  const set=(id,text)=>{const el=document.querySelector(id);if(el)el.textContent=text;};
  try{const {r,d}=await fetchJson('/api/actions');
    if(!r.ok)throw new Error(d.error||('HTTP '+r.status));
    const queue=(d.queue||[]).map(q=>'◆ queued '+q.action+' · id '+q.id+' · created '+hlTime(q.created_at)+' · expires '+hlTime(q.expires_at)+' · params '+JSON.stringify(q.params||{}));
    set('#actions-queue',queue.length?queue.join('\\n'):'● queue empty');
    const results=(d.results||[]).map(e=>(e.ok===false?'▲':'●')+' '+e.action+' · id '+e.id+' · '+hlTime(e.finished_at||e.at||e.ts||'')+(e.status?' ['+e.status+']':'')+(e.error?' '+e.error:'')+((e.lines||[]).length?'\\n  '+e.lines.join('\\n  '):''));
    set('#actions-results',results.length?results.join('\\n'):'● no results yet');
    const reports=(d.reports||[]).map(e=>'■ '+(e.report&&e.report.kind?e.report.kind+' report':'report')+' · '+hlTime(e.finished_at||'')+' · id '+e.id+'\\n'+(typeof e.report==='string'?e.report:JSON.stringify(e.report,null,2)));
    set('#actions-reports',reports.length?reports.join('\\n\\n'):'● no reports yet — generate one above');
    const rows=(d.recent_audit||[]).map(e=>(e.ok?'●':'▲')+' '+hlTime(e.ts)+' '+e.action+' ['+e.status+']'+(e.actor&&e.actor!=='panel-session'?' · '+e.actor:'')+(e.error?' '+e.error:''));
    set('#actions-audit',rows.length?rows.join('\\n'):'● no actions logged yet');
    const schedEl=document.querySelector('#actions-schedules');
    if(schedEl){
      const scheds=d.schedules||[];
      schedEl.innerHTML=scheds.length?scheds.map(sc=>{
        const last=sc.last_result?(' · last '+hlTime(sc.last_run||'')+' '+(sc.last_result.ok?'● ok':'▲ '+(sc.last_result.error||'failed'))+(sc.last_result.id?' queued '+sc.last_result.id:'')):'';
        return '<p class="action-result">'+(sc.enabled?'◆':'▲ disabled')+' '+escHtml(sc.action)+' ('+escHtml(sc.cadence)+') · next '+(sc.next_run?hlTime(sc.next_run):'—')+' · params '+escHtml(JSON.stringify(sc.params||{}))+escHtml(last)+'\\n  id '+escHtml(sc.id)+(sc.enabled?' <button type="button" class="action-schedule-cancel-btn" data-schedule-cancel-id="'+escHtml(sc.id)+'">▲ cancel this schedule</button>':'')+'</p>';
      }).join(''):'<p class="action-result">● no schedules yet — create one above</p>';
      for(const b of schedEl.querySelectorAll('[data-schedule-cancel-id]')){
        b.addEventListener('click',()=>{
          document.querySelector('#action-schedule-cancel-id').value=b.dataset.scheduleCancelId;
          activateAction('schedule-cancel');
          document.querySelector('[data-action-run="schedule-cancel"]').click();
          document.querySelector('[data-action-confirm="schedule-cancel"]').scrollIntoView({block:'center'});
        });
      }
    }
  }catch(e){actionsStateLoaded=false;
    for(const id of ['#actions-queue','#actions-results','#actions-reports','#actions-audit'])set(id,'▲ actions state unavailable: '+e.message);
    const schedEl=document.querySelector('#actions-schedules');
    if(schedEl)schedEl.innerHTML='<p class="action-result">▲ schedules unavailable: '+escHtml(e.message)+'</p>';
  }
}
function scheduledParams(target){
  if(target==='rag-reindex')return {embed:document.querySelector('#action-schedule-embed').checked};
  if(target==='delegate-ingest')return {host:document.querySelector('#action-schedule-host').value};
  if(target==='report-generate')return {kind:'infra'};
  if(target==='audit-run'){
    const host=document.querySelector('#action-schedule-host').value;
    return {host:host==='both'?'cloudzy':host,collectors:['specs','memory','cpu','load','uptime','storage','historical']};
  }
  return {};
}
function actionParams(id){
  if(id==='audit-run'){
    const full=document.querySelector('#action-audit-full').checked;
    const picked=[...document.querySelectorAll('[data-action-collector]:checked')].map(i=>i.value);
    return {host:document.querySelector('#action-audit-host').value,collectors:full?'full':picked};
  }
  if(id==='rag-reindex')return {embed:document.querySelector('#action-rag-embed').checked};
  if(id==='delegate-ingest')return {host:document.querySelector('#action-delegate-host').value};
  if(id==='report-generate')return {kind:document.querySelector('#action-report-kind').value};
  if(id==='schedule-create'){
    const target=document.querySelector('#action-schedule-action').value;
    const cadence=document.querySelector('#action-schedule-cadence').value;
    const atRaw=document.querySelector('#action-schedule-at').value;
    const intervalRaw=document.querySelector('#action-schedule-interval').value;
    return {params:{action:target,params:scheduledParams(target),cadence:cadence,
      at:atRaw?new Date(atRaw).toISOString():'',
      interval_hours:cadence==='interval'&&intervalRaw?Number(intervalRaw):null}};
  }
  if(id==='schedule-cancel')return {schedule_id:document.querySelector('#action-schedule-cancel-id').value.trim()};
  return {};
}
function actionSummary(id,params){
  if(id==='audit-run'){
    const heavy=params.collectors==='full'||params.collectors.includes('storage-audit');
    return 'run '+(params.collectors==='full'?'FULL battery ▲ heavy, advised against':params.collectors.join(', '))+' on '+params.host+(heavy?' (includes heavy storage-audit, daily-cached)':'')+'.';
  }
  if(id==='registry-doctor-refresh')return 'refresh registry/doctor.';
  if(id==='cloudzy-watch')return 'cloudzy watch check. report only.';
  if(id==='rag-reindex')return 'rag reindex (queued)'+(params.embed?' with embeddings refresh':' (no embeddings)')+'.';
  if(id==='delegate-ingest')return 'delegate ingest from '+params.host+'.';
  if(id==='publish-doctor')return 'publish doctor (queued).';
  if(id==='report-generate')return 'generate '+params.kind+' report (queued); it shows under reports.';
  if(id==='schedule-create'){
    const sc=params.params;
    return 'schedule '+sc.action+' '+JSON.stringify(sc.params)+' · '+sc.cadence+(sc.cadence==='interval'?' every '+sc.interval_hours+'h':'')+' · first run '+hlTime(sc.at)+'.';
  }
  if(id==='schedule-cancel')return 'cancel schedule '+params.schedule_id+'; it will not fire again.';
  return id+'.';
}
for(const b of document.querySelectorAll('[data-action-run]')){
  b.addEventListener('click',()=>{
    const id=b.dataset.actionRun,params=actionParams(id);
    const result=document.querySelector('[data-action-result="'+id+'"]');
    if(id==='audit-run'&&params.collectors!=='full'&&!params.collectors.length){
      result.textContent='▲ select at least one collector, or full battery';return;}
    if(id==='schedule-create'&&!params.params.at){
      result.textContent='▲ pick a first-run time for the schedule';return;}
    if(id==='schedule-create'&&params.params.cadence==='interval'&&!params.params.interval_hours){
      result.textContent='▲ interval cadence needs interval hours';return;}
    if(id==='schedule-cancel'&&!params.schedule_id){
      result.textContent='▲ enter a schedule id, or use cancel beside a schedule below';return;}
    document.querySelector('[data-action-confirm-text="'+id+'"]').textContent=actionSummary(id,params);
    document.querySelector('[data-action-confirm="'+id+'"]').hidden=false;
    document.querySelector('[data-action-go="'+id+'"]').focus();
  });
}
for(const b of document.querySelectorAll('[data-action-cancel]')){
  b.addEventListener('click',()=>{
    document.querySelector('[data-action-confirm="'+b.dataset.actionCancel+'"]').hidden=true;
    document.querySelector('[data-action-result="'+b.dataset.actionCancel+'"]').textContent='◆ cancelled, nothing ran';
  });
}
for(const b of document.querySelectorAll('[data-action-go]')){
  b.addEventListener('click',async()=>{
    const id=b.dataset.actionGo,params=actionParams(id);
    const result=document.querySelector('[data-action-result="'+id+'"]');
    b.disabled=true;result.textContent='◆ running '+id+'…';
    try{
      const {r,d}=await fetchJson('/api/actions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:id,confirm:true,...params})},70000);
      if(!r.ok)throw new Error((d.error||('HTTP '+r.status))+(r.status===401?' — login required':''));
      const lines=(d.result&&d.result.lines)||['● '+id+' complete'];
      result.textContent=lines.join('\\n')+(d.audit?'\\n■ '+hlTime(d.audit.ts):'');
      actionsStateLoaded=false;loadActionsState();
    }catch(e){result.textContent='▲ '+id+' failed: '+e.message;}
    b.disabled=false;
    document.querySelector('[data-action-confirm="'+id+'"]').hidden=true;
  });
}
// default first schedule run: one hour out, local time
(()=>{const at=document.querySelector('#action-schedule-at');if(!at||at.value)return;
  const d=new Date(Date.now()+3600000);const pad=n=>String(n).padStart(2,'0');
  at.value=d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+'T'+pad(d.getHours())+':'+pad(d.getMinutes());})();
setAuthButtons(false);
authStatus();
</script></body></html>`;
}

/** panel http handler. GET/HEAD only; / html, /api/panel.json data, /healthz proof. */
export function createPanelHandler(opts = {}) {
  let cache = null, cachedAt = 0;
  const data = async () => {
    const now = Date.now();
    if (!cache || now - cachedAt > (opts.cacheMs ?? 30000)) {
      // dns report is async (provider/DoH, bounded); compute once
      // per cache window, failure degrades to labeled sync summary.
      let dns = opts.dns || null;
      if (!dns && opts.dns !== false) {
        try {
          const registry = opts.registry || loadRegistry(opts.registryPath);
          const provider = opts.dnsProvider !== undefined ? opts.dnsProvider
            : await loadProvider().catch(() => null);
          dns = await dnsReport({ projects: registry.projects, provider,
            observe: opts.dnsObserve });
        } catch { dns = null; }
      }
      cache = collectPanelData({ ...opts, dns }); cachedAt = now;
    }
    return cache;
  };
  return async (req) => {
    const url = new URL(req.url);
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("local panel read/audit only; auth/private/actions on hosted instance\n", { status: 405, headers: { allow: "GET, HEAD" } });
    if (url.pathname === "/healthz") return Response.json({ ok: true, service: "casu-admin-panel", mode: "read/audit public (local panel; auth on hosted instances)" });
    if (url.pathname === "/api/panel.json") return Response.json(await data());
    if (url.pathname === "/login") return new Response(renderLoginHtml(), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
    if (url.pathname === "/" || PANEL_TAB_IDS.includes(url.pathname.replace(/^\//, "")) || ["environments", "workpaths", "kb"].includes(url.pathname.replace(/^\//, ""))) return new Response(renderPanelHtml(await data()), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
    if (url.pathname.startsWith("/assets/")) {
      const assetsRoot = resolve(ROOT, "assets");
      const file = resolve(assetsRoot, "." + url.pathname.slice("/assets".length));
      const mime = { ".png": "image/png", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".json": "application/json", ".ico": "image/x-icon" };
      const ext = Object.keys(mime).find((e) => file.endsWith(e));
      if (file.startsWith(assetsRoot + sep) && ext && existsSync(file)) {
        return new Response(readFileSync(file), { headers: { "content-type": mime[ext], "cache-control": "public, max-age=86400" } });
      }
    }
    return new Response("not found\n", { status: 404 });
  };
}

/** start panel server. local/vm primary; host/port from env, no canonical invented here. */
export function startPanel(opts = {}) {
  const port = Number(opts.port || process.env.CASU_PANEL_PORT || 4317);
  const hostname = opts.hostname || process.env.CASU_PANEL_HOST || "127.0.0.1";
  const server = Bun.serve({ port, hostname, fetch: createPanelHandler(opts) });
  console.log(`casu admin panel read/audit http://${hostname}:${server.port}/`);
  return server;
}

if (import.meta.main) startPanel();
