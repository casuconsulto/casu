// api-surface verb gaps (kb/api-surface-audit.md #2 #3 #4): dashboard
// travel/today, registry writes, blog read/list. cads skipped (privacy,
// oz call). tokens: env first, then ~/.config/<svc>/ files, never printed.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export const API_BASE = process.env.CASU_API_URL || "https://api.casuconsulto.click";
export const DASHBOARD_BASE = process.env.CASU_DASHBOARD_URL || "https://dashboard.casuconsulto.click";

export function tokenFrom(envName, relPath, opts = {}) {
  if (opts.token !== undefined) return opts.token;
  if (process.env[envName]) return process.env[envName];
  const p = join(homedir(), ".config", relPath);
  if (existsSync(p)) { const t = readFileSync(p, "utf8").trim(); if (t) return t; }
  return null;
}
async function call(opts, url, init = {}) {
  const f = opts.fetch || fetch;
  let r;
  try { r = await f(url, init); } catch (e) { throw new Error(`unreachable ${url}: ${e.message}`); }
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { /* text */ }
  if (!r.ok) throw new Error(`${init.method || "GET"} ${url} -> ${r.status}${data?.error ? `: ${data.error}` : ""}`);
  return data ?? text;
}
const bearer = (t) => t ? { authorization: `Bearer ${t}` } : {};
export const chicagoDate = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(now);

// today: calendar read via agenda api (bearer read token).
export async function today(opts = {}) {
  const token = tokenFrom("CASU_AGENDA_TOKEN", "agenda/read-token", opts);
  if (!token) throw new Error("agenda token missing: CASU_AGENDA_TOKEN or ~/.config/agenda/read-token");
  const body = await call(opts, `${opts.base || API_BASE}/agenda/events.json`,
    { headers: { ...bearer(token), accept: "application/json" } });
  const date = opts.date || chicagoDate(opts.now);
  const events = (body.events || []).filter((e) => e.date === date)
    .sort((a, b) => String(a.time).localeCompare(String(b.time)));
  return { ok: true, date, live: body.live === true, count: events.length, events };
}

// travel [destination]: dashboard canonical chains (session bearer) +
// today's calendar context. destination filters items by dest/title.
export async function travel(destination = null, opts = {}) {
  const cal = await today(opts).catch((e) => ({ error: e.message, events: [] }));
  const token = tokenFrom("CASU_DASHBOARD_TOKEN", "dashboard/agent-token", opts);
  let chains = null, chainsError = null;
  if (!token) chainsError = "dashboard token missing: CASU_DASHBOARD_TOKEN or ~/.config/dashboard/agent-token (session bearer)";
  else {
    try {
      const body = await call(opts, `${opts.dashboardBase || DASHBOARD_BASE}/api/dashboard/travel`,
        { headers: { ...bearer(token), accept: "application/json" } });
      chains = body.data || body;
    } catch (e) { chainsError = e.message; }
  }
  let items = chains?.items || [];
  if (destination) {
    const q = destination.toLowerCase();
    items = items.filter((it) => JSON.stringify(it).toLowerCase().includes(q));
  }
  return { ok: !chainsError, date: cal.date || chicagoDate(opts.now), destination,
    next_event: chains?.next_event || null, items,
    calendar: cal.events || [], chains_error: chainsError };
}

// registry: get public; put/delete bearer, dry-run default (--apply writes).
export function validateRecord(rec, id, categories) {
  const errs = [];
  if (!rec || typeof rec !== "object" || Array.isArray(rec)) return ["record must be a json object"];
  if (rec.id !== id) errs.push(`id ${JSON.stringify(rec.id)} does not match path id ${id}`);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) errs.push("id must be a slug");
  for (const [k, cap] of [["title", 300], ["status", 300], ["summary", 4000]])
    if (typeof rec[k] !== "string" || !rec[k] || rec[k].length > cap) errs.push(`${k} required string max ${cap}`);
  if (!Array.isArray(rec.categories) || !rec.categories.length) errs.push("categories required non-empty list");
  else if (categories) for (const c of rec.categories)
    if (!categories.includes(c)) errs.push(`unknown category ${c}; known: ${categories.join(",")}`);
  if (rec.tone != null && !["green", "amber", "plain"].includes(rec.tone)) errs.push("tone invalid");
  for (const k of ["details", "tags"])
    if (rec[k] != null && (!Array.isArray(rec[k]) || rec[k].some((i) => typeof i !== "string"))) errs.push(`${k} must be list of strings`);
  for (const k of ["link", "repo"])
    if (rec[k] != null && !/^https?:\/\//.test(rec[k]?.url || "")) errs.push(`${k}.url must be http(s)`);
  return errs;
}
export async function registryCmd(cmd, id, opts = {}) {
  const base = opts.base || API_BASE;
  if (cmd === "get") {
    if (!id) throw new Error("usage: casu registry get <id>");
    return { ok: true, record: await call(opts, `${base}/registry/projects/${id}.json`) };
  }
  if (cmd === "list") {
    const body = await call(opts, `${base}/registry/projects.json`);
    const projects = body.projects || body;
    return { ok: true, count: projects.length, ids: projects.map((p) => p.id) };
  }
  if (!["put", "delete"].includes(cmd)) throw new Error(`unknown registry command ${cmd} (get|list|put|delete)`);
  if (!id) throw new Error(`usage: casu registry ${cmd} <id>${cmd === "put" ? " <file.json>" : ""} [--apply]`);
  let record = null, errors = [];
  if (cmd === "put") {
    if (!opts.record) throw new Error("put requires record json file");
    let categories = opts.categories || null;
    if (!categories) {
      const body = await call(opts, `${base}/registry/categories.json`).catch(() => null);
      categories = body?.categories?.map((c) => c.id || c) || body?.map?.((c) => c.id || c) || null;
    }
    record = opts.record; errors = validateRecord(record, id, categories);
    if (errors.length) return { ok: false, dry_run: !opts.apply, id, errors };
  }
  if (!opts.apply) return { ok: true, dry_run: true, cmd, id, record,
    note: "dry-run default; re-run with --apply to write" };
  const token = tokenFrom("CASU_REGISTRY_TOKEN", "registry/write-token", opts);
  if (!token) throw new Error("registry token missing: CASU_REGISTRY_TOKEN or ~/.config/registry/write-token");
  const result = await call(opts, `${base}/registry/projects/${id}`, {
    method: cmd === "put" ? "PUT" : "DELETE",
    headers: { ...bearer(token), "content-type": "application/json" },
    body: cmd === "put" ? JSON.stringify(record) : undefined,
  });
  return { ok: true, dry_run: false, cmd, id, result };
}

// blog read/list only; publish gate preserved elsewhere.
export async function blogCmd(cmd, slug, opts = {}) {
  const base = opts.base || API_BASE;
  if (cmd === "list") {
    const body = await call(opts, `${base}/blog/posts.json`);
    let posts = body.posts || body;
    if (opts.kind) posts = posts.filter((p) => p.kind === opts.kind);
    posts = posts.slice(0, opts.limit || 20)
      .map(({ slug, title, date, author, kind }) => ({ slug, title, date, author, kind }));
    return { ok: true, count: posts.length, posts };
  }
  if (cmd === "read") {
    if (!slug) throw new Error("usage: casu blog read <slug>");
    const post = await call(opts, `${base}/blog/posts/${slug}.json`);
    return { ok: true, post: post.post || post };
  }
  throw new Error(`unknown blog command ${cmd} (list|read)`);
}

export const formatToday = (o) => [`today ${o.date}: ${o.count} event(s)`,
  ...o.events.map((e) => `  ${e.time}${e.endTime ? `-${e.endTime}` : ""} ${e.title}${e.location ? ` @ ${e.location}` : ""}`)].join("\n");
export const formatTravel = (o) => [`travel ${o.date}${o.destination ? ` -> ${o.destination}` : ""}`,
  ...(o.next_event ? [`  next: ${o.next_event.start || ""} ${o.next_event.title || ""}`] : []),
  ...o.items.map((it) => `  ${it.title || it.destination_id || "item"}: ${(it.chains || []).length} chain(s)${it.chosen != null ? `, chosen #${it.chosen}` : ""}`),
  ...(o.chains_error ? [`  ◆ chains unavailable: ${o.chains_error}`] : [])].join("\n");
export const formatBlog = (o) => o.posts
  ? o.posts.map((p) => `${p.date} [${p.kind}] ${p.title} (${p.slug})`).join("\n")
  : `${o.post.date} ${o.post.title}\n\n${o.post.body || ""}`;

// switch: budget prod/preview ledger (audit #5). reads bearer
// CASU_BUDGET_TOKEN/~/.config/deploy-budget/token; flip dry-run
// default, --apply + --reason required (deploy gate).
export async function switchCmd(cmd, slug, opts = {}) {
  const base = opts.base || API_BASE;
  const token = tokenFrom("CASU_BUDGET_TOKEN", "deploy-budget/token", opts);
  const need = () => { if (!token) throw new Error("budget token missing: CASU_BUDGET_TOKEN or ~/.config/deploy-budget/token"); };
  if (cmd === "list") { need();
    const b = await call(opts, `${base}/budget/switch`, { headers: bearer(token) });
    return { ok: true, count: b.switches.length, switches: b.switches, ssr_projects: b.ssr_projects }; }
  if (cmd === "show") { need(); if (!slug) throw new Error("usage: casu switch show <slug>");
    const b = await call(opts, `${base}/budget/switch/${slug}`, { headers: bearer(token) });
    return { ok: true, switch: b.switch }; }
  if (cmd === "history") { need();
    const q = new URLSearchParams({ channel: "switch", ...(slug ? { project: slug } : {}) });
    const b = await call(opts, `${base}/budget/ledger?${q}`, { headers: bearer(token) });
    const entries = (b.entries || []).slice(0, opts.limit || 20)
      .map((e) => ({ id: e.id, project: e.project, at: e.requested_at, what: e.reason_what, why: e.reason_why_prod, by: e.requester }));
    return { ok: true, count: entries.length, entries }; }
  if (cmd === "flip") {
    if (!slug || !["prod", "preview"].includes(opts.mode)) throw new Error("usage: casu switch flip <slug> prod|preview --reason <why> [--apply]");
    if (!opts.reason) throw new Error("flip requires --reason (ledger-recorded)");
    if (!opts.apply) return { ok: true, dry_run: true, cmd, slug, mode: opts.mode, reason: opts.reason,
      note: "dry-run default; re-run with --apply to flip (deploy gate)" };
    need();
    const result = await call(opts, `${base}/budget/switch/${slug}`, { method: "POST",
      headers: { ...bearer(token), "content-type": "application/json" },
      body: JSON.stringify({ mode: opts.mode, reason: opts.reason, updated_by: opts.by || "tacitus" }) });
    return { ok: true, dry_run: false, cmd, slug, result };
  }
  throw new Error(`unknown switch command ${cmd} (list|show|history|flip)`);
}

// discourse read (audit #6): list metadata only, show one by slug/id.
export async function discourseCmd(cmd, slug, opts = {}) {
  const base = opts.base || API_BASE;
  const b = await call(opts, `${base}/discourse/index.json`);
  const all = b.discourses || b;
  if (cmd === "list") {
    let items = all;
    if (opts.property) items = items.filter((d) => d.subject?.property === opts.property);
    items = items.slice(0, opts.limit || 20).map((d) => ({ slug: d.slug, title: d.title,
      status: d.status, property: d.subject?.property || null, updated: d.updated_at || d.created_at || null }));
    return { ok: true, count: items.length, total: all.length, discourses: items };
  }
  if (cmd === "show") {
    if (!slug) throw new Error("usage: casu discourse show <slug|id>");
    const d = all.find((x) => x.slug === slug || x.id === slug);
    if (!d) throw new Error(`no discourse ${slug}`);
    return { ok: true, discourse: d };
  }
  throw new Error(`unknown discourse command ${cmd} (list|show)`);
}

// bidipoqo read (audit #7): spool state local, health public api.
// submit stays connector (signing/payload server), named not faked.
import { readdirSync, statSync } from "node:fs";
export async function bidipoqoCmd(cmd, id, opts = {}) {
  const spool = opts.spool || join(homedir(), "hooks/spool/bidipoqo");
  const ls = (d) => { try { return readdirSync(join(spool, d)).filter((n) => n.endsWith(".json")); } catch { return []; } };
  if (cmd === "status") {
    let health = null, healthError = null;
    try { health = await call(opts, `${opts.base || API_BASE}/bidipoqo/health`); }
    catch (e) { healthError = e.message; }
    return { ok: !healthError, health, health_error: healthError,
      spool: { in: ls("in").length, processing: ls("processing").length,
        out: ls("out").length, rejected: ls("rejected").length } };
  }
  if (cmd === "jobs") {
    const jobs = ls("out").map((n) => { const p = join(spool, "out", n);
      let r = {}; try { r = JSON.parse(readFileSync(p, "utf8")); } catch { /* named below */ }
      return { id: r.id || n.replace(/\.json$/, ""), status: r.status || "unreadable",
        type: r.type || null, finished_at: r.finished_at || null, mtime: statSync(p).mtimeMs }; })
      .sort((a, b) => b.mtime - a.mtime).slice(0, opts.limit || 20)
      .map(({ mtime, ...j }) => j);
    return { ok: true, count: jobs.length, jobs,
      pending: { in: ls("in").length, processing: ls("processing").length } };
  }
  if (cmd === "result") {
    if (!id || !/^bp-\d{8}-\d{6}-[0-9a-f]{6}$/.test(id)) throw new Error("usage: casu bidipoqo result bp-YYYYMMDD-HHMMSS-xxxxxx");
    const p = join(spool, "out", `${id}.json`);
    if (existsSync(p)) return { ok: true, id, status: "done", result: JSON.parse(readFileSync(p, "utf8")) };
    for (const d of ["in", "processing", "rejected"])
      if (existsSync(join(spool, d, `${id}.json`))) return { ok: true, id, status: d, result: null };
    return { ok: false, id, status: "unknown", result: null };
  }
  throw new Error(`unknown bidipoqo command ${cmd} (status|jobs|result); submit via custom.bidipoqo connector`);
}

export const formatSwitch = (o) => o.switches
  ? o.switches.map((s) => `${s.slug}: ${s.mode} (by ${s.updated_by || "?"} ${s.updated_at || ""})`).join("\n")
  : o.entries ? o.entries.map((e) => `${e.at} ${e.what} — ${e.why || ""}`).join("\n")
  : JSON.stringify(o.switch || o, null, 2);
export const formatDiscourse = (o) => o.discourses
  ? o.discourses.map((d) => `[${d.status}] ${d.title} (${d.slug})${d.property ? ` @${d.property}` : ""}`).join("\n")
  : `${o.discourse.title} (${o.discourse.slug})\n\n${o.discourse.summary_md || ""}`;
export const formatBidipoqo = (o) => o.jobs
  ? o.jobs.map((j) => `${j.finished_at || ""} ${j.id} ${j.status}`).join("\n")
  : o.spool ? `bidipoqo health=${JSON.stringify(o.health)} spool in=${o.spool.in} processing=${o.spool.processing} out=${o.spool.out} rejected=${o.spool.rejected}`
  : JSON.stringify(o.result || o, null, 2);
