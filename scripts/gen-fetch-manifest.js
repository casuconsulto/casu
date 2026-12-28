#!/usr/bin/env bun
/**
 * generate manifests/fetch-operations.json from the operations
 * declaration in src/fetch-operations.js (oz 2026-12-28:
 * declaration in code is the source, manifest is generated).
 * run after editing the declaration: bun run gen:fetch-manifest
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { generateManifest } from "../src/fetch-operations.js";

const out = join(dirname(fileURLToPath(import.meta.url)),
  "..", "manifests", "fetch-operations.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(generateManifest(), null, 2) + "\n");
console.log(`wrote ${out}`);
