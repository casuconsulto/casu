---
id: casu:kb/git-enrollment
corpus: casu
kind: kb
title: git enrollment
summary: 'casu handles enrollment into git through gh cli, no manual web steps: init, org repo create,
  push, discord git logging, branch/environment policy, index/docs/tests scaffold; doctor flags enrollment
  drift.'
visibility: public
status: current
provenance:
  origin: joint
  genesis: synthesis
  date: '2026-12-22'
topics:
- git
- repos
relations:
- verb: related
  to: casu:kb/docs-tests
- verb: related
  to: casu:kb/process
aliases: []
created: '2026-12-19'
updated: '2026-12-22'
fields:
  provenance_twin: casu:provenance/kb/git-enrollment
  claims:
  - id: c1
    text: agents commit frequently at sensible points as they go; one commit per build is the banned pattern.
  - id: c2
    text: never brief an agent "don't commit, parent commits" — committing is part of the work, not a
      parent-only step.
  - id: c3
    text: every synced repo gets a readme and a license, WTFPL for all, superseding MIT.
  - id: c4
    text: 'fresh-clone failure set to check at enrollment: readme-referenced bin scripts absent from the
      repo, committed absolute symlinks dangling on clone, placeholder clone urls with wrong repo names,
      install scripts whose copy glob skips dotfiles so env setup silently never happens.'
  - id: c5
    text: enrollment/doctor treats that set as checkable flags, not a one-off audit — a repo that fails
      fresh-clone is not enrolled clean.
---

# git enrollment

provenance: oz addendum 2026-12-19 03:44 cst.

casu handles enrollment into git through gh cli, no manual web steps. new/onboarding: git init, initial commit, gh repo create casuconsulto/<name> --public --source=. --remote=origin (org since 2026-12-19 transfer; ozmos343 only for the profile repo), push, discord git logging setup/evaluation/registration (public non-registry #git-misc + #git-projects via casu-gitlog, registry #git-log, private never hooked/named absent oz override), branch/environment policy, index/docs/tests scaffold committed. doctor flags not-in-git, git-no-remote, git-unpushed, git-remote-mismatch, gh auth/repo mismatch, discord git logging unverified.

discord git logging: git enrollment includes evaluate #git-log registry vs #git-misc public vs #git-projects, register webhook/feed via casu-gitlog, verify commit appears or report owed. doctor flags public project missing/unverified discord git logging. discord administration tied to casu is possible future plug-in, open, not v1 scope.

commit cadence (oz, 2026-12-05): agents commit frequently at sensible points as they go. one commit per build is the banned pattern, and no agent gets briefed "don't commit, parent commits" — committing is part of the work. every synced repo gets a readme and a license: WTFPL for all, superseding MIT (oz, 2026-12-05). enrollment scaffold therefore includes readme + license alongside index/docs/tests. recorded tension: kb process step 5 says commits batched + pushed; the reconciliation reading is in the provenance twin, awaiting oz confirmation.

fresh-clone check (joint audit, 2026-11-08/09): enrollment verifies the repo as cloned, not as it sits on the author's disk — readme-referenced bin scripts actually present, no committed absolute symlinks dangling on clone, clone urls real (not placeholders with wrong repo names), and install scripts that copy dotfiles too (a glob that skips them means env setup silently never happens). `[tacitus]` (inferred, awaiting point-of-use ratification) these are checkable doctor-style flags, not a one-off cleanup. verification method: kb docs-tests.
