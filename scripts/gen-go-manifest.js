#!/usr/bin/env bun
/** regenerate go operations manifests from the declaration:
 * casu manifests/go-operations.json + the vendored copy the
 * casu-mcp go module pins its tools against. never hand-edit
 * either manifest. */
import { writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { generateManifest } from "../src/go-operations.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const text = JSON.stringify(generateManifest(), null, 2) + "\n";
for (const out of [
  join(root, "manifests/go-operations.json"),
  join(root, "../casu-mcp/casu_mcp/modules/go.manifest.json"),
]) {
  writeFileSync(out, text);
  console.log(`wrote ${out}`);
}
