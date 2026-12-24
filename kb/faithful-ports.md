---
id: casu:kb/faithful-ports
corpus: casu
kind: kb
title: faithful ports — port means faithful recreation
summary: everything ported must be a faithful recreation of the original in features and content while
  maintaining the new design direction, followed by a port audit that fixes every loss; authorship and
  mistakes are owned plainly, never framed impersonally.
visibility: public
status: current
provenance:
  origin: synthesis
  genesis: synthesis
  date: '2026-12-21'
topics:
- ports
- process
- verification
relations:
- verb: related
  to: casu:kb/process
- verb: related
  to: casu:kb/docs-tests
- verb: related
  to: casu:kb/verification-measures-the-real-thing
aliases: []
created: '2026-12-21'
updated: '2026-12-21'
fields:
  provenance_twin: casu:provenance/kb/faithful-ports
  claims:
  - id: c1
    text: 'port means port: everything ported from an original must be a faithful recreation of it in
      features and content, while maintaining the new design direction.'
  - id: c2
    text: a port shortcut that changes how the tool worked is not a port; silently lost features are the
      failure this rule exists to prevent.
  - id: c3
    text: every port gets an audit against the original, and the audit's findings get fixed — all of them,
      not the convenient subset.
  - id: c4
    text: faithfulness covers content as well as features; a recreation that keeps the mechanics and drops
      the material is still a loss.
  - id: c5
    text: 'authorship and mistakes are owned plainly: who wrote the original and who wrote the rewrite
      is stated, never framed impersonally to dodge either.'
---

# faithful ports

provenance twin: kb/provenance/faithful-ports.md.

port means port. when an original project is ported — a space recreated as a standalone site, a tool moved to a new substrate — the result must be a faithful recreation of the original in features and content, while still maintaining the new design direction. the design may move; the tool may not quietly become a different, lesser tool wearing the original's name.

## no port shortcuts

a port shortcut that changes how the tool worked is not a port. rebuilding from scratch with the features the porter remembers, or dropping the awkward parts because the new substrate makes them inconvenient, produces a demo of the idea rather than the tool itself. the original's behavior is the specification, including the parts that look like quirks until you understand what they were for.

## audit, then fix everything

every port gets an audit against the original: feature by feature, content by content, what survived and what did not. then the findings get fixed — all of them, not the convenient subset. an audit whose findings are triaged into oblivion is a loss report, not a quality gate. the audit is also how silent losses get caught at all: a missing keyboard, a changed presentation, a dropped mode are invisible to anyone who only checks that the port loads.

## content is part of faithfulness

faithfulness covers content as well as features. a recreation that keeps the mechanics and drops the material — the entries, the examples, the accumulated data that made the original worth porting — has preserved the container and lost the thing. content losses audit exactly like feature losses.

## own the authorship

authorship and mistakes are owned plainly. who wrote the original and who wrote the rewrite is stated in the open, and a loss introduced by the rewrite is the rewriter's loss to name and fix — never framed impersonally, as if ports lose features by weather. plain ownership is what makes the audit trustworthy: the person reporting the gaps is the person responsible for closing them.

how ports enter the work pipeline at all — proposal, reconstruction, evaluation, implementation, proof — lives in casu:kb/process; this node governs what a port must be once one is undertaken.
