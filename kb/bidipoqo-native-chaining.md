---
id: casu:kb/bidipoqo-native-chaining
corpus: casu
kind: kb
title: 'bidipoqo native chaining: consumers stay dumb'
summary: a worker that cannot act returns done:false with needs and required proof; the main agent satisfies
  the need and returns proof; chain state is pollable on the original job; origin is a signed label validated
  reject-never-sanitize; no worker impersonates oz.
visibility: public
status: current
provenance:
  origin: joint
  genesis: synthesis
  date: '2026-12-22'
topics:
- bidipoqo
- delegates
relations:
- verb: related
  to: casu:kb/delegates
- verb: related
  to: casu:kb/queue-orchestration-protocol
aliases: []
created: '2026-12-22'
updated: '2026-12-22'
fields:
  provenance_twin: casu:provenance/kb/bidipoqo-native-chaining
  claims:
  - id: c1
    text: 'chaining is native to the wake system, not rebuilt per consumer: a worker that cannot perform
      an action returns not-done plus its needs and the required proof.'
  - id: c2
    text: the main agent satisfies the need and returns proof; a continuation verifies the proof and completes
      the original job.
  - id: c3
    text: chain state is pollable on the original job id — working, waiting-on-needs, done, failed — with
      stalls named.
  - id: c4
    text: 'origin is a signed self-reported label, validated reject-never-sanitize: a bad label fails,
      it is not cleaned into a good one.'
  - id: c5
    text: 'consumers stay dumb: submit, poll one handle, post the final; no per-consumer orchestrator,
      and no worker impersonates oz.'
  - id: c6
    text: the dumb-consumer rule is the part future builders would otherwise reinvent wrong, one orchestrator
      at a time.
---

# bidipoqo native chaining

provenance twin: kb/provenance/bidipoqo-native-chaining.md.

when a worker cannot perform an action, it does not fail and it does not improvise. it returns not-done, its needs, and the proof required. the wake system brings the main agent, which satisfies the need and returns proof; a continuation verifies and completes the original job.

chain state lives on the original job id and is pollable: working, waiting-on-needs, done, failed, stalls named rather than silent. origin is a signed self-reported label, validated reject-never-sanitize — a bad label fails outright instead of being cleaned into acceptability.

consumers stay dumb. submit, poll one handle, post the final. no per-consumer orchestrator, and no worker impersonates oz to get its need met.
