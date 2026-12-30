import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { authUiState, collectPanelData, createPanelHandler, esc, readAudit, renderLoginHtml, renderPanelHtml, renderSettingsSection, validateAgentSettings, AGENT_SETTINGS_FIELDS, ENVIRONMENTS, PANEL_ACTIONS, PANEL_TABS } from "../src/panel.js";
import { ROOT } from "../src/casu.js";
import { buildPanelPreview } from "../scripts/build-panel-preview.js";
import { readFileSync, existsSync } from "node:fs";

const registry = { path: "fixture", meta: { manifest_version: 1 }, projects: {
  dashboard: { canonical_host: "dashboard.casuconsulto.click", preview_host: "dashboard.preview.casuconsulto.click", source_dir: ROOT, vercel_project: "dashboard" },
  casu: { canonical_host: "casu.example", source_dir: ROOT },
}};
function auditFixture() {
  const dir = mkdtempSync(join(tmpdir(), "casu-panel-"));
  const log = join(dir, "audit.jsonl");
  writeFileSync(log, '{"ts":"2026-12-19T00:00:00Z","agent":"tacitus","verb":"doctor","projects":2,"hash":"abc","debt":{}}\nnot-json\n');
  return log;
}
const fixtureData = () => collectPanelData({ registry, auditLog: auditFixture(), doctorOpts: { git: false, discordFeeds: { registry: new Set(), misc: new Set(["ozmos343/casu"]) } } });

test("collect panel data from casu core", () => {
  const d = fixtureData();
  expect(d.mode).toContain("login required");
  expect(d.status.projects).toBe(2);
  expect(d.doctor.ledger.map((l) => l.kind)).toContain("vercel-residue");
  expect(d.workpaths.map((w) => w.name)).toContain("git-enrollment");
  expect(d.kb.map((k) => k.topic)).toContain("environments");
  expect(d.audit.entries[0].verb).toBe("doctor");
  expect(d.audit.malformed).toBe(1);
  expect(d.environments).toEqual(ENVIRONMENTS);
});
test("render html markers, expandable, auth gate controls, no forms", () => {
  const html = renderPanelHtml(fixtureData());
  for (const marker of ["casu admin panel", '<h2 class="unit-title">doctor</h2>', '<h2 class="unit-title">git / discord</h2>', '<h2 class="unit-title">projects</h2>', '<h2 class="unit-title">reference</h2>', '<h2 class="unit-title">audit log</h2>', "dashboard", "◆ auth", "unlock with passkey", "enroll passkey on this device", "og:image", "twitter:card", "manifest.webmanifest", "theme-color"]) expect(html).toContain(marker);
  // oz 2026-12-22: header/footer chrome plain — canonical/preview +
  // generated local time, no mockup/implementation narration
  const header = html.match(/<header>[\s\S]*?<\/header>/)[0];
  const footer = html.match(/<footer[^>]*>[\s\S]*?<\/footer>/)[0];
  expect(footer).toMatch(/^<footer class="muted">canonical · generated [a-z]{3} \d{1,2}, \d{4}, \d{1,2}:\d{2} [ap]m c[sd]t<\/footer>$/);
  for (const leak of ["login required", "sensitive sections", "snapshot generated",
    "live server fetched", "registry /home", "secrets never rendered",
    "audit-logged", "signed request for the vm"])
    expect(header + footer).not.toContain(leak);
  expect(html).toContain("data-catalog-open");
  expect(html).not.toContain("<form");
  expect(html).toContain('id="auth-passcode-login"');
  // oz 2026-12-22 login order: passcode entry, unlock passcode
  // beneath it, passkey second
  expect(html.indexOf('id="auth-passcode"')).toBeLessThan(html.indexOf('id="auth-passcode-login"'));
  expect(html.indexOf('id="auth-passcode-login"')).toBeLessThan(html.indexOf('id="auth-passkey-login"'));
  expect(html).toContain('class="auth-actions"');
  expect(html).toContain('.auth-actions{display:grid;grid-template-columns:minmax(0,1fr)');
  expect(html).toContain('.auth-actions button{display:block;width:100%;max-width:100%;min-height:58px');
  expect(html).toContain('aria-live="polite"');
  // oz 2026-12-22 revised: hamburger bound at top, icon only, no
  // menu wording, not fixed / does not follow scroll
  expect(html).toContain('aria-controls="tab-rail">☰</button>');
  expect(html).not.toContain('☰ menu');
  expect(html).toContain('.hamburger{display:block;width:52px;height:52px;flex:0 0 auto}');
  expect(html).not.toContain('.hamburger{display:block;position:fixed;');
  expect(html).toContain('checking passcode');
  expect(html).toContain('unauthorized — passcode not accepted');
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  expect(() => new Function(script)).not.toThrow();
  expect(script).not.toContain('replace(/+/g');
});
test("escape data, never markup", () => {
  expect(esc('<script>"x"</script>')).toBe("&lt;script&gt;&quot;x&quot;&lt;/script&gt;");
});
test("read audit missing/malformed", () => {
  expect(readAudit("/nonexistent-audit.jsonl")).toEqual({ entries: [], malformed: 0 });
  expect(readAudit(auditFixture()).malformed).toBe(1);
});
test("handler health, html, json, 404, read-only 405", async () => {
  const handler = createPanelHandler({ registry, auditLog: auditFixture(), doctorOpts: { git: false, discordFeeds: null }, cacheMs: 60000 });
  const health = await handler(new Request("http://panel/healthz"));
  expect(health.status).toBe(200);
  expect((await health.json()).service).toBe("casu-admin-panel");
  const home = await handler(new Request("http://panel/"));
  expect(home.status).toBe(200);
  expect(home.headers.get("content-type")).toContain("text/html");
  expect(await home.text()).toContain("casu admin panel");
  const api = await handler(new Request("http://panel/api/panel.json"));
  expect((await api.json()).status.projects).toBe(2);
  expect((await handler(new Request("http://panel/nope"))).status).toBe(404);
  const og = await handler(new Request("http://panel/assets/og.png"));
  expect(og.status).toBe(200);
  expect(og.headers.get("content-type")).toBe("image/png");
  const traversal = await handler(new Request("http://panel/assets/../package.json"));
  expect(traversal.status).toBe(404);
  for (const slug of ["/overview", "/doctor", "/host-audit", "/audit", "/kb"]) {
    const tab = await handler(new Request("http://panel" + slug));
    expect(tab.status).toBe(200);
    expect(await tab.text()).toContain("casu admin panel");
  }
  const post = await handler(new Request("http://panel/", { method: "POST" }));
  expect(post.status).toBe(405);
  expect(post.headers.get("allow")).toContain("GET");
});

test("preview snapshot build pill markers no actions", () => {
  const dir = mkdtempSync(join(tmpdir(), "casu-preview-"));
  const out = buildPanelPreview(dir, fixtureData());
  expect(out.projects).toBe(2);
  const html = readFileSync(join(dir, "index.html"), "utf8");
  expect(html).toContain('aria-label="preview">◆ preview</div>');
  // kb tab content may discuss these words; chrome may not carry them
  expect(html).not.toContain('aria-label="under development"');
  expect(html.match(/<header>[\s\S]*?<\/header>/)[0]).not.toContain("live server");
  expect(html.match(/<footer[^>]*>[\s\S]*?<\/footer>/)[0])
    .toMatch(/^<footer class="muted">preview · generated /);
  expect(html).toContain("casu-live-server:start");
  expect(html).not.toContain("<form");
  expect(JSON.parse(readFileSync(join(dir, "api/panel.json"), "utf8")).status.projects).toBe(2);
  expect(JSON.parse(readFileSync(join(dir, "healthz.json"), "utf8")).ok).toBe(true);
  const login = readFileSync(join(dir, "login.html"), "utf8");
  expect(login).toContain("casu admin panel — login");
  expect(login).toContain("enroll passkey on this device");
  expect(login).not.toContain("unit-title");
  expect(existsSync(join(dir, "assets/og.png"))).toBe(true);
  expect(existsSync(join(dir, "assets/manifest.webmanifest"))).toBe(true);
  expect(existsSync(join(ROOT, "scripts/preview-server.py"))).toBe(true);
});

test("auth ui state matrix: only applicable controls, passcode field hidden when logged in", () => {
  // logged in: enroll-this-device + log out always (oz 2026-12-22:
  // store count is not this device; 2 enrolled hid enroll on iphone)
  expect(authUiState(true, 1, true)).toEqual({ showPasscodeField: false, buttons: ["enroll", "logout"], status: "● logged in · 1 passkey enrolled for this host" });
  expect(authUiState(true, 2, true).buttons).toEqual(["enroll", "logout"]);
  expect(authUiState(true, 0, true)).toEqual({ showPasscodeField: false, buttons: ["enroll", "logout"], status: "● logged in · no passkey enrolled for this host" });
  // logged out: discoverable passkey + passcode fallback regardless
  // of store count (empty allowCredentials server-side)
  expect(authUiState(false, 2, true)).toEqual({ showPasscodeField: true, buttons: ["passcode", "passkey"], status: "▲ locked" });
  expect(authUiState(false, 0, true)).toEqual({ showPasscodeField: true, buttons: ["passcode", "passkey"], status: "▲ locked" });
  // unconfigured: nothing offered
  expect(authUiState(false, 0, false)).toEqual({ showPasscodeField: false, buttons: [], status: "▲ auth not configured" });
  const html = renderPanelHtml(fixtureData());
  // initial render: field + every button hidden until status known (no wrong-state flash)
  expect(html).toContain('<div id="auth-passcode-field" hidden>');
  for (const id of ["auth-passkey-login", "auth-passcode-login", "auth-passkey-enroll", "auth-logout"])
    expect(html).toContain(`id="${id}" type="button" hidden`);
  expect(html).toContain("[hidden]{display:none!important}");
  expect(html).not.toContain("none enrolled yet");
  expect(html).not.toContain("unlock first");
  // inline script carries the same state function and applies field visibility
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  expect(script).toContain("authUiState");
  expect(script).toContain("$('#auth-passcode-field').hidden=!st.showPasscodeField");
  expect(() => new Function(script)).not.toThrow();
  // login page (oz 2026-12-22): own slug surface, no sensitive data
  const login = renderLoginHtml({ preview: true });
  for (const marker of ["casu admin panel — login", "unlock with passkey", "unlock with passcode", "enroll passkey on this device", 'aria-label="preview">◆ preview</div>'])
    expect(login).toContain(marker);
  for (const sensitive of ['<h2 class="unit-title">doctor</h2>', '<h2 class="unit-title">projects</h2>', "host audit", "audit log", '<h2 class="unit-title">reference</h2>'])
    expect(login).not.toContain(sensitive);
  const loginScript = login.match(/<script>([\s\S]*)<\/script>/)[1];
  expect(() => new Function(loginScript)).not.toThrow();
  expect(loginScript).toContain("nextTab");
});

test("mobile viewport: page fits, tables stack labeled, scroll only contained", () => {
  const data = fixtureData();
  // long unbroken identifiers are the historical overflow source
  data.doctor.items[0].name = "x".repeat(90);
  data.doctor.items[0].canonical_host = "a".repeat(70) + ".casuconsulto.click";
  const html = renderPanelHtml(data, { preview: true });
  expect(html).toContain('<meta name="viewport" content="width=device-width,initial-scale=1">');
  // body/page never scrolls sideways; main is viewport-capped
  expect(html).toContain('html,body{height:100%;max-width:100%;overflow:hidden}');
  // full app shell (oz 2026-12-21 00:38 cst): 100vw x 100vh, left
  // tab rail full height with search at its top, content fills rest,
  // no centered ceiling at any width
  expect(html).toContain('main.app-shell{width:100vw;height:100vh;height:100dvh;max-width:none;margin:0;padding:0');
  expect(html).toContain('grid-template-columns:clamp(248px,18vw,320px) minmax(0,1fr)');
  expect(html).toContain('.tab-rail{height:100vh;height:100dvh');
  expect(html).toContain('.content{height:100vh;height:100dvh;min-width:0;min-height:0;overflow-y:auto');
  const shellCss = html.match(/<style>([\s\S]*)<\/style>/)[1];
  expect(shellCss).not.toContain('1760px');
  expect(shellCss).not.toContain('1180px');
  expect(html).toContain('<main class="app-shell">');
  const railAt = html.indexOf('class="tab-rail"');
  const searchAt = html.indexOf('id="global-search"');
  const navAt = html.indexOf('id="tab-nav"');
  const contentAt = html.indexOf('class="content"');
  expect(railAt).toBeGreaterThan(-1);
  expect(searchAt).toBeGreaterThan(railAt);
  expect(navAt).toBeGreaterThan(searchAt);
  expect(contentAt).toBeGreaterThan(navAt);
  expect(html).toContain('*{box-sizing:border-box}');
  expect(html).toContain('overflow-wrap:anywhere');
  // cards shrink/stack instead of forcing min-content width
  expect(html).toContain('grid-template-columns:repeat(auto-fit,minmax(min(210px,100%),1fr))');
  expect(html).toContain('@media(max-width:760px)');
  expect(html).toContain('.cards{grid-template-columns:repeat(2,minmax(0,1fr))');
  expect(html).toContain('@media(max-width:380px)');
  // tables redesign first: labeled stacked cards on mobile
  expect(html).toContain('table,thead,tbody,tr,td{display:block;width:100%;max-width:100%}');
  expect(html).toContain('td::before{content:attr(data-label)');
  expect(html).toContain('tbody{display:grid;gap:0}'); // compact rows, not cards (oz 2026-12-24)
  // contained in-place scroll remains only as desktop/pre fallback
  expect(html).toContain('.table-scroll{max-width:100%;overflow-x:auto');
  expect(html).toContain('pre{max-width:100%;white-space:pre-wrap;overflow-x:auto');
  // every rendered table is wrapped, every cell carries its mobile label
  const tables = (html.match(/<table/g) || []).length;
  const wraps = (html.match(/<div class="table-scroll"/g) || []).length;
  expect(wraps).toBe(tables);
  const cells = (html.match(/<td[ >]/g) || []).length;
  const labeled = (html.match(/<td data-label=/g) || []).length;
  expect(labeled).toBe(cells);
  expect(cells).toBeGreaterThan(0);
  // source audit: live/problems/migration templates not in fixture render also labeled + wrapped
  const src = readFileSync(join(ROOT, "src/panel.js"), "utf8");
  expect((src.match(/<td[ >]/g) || []).length).toBe((src.match(/<td data-label=/g) || []).length);
  expect((src.match(/<table/g) || []).length).toBe((src.match(/<div class="table-scroll"/g) || []).length);
  // tap targets + fixed pill cannot widen page; auth state controls preserved
  expect(html).toContain('summary{cursor:pointer;font-weight:700;font-size:16px;line-height:1.3;min-height:48px');
  expect(html).toContain('input{width:100%;max-width:100%;min-height:52px');
  expect(html).toContain('.under-dev{position:fixed;right:14px;bottom:14px;max-width:calc(100vw - 28px)');
  expect(html).toContain('.auth-actions button{display:block;width:100%;max-width:100%;min-height:58px');
  expect(html).toContain('<div id="auth-passcode-field" hidden>');
});

test("unit sections, env/gates split, global search only", () => {
  const html = renderPanelHtml(fixtureData());
  // nothing starts open: mile of scroll gone; status/auth/search stay concise open sections
  expect(html).not.toContain("<details open");
  // tab layout: nav buttons + panels, overview visible, others hidden
  expect(html).toContain('id="nav-toggle"');
  expect(html).toContain('data-tab="host-audit"');
  expect((html.match(/data-tab-panel=/g) || []).length).toBe(26);
  expect(html).toContain('id="tab-panel-overview" role="tabpanel"');
  expect(html).toContain("pushState");
  expect(html).toContain("popstate");
  expect(html).toContain("body.searching .tab-panel");
  expect(html).toContain("@media(max-width:860px)");
  expect(html).toContain("body.nav-open .tab-rail");
  expect(html).toContain('aria-label="status"');
  expect(html).toContain('aria-label="auth"');
  expect(html).toContain('id="global-search"');
  expect(html).toContain('id="search-clear"');
  expect(html).toContain('id="expand-toggle"');
  expect(html).not.toContain('id="collapse-all"');
  const sidebar = html.slice(html.indexOf('class="tab-rail"'), html.indexOf('class="content"'));
  expect(sidebar).not.toContain('search / filter');
  expect(sidebar).not.toContain('search spans all tabs');
  expect(sidebar).not.toContain('search everything');
  expect(html).toContain('id="global-no-results"');
  expect(html).toContain("no results anywhere");
  expect(html).toContain("no results for current search");
  // every tab a unit section: plain title, no count pill, no
  // per-section filter (oz 2026-12-22 units/chrome, finished
  // 2026-12-23); global sidebar search is the one search
  const sections = [...html.matchAll(/data-panel-section="([^"]+)"/g)].map((m) => m[1]);
  expect(sections).toEqual(["dashboard", "doctor", "git-discord", "projects", "problems", "estate", "admin", "datastore", "dns", "server-ec2", "aws", "server-cloudzy", "migration", "host-audit", "actions", "settings", "rag", "audit", "progress", "limits", "errors", "logs", "queue", "lifecycle", "reference"]);
  // rag section public-safe: casu counts/verbs only, no wiki titles/counts
  expect(html).toContain("casu rag index|search|related|node|bootstrap|propose|exclude|exclusions|doctor");
  expect(html).not.toContain("mirror: MEMORY.md");
  expect(html).not.toContain("data-section-count");
  expect(html).not.toContain("data-section-filter");
  expect(html).toContain('id="project-filter"');
  expect(html).toContain('data-catalog="projects"');
  // admin/datastore mounts: selector + api-face iframe surface,
  // selection in #admin/<property> hash (oz 2026-12-28)
  expect(html).toContain('data-admin-mount="admin" data-mount-path="https://api.casuconsulto.click/host-router/admin"');
  expect(html).toContain('data-admin-mount="datastore" data-mount-path="https://api.casuconsulto.click/host-router/admin/store"');
  expect(html).toContain('data-mount-frame="admin"');
  expect(html).toContain('data-mount-frame="datastore"');
  expect(html).toContain("applyMountHash");
  expect(html).toContain("?property='");
  expect(html).toContain('data-catalog="doctor-flags"');
  expect((html.match(/<h2 class="unit-title">/g) || []).length).toBe(sections.length);
  // header = hamburger + plain title + marker; status line overview-only
  const header = html.match(/<header>[\s\S]*?<\/header>/)[0];
  expect(header).toContain("casu admin panel");
  expect(header).not.toContain("registry/doctor");
  expect(html).toContain("casu-registry-doctor-source:start");
  // env/gates split into logical collapsed subsections
  for (const marker of ["dev / preview / prod", "deploy gates", "promotion", "dev → preview: oz approves", "failing tests always block"])
    expect(html).toContain(marker);
  // searchable items span projects/flags/workpaths/kb/problems/audit/env
  const items = [...html.matchAll(/data-search="([^"]*)"/g)].map((m) => m[1]);
  expect(items.length).toBeGreaterThan(40);
  for (const kind of ["projects dashboard", "flag ", "workpaths git-enrollment", "kb environments", "environment gate", "audit-log "])
    expect(items.some((i) => i.includes(kind))).toBe(true);
  // source audit: live structure/process/store/log + problem rows searchable in templates
  const src = readFileSync(join(ROOT, "src/panel.js"), "utf8");
  for (const kind of ["${label} structure", "${label} process", "${label} ${kind}", "problem ${p.action}"])
    expect(src).toContain(kind);
  // search js: token match, counts, auto-open ancestors, hide empty sections, clear recollapses
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  for (const marker of ["applySearch", "data-search-item", "global-no-results", "activateTab", "data-tab-badge", "no-results"])
    expect(script).toContain(marker);
  expect(() => new Function(script)).not.toThrow();
  // mobile/auth preserved
  expect(html).toContain('html,body{height:100%;max-width:100%;overflow:hidden}');
  expect(html).toContain('<div id="auth-passcode-field" hidden>');
  expect(html).toContain(".panel-section>summary");
});

test("typography: headings wrap at word boundaries, badges never split (oz 2026-12-20)", () => {
  const html = renderPanelHtml(fixtureData(), { preview: true });
  const css = html.match(/<style>([\s\S]*)<\/style>/)[1];
  const rule = (sel) => css.match(new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\{([^}]*)\\}"))?.[1] || "";
  // the historical bug: overflow-wrap:anywhere on body/summary squeezed
  // flex headings/badges into mid-word breaks ("liv/e", "problem/s")
  expect(rule("\nbody")).not.toContain("overflow-wrap:anywhere");
  expect(rule("\nbody")).toContain("word-break:normal");
  expect(css).toContain("h1,h2,h3,h4,summary,button,label{overflow-wrap:normal;word-break:normal;hyphens:none}");
  // anywhere survives only where unbroken identifiers must not widen page
  expect(css).toContain("td,code{overflow-wrap:anywhere}");
  expect(css).toContain("pre{max-width:100%;white-space:pre-wrap;overflow-x:auto;overflow-wrap:anywhere}");
  // sensible type scale, smaller than the old 5.5vw section headings
  expect(rule("h1")).toContain("font-size:clamp(22px,6vw,28px)");
  expect(rule("h2")).toContain("font-size:clamp(18px,5vw,22px)");
  expect(rule(".panel-section>summary")).toContain("font-size:clamp(17px,4.8vw,22px)");
  // badge: nowrap + unshrinkable; title keeps a floor, badge stacks below
  // (flex-wrap) instead of either splitting mid-word on narrow screens
  expect(rule(".panel-section>summary")).toContain("flex-wrap:wrap");
  expect(rule(".section-count")).toContain("white-space:nowrap");
  expect(rule(".section-count")).toContain("flex:0 0 auto");
  expect(rule(".section-count")).not.toContain("anywhere");
  expect(rule(".section-title")).toContain("min-width:min(14ch,100%)");
  expect(html).toContain('<h2 class="unit-title">');
  // labels/buttons/pill never split either; mobile actions stack full-width
  expect(rule(".auth-actions button")).not.toContain("anywhere");
  expect(rule(".under-dev")).not.toContain("anywhere");
  expect(css).toContain(".search-actions{display:grid;grid-template-columns:minmax(0,1fr)");
  expect(css).toContain(".section-title{flex-basis:100%}");
  expect(css).toContain("td::before{content:attr(data-label)");
  expect(css).toContain("overflow-wrap:normal;word-break:normal}");
});

test("actions tab: gated catalog, vm queue + schedules, confirm step, buttons start disabled", () => {
  const catalog = ["audit-run", "registry-doctor-refresh", "cloudzy-watch",
    "rag-reindex", "delegate-ingest", "publish-doctor", "report-generate",
    "schedule-create", "schedule-cancel"];
  expect(PANEL_ACTIONS.map((a) => a.id)).toEqual(catalog);
  expect(PANEL_TABS.map((t) => t.id)).toContain("actions");
  // preview-server slug allowlist stays in sync with PANEL_TABS
  const server = readFileSync(join(ROOT, "scripts/preview-server.py"), "utf8");
  const slugs = server.match(/TAB_SLUGS = \{([^}]*)\}/)[1];
  for (const t of PANEL_TABS) expect(slugs).toContain(`"${t.id}"`);
  const d = fixtureData();
  expect(d.actions).toEqual(catalog);
  expect(d.watch_thresholds.disk_free_ratio).toEqual({ watch: 0.2, near: 0.15, fired: 0.1 });
  const html = renderPanelHtml(d);
  for (const marker of ["<h2 class=\"unit-title\">actions</h2>",
    "run host audit collectors", "refresh registry/doctor",
    "cloudzy watch check", "rag reindex", "delegate ingest",
    "publish doctor", "generate report", "schedule an action",
    "cancel a schedule", "confirm and run",
    "full battery ▲ heavy, advised against", "recent action audit",
    "<summary>◆ queue</summary>", "<summary>● results</summary>", "schedules",
    "reports", 'id="action-rag-embed"', 'id="action-delegate-host"',
    'id="action-report-kind"', 'id="action-schedule-action"',
    'id="action-schedule-cadence"', 'id="action-schedule-at"',
    'id="action-schedule-interval"', 'id="action-schedule-cancel-id"',
    'id="actions-queue"', 'id="actions-results"', 'id="actions-schedules"',
    'id="actions-reports"'])
    expect(html).toContain(marker);
  // delegate host select offers both; schedule action select is the
  // vm allowlist + panel-side actions, never schedule management itself
  expect(html).toContain('<option value="both">both</option>');
  for (const id of ["rag-reindex", "delegate-ingest", "publish-doctor",
    "report-generate", "audit-run", "cloudzy-watch", "registry-doctor-refresh"])
    expect(html).toContain(`<option value="${id}">${id}</option>`);
  expect(html).not.toContain('<option value="schedule-create">schedule-create</option>');
  // no leftover unwired wording in panel chrome (kb bodies quote
  // the banned phrases as examples — kb/mockup-wording.md)
  const chrome = html.replace(/<!--casu-kb:start-->[\s\S]*?<!--casu-kb:end-->/g, "");
  expect(chrome.toLowerCase()).not.toContain("not wired");
  expect(chrome.toLowerCase()).not.toContain("not-wired");
  // every run button starts disabled until auth status known + logged in
  for (const a of PANEL_ACTIONS)
    expect(html).toContain(`data-action-run="${a.id}" disabled`);
  // confirm panels hidden until run clicked; result regions aria-live
  for (const a of PANEL_ACTIONS) {
    expect(html).toContain(`data-action-confirm="${a.id}" hidden`);
    expect(html).toContain(`data-action-result="${a.id}" role="status" aria-live="polite"`);
  }
  expect(html).not.toContain("no executable actions yet");
  // oz 2026-12-22 mobile actions: horizontal scrolling tab bar,
  // one action body at a time; conditional schedule fields;
  // datetime picker constrained to card
  for (const a of PANEL_ACTIONS) {
    expect(html).toContain(`data-action-tab="${a.id}"`);
    expect(html).toContain(`data-action-card="${a.id}"`);
  }
  expect(html).toContain(".unit-tabbar{display:flex;gap:2px;overflow-x:auto;");
  expect(html).not.toContain("every action needs a confirm step");
  expect(html.indexOf("unit-tabbar action-tabbar")).toBeLessThan(html.indexOf("data-action-card"));
  expect(html).toContain(".action-card{display:none}");
  expect(html).toContain(".action-card.action-active{display:block}");
  expect(html).toContain('input[type="datetime-local"]{display:block;width:100%;max-width:100%;min-width:0;');
  for (const f of ["interval", "embed", "host"])
    expect(html).toContain(`data-schedule-field="${f}" hidden`);
  expect(html).not.toContain("interval cadence only");
  expect(html).not.toContain("host (delegate-ingest");
  // mobile: action buttons full-width stacked tap targets, never split
  expect(html).toContain(".action-actions{display:grid;grid-template-columns:minmax(0,1fr)");
  expect(html).toContain(".action-actions button{display:block;width:100%;max-width:100%;min-height:58px");
  // client script: confirm:true sent, login state gates buttons,
  // queue/results/schedules/reports load from GET /api/actions
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  expect(script).toContain("confirm:true");
  expect(script).toContain("setActionButtons");
  expect(script).toContain("loadActionsState");
  expect(script).toContain("activateAction");
  expect(script).toContain("syncScheduleFields");
  expect(script).toContain("cadence.value==='interval'");
  expect(script).toContain("data-schedule-cancel-id");
  expect(() => new Function(script)).not.toThrow();
});

test("harness ledger audit tenant: tabbar unit, explorer shell, no token in ui", async () => {
  const { renderAuditSection, renderLedgerAudit } = await import("../src/audit-viewers.js");
  const section = renderAuditSection(null, { __unit: "harness-ledger" }, "ec2", null);
  expect(section).toContain('data-audit-unit="harness-ledger"');
  expect(section).toContain("harness ledger");
  for (const marker of ['id="hl-q"', 'id="hl-family"', 'id="hl-status-filter"',
    'id="hl-turn-type"', 'id="hl-window"', 'id="hl-refresh"', 'id="hl-clear"',
    'id="hl-more"', 'id="hl-summary"', 'id="hl-providers"', 'id="hl-rows"',
    "all families", "last 24 hours", "load more rows"])
    expect(section).toContain(marker);
  expect(renderLedgerAudit()).toContain('id="hl-family"');
  // not its own top-level tab: tenant inside host-audit
  expect(PANEL_TABS.map((t) => t.id)).not.toContain("harness-ledger");
  const html = renderPanelHtml(fixtureData());
  expect(html).toContain('data-audit-unit="harness-ledger"');
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  for (const marker of ["/api/harness-ledger.json?", "loadHarnessLedger", "hlMount",
    "hlRenderSummary", "hlRenderProviders", "hlRenderRows", "by family",
    "cooling down", "login required", "offset", "since"])
    expect(script).toContain(marker);
  expect(() => new Function(script)).not.toThrow();
  for (const f of ["src/panel.js", "src/audit-viewers.js"]) {
    const src = readFileSync(join(ROOT, f), "utf8");
    expect(src).not.toContain("CASU_HARNESS_TOKEN");
    expect(src).not.toContain("CASU_HARNESS_URL");
  }
  expect(html).toContain(".hl-filters{display:grid");
  const login = renderLoginHtml({ preview: true });
  expect(login).not.toContain("hl-family");
});

test("mockup language pin: plain chrome every tab, old bundle strings never render (oz 2026-12-23)", () => {
  // tacitus tests that pinned the old mockup copy were updated with
  // this pass; this test pins the plain shape so it cannot recur
  // without a cron. bundle carries the exact strings from oz's
  // 2026-12-23 screenshot; renderers must not surface them.
  const bundle = { live: true, fetched_at: "2026-12-23T06:53:10Z",
    endpoint: "https://api.casuconsulto.click/casu/status.json",
    status: { generated_at: "2026-12-23T06:53:10Z", host_label: "ec2",
      source: "ec2 server structure derived, registry fallback in vm casu",
      auth: "public read-only summary, sensitive fields excluded; auth owed before actions/private fields",
      structure_count: 34, processes_total: 148, stores_count: 19, logs_count: 4,
      units_running: 62, units_failed: [],
      host: { loadavg: [0.1, 0.18, 0.17], load_per_core: 0.05, disk_free_ratio: 0.15,
        mem_total_kb: 931292, mem_available_kb: 231116,
        memory: { MemTotal: "931292 kB", MemFree: "47792 kB", MemAvailable: "231116 kB" } } },
    structure: { items: [{ name: "casu", markers: ["app.py"], units: ["casu.service"], has_data: true }] },
    processes: { total: 148, by_name: { python3: 4 } },
    stores: { items: [{ project: "casu", file: "data/x.db", bytes: 2048, mtime: "2026-12-23T06:00:00Z" }] },
    logs: { items: [{ project: "casu", file: "x.log", bytes: 1024, mtime: "2026-12-23T06:00:00Z" }] } };
  const data = { ...fixtureData(), server: bundle, server_cloudzy: bundle };
  const html = renderPanelHtml(data, { preview: true });
  // kb bodies quote the banned phrases as subject matter; embedded
  // json payloads are data, not chrome
  const chrome = html
    .replace(/<!--casu-kb:start-->[\s\S]*?<!--casu-kb:end-->/g, "")
    .replace(/<!--casu-workpaths:start-->[\s\S]*?<!--casu-workpaths:end-->/g, "")
    .replace(/<script type="application\/json"[\s\S]*?<\/script>/g, "");
  const banned = ["live fetched", "source label", "server generated",
    "freshness 0s", "at request", "content never shown", "log inventory",
    "public read-only", "sensitive fields excluded", "auth owed",
    "registry fallback", "structure derived", "MemTotal", "MemFree",
    "MemAvailable", "append-only jsonl", "malformed lines skipped",
    "read/report only", "cli/driver gated", "plan only",
    "unavailable in snapshot", "records only", "sources:",
    "deterministic infrastructure", "read/audit + gated",
    "auth — login gate", "vm queue", "pending signed",
    "login, then open", "(vm)", "manifest v", "available=",
    "indexed_at:", "privacy:", "candidates:", "data-section-filter",
    "data-section-count",
    "loading audit viewers", "raw data: /api", "login required — /login"];
  for (const phrase of banned) expect(chrome).not.toContain(phrase);
  expect(chrome).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
  // plain shape present: live local time, human memory/size, counts in text
  for (const marker of ["● live · dec 23, 2026, 12:53 am cst",
    "load/core 5%", "units running 62", "● no failed units",
    "226 MB", "memory available of 909 MB", "logs (1)", "stores (1)",
    "2.0 KB", '<h2 class="unit-title">server ec2</h2>',
    '<h2 class="unit-title">server cloudzy</h2>',
    '<h2 class="unit-title">migration</h2>',
    '<h2 class="unit-title">rag</h2>',
    '<h2 class="unit-title">problems</h2>'])
    expect(chrome).toContain(marker);
  // header marker and footer agree on preview; canonical build too
  expect(html).toContain('<span class="muted">preview</span>');
  expect(html.match(/<footer[^>]*>[\s\S]*?<\/footer>/)[0]).toContain("preview · generated");
  const canon = renderPanelHtml(data);
  expect(canon).toContain('<span class="muted">canonical</span>');
  expect(canon).not.toContain('<span class="muted">preview</span>');
});

test("kb library: catalog rows + one-open reader, rendered markdown, no frontmatter (oz 2026-12-23)", async () => {
  const { kbEntry, renderMarkdown, catalogReader } = await import("../src/panel.js");
  const e = kbEntry("visual-standards",
    "---\ntitle: visual standards\nsummary: 'standards for everything shipped.'\n---\n\n# visual standards\n\nbody **bold** and `code`.\n\n- one\n- two\n");
  expect(e.title).toBe("visual standards");
  expect(e.summary).toBe("standards for everything shipped.");
  expect(e.body).not.toContain("summary:");
  expect(e.body).not.toContain("# visual standards");
  const md = renderMarkdown("# head\n\npara [x](https://example.com) [bad](javascript:alert(1)) <script>\n\n```\n<raw>\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n");
  expect(md).toContain("<h3>head</h3>");
  expect(md).toContain('<a href="https://example.com">x</a>');
  expect(md).not.toContain('href="javascript:');
  expect(md).not.toContain("<script>");
  expect(md).toContain("&lt;raw&gt;");
  expect(md).toContain("<th>a</th>");
  const html = renderPanelHtml(fixtureData());
  expect(html).toContain('data-catalog="kb"');
  expect(html).toContain('data-catalog-open="kb:environments"');
  expect(html).toContain('data-reader="kb:environments" hidden');
  expect(html).toContain('data-catalog-back="kb"');
  expect(html).not.toContain("kb/environments.md");
  expect(html).toContain('data-catalog="workpaths"');
  // details only where expansion is the job: actions history (5)
  // + settings groups (2)
  expect((html.replace(/<script>[\s\S]*<\/script>/, "").match(/<details[ >]/g) || []).length).toBe(7);
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  expect(script).toContain("catalogOpen");
  expect(script).toContain("data-unit-tab");
  expect(() => new Function(script)).not.toThrow();
});

test("settings tab: expandable groups, empty+disabled until live read, confirm save (oz 2026-12-24)", () => {
  expect(PANEL_TABS.map((t) => t.id)).toContain("settings");
  expect(AGENT_SETTINGS_FIELDS.map((f) => f.id)).toEqual([
    "max_live_ssh", "ssh_ttl_default_seconds", "ssh_ttl_max_seconds",
    "proposal_expiry_seconds", "queue_max_queued", "queued_ttl_seconds"]);
  const good = { max_live_ssh: 2, ssh_ttl_default_seconds: 3600,
    ssh_ttl_max_seconds: 14400, proposal_expiry_seconds: 900,
    queue_max_queued: 8, queued_ttl_seconds: 14400 };
  expect(validateAgentSettings(good)).toEqual([]);
  expect(validateAgentSettings({ ...good, max_live_ssh: 0 }).length).toBe(1);
  expect(validateAgentSettings({ ...good, max_live_ssh: 2.5 }).length).toBe(1);
  expect(validateAgentSettings({ ...good, ssh_ttl_default_seconds: 20000 }))
    .toContain("ssh grant ttl, default: above the max ttl");
  const section = renderSettingsSection();
  for (const marker of ["◆ ssh grants", "◆ proposals + queue",
    "live ssh grants at once", "fresh node starts at 3",
    'id="settings-node"', 'id="settings-load"', 'id="settings-save" disabled',
    'id="settings-confirm" hidden', "confirm and save"])
    expect(section).toContain(marker);
  // no value prefilled as if current: every field input starts empty
  for (const f of AGENT_SETTINGS_FIELDS) {
    expect(section).toContain(`id="settings-${f.id}"`);
    expect(section).not.toMatch(new RegExp(`id="settings-${f.id}"[^>]*value=`));
  }
  const html = renderPanelHtml(fixtureData());
  expect(html).toContain('<h2 class="unit-title">settings</h2>');
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  for (const marker of ["/page/settings/", "method:'PUT'",
    "validateAgentSettings", "settingsMount"])
    expect(script).toContain(marker);
  expect(() => new Function(script)).not.toThrow();
  // bounds mirror preview-server.py SETTINGS_BOUNDS
  const server = readFileSync(join(ROOT, "scripts/preview-server.py"), "utf8");
  for (const f of AGENT_SETTINGS_FIELDS)
    expect(server).toContain(`"${f.id}": (${f.min}, ${f.max})`);
  expect(server).toContain('"settings"');
});
