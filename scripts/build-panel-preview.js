#!/usr/bin/env bun
/** build preview shell/snapshot of casu admin panel. preview server refetches live server casu at request time. */
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { collectPanelData, renderPanelHtml } from "../src/panel.js";
import { ROOT } from "../src/casu.js";

export const SERVER_ENDPOINTS = ["status", "structure", "processes", "stores", "logs", "units"];
export const CLOUDZY_BASE = process.env.CASU_CLOUDZY_BASE || "https://casu-host.preview.casuconsulto.click";

/** fetch all live server casu endpoints, fallback null. build-time bundle is fallback; preview server refreshes per request. */
export async function fetchServerBundle(base = process.env.CASU_SERVER_BASE || "https://api.casuconsulto.click/casu") {
  try {
    const entries = await Promise.all(SERVER_ENDPOINTS.map(async (name) => {
      const r = await fetch(`${base}/${name}.json`, { signal: AbortSignal.timeout(8000), headers: { "cache-control": "no-cache" } });
      if (!r.ok) throw new Error(`${name} ${r.status}`);
      return [name, await r.json()];
    }));
    return { ...Object.fromEntries(entries), label: base === CLOUDZY_BASE ? "cloudzy" : "ec2", endpoint: `${base}/status.json`, fetched_at: new Date().toISOString(), live: true };
  } catch { return null; }
}
/** legacy status-only fetch, kept for callers/tests. */
export async function fetchServerStatus(url = process.env.CASU_SERVER_STATUS_URL || "https://api.casuconsulto.click/casu/status.json") {
  const bundle = await fetchServerBundle(url.replace(/\/status\.json$/, ""));
  return bundle ? { ...bundle.status, endpoint: url, fetched_at: bundle.fetched_at } : null;
}
/** write preview files: index.html, api/panel.json, healthz.json, assets/ embed files. snapshot registry/doctor/kb/audit; live server section refreshed by preview server. */
export function buildPanelPreview(outDir = join(ROOT, "preview-dist"), data = collectPanelData()) {
  mkdirSync(join(outDir, "api"), { recursive: true });
  if (existsSync(join(ROOT, "assets"))) {
    cpSync(join(ROOT, "assets"), join(outDir, "assets"), {
      recursive: true, filter: (src) => !src.endsWith("index.md") });
  }
  const enriched = { ...data, snapshot_generated_at: data.generated_at, live_server_fetched_at: data.server?.fetched_at || null, data_sources: { registry_doctor_kb_audit: "build snapshot", server_ec2: "live api.casuconsulto.click/casu/*.json fetched at preview request time, build bundle fallback", server_cloudzy: "live casu-host.preview.casuconsulto.click/*.json fetched at preview request time, build bundle fallback" } };
  writeFileSync(join(outDir, "index.html"), renderPanelHtml(enriched, { preview: true }));
  writeFileSync(join(outDir, "api", "panel.json"), JSON.stringify(enriched, null, 2) + "\n");
  writeFileSync(join(outDir, "healthz.json"), JSON.stringify({ ok: true, service: "casu-admin-panel", mode: "read/audit v1 preview live-server", generated_at: data.generated_at }) + "\n");
  return { outDir, generated_at: data.generated_at, projects: data.status.projects };
}
if (import.meta.main) { const [server, serverCloudzy] = await Promise.all([fetchServerBundle(), fetchServerBundle(CLOUDZY_BASE)]); console.log(JSON.stringify(buildPanelPreview(process.argv[2] ? resolve(process.argv[2]) : undefined, collectPanelData({ server, serverCloudzy })))); }
