/**
 * generate index.md + casu-plugin.js for registry projects missing
 * them (doctor debt batch, oz 2026-12-20). facts come from the
 * deploy-budget registry + the source dir listing only; nothing
 * invented, registry notes/service internals never copied (many
 * repos are public). never overwrites an existing file.
 * usage: bun scripts/gen-index-plugin.js [--write]
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadRegistry, inferType, inferTier, expandHome } from "../src/casu.js";

const write = process.argv.includes("--write");
const registry = loadRegistry();
const byDir = new Map();
for (const [name, p] of Object.entries(registry.projects)) {
  if (!byDir.has(p.source_dir)) byDir.set(p.source_dir, []);
  byDir.get(p.source_dir).push([name, p]);
}

const SKIP = new Set([".git", "node_modules", ".vercel", "__pycache__", ".DS_Store"]);
const KNOWN = {
  "README.md": "project readme: form/function/rationale",
  "index.html": "web entry",
  "vercel.json": "shell rewrite/header config consumed by the box shim (legacy filename, current routing; casu kb vercel-exit)",
  "package.json": "node package manifest",
  "casu-plugin.js": "vendored casu plug-in declaration",
  "index.md": "this index",
  "docs": "documentation",
  "tests": "tests",
  "test": "tests",
  "src": "source",
  "api": "api handlers",
  "assets": "static assets",
  "scripts": "scripts",
  "data": "data files",
  "public": "public static files",
  "lib": "library code",
  "templates": "templates",
  "kb": "knowledge base topics",
};

function listing(dir) {
  const entries = [...new Set([...readdirSync(dir), "index.md", "casu-plugin.js"])]
    .filter((e) => !SKIP.has(e) && !e.startsWith(".env") && !/passcode|secret|credential|\.pem$|\.key$/i.test(e))
    .sort((a, b) => a.localeCompare(b));
  return entries.slice(0, 60).map((e) => {
    let isDir = false;
    try { isDir = statSync(join(dir, e)).isDirectory(); } catch { /* dangling */ }
    const label = isDir ? `${e}/` : e;
    const desc = KNOWN[e] || (isDir ? "directory" : "file");
    return `- ${label}: ${desc}.`;
  }).join("\n") + (entries.length > 60 ? `\n- … ${entries.length - 60} more entries not listed.` : "");
}

function readmeHeading(dir) {
  for (const f of ["README.md", "readme.md"]) {
    const p = join(dir, f);
    if (!existsSync(p)) continue;
    const m = readFileSync(p, "utf8").match(/^#\s+(.+)$/m);
    if (m) return m[1].trim().slice(0, 160);
  }
  return null;
}

let made = 0, skipped = 0;
for (const [sourceDir, projects] of byDir) {
  const dir = expandHome(sourceDir);
  if (!existsSync(dir)) { console.log(`skip missing dir ${sourceDir}`); continue; }
  const names = projects.map(([n]) => n);
  const heading = readmeHeading(dir);

  if (!existsSync(join(dir, "index.md"))) {
    const facts = projects.map(([name, p]) =>
      `- ${name}: type ${inferType(name, p)} (casu inference), tier ${inferTier(name, p)}, ` +
      `channels ${(p.channels || []).join("+") || "none declared"}, preview_mode ${p.preview_mode || "undeclared"}` +
      (p.canonical_host ? `, canonical https://${p.canonical_host}/` : "") +
      (p.preview_host ? `, preview https://${p.preview_host}/` : "") + ".").join("\n");
    const text = `# ${names.join(" + ")} — index\n\n` +
      `agents: read this first. generated 2026-12-20 from deploy-budget registry + directory listing (casu doctor debt batch); edit freely, facts over prose.\n` +
      (heading ? `\nreadme heading: ${heading}\n` : "") +
      `\nregistry projects served from this directory:\n\n${facts}\n\ntop level:\n\n${listing(dir)}\n\n` +
      `deploy/doctor: casu front gate (casu explain deploy, casu explain manifest); no vercel deploys, driver channels only.\n`;
    console.log(`${write ? "write" : "would write"} ${join(dir, "index.md")}`);
    if (write) writeFileSync(join(dir, "index.md"), text);
    made++;
  } else skipped++;

  if (!existsSync(join(dir, "casu-plugin.js")) && !existsSync(join(dir, "casu/plugin.js"))) {
    const [primary, pp] = projects[0];
    const locations = { index: "index.md", plugin: "casu-plugin.js" };
    if (existsSync(join(dir, "README.md"))) locations.readme = "README.md";
    if (existsSync(join(dir, "docs"))) locations.docs = "docs/";
    if (existsSync(join(dir, "tests"))) locations.tests = "tests/";
    else if (existsSync(join(dir, "test"))) locations.tests = "test/";
    const hosts = {};
    for (const [name, p] of projects) {
      hosts[name] = {};
      if (p.canonical_host) hosts[name].canonical = p.canonical_host;
      if (p.preview_host) hosts[name].preview = p.preview_host;
    }
    const plugin = {
      project: primary,
      ...(names.length > 1 ? { projects: names } : {}),
      type: inferType(primary, pp),
      tier: inferTier(primary, pp),
      traits: [],
      workpaths: ["doctor-core", "deploy-routes"],
      kb: ["deploy", "manifest", "vercel-exit"],
      doctorChecks: ["index", "docs", "tests", "plugin", "git-enrollment", "discord-git-logging"],
      locations,
      hosts,
      channels: pp.channels || [],
      preview_mode: pp.preview_mode || null,
      rollback: "casu deploy rollback <project> preview (previous known-good, new token); canonical: switch back / previous bundle (casu kb rollback)",
    };
    const text = `/** vendored casu plug-in for ${names.join(" + ")}: declares local facts only; casu declares policy/gates. generated 2026-12-20 from deploy-budget registry + repo listing (doctor debt batch); type is casu inference, correct it here if wrong. */\n` +
      `export default ${JSON.stringify(plugin, null, 2)};\n`;
    console.log(`${write ? "write" : "would write"} ${join(dir, "casu-plugin.js")}`);
    if (write) writeFileSync(join(dir, "casu-plugin.js"), text);
    made++;
  } else skipped++;
}
console.log(`${write ? "wrote" : "would write"} ${made} files, skipped ${skipped} existing`);
