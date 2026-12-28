#!/usr/bin/env bun
// standalone entry for affect producers/publishing, same code path as
// `casu affect produce|publish` minus the casu audit append — for cron
// and mechanism call sites that should not write audit/audit.jsonl.
// usage: bun scripts/affect-produce.js produce deploy-verified --ref <token> --project <slug>
//        bun scripts/affect-produce.js capture   (hourly background feed, then publish)
//        bun scripts/affect-produce.js publish [--dry-run]
import { produceCli } from "../src/affect-producers.js";

const out = await produceCli(process.argv.slice(2));
console.log(JSON.stringify(out, null, 2));
const publishOk = out.published !== false || out.dry_run ||
  out.publish?.published !== false || out.publish?.skipped;
process.exit(out.ok && publishOk ? 0 : 1);
