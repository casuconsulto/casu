# src

- casu.js: cli, registry load, type/tier + signature inference (type-signature-mismatch doctor flag), git/gh state, doctor flags/debt, kb explain, workpaths, where, index check, audit append.
- deploy.js: stage1 deploy module, environment gates, driver routing dev/preview, prod block-proof, rollback redeploy, token/health verify public or labeled box-local, audit.
- panel.js: admin panel v1 read/audit http server, casu core data, `/`, `/api/panel.json`, `/healthz`, GET/HEAD only.
- problems.js: stage3 problems/advisory/decide, hybrid doctor debt + live log/process adapter (server casu endpoints inventory only), ranking live>prod/external>preview>dev capped in-band, advisory assignment records, portable decision rules/scores/hard gates/provenance, no muse/antigravity/q dependency.
- migration.js: stage4 cloudzy counterpart/host inventory, registry hosting classification, ec2 guardrails (2core/909MiB), migration waves/triggers/decision rules, plan only no execution.
- scaffold.js: stage2 examples/templates every type, verify (manifest/plug-in/index/signature inference/tests/gates), casu new copy+rename scaffold from base structure.

tips: read-only except audit append on doctor/deploy/problems/advisory/decide (assignment/decision records only, no execution); deploy routes through driver, canonical flip withheld stage1. registry path CASU_REGISTRY override for tests.
