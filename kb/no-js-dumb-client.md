---
id: casu:kb/no-js-dumb-client
corpus: casu
kind: kb
title: "no-js dumb-client rule — real paths, static first, js as enhancement"
summary: "content readable without javascript, at real path-based urls a dumb client can browse; js enhances, never gates; no per-entry replication; interactive exceptions named honestly."
visibility: public
status: current
provenance:
  origin: oz
  genesis: synthesis
  date: '2026-12-20'
topics: [access, static-first, publishing]
relations:
  - verb: related
    to: casu:kb/visual-standards
  - verb: related
    to: casu:kb/embed
aliases: []
created: '2026-12-20'
updated: '2026-12-20'
fields:
  provenance_twin: casu:provenance/kb/no-js-dumb-client
  claims:
    - id: c1
      text: "urls are real paths with real filenames, and links stay browsable by dumb clients (w3m and kin), not only by a full browser running the app."
    - id: c2
      text: "content is readable without javascript: static or pre-rendered first, so a no-js reader sees the content itself, not an empty shell waiting on a script."
    - id: c3
      text: "javascript is progressive enhancement only — search, filter, polish — and never gates content; search failing without js is acceptable, content being unreachable without js is not."
    - id: c4
      text: "no per-entry replication: an entry page contains just itself and indexes hold metadata only, never a copy of the whole collection baked into every page."
    - id: c5
      text: "genuinely interactive tools are honest exceptions, judged and named as such rather than faked static; known js-only remnants are named, not hidden."
---

# no-js dumb-client rule

provenance twin: kb/provenance/no-js-dumb-client.md.

access is a design value, not a feature bolted on after. a surface that
only works inside one full browser, with scripts running and state
hydrated, has quietly decided who its readers are. the dumb client —
w3m, a text browser, a fetcher, a reader with scripts off — is the
floor every content surface is built to clear, because clearing it
forces the content to actually be there, at an address that means
something, instead of existing only as a side effect of an app boot.

## real paths

urls are real paths with real filenames, and links stay browsable by
dumb clients, not only by a full browser running the app. a link is a
promise that something lives at that address; hash-routed views and
script-only navigation break the promise for every client that is not
the app itself. real paths also make surfaces citable, archivable,
and checkable by the plainest tools available.

## static first, js as enhancement

content is readable without javascript: static or pre-rendered first,
so a no-js reader sees the content itself, not an empty shell waiting
on a script. javascript is progressive enhancement only — search,
filter, polish — and never gates content. the asymmetry is the rule:
search failing without js is acceptable, because search is a
convenience layered over the collection; content being unreachable
without js is not, because then the script is the gatekeeper and the
collection is hostage to it. pre-rendering is how the rule is usually
kept; the requirement is the readable result, not a particular build
shape.

## no replication

no per-entry replication: an entry page contains just itself and
indexes hold metadata only, never a copy of the whole collection
baked into every page. replication feels like the easy route to
instant search and navigation, and it quietly makes every page carry
the corpus — heavier loads, staler copies, and a collection that
cannot grow without every page growing with it. search that needs an
index can have a real index behind it; the pages themselves stay
singular.

## honest exceptions

genuinely interactive tools are honest exceptions, judged and named
as such rather than faked static. some things are interaction all the
way down, and pretending otherwise produces a worse tool and a lying
surface. the exception is a judgment made per tool, stated plainly,
not a blanket exemption for anything with a script tag; and known
js-only remnants on otherwise compliant surfaces are named as
remnants, not hidden, so the debt stays visible until it is paid or
formally accepted.

visual presentation of these surfaces — typography, layout, glitch,
embed identity — lives in casu:kb/visual-standards and
casu:kb/embed; this node governs reachability of the content itself.
