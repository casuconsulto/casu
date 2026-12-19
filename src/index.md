# src

- casu.js: cli, registry load, type/tier + signature inference (type-signature-mismatch doctor flag), git/gh state, doctor flags/debt, kb explain, workpaths, where, index check, audit append.
- deploy.js: stage1 deploy module, environment gates, driver routing dev/preview, prod block-proof, rollback redeploy, token/health verify public or labeled box-local, audit.
- panel.js: admin panel v1 read/audit http server, casu core data, `/`, `/api/panel.json`, `/healthz`, GET/HEAD only.
- scaffold.js: stage2 examples/templates every type, verify (manifest/plug-in/index/signature inference/tests/gates), casu new copy+rename scaffold from base structure.

tips: read-only except audit append on doctor/deploy; deploy routes through driver, canonical flip withheld stage1. registry path CASU_REGISTRY override for tests.
