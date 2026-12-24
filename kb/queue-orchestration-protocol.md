---
id: casu:kb/queue-orchestration-protocol
corpus: casu
kind: kb
title: 'queue orchestration protocol: constraint-shaped, provenance-gated'
summary: 'sms/no-data constraint as design: agents communicate through a shared queue, only tagged commands
  create items, every state change audited, stalled is its own status, deterministic work to scripts,
  unattended work logs and skips at approval points.'
visibility: public
status: current
provenance:
  origin: joint
  genesis: synthesis
  date: '2026-12-22'
topics:
- orchestration
- delegates
relations:
- verb: related
  to: casu:kb/delegates
- verb: related
  to: casu:kb/decision-model
- verb: related
  to: casu:kb/bidipoqo-native-chaining
aliases: []
created: '2026-12-22'
updated: '2026-12-22'
fields:
  provenance_twin: casu:provenance/kb/queue-orchestration-protocol
  claims:
  - id: c1
    text: 'the design is distinguished by its constraint, not novelty: no mobile data, only messaging,
      so relay and a shared queue do work that data would make trivial.'
  - id: c2
    text: only explicitly tagged commands create or update items; untagged free text is discourse, never
      an item.
  - id: c3
    text: every state change gets a timestamped audit entry, nothing archives without a final outcome,
      and stalled is its own status with a plain-english reason.
  - id: c4
    text: deterministic work goes to scripts; llms do only the reasoning.
  - id: c5
    text: 'unattended work never hits an approval point and waits: it logs, marks blocked-on-approval,
      and moves on.'
  - id: c6
    text: 'the queue protocol is the ancestor contract later delegation inherits: provenance-gated items
      and audit-first state changes.'
---

# queue orchestration protocol

provenance twin: kb/provenance/queue-orchestration-protocol.md.

the constraint is the design. with no mobile data and only messaging available, relay, handshake, and a shared queue do the work that a data connection would make trivial. agents communicate through the queue, not directly.

only explicitly tagged commands create or update items. untagged free text is discourse, never an item — the queue must not hallucinate work out of conversation. every state change gets a timestamped audit entry, nothing archives without a final outcome, and stalled is its own status carrying a plain-english reason.

deterministic work goes to scripts; llms do only the reasoning. unattended work never blocks on approval: it logs, marks itself blocked-on-approval, and moves on to the next item.
