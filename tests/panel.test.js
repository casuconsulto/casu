import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { authUiState, collectPanelData, createPanelHandler, esc, readAudit, renderPanelHtml, ENVIRONMENTS } from "../src/panel.js";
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
  expect(d.mode).toContain("read/audit");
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
  for (const marker of ["casu admin panel", "doctor debt ledger", "git / discord enrollment", "environments / gates", "projects type/tier/flags", "workpaths", "kb topics", "audit log", "dashboard", "read/audit public", "auth — private / actions gate", "unlock with passkey", "enroll passkey", "og:image", "twitter:card", "manifest.webmanifest", "theme-color"]) expect(html).toContain(marker);
  expect(html).toContain("<details>");
  expect(html).not.toContain("<form");
  expect(html).toContain('id="auth-passcode-login"');
  expect(html).toContain('class="auth-actions"');
  expect(html).toContain('.auth-actions{display:grid;grid-template-columns:1fr');
  expect(html).toContain('.auth-actions button{display:block;width:100%;min-height:58px');
  expect(html).toContain('aria-live="polite"');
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
  const post = await handler(new Request("http://panel/", { method: "POST" }));
  expect(post.status).toBe(405);
  expect(post.headers.get("allow")).toContain("GET");
});

test("preview snapshot build pill markers no actions", () => {
  const dir = mkdtempSync(join(tmpdir(), "casu-preview-"));
  const out = buildPanelPreview(dir, fixtureData());
  expect(out.projects).toBe(2);
  const html = readFileSync(join(dir, "index.html"), "utf8");
  expect(html).toContain("under development");
  expect(html).toContain("live server data");
  expect(html).toContain("casu-live-server:start");
  expect(html).not.toContain("<form");
  expect(JSON.parse(readFileSync(join(dir, "api/panel.json"), "utf8")).status.projects).toBe(2);
  expect(JSON.parse(readFileSync(join(dir, "healthz.json"), "utf8")).ok).toBe(true);
  expect(existsSync(join(dir, "assets/og.png"))).toBe(true);
  expect(existsSync(join(dir, "assets/manifest.webmanifest"))).toBe(true);
  expect(existsSync(join(ROOT, "scripts/preview-server.py"))).toBe(true);
});

test("auth ui state matrix: only applicable controls, passcode field hidden when logged in", () => {
  // logged in + passkey enrolled: log out only, field hidden entirely
  expect(authUiState(true, 1, true)).toEqual({ showPasscodeField: false, buttons: ["logout"], status: "● logged in" });
  expect(authUiState(true, 3, true).buttons).toEqual(["logout"]);
  // logged in + no passkey: enroll + log out, field hidden entirely
  expect(authUiState(true, 0, true)).toEqual({ showPasscodeField: false, buttons: ["enroll", "logout"], status: "● logged in · no passkey enrolled" });
  // logged out + passkey enrolled: passkey + passcode fallback, field shown
  expect(authUiState(false, 1, true)).toEqual({ showPasscodeField: true, buttons: ["passkey", "passcode"], status: "▲ locked" });
  // logged out + none enrolled: passcode only, no passkey offer
  expect(authUiState(false, 0, true)).toEqual({ showPasscodeField: true, buttons: ["passcode"], status: "▲ locked" });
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
});
