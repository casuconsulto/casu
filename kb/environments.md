# environments

provenance twin: kb/provenance/environments.md.

three environments, naming `<property>.dev.casuconsulto.click`, `<property>.preview.casuconsulto.click`, `<property>.casuconsulto.click` prod. manifest host fields win when declared.

- dev: unlimited deploys, minor nag flags, tests/docs never block. driver channel dev explicit only, never bare default. `*.dev` dns wildcard landed porkbun; public proof, box-local labeled only on dns regression.
- preview: candidate, generous flag deadline (14d stage1; embed/og flags included), dev->preview promotion oz approves (recorded). flipped preview rendering main project is prod-facing for notice/authority.
- prod: strict, failing tests always block, missing/stale docs and missing/invalid embed/og metadata (public web, kb embed) immediate block, preview->prod promotion allowed no blockers. canonical flip only when fully functional (`casu canonical` flip_ready): live data, preview proof, auth, rollback, dns, service manifest, switch.
