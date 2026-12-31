/**
 * automation inventory + tabula-rasa drift (oz 2026-12-20, gap g4):
 * snapshots/automation.json is the in-git cron/hook/timer/poller +
 * discord channel inventory (names/schedules/env names only, ids null
 * residual). casu automation prints it + drift vs docs/tabula-rasa.md
 * mentions. tabulaStale() is the doctor check: registry facts (project
 * count, env name classes, host classes) vs the doc's mentions.
 * kb automation, kb tabula-rasa.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { projectEnvironments, specsOf } from "./registry.js";

export const AUTOMATION_ROOT = resolve(dirname(new URL(import.meta.url).pathname), "..");
export const AUTOMATION_SNAPSHOT = join(AUTOMATION_ROOT, "snapshots", "automation.json");
export const TABULA_DOC = join(AUTOMATION_ROOT, "docs", "tabula-rasa.md");
export const AUTOMATION_KINDS = ["systemd-timer", "in-process-scheduler", "service", "poller", "cron", "git-hook", "muse-cron", "muse-hook"];
export const AUTOMATION_STATUSES = ["verified", "residual"];

/** load the automation snapshot. read-only. */
export function loadAutomation(path = AUTOMATION_SNAPSHOT) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** schema-check a snapshot: entry fields, unique names, kinds/statuses, discord ids null. returns error strings. */
export function validateAutomation(data) {
  const errors = [];
  if (!data || typeof data !== "object") return ["snapshot not an object"];
  if (data.version !== 1) errors.push(`version ${data.version} != 1`);
  if (!data.snapshot_date) errors.push("missing snapshot_date");
  if (!Array.isArray(data.entries) || !data.entries.length) errors.push("entries missing/empty");
  const seen = new Set();
  for (const e of data.entries || []) {
    for (const f of ["name", "kind", "schedule", "purpose", "source", "status"])
      if (!e[f]) errors.push(`entry ${e.name || "?"}: missing ${f}`);
    if (e.name && seen.has(e.name)) errors.push(`duplicate entry ${e.name}`);
    seen.add(e.name);
    if (e.kind && !AUTOMATION_KINDS.includes(e.kind)) errors.push(`entry ${e.name}: unknown kind ${e.kind}`);
    if (e.status && !AUTOMATION_STATUSES.includes(e.status)) errors.push(`entry ${e.name}: unknown status ${e.status}`);
    if (e.mentions !== undefined && !Array.isArray(e.mentions)) errors.push(`entry ${e.name}: mentions not array`);
  }
  const channels = data.discord?.channels;
  if (!Array.isArray(channels) || !channels.length) errors.push("discord.channels missing/empty");
  for (const c of channels || []) {
    for (const f of ["name", "kind", "purpose", "status"])
      if (!c[f]) errors.push(`channel ${c.name || "?"}: missing ${f}`);
    if (!Array.isArray(c.env_names)) errors.push(`channel ${c.name}: env_names not array`);
    if (c.id !== null) errors.push(`channel ${c.name}: id must be null (ids are box env data, never in git)`);
    if (c.status && !AUTOMATION_STATUSES.includes(c.status)) errors.push(`channel ${c.name}: unknown status ${c.status}`);
  }
  for (const n of data.discord?.env_names || [])
    if (!/^[A-Z][A-Z0-9_]*$/.test(n)) errors.push(`discord env name not a name: ${n}`);
  // names only: no snowflake ids / token-shaped values anywhere in the snapshot
  if (/"[0-9]{17,20}"/.test(JSON.stringify(data))) errors.push("snowflake-shaped id value in snapshot");
  return errors;
}

/** is any mention needle present in doc text (case-insensitive substring)? */
function mentioned(doc, needles) {
  const hay = (doc || "").toLowerCase();
  return (needles || []).some((n) => n && hay.includes(String(n).toLowerCase()));
}

/**
 * inventory + drift vs tabula-rasa doc mentions: every entry/channel
 * whose name (or declared mentions) does not appear in the doc is
 * drift the doc lane owes an update for. read-only.
 */
export function automationReport({ snapshot = loadAutomation(), docText = null, docPath = TABULA_DOC } = {}) {
  const errors = validateAutomation(snapshot);
  const doc = docText !== null ? docText : existsSync(docPath) ? readFileSync(docPath, "utf8") : null;
  const items = [
    ...(snapshot.entries || []).map((e) => ({ name: e.name, kind: e.kind, mentions: e.mentions?.length ? e.mentions : [e.name] })),
    ...(snapshot.discord?.channels || []).map((c) => ({ name: c.name, kind: `discord-${c.kind}`, mentions: [c.name] })),
  ];
  const drift = doc === null
    ? { doc: docPath, checked: 0, missing_from_doc: items.map((i) => i.name), detail: "tabula-rasa doc unreadable; every inventory name unverified against it" }
    : { doc: docPath, checked: items.length, missing_from_doc: items.filter((i) => !mentioned(doc, i.mentions)).map((i) => i.name) };
  return {
    snapshot_date: snapshot.snapshot_date, provenance: snapshot.provenance,
    schema_errors: errors,
    entries: snapshot.entries, discord: snapshot.discord, residuals: snapshot.residuals || [],
    counts: {
      entries: (snapshot.entries || []).length,
      verified: (snapshot.entries || []).filter((e) => e.status === "verified").length,
      residual: (snapshot.entries || []).filter((e) => e.status === "residual").length,
      channels: (snapshot.discord?.channels || []).length,
    },
    drift,
  };
}

/** human rendering for casu automation. */
export function formatAutomation(r) {
  const lines = [`casu automation: snapshot ${r.snapshot_date}, ${r.counts.entries} entries (${r.counts.verified} verified, ${r.counts.residual} residual), ${r.counts.channels} discord channels`];
  if (r.schema_errors.length) lines.push(`  ▲ schema: ${r.schema_errors.join("; ")}`);
  for (const e of r.entries) lines.push(`  ${e.status === "verified" ? "●" : "◆"} ${e.name} [${e.kind}${e.host ? ` ${e.host}` : ""}] ${e.schedule} — ${e.purpose} (source: ${e.source})`);
  lines.push("  discord channels (ids null residual, box env data):");
  for (const c of r.discord.channels) lines.push(`  ◆ ${c.name} [${c.kind}] env=${c.env_names.join(",") || "none recorded"} — ${c.purpose}`);
  lines.push(`  drift vs ${r.drift.doc}: checked ${r.drift.checked} names, missing_from_doc=${JSON.stringify(r.drift.missing_from_doc)}`);
  for (const x of r.residuals) lines.push(`  residual: ${x}`);
  return lines.join("\n");
}

/** collect env_var names from nested registry env_files (names only, never values). */
export function registryEnvNames(projects) {
  const names = new Set();
  const walk = (o) => {
    if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === "object") {
      if (typeof o.env_var === "string") names.add(o.env_var);
      Object.values(o).forEach(walk);
    }
  };
  walk(projects || {});
  return [...names].sort();
}

/**
 * env name class: variant families collapse to one class the doc names
 * once (backup destination files, guest passcode variants); every
 * other env name is its own class and must be mentioned by name.
 */
export function envNameClass(name) {
  if (/^BACKUP_(S3|R2)_/.test(name)) return { class: "backup-* destination credentials", needles: ["backup-*"] };
  const guest = /^(.+)_GUEST\d*_PASSCODE_HASH$/.exec(name);
  if (guest) return { class: `${guest[1]} guest passcode hash variants`, needles: ["guest variants", name] };
  return { class: name, needles: [name] };
}

/** host classes from registry environment hosts + service ssh hosts. */
export function registryHostClasses(projects) {
  const classes = new Map();
  const add = (cls, needle, example) => {
    if (!classes.has(cls)) classes.set(cls, { class: cls, needles: [needle], examples: [] });
    classes.get(cls).examples.push(example);
  };
  for (const [name, p] of Object.entries(projects || {})) {
    for (const { env } of projectEnvironments(name, p)) {
      const h = env.host;
      if (!h) continue;
      if (h === "casuconsulto.click") add("apex casuconsulto.click", "casuconsulto.click", `${name}:${h}`);
      else if (h.endsWith(".preview.casuconsulto.click")) add("*.preview.casuconsulto.click", ".preview.casuconsulto.click", `${name}:${h}`);
      else if (h.endsWith(".dev.casuconsulto.click")) add("*.dev.casuconsulto.click", ".dev.casuconsulto.click", `${name}:${h}`);
      else if (h.endsWith(".casuconsulto.click")) add("*.casuconsulto.click prod", ".casuconsulto.click", `${name}:${h}`);
      else add(`host suffix ${h.split(".").slice(1).join(".") || h}`, h.split(".").slice(1).join(".") || h, `${name}:${h}`);
    }
    const ssh = specsOf(name, p).map(({ spec }) => spec.ssh_host).find(Boolean);
    if (ssh) {
      if (ssh.includes("cloud.casuconsulto.click")) add("cloudzy box", "cloudzy", `${name}:${ssh}`);
      else if (ssh.startsWith("ubuntu@")) add("ec2 box", "ec2", `${name}:ubuntu@ec2`);
      else add(`ssh host ${ssh}`, ssh, `${name}:${ssh}`);
    }
  }
  return [...classes.values()];
}

/** project counts the doc states ("68 property manifests", "68 projects at last count"). */
export function docStatedCounts(doc) {
  const counts = new Set();
  for (const m of (doc || "").matchAll(/(\d+)\s+(?:property manifests|projects at last count)/g)) counts.add(Number(m[1]));
  return [...counts].sort((a, b) => a - b);
}

/**
 * doctor tabula-stale: registry facts vs docs/tabula-rasa.md mentions.
 * one flag per drift, detail names the doc section to update.
 * opts: {docText} fixture, {docPath} override. pure given docText.
 */
export function tabulaStale(registry, opts = {}) {
  const docPath = opts.docPath || TABULA_DOC;
  const doc = opts.docText !== undefined ? opts.docText : existsSync(docPath) ? readFileSync(docPath, "utf8") : null;
  const projects = registry?.projects || {};
  const registryCount = Object.keys(projects).length;
  const envClasses = [...new Map(registryEnvNames(projects).map((n) => { const c = envNameClass(n); return [c.class, c]; })).values()];
  const hostClasses = registryHostClasses(projects);
  const flags = [];
  const flag = (detail) => flags.push({ kind: "tabula-stale", detail });
  if (doc === null) {
    flag(`docs/tabula-rasa.md unreadable at ${docPath}; restore doc missing, update docs/tabula-rasa.md (whole doc)`);
    return { flags, registry_projects: registryCount, doc_counts: [], env_classes: envClasses.map((c) => c.class), host_classes: hostClasses.map((c) => c.class) };
  }
  const counts = docStatedCounts(doc);
  if (!counts.length) flag(`no stated project count in doc vs registry ${registryCount}; update docs/tabula-rasa.md §current state`);
  for (const c of counts)
    if (c !== registryCount) flag(`registry has ${registryCount} projects, doc states ${c}; update docs/tabula-rasa.md §current state + §stage 1`);
  for (const c of envClasses)
    if (!mentioned(doc, c.needles)) flag(`env name class ${c.class} in registry env_files, not mentioned in doc; update docs/tabula-rasa.md §appendix secrets (names only)`);
  for (const c of hostClasses)
    if (!mentioned(doc, c.needles)) flag(`host class ${c.class} in registry (e.g. ${c.examples[0]}), not mentioned in doc; update docs/tabula-rasa.md §current state / §stage 4 dns`);
  return { flags, registry_projects: registryCount, doc_counts: counts, env_classes: envClasses.map((c) => c.class), host_classes: hostClasses.map((c) => c.class) };
}
