# provenance: kb/rollback

twin of kb/rollback.md. node body states the canon clean; this file
carries origin and evidence. created 2026-12-24 (documentation
sweep) from the body's git history; the body carried no inline
provenance to move.

## file history

- 2026-12-19, 83d5542 (casu v1 doctor-core): body created — every
  workpath declares failure/rollback; autonomous dev/preview, prod
  autonomous on verification failure, oz informed immediately.
- 2026-12-19, dfc40a0 (casu stage1 deploy routes; commit message
  records oz approved 2026-12-19 17:29 cst): stage1 implemented
  note added — `casu deploy rollback <project> [dev|preview]`
  through the driver, token/health verification, audit link. the
  same edit stated prod rollback was verification-failure only and
  not stage1.
- 2026-12-20, f5cbefd (casu stage5 auth + canonical criterion;
  commit message records oz approved order 2026-12-19 17:29 cst):
  the not-stage1 sentence was replaced by the canonical rollback
  rule (previous bundle, or remove canonical caddy snippet + dns
  revert + switch back preview; preview unaffected).
