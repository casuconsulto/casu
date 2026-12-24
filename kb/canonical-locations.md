---
id: casu:kb/canonical-locations
corpus: casu
kind: kb
title: canonical locations — one home per thing, pointers elsewhere
summary: each corpus has one canonical home and everything else points at it; markdown is canonical with
  convenience copies synced from it, essays the named exception; cleanup moves, never permanent-deletes;
  redundancy audits compare full content and report before fixing.
visibility: public
status: current
provenance:
  origin: synthesis
  genesis: synthesis
  date: '2026-12-21'
topics:
- canonical
- stores
- provenance
relations:
- verb: related
  to: casu:kb/stores
- verb: related
  to: casu:kb/rag
- verb: related
  to: casu:kb/process
aliases: []
created: '2026-12-21'
updated: '2026-12-21'
fields:
  provenance_twin: casu:provenance/kb/canonical-locations
  claims:
  - id: c1
    text: 'never duplicate, point instead: each corpus has one canonical home, and manifests tell humans
      and agents where canonical lives and how to populate local working copies.'
  - id: c2
    text: markdown is canonical, with convenience copies synced from it — never the reverse, or the copy
      becomes a second truth.
  - id: c3
    text: 'essays are the named exception: there the docs are canonical and markdown syncs from them;
      the exception is stated, not discovered.'
  - id: c4
    text: cleanup gathers by move into a review folder, never permanent-delete on an agent's say-so; deletion
      is a reviewed act, not a tidy-up side effect.
  - id: c5
    text: redundancy audits compare full content — hash or diff — never size or name alone, and report
      before fixing.
---

# canonical locations

provenance twin: kb/provenance/canonical-locations.md.

one home per thing, pointers everywhere else. duplication feels harmless — a copy here for convenience, a copy there for safety — and it is how a system ends up with three versions of the truth and no way to say which one governs. the placement rule is the one the substrate and inventory rules assume: files and git can only be truth, and a store inventory can only be honest, if each thing lives in exactly one canonical place.

## point, don't duplicate

never duplicate, point instead. each corpus has one canonical home — the lyrics live in one place, each project folder is the home of that project — and manifests tell humans and agents where canonical lives and how to populate local working copies from it. a working copy is derived and disposable; the pointer is what makes it safe to delete. anything that needs the content references the home rather than forking the content.

## markdown canonical, copies synced down

markdown is canonical, with convenience copies synced from it. the sync direction is the rule: copies are generated from the canonical form for readers who need another shape, and edits happen in the canonical form or not at all. syncing the reverse — editing the copy and pushing back — quietly promotes the copy to a second truth, and second truths diverge.

## the essays exception, named

essays are the named exception: there the docs are canonical and markdown syncs from them. an exception stated in the rule is a design; an exception discovered by accident is a bug that already happened. naming it here means an agent does not helpfully fix the essays pipeline into compliance and destroy the actual canonical copies.

## move, don't delete

cleanup gathers by move into a review folder, never permanent-delete on an agent's say-so. moving is reversible and reviewable; deleting is neither. the review folder is where a human decides what actually goes, with the gathered material visible in one place instead of scattered deletions nobody can audit.

## audits compare content, report first

redundancy audits compare full content — hash or diff — never size or name alone, because same size is not same content and same name is not same file. and the audit reports before fixing: findings first, changes after review. an audit that silently fixes is just an unreviewed edit with better branding.

the store inventory lives in casu:kb/stores and retrieval over both corpora in casu:kb/rag; this node is the placement rule both of them assume.
