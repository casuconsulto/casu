// api-surface verb gaps (kb/api-surface-audit.md #2 #3 #4): dashboard
// travel/today, registry writes, blog read/list. cads at end (privacy bounded, oz ruling 2026-12-28). tokens: env first, then ~/.config/<svc>/ files, never printed.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { hostOf } from "./registry.js";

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

// travel [destination]: dashboard canonical chains (travel-read bearer) +
// today's calendar context. destination filters items by dest/title.
export async function travel(destination = null, opts = {}) {
  const cal = await today(opts).catch((e) => ({ error: e.message, events: [] }));
  const token = tokenFrom("CASU_TRAVEL_TOKEN", "dashboard/travel-token", opts);
  let chains = null, chainsError = null;
  if (!token) chainsError = "travel token missing: CASU_TRAVEL_TOKEN or ~/.config/dashboard/travel-token (travel-read bearer)";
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

// audit #9-14 (2026-12-28): irc/playa/hub/health/search/games reads.
// writes: none here; playback stays oz-ask via connector, named.
import { execFile } from "node:child_process";

async function probe(opts, url, init = {}) {
  const f = opts.fetch || fetch;
  try {
    const r = await f(url, init);
    const text = await r.text();
    let data = null; try { data = JSON.parse(text); } catch { /* html */ }
    return { url, status: r.status, ok: r.ok, data, bytes: text.length };
  } catch (e) { return { url, status: 0, ok: false, error: e.message }; }
}

// irc: bownser health (bearer) + hardchats host reachability.
export async function ircCmd(cmd = "status", opts = {}) {
  if (cmd !== "status") throw new Error(`unknown irc command ${cmd} (status)`);
  const token = tokenFrom("CASU_BOWNSER_TOKEN", "bownser-watcher/tacitus-token", opts);
  const bownser = token
    ? await probe(opts, `${opts.base || API_BASE}/bownser/health`, { headers: bearer(token) })
    : { ok: false, error: "bownser token missing: CASU_BOWNSER_TOKEN or ~/.config/bownser-watcher/tacitus-token" };
  const hardchats = await probe(opts, opts.hardchatsUrl || "https://hardchats.casuconsulto.click/");
  return { ok: bownser.ok && hardchats.ok,
    bownser: { ok: bownser.ok, status: bownser.status || null, health: bownser.data || null, error: bownser.error || null },
    hardchats: { ok: hardchats.ok, status: hardchats.status || null, error: hardchats.error || null } };
}

// playa: la.playa read via casu-mcp player helper (player_now /
// player_search only; control/play/queue stay oz-ask, not wired).
export async function playaCmd(cmd = "now", query = null, opts = {}) {
  const tool = { now: "player_now", search: "player_search", stats: "player_stats" }[cmd];
  if (!tool) throw new Error(`unknown playa command ${cmd} (now|search <q>|stats); playback control via connector on oz ask`);
  if (cmd === "search" && !query) throw new Error("usage: casu playa search <query>");
  const args = cmd === "search" ? { query, limit: opts.limit || 10 } : {};
  const run = opts.runner || ((toolName, a) => new Promise((resolve, reject) => {
    const helper = opts.helper || join(homedir(), "workspace/custom-connectors/custom.casu-mcp/bin/player.py");
    const tmp = join(process.env.TMPDIR || "/tmp", `casu-playa-${process.pid}.json`);
    import("node:fs").then(({ writeFileSync, unlinkSync }) => {
      writeFileSync(tmp, JSON.stringify(a));
      execFile("python3", [helper, "call-tool", "--name", toolName, "--arguments-file", tmp],
        { timeout: opts.timeoutMs || 30000 }, (err, stdout, stderr) => {
          try { unlinkSync(tmp); } catch { /* gone */ }
          if (err) reject(new Error(`player helper failed: ${(stderr || err.message).trim().slice(0, 300)}`));
          else { try { resolve(JSON.parse(stdout)); } catch { resolve({ raw: stdout.trim() }); } }
        });
    });
  }));
  const result = await run(tool, args);
  return { ok: true, cmd, tool, result };
}

// hub small reads (#11): iop state, daily lifelog summaries,
// retention-pond status. lifelog bodies omitted unless --full.
export async function hubCmd(cmd, opts = {}) {
  if (cmd === "iop") {
    const r = await probe(opts, opts.iopUrl || "https://casuconsulto.click/api/iop/state");
    return { ok: r.ok, status: r.status, state: r.data, error: r.ok ? null : (r.data?.error || r.error || `http ${r.status}`) };
  }
  if (cmd === "daily") {
    const body = await call(opts, opts.dailyUrl || "https://daily.casuconsulto.click/lifelog.json");
    const entries = (body.entries || []).slice(0, opts.limit || 10)
      .map((e) => opts.full ? e : { date: e.date, time: e.time, summary: e.summary || null });
    return { ok: true, count: entries.length, total: (body.entries || []).length, entries };
  }
  if (cmd === "retention") {
    const s = await call(opts, opts.retentionUrl || "https://add.casuconsulto.click/api/status");
    return { ok: true, version: s.version, queue: s.queue,
      disk_free_bytes: s.disk?.free_bytes ?? null, youtube_wall_open: s.youtube_wall?.open ?? null,
      delegates: (s.delegates || []).length };
  }
  throw new Error(`unknown hub command ${cmd} (iop|daily|retention)`);
}

// health (#12): uniform property health from deploy registry:
// canonical host root + /healthz.json where present. no property =
// named healthz set from audit. registry path injectable for tests.
export const HEALTHZ_SET = ["euthymia", "metapoiesis", "reaction-prosthesis", "markus-judge", "rd2000-image-player"];
export function loadRegistryProjects(opts = {}) {
  if (opts.projects) return opts.projects;
  const p = opts.registryPath || join(homedir(), "workspace/deploy-budget/registry.json");
  return JSON.parse(readFileSync(p, "utf8")).projects;
}
export async function healthCmd(property = null, opts = {}) {
  const projects = loadRegistryProjects(opts);
  const names = property ? [property] : HEALTHZ_SET;
  const results = [];
  for (const name of names) {
    const p = projects[name];
    if (!p) { results.push({ property: name, ok: false, error: "not in deploy registry" }); continue; }
    const host = hostOf(name, p, "prod");
    if (!host) { results.push({ property: name, ok: false, error: "no canonical host in registry" }); continue; }
    const root = await probe(opts, `https://${host}/`);
    const hz = await probe(opts, `https://${host}/healthz.json`);
    results.push({ property: name, host, ok: root.ok,
      root_status: root.status || null,
      healthz: hz.ok && hz.data ? hz.data : null,
      healthz_status: hz.status || null,
      error: root.error || null });
  }
  return { ok: results.every((r) => r.ok), count: results.length, results };
}

// search (#13): suno/lyrics publish data.json behind their uis;
// client-side substring search, metadata only. wordspace data is
// embedded in its page bundle, no data endpoint: named, not faked.
const SEARCH_SOURCES = {
  suno: { url: "https://suno.casuconsulto.click/assets/data.json", key: "songs",
    pick: (s) => ({ id: s.id, title: s.title, created_at: s.created_at, model: s.model, status: s.status }) },
  lyrics: { url: "https://lyrics.casuconsulto.click/data.json", key: "lyrics",
    pick: (s) => ({ id: s.id, title: s.title, collection: s.collection, kind: s.kind }) },
};
export async function searchCmd(source, query, opts = {}) {
  if (source === "wordspace")
    return { ok: false, source, error: "wordspace has no data endpoint (embedded in page bundle); named exception, use wordspace ui" };
  const src = SEARCH_SOURCES[source];
  if (!src) throw new Error(`unknown search source ${source} (suno|lyrics|wordspace)`);
  if (!query) throw new Error(`usage: casu search ${source} <query>`);
  const body = await call(opts, opts.url || src.url);
  const all = body[src.key] || [];
  const q = query.toLowerCase();
  const hits = all.filter((s) => JSON.stringify(s).toLowerCase().includes(q))
    .slice(0, opts.limit || 10).map(src.pick);
  return { ok: true, source, query, count: hits.length, total: all.length, hits };
}

// games (#14): registry game properties + host reachability read.
// no state/save endpoints found live; named in result.
export const GAME_SET = ["sigsegv", "cybergnosis", "game"];
export async function gamesCmd(cmd = "list", opts = {}) {
  if (!["list", "status"].includes(cmd)) throw new Error(`unknown games command ${cmd} (list|status)`);
  const projects = loadRegistryProjects(opts);
  const games = [];
  for (const name of GAME_SET) {
    const p = projects[name];
    const host = p && hostOf(name, p, "prod");
    if (!host) { games.push({ property: name, ok: false, error: "no canonical host in registry" }); continue; }
    const root = await probe(opts, `https://${host}/`);
    games.push({ property: name, host, ok: root.ok, status: root.status || null, error: root.error || null });
  }
  return { ok: games.every((g) => g.ok), games, note: "no state/save api found live; host reachability only" };
}

export const formatIrc = (o) =>
  `bownser ${o.bownser.ok ? "● ok" : "▲ " + (o.bownser.error || o.bownser.status)} ${JSON.stringify(o.bownser.health || "")}\nhardchats ${o.hardchats.ok ? "● ok" : "▲ " + (o.hardchats.error || o.hardchats.status)}`;
export const formatPlaya = (o) => JSON.stringify(o.result, null, 2);
export const formatHub = (o) => o.entries
  ? o.entries.map((e) => `${e.date} ${e.time || ""} ${e.summary || ""}`).join("\n")
  : JSON.stringify(o, null, 2);
export const formatHealth = (o) => o.results.map((r) =>
  `${r.ok ? "●" : "▲"} ${r.property} ${r.host || ""} root=${r.root_status ?? "-"} healthz=${r.healthz ? JSON.stringify(r.healthz) : r.healthz_status ?? "-"}${r.error ? " " + r.error : ""}`).join("\n");
export const formatSearch = (o) => o.hits
  ? o.hits.map((h) => `${h.title} (${h.id})`).join("\n") || "no hits"
  : `▲ ${o.error}`;
export const formatGames = (o) => [...o.games.map((g) =>
  `${g.ok ? "●" : "▲"} ${g.property} ${g.host || ""} ${g.status ?? g.error ?? ""}`), o.note].join("\n");

// cads (audit #1, oz ruling 2026-12-28): log|latest mirroring
// casu-mcp cads tools via connector helper. privacy bounded: local
// cli only; values go to stdout on explicit log/latest and nowhere
// else — never audit, never logs, never reports.
export function parseCadsLog(tokens = []) {
  const entry = {};
  for (const t of tokens) {
    const m = /^([cnads])=(\d{1,2})$/.exec(t);
    if (m) { const v = Number(m[2]);
      if (v > 10) throw new Error(`${m[1]} must be 0-10`);
      entry[m[1]] = v; continue; }
    const kv = /^(note|process)=(.+)$/.exec(t);
    if (kv) { entry[kv[1]] = kv[2]; continue; }
    throw new Error(`unknown cads token ${t} (c=💉 n=🚬 a= d= s= 0-10, note=, process=)`);
  }
  if (!["c", "n", "a", "d", "s"].some((k) => k in entry) && !entry.note && !entry.process)
    throw new Error("usage: casu cads log c=<0-10> [n=🚬 a= d= s=] [note=...] — every score carries its indicator");
  return entry;
}
export async function cadsCmd(cmd, tokens = [], opts = {}) {
  const tool = { log: "cads_record", latest: "cads_latest" }[cmd];
  if (!tool) throw new Error(`unknown cads command ${cmd} (log|latest)`);
  const args = cmd === "log" ? parseCadsLog(tokens) : {};
  const run = opts.runner || ((toolName, a) => new Promise((resolve, reject) => {
    const helper = opts.helper || join(homedir(), "workspace/custom-connectors/custom.casu-mcp/bin/cads.py");
    const tmp = join(process.env.TMPDIR || "/tmp", `casu-cads-${process.pid}.json`);
    import("node:fs").then(({ writeFileSync, unlinkSync, chmodSync }) => {
      writeFileSync(tmp, JSON.stringify(a), { mode: 0o600 }); chmodSync(tmp, 0o600);
      execFile("python3", [helper, "call-tool", "--name", toolName, "--arguments-file", tmp],
        { timeout: opts.timeoutMs || 30000 }, (err, stdout, stderr) => {
          try { unlinkSync(tmp); } catch { /* gone */ }
          if (err) reject(new Error(`cads helper failed: ${(stderr || err.message).trim().slice(0, 300)}`));
          else { try { resolve(JSON.parse(stdout)); } catch { resolve({ raw: stdout.trim() }); } }
        });
    });
  }));
  const result = await run(tool, args);
  if (result?.isError) throw new Error("cads api rejected the entry (upstream error, values not logged)");
  return { ok: true, cmd, tool, result };
}
export const formatCads = (o) => JSON.stringify(o.result?.structuredContent ?? o.result, null, 2);
