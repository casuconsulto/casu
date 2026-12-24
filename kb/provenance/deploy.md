---
id: casu:provenance/kb/deploy
corpus: casu
kind: provenance
title: 'provenance: deploy'
summary: 'provenance twin for casu:kb/deploy: node-level genesis plus origin, genesis, dated evidence,
  and verdict per claim.'
visibility: public
status: current
provenance:
  origin: joint
  genesis: synthesis
  date: '2026-12-22'
topics:
- deploy
relations:
- verb: about
  to: casu:kb/deploy
aliases: []
created: '2026-12-22'
updated: '2026-12-22'
fields:
  twin_of: casu:kb/deploy
---

## node genesis

pre-existing body (oz/tacitus 2026-12-19 spec, stage1 routes) predates claim shape and is unclaimed pending a retrofit pass; twin created 2026-12-22 for the tier-2 deployment-budget origin note (era-f #15, oz approved 2026-12-22), claims cover that append only. token-as-proof and manifests-only are already in deploy/manifest and get no new claim.

## c1 — claim 1

- origin: oz
- genesis: discovery
- evidence: era-f #15 summary (103 production deploys in a day hit the platform limit); memory 2026-12-11 L1538–1541 (budget formalization)
- verdict: current as origin record. the 103 figure is era-f's summary of the memory record, not independently re-verified here.

## c2 — claim 2

- origin: oz
- genesis: de-novo
- evidence: era-f #15; memory 2026-12-11 L1495 (preview-first), 2026-12-12 L156, L217, L981 (strategy settled, token contract)
- verdict: current; partially encoded already in deploy routes + kb environments, rationale and hotfix exception are the new part.

## c3 — claim 3

- origin: oz
- genesis: de-novo
- evidence: era-f #15; memory 2026-12-11 L1538–1541
- verdict: oz-stated design, dec 11. present-tense enforcement unverified in current kb (deploy.md does not mention budget or allotment); body insert frames it as origin design. confirm live status with oz / deploy-budget driver before restating as a gate.

## c4 — claim 4

- origin: oz
- genesis: de-novo
- evidence: era-f #15 summary (tacitus's reason distinct from oz's overspend justification)
- verdict: oz-stated design, dec 11–12; same unverified-enforcement caveat as c3.

## c5 — claim 5

- origin: oz
- genesis: de-novo
- evidence: era-f #15; memory 2026-12-11 L1692 (built, shadow mode)
- verdict: historical. superseded as a description of current gating by deploy.md's strict prod gates; kept as origin record only.

## moved from kb/deploy.md (2026-12-23 cleanup)

provenance: oz/tacitus 2026-12-19 spec; stage1 routes oz approved 2026-12-19 17:29 cst.

origin (dec 11–12, 2026): after 103 production deploys in a day hit the platform limit, oz formalized deployment — iterate preview-first, prod as deliberate batched releases (hotfixes excepted), a formal budget with per-project allotment where borrowing requires oz's written justification, and every deployment tracked with tacitus's reason kept distinct from oz's overspend justification. the budget system started in shadow mode (record/warn, not gate) until reconciliation proved routing. the token contract from the same formalization is the success rule below; manifests-only is kb manifest. budget/allotment enforcement is not restated in the routes below — treat this paragraph as origin design until its live status is confirmed.

- `landed porkbun 2026-12-19 (with infra canonical flip, docs/spec.md stage5 finish)` — *.dev wildcard

- `(dec 20-21 2026)` — perms contract

