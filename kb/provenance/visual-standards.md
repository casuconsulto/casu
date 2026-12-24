---
id: casu:provenance/kb/visual-standards
corpus: casu
kind: provenance
title: 'provenance: visual standards'
summary: 'provenance twin for casu:kb/visual-standards: node-level genesis plus origin, genesis, dated
  evidence, and verdict per claim.'
visibility: public
status: current
provenance:
  origin: joint
  genesis: synthesis
  date: '2026-12-22'
topics:
- visual
- ui
relations:
- verb: about
  to: casu:kb/visual-standards
aliases: []
created: '2026-12-22'
updated: '2026-12-22'
fields:
  twin_of: casu:kb/visual-standards
---

## node genesis

pre-existing body (2026-12-20/21 rules, [oz]/[tacitus] tagged inline) predates claim shape and is unclaimed pending a retrofit pass; twin created 2026-12-22 for the tier-2 surface-standards merge (era-e #9, oz approved 2026-12-22), claims cover that append only.

## c1 — claim 1

- origin: oz
- genesis: de-novo
- evidence: era-e #9; memory 2026-12-04 L895, L1017, L1138 (gigglebitch and anything else accepting uploads)
- verdict: current.

## moved from kb/visual-standards.md (2026-12-23 cleanup)

- `provenance per rule. [oz] = oz's rule, stated by him;` — visual standards intro

- `[oz] 2026-12-20 16:34 cst, from an iphone screenshot of the infra panel:` — typography

- `[oz] 2026-12-21:` — admin surfaces tab-based

- `[oz] 2026-12-21 00:38 cst:` — admin surfaces full app shell

no centered ceiling (the 1760px fluid shell shipped earlier that night was wider but "not all the way there").

- `[oz] 2026-12-22: mobile hamburger button ... (revised same day after trying fixed-follow).`

- `[oz] 2026-12-22:` — mobile actions tabbed

- `[oz] 2026-12-19 23:18–23:28 cst:` — page mobile-width, never sideways-scrolls

- `[oz] 2026-12-18:` — expandable settings pattern

- `[oz] 2026-12-19 23:18–23:28 cst:` — buttons must read as buttons

- `[oz] 2026-12-04:` — drag-and-drop uploads

- `[oz] recorded 2026-12-18:` — oz is color blind (protanomaly)

- `[oz] 2026-12-19 18:37 cst:` — embed/og identity deploy gate

- `[oz] 2026-12-07:` — custom home-screen touch icon per project

- `[oz] hypothesis, 2026-12-08, untested:` — google fonts spaces hang

- infra panel typography fix 2026-12-20: removed `overflow-wrap:anywhere` from body/headings/summary/buttons/pill (kept for code + table cells), section title/badge flex row wraps with nowrap badge stacking below on narrow, type scale reduced (section headings 5.5vw→4.8vw clamp), mobile action buttons full-width stacked. kb admin-panel.

- `## units, tabs, chrome (oz 2026-12-22 23:22–23:26 cst)`

- applied infra panel 2026-12-22: actions + host-audit unit tab bars (dns tenant in host-audit bar), compact sidebar, header status line moved to overview.

- `[oz]` 2026-12-23 00:58–01:00 cst: vertical cards are not the primary mobile aesthetic — "having a bunch of expanding cards is kinda Meh"; "we need to get it standardized that vertical cards should not be the primary design aesthetic for mobile. they're okay sometimes but I don't like scrolling a lot to find the data I'm looking for. scrolling is for text, not interface" — "vertical scrolling that is" (horizontal tab-bar scroll / contained table scroll remain fine). cards only where a card is actually the unit (summary stat tiles, one action body), never a vertical stack you scroll through to find data. mobile first: if finding the number takes scrolling past interface, it is wrong even if desktop looks fine.

- `(>2–3 items, oz's older rule)` — expandable settings

- `[oz]` 2026-12-23 01:00 cst, musing (discussion, not a build order): vertical stack is legitimate when order itself is the meaning (feed, timeline, checklist, today-in-sequence); parallel categories/buckets collapse into kanban columns scrolled horizontally (dashboard needs-you areas; dec 12 kanban branch: 84vw snap columns, sticky headers, column height capped). board viewport-bounded (not tallest column), sticky column headers/counts, column-internal scroll only — oz settled 2026-12-23 01:01 cst ("yeah matched"). no dashboard work in the 2026-12-23 infra pass.

- applied infra panel 2026-12-23 (oz screenshots): every tab plain unit title — doctor, git / discord, environments, projects, problems, server ec2, server cloudzy, migration, workpaths, rag, kb, audit log; no count pills, no per-section filters (global sidebar search is the one search affordance). server/problems/dns/migration/environments inner units are tab bars (structure/processes/stores/logs, ranked/advisory, records/extra, waves/guardrails, dev-preview-prod/gates/promotion); kb + workpaths are catalog→reader (compact rows, plain titles + summaries, one entry open, back to catalog, #kb/<topic> + #workpaths/<name> deep links, rendered markdown subset, no frontmatter in reader). counts/headline numbers in the open; dense reading scroll inside tables/reader. header canonical/preview marker and footer agree on prod. details remaining, named: actions queue/results/schedules/reports/audit (secondary history behind the action units), harness by-family (secondary aggregate), audit storage tree (expansion is exploration), raw data viewer. debt: workpath purpose strings + doctor deadline strings carry older narration in data (src/casu.js, other lane); kb summaries quote topic subject matter.

