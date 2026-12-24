---
id: casu:kb/deploy
corpus: casu
kind: kb
title: deploy
summary: deploy module sequences/gates around the existing deployment driver; casu routes, modules cannot
  bypass, no vercel; success is driver token observed live plus health ok.
visibility: public
status: current
provenance:
  origin: joint
  genesis: synthesis
  date: '2026-12-22'
topics:
- deploy
relations:
- verb: related
  to: casu:kb/manifest
- verb: related
  to: casu:kb/environments
- verb: related
  to: casu:kb/embed
aliases: []
created: '2026-12-19'
updated: '2026-12-22'
fields:
  provenance_twin: casu:provenance/kb/deploy
  claims:
  - id: c1
    text: the driver/budget system originates in hitting the platform limit at 103 production deploys
      in one day (dec 2026).
  - id: c2
    text: iterate preview-first; prod is deliberate batched releases, hotfixes excepted.
  - id: c3
    text: deployment runs on a formal budget with per-project allotment; borrowing against it requires
      oz's written justification.
  - id: c4
    text: every deployment is tracked with tacitus's reason for deploying kept distinct from oz's justification
      for overspend.
  - id: c5
    text: the budget system started in shadow mode — record/warn, not gate — until reconciliation proved
      routing. (historical)
---

# deploy

provenance twin: kb/provenance/deploy.md.

iterate preview-first; prod is deliberate batched releases, hotfixes excepted. budget/allotment enforcement is not restated in the routes below — origin design, live status unconfirmed; confirm with oz / deploy-budget driver before restating as a gate.

deploy module (`src/deploy.js`, verb `casu deploy`) sequences/gates around existing deployment driver (`deploy-budget/driver/deploy.py`), driver implements transport. casu routes, modules cannot bypass, no vercel. block means go fix, then retry, refusal includes fix workpath. audit append per deploy/rollback/prod-block.

routes:
- `casu deploy <project> dev` — unlimited, nag flags (tests/docs/index/doctor debt never block), driver `--channel dev`, host `<property>.dev.casuconsulto.click`. manifest needs dev channel fields (`dev_host/dev_mode/dev_service/dev_verify_*` mirror preview). dns `*.dev` wildcard landed porkbun; token/health proof public, box-local only if dns regresses, labeled never faked.
- `casu deploy <project> preview --approved "<oz words>"` — dev->preview promotion oz approves, approval recorded in audit + driver verified field. flags carry generous deadline (14d), not blocks. embed/og metadata flags (kb embed) same shape.
- `casu deploy <project> prod` — strict gate evaluation: failing/missing tests, missing/stale docs/index, embed-missing/embed-invalid (public web), backend-name leak block immediately with fix. gates clear alone does not flip: canonical flip = `casu canonical` criterion flip_ready (stage5) + porkbun dns + driver service channel + switch flip prod. auth gates private/actions.
- `casu deploy rollback <project> [dev|preview]` — autonomous, redeploy previous known-good through driver, previous token recorded, new token verified changed + health.

success = driver token observed live (public, or labeled box-local for dev pre-dns) + health ok. counts read from test batteries (bun + python), never conclusion alone. workpath: `casu workpath deploy-routes`.

perms contract: preview dist ingest rsyncs `--chmod=a+rX` (generic + service preview), sudo caddy-static sync sets too; plain service syncs stay tight. staged 660/770 modes 404 caddy file_server canonical roots under `/srv/preview/<label>/dist` (journal/essays/game/themes) while preview-host as tacitus masks it on previews — canonical 404 + preview 200 is that signature. trees deployed before the chmod landed stay broken until chmod -R a+rX or redeploy; regression test in deploy-budget pins the flag.
