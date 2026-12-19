#!/usr/bin/env bun
/** build static preview snapshot of casu admin panel from live casu core data. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { collectPanelData, renderPanelHtml } from "../src/panel.js";
import { ROOT } from "../src/casu.js";

/** write preview snapshot files: index.html, api/panel.json, healthz.json. */
export function buildPanelPreview(outDir = join(ROOT, "preview-dist"), data = collectPanelData()) {
  mkdirSync(join(outDir, "api"), { recursive: true });
  writeFileSync(join(outDir, "index.html"), renderPanelHtml(data, { preview: true }));
  writeFileSync(join(outDir, "api", "panel.json"), JSON.stringify(data, null, 2) + "\n");
  writeFileSync(join(outDir, "healthz.json"), JSON.stringify({ ok: true, service: "casu-admin-panel", mode: "read/audit v1 preview snapshot", generated_at: data.generated_at }) + "\n");
  return { outDir, generated_at: data.generated_at, projects: data.status.projects };
}
if (import.meta.main) console.log(JSON.stringify(buildPanelPreview(process.argv[2] ? resolve(process.argv[2]) : undefined)));
