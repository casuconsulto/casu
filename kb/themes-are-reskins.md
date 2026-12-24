---
id: casu:kb/themes-are-reskins
corpus: casu
kind: kb
title: 'themes are reskins: palette is a sub-theme, font follows theme'
summary: a theme changes the whole visual language, a palette is a color subset inside a theme, font follows
  theme with manual override; definitions central, one schema, generated css vendored, selectors one unified
  component, unknown values fall back without overwriting shared preference.
visibility: public
status: current
provenance:
  origin: joint
  genesis: synthesis
  date: '2026-12-22'
topics:
- themes
- visual
relations:
- verb: related
  to: casu:kb/visual-standards
- verb: related
  to: casu:kb/no-js-dumb-client
aliases: []
created: '2026-12-22'
updated: '2026-12-22'
fields:
  provenance_twin: casu:provenance/kb/themes-are-reskins
  claims:
  - id: c1
    text: 'a theme is a reskin: it changes the whole visual language — structure tokens, radius, borders,
      shadow, overlay, typography, density, chrome — not only color.'
  - id: c2
    text: 'a palette is a sub-theme: a color subset inside a theme, never a theme by itself.'
  - id: c3
    text: font follows theme, with a manual override that sticks until the next theme change.
  - id: c4
    text: definitions live centrally under one schema with strict validation; generated css is vendored
      at build time, never hotlinked.
  - id: c5
    text: selectors are one unified component with origin-segregated themes and cross-site preference
      memory written only on explicit apply; unknown values fall back locally without overwriting the
      shared preference.
  - id: c6
    text: 'palette-swap thinking is the named failure this model replaces: recoloring is not reskinning.'
---

# themes are reskins

provenance twin: kb/provenance/themes-are-reskins.md.

a theme changes the whole visual language: structure tokens, radius, borders, shadow, overlay, typography, density, chrome. a palette is a color subset inside a theme — a sub-theme, never a theme by itself. recoloring is not reskinning.

font follows theme. a manual override sticks until the next theme change, then the theme's font resumes; the override is a preference, not a fork.

definitions live centrally under one schema with strict validation, generated css vendored at build time and never hotlinked. selectors are one unified component, themes segregated by origin, cross-site preference written only on explicit apply. unknown values fall back locally and never overwrite the shared preference.
