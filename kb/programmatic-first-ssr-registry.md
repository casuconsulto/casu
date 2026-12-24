---
id: casu:kb/programmatic-first-ssr-registry
corpus: casu
kind: kb
title: 'programmatic-first ssr registry: static only with suspicion'
summary: static redeployment only when absolutely necessary and even then with suspicion; content is entries
  plus manifest rendered on demand; the registry is site-wide, hub one consumer not owner; exposed data
  reachable via endpoints for dumb clients.
visibility: public
status: current
provenance:
  origin: joint
  genesis: synthesis
  date: '2026-12-22'
topics:
- architecture
- registry
relations:
- verb: related
  to: casu:kb/no-js-dumb-client
- verb: related
  to: casu:kb/manifest
- verb: related
  to: casu:kb/taxonomy
aliases: []
created: '2026-12-22'
updated: '2026-12-22'
fields:
  provenance_twin: casu:provenance/kb/programmatic-first-ssr-registry
  claims:
  - id: c1
    text: 'static redeployment happens only when absolutely necessary, and even then with suspicion: name
      why the programmatic route fails and what would remove the exception.'
  - id: c2
    text: content is database entries plus manifest, rendered on demand; prebaking belongs at the edge
      cache, not in the source of truth.
  - id: c3
    text: the registry is site-wide so any property can pull from any other; the hub is one consumer,
      not the owner.
  - id: c4
    text: exposed data is also reachable via endpoints linked from page source, so dumb and no-js clients
      can read it.
  - id: c5
    text: 'staleness is the tax static pays: a prebaked surface is a snapshot claiming to be the present.'
---

# programmatic-first ssr registry

provenance twin: kb/provenance/programmatic-first-ssr-registry.md.

programmatic first. static redeployment is the exception, taken only when absolutely necessary and even then with suspicion: the exception names why the programmatic route fails and what would remove it.

content is entries plus manifest, rendered on demand. server rendering is the core mechanism; prebaking belongs at the edge cache where staleness is bounded and labeled, not in the source of truth where it silently ages.

the registry is site-wide. any property can pull from any other; the hub is one consumer among many, not the owner of the data it displays. exposed data also answers at endpoints linked from page source, so dumb and no-js clients read the same truth the pages render.
