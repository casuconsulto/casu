# problems / advisory

provenance: oz/tacitus 2026-12-19 spec §11; hybrid + ranking oz decided 2026-12-19 17:16-17:22 cst; stage3 oz approved order 17:29 cst.

problems service (`src/problems.js`, verb `casu problems`) is hybrid: doctor debt ledger first (registry/disk/git/gh facts, data exists), log/process live adapter next over existing server casu endpoints `api.casuconsulto.click/casu/{status,structure,processes,stores,logs}.json` — read-only inventory only, log content/process args/secret values never read. live adapter runs per host source-labeled (ec2 + cloudzy counterpart, stage4). live kinds: server-unreachable, server-status-not-ok, live-stale, disk-low, structure-missing, process-inventory-empty, process-missing (expected list), log-growth (size/mtime only), host-overloaded (load/core), memory-low, unit-failed. `--no-live` labels live unchecked, never claimed. health green is not worker-alive proof.

ranking hard order: live failure > prod/external debt > preview deadline > dev nag. band bases 400/300/200/100, in-band score (kind+tier+deadline+history) capped below 100, so debt never outranks live failure by accumulation. environment per project: canonical host = prod, preview host = preview, else dev; external/shared tier debt ranks prod-band outside dev.

advisory (`casu advisory`): fix assignments are records only — assignment id, rank, workpath, route, authority, milestones, proof, hard gates, status assigned-record-only, audit record appended. executing an assignment is its own workpath under its own gates. authority: dev fixes autonomous, inform milestones; preview fixes notice oz at start, no confirmation generally unless flipped preview (prod-facing, confirmation); dev->preview promotion oz approves; preview->prod only clean, no blockers; prod live failure autonomous rollback if declared, oz informed immediately, else escalate. no canonical/dns/secrets/destructive action from advisory, ever — boundary escalates to oz.

workpaths: `casu workpath problems-advisory`, `casu workpath decision-model`. decision rules: `casu explain decision-model`.
