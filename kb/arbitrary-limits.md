---
id: casu:kb/arbitrary-limits
corpus: casu
kind: kb
title: 'arbitrary limits: bounds come from resources, not vibes'
summary: limits are established by available memory, time, and resources, not round numbers; anything
  accepting percent accepts the full range; arbitrary ranges get reevaluated and audited; the real bound
  is enforced where it actually binds.
visibility: public
status: current
provenance:
  origin: joint
  genesis: synthesis
  date: '2026-12-22'
topics:
- design
- limits
relations:
- verb: related
  to: casu:kb/process
- verb: related
  to: casu:kb/visual-standards
aliases: []
created: '2026-12-22'
updated: '2026-12-22'
fields:
  provenance_twin: casu:provenance/kb/arbitrary-limits
  claims:
  - id: c1
    text: a limit is established by available memory, time, or resources, not by a round number that felt
      safe.
  - id: c2
    text: anything accepting a percent accepts the full zero-to-one range; partial ranges need a resource
      reason.
  - id: c3
    text: arbitrary ranges already in the system get reevaluated and audited rather than grandfathered.
  - id: c4
    text: the real bound is enforced where it binds — render time, occupancy, timeout — not proxied by
      a count cap.
  - id: c5
    text: a cap without a resource story is a vibe wearing a number, and vibes do not get to reject valid
      work.
---

# arbitrary limits

provenance twin: kb/provenance/arbitrary-limits.md.

a limit needs a resource story. memory, time, occupancy, cost — something that actually runs out. a round number chosen because it felt safe is not a bound; it is a guess that will reject valid work and permit invalid work with equal confidence.

percent inputs accept the full range. a partial range is a claim about resources and needs the same justification as any other cap. existing arbitrary ranges get audited, not grandfathered by age.

enforce the real bound where it binds. if render time is the constraint, timeout enforces it; a layer count is a proxy that punishes cheap layers and forgives expensive ones.
