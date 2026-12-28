#!/usr/bin/env bun
/** regenerate paste operations manifests from the declaration:
 * casu manifests/paste-operations.json + the vendored copy the
 * casu-mcp paste module pins its tools against. never hand-edit
 * either manifest. */
import { writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { generateManifest } from "../src/paste-operations.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const text = JSON.stringify(generateManifest(), null, 2) + "\n";
for (const out of [
  join(root, "manifests/paste-operations.json"),
  join(root, "../casu-mcp/casu_mcp/modules/paste.manifest.json"),
]) {
  writeFileSync(out, text);
  console.log(`wrote ${out}`);
}
