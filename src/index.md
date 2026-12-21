# src

- casu.js: cli, registry load, type/tier + signature inference (type-signature-mismatch doctor flag), git/gh state, doctor flags/debt, kb explain, workpaths, where, index check, audit append.
- deploy.js: stage1 deploy module, environment gates (incl. embed/og prod block), driver routing dev/preview, prod block-proof, rollback redeploy, token/health verify public or labeled box-local, audit.
- embed.js: og/twitter/favicon/theme/manifest gate (oz 2026-12-19 18:37 cst), applicability by type/tier/declaration, metadata parse, local asset + dimension proof, doctor flags embed-missing/embed-invalid. kb embed.
- panel.js: admin panel render + local read/audit http server, casu core data, auth section controls (hosted gate in scripts/preview-server.py).
- canonical.js: stage5 flip criterion pure evaluation + live gather (preview health/token, auth gate, dns-over-https, doctor flags, rollback audit, switch state); blockers stop flip, warnings named owed.
- problems.js: stage3 problems/advisory/decide, hybrid doctor debt + live log/process adapter (server casu endpoints inventory only), ranking live>prod/external>preview>dev capped in-band, advisory assignment records, portable decision rules/scores/hard gates/provenance, no muse/antigravity/q dependency.
- migration.js: stage4 cloudzy counterpart/host inventory, registry hosting classification, ec2 guardrails (2core/909MiB), migration waves/triggers/decision rules, plan only no execution.
- ssh.js: casu ssh module (oz 2026-12-20), host registry github/cloudzy/ec2, explicit-key ssh/scp argv with durable /home/hatch known_hosts pin, idempotent /root/.ssh/config + known_hosts seeding ensure, doctor identity verify, git-env GIT_SSH_COMMAND. kb ssh.
- rag.js: rag v1 two corpora one engine (casu mechanical kb/docs/index/workpaths/registry + living wiki nodes/raw), core schema normalize, chunking, BM25+graph always, gemini embeddings additive (scripts/embed-gemini.py), disposable incremental index ~/.cache/casu/rag-index.json, scope privacy, search/related/node/bootstrap/propose/doctor. kb rag.
- export.js: export/import map+rebuild-strategy backup (oz 2026-12-20): manifest stores/sources/schema/provenance/rebuild steps/per-file sha256, no content; private classification local ~/.cache/casu/exports, public scope leak-checked; import dry-run verify, --apply clone/checkout/reindex/doctor, diverged private refused without --force-diverged. kb export-import.
- audit.js: host audit client (collectors ec2+cloudzy, partial preferred, full advised against), casu audit verb.
- audit-viewers.js: host-audit viewer layer (oz 2026-12-20), data/viewer split, unified registry gauge/trend/facts/bars/tree/treemap/series/raw, per-collector selectable viewers, human units, same code server-rendered + inlined client-side. kb host-audit.
- live.js: live registry/doctor publish (vm-computed, scp via ssh module explicit identity/known-hosts to server casu, stale 2h), casu publish-doctor.
- snapshots.js: periodic git-side snapshots (g3 dns derived+DoH-observed, g5 caddy live fetch scrubbed fail-loud, g6 switch positions via switch.py), casu snapshot, snapshots/ write-if-changed. kb snapshots.
- stores.js: per-property store inventory (g2), registry manifest hints (remote_dir/env names/type/traits/notes) + live server-casu stores.json names/sizes + documented backup only (deploy-budget backed-up, preview dists rebuildable, casu-gitlog not-backed-up), honest unknowns, casu stores [--write snapshots/stores.json]. kb stores.
- automation.js: automation inventory snapshot load/schema/drift vs tabula-rasa mentions + doctor tabula-stale (registry count/env classes/host classes vs doc), casu automation. kb automation.
- dns.js: provider-agnostic dns core (oz 2026-12-20) record model, ensure/conflict semantics, doctor vs registry+DoH, cli, provider registry. kb dns.
- dns-porkbun.js: porkbun adapter, api v3 shapes/headers/ttl floor confined here, env-name credentials server-side. kb dns.
- readme-freshness.js: readme freshness doctor check (oz 2026-12-21): 30d interval, git-commit-date authoritative (mtime labeled fallback), recorded override date+reason in snapshots/readme-overrides.json suppresses one interval then reflags, whole percentages, casu readme sweep/override cli. kb readme-freshness.
- scaffold.js: stage2 examples/templates every type, verify (manifest/plug-in/index/signature inference/tests/gates), casu new copy+rename scaffold from base structure.

tips: read-only except audit append on doctor/deploy/problems/advisory/decide/canonical (records only, no execution); deploy routes through driver; canonical flip only casu canonical flip_ready + dns + service channel + switch prod. registry path CASU_REGISTRY override for tests.
