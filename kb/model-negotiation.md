---
id: casu:kb/model-negotiation
corpus: casu
kind: kb
title: 'model negotiation: never hardcode model names'
summary: projects never hardcode model names; negotiate the provider's live list, pick by cost with a
  capability floor, validate at set time against the live registry, and name the model that actually answered.
visibility: public
status: current
provenance:
  origin: joint
  genesis: synthesis
  date: '2026-12-22'
topics:
- models
- providers
relations:
- verb: related
  to: casu:kb/decision-model
- verb: related
  to: casu:kb/delegates
aliases: []
created: '2026-12-22'
updated: '2026-12-22'
fields:
  provenance_twin: casu:provenance/kb/model-negotiation
  claims:
  - id: c1
    text: projects never hardcode model names; a hardcoded name is a future dead fallback.
  - id: c2
    text: selection negotiates the provider's current model list live rather than trusting a remembered
      lineup.
  - id: c3
    text: pick is lowest advertised cost subject to a capability floor, so cheapest never means incapable.
  - id: c4
    text: the chosen model validates at set time against the live registry, and the model that actually
      answered gets named.
  - id: c5
    text: model lineups churn constantly, so negotiation converts a recurring breakage class into a primitive.
---

# model negotiation

provenance twin: kb/provenance/model-negotiation.md.

never hardcode a model name. lineups churn, tiers vanish, and a hardcoded fallback becomes a pointer at a model that no longer exists — discovered at the worst moment, by failure.

negotiate instead: read the provider's current list live, pick lowest advertised cost subject to a capability floor, and validate the pick at set time against the live registry. cheapest is a preference, capability is a constraint, and the floor is what keeps the preference honest.

name the model that actually answered. provenance of output includes which model produced it, and a silent substitution is a provenance break.
