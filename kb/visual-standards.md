---
id: casu:kb/visual-standards
corpus: casu
kind: kb
title: visual standards
summary: 'visual/aesthetic/stylistic standards for everything casu ships: panels, properties, spaces,
  docs surfaces; provenance per rule, oz rules vs tacitus framing tagged inline.'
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
- verb: related
  to: casu:kb/embed
- verb: related
  to: casu:kb/themes-are-reskins
aliases: []
created: '2026-12-20'
updated: '2026-12-22'
fields:
  provenance_twin: casu:provenance/kb/visual-standards
  claims:
  - id: c1
    text: anything accepting file uploads supports drag-and-drop, not only a file picker.
---

# visual standards

visual/aesthetic/stylistic standards for everything casu ships: panels, properties, spaces, docs surfaces. provenance per rule. `[oz]` = oz's rule, stated by him; `[tacitus]` = tacitus framing/implementation of an oz rule or standing practice, oz can overrule the framing without touching the rule under it.

## typography

- `[oz]` 2026-12-20 16:34 cst, from an iphone screenshot of the infra panel: typography must be sensible; headings never break mid-word ("liv/e", "problem/s" is a bug, full stop); badges and counts never split.
- `[tacitus]` implementation shape: headings/labels/buttons get `overflow-wrap:normal; word-break:normal; hyphens:none` and wrap at word boundaries only. badges/counts are `white-space:nowrap` + unshrinkable (`flex:0 0 auto`); when title + badge don't fit, the heading shrinks/wraps first or the badge stacks below it (`flex-wrap:wrap` on the heading row) — neither ever splits a word. `overflow-wrap:anywhere` is reserved for code and table-cell identifiers, the one place an unbroken string must not widen the page; it never goes on body/headings/summary, where inheritance + flex squeeze is exactly what produced the mid-word breaks.
- `[tacitus]` sensible scale: body 16px, section headings clamp ~17–22px, page title clamp ~22–28px, fluid with viewport, `text-wrap:balance` on headings. monospace is wide; size for the narrow screen first, not the desktop.

## numbers

- `[oz]` percentages, not decimals: ratios and per-core load render as whole percentages (28%, 194%), never 0.28 / 28.1%. raw data views keep captured values.

## layout / mobile

- `[oz]` 2026-12-21: admin surfaces are tab-based, cpanel-like — sections are tabs, cards inside tabs; mobile tab nav in a slide-in hamburger menu. navigation changes the url slug without a page load (pushState), direct slug opens that tab, back button works.
- `[oz]` 2026-12-21 00:38 cst: admin surfaces are a full app shell — 100vw × 100vh, tab bar anchored to the left at full height like a side-chat bar with the search bar at the top of it, remaining screen real estate for the selected tab's content. no centered ceiling (the 1760px fluid shell shipped earlier that night was wider but "not all the way there"). `[tacitus]` implementation shape: rail fixed-height flex column (search pinned top, tab list scrolls), content pane fills the rest and scrolls independently, body never scrolls; mobile the rail becomes the slide-in hamburger drawer (search inside it), content full viewport.
- `[oz]` 2026-12-22: mobile hamburger button bound at the top in the topbar, icon only, no "menu" wording; not fixed, does not follow scroll (revised same day after trying fixed-follow).
- `[oz]` 2026-12-22: mobile actions tabbed — horizontal scrolling tab bar at top, one action body at a time (desktop all cards). conditional fields only when relevant: interval field only interval cadence, embed only rag-reindex, host only delegate-ingest/audit-run. date/datetime pickers constrained to container width (ios intrinsic width overflows).

- `[oz]` 2026-12-19 23:18–23:28 cst: the page itself is mobile-width and never sideways-scrolls. individual elements scroll in place only if they can't have a mobile redesign that makes sense — redesign first (stacked labeled cards over wide tables), contained scroll is the fallback.
- `[oz]` same ruling: long panels split mega-sections apart; sections start collapsed with count badges; global search + per-section filtering are expected, not extras.
- `[oz]` 2026-12-18: expandable settings pattern — if a settings area has more than two or three items, it goes in an expandable area with a heading you click to expand.
- `[tacitus]` verify at phone width (~390px) rendered/headless before shipping, plus token/health proof after deploy; oz's device eyeball is the decisive check for feel and stays owed until he does it.

## controls

- `[oz]` 2026-12-19 23:18–23:28 cst: buttons must read as buttons — full-width stacked tap targets on mobile, not tiny tags. auth controls are state-aware: only applicable buttons show (logged in + passkey enrolled = log out only; logged out + none enrolled = no passkey offer), and the passcode field is hidden entirely when logged in, not disabled.

- `[oz]` 2026-12-04: anything accepting file uploads supports drag-and-drop, not just a picker — gigglebitch and everything else. a picker-only upload surface is unfinished.

## color / accessibility

- `[oz]` recorded 2026-12-18: oz is color blind (protanomaly). nothing is depicted by color alone — always a non-color representation (shape/icon/pattern/label) alongside. status is shape + text (●/▲/◆ + words), never a bare red/green. colorblind filters/palettes for different types matter in things we build.

## aesthetic

- `[tacitus]` standing practice from oz's taste: the glitch is the aesthetic — ascii-collage / pixel-to-ascii signature first: an ascii overlay computed on the colors beneath, faded by blend over the original. dot-screen/halftone, pixel sorting, scanlines, vhs tracking, neon green/pink/cyan, faces dissolving into noise are supporting techniques, not the lead framing. readability wins over noise: glitch decorates surfaces, it never eats the text, the labels, or the tap targets. if the effect makes a heading hard to read or a badge hard to parse, the effect loses. detail: wiki:topic/glitch-language.
- `[oz]` lowercase always, except proper nouns and names — ui copy, docs, messages on his behalf.

## embed / identity

- `[oz]` 2026-12-19 18:37 cst: embed/og identity is a deploy gate. web-facing projects declare it up front at scaffold/instantiation (title, description, og image/alt, twitter card, favicon/theme, canonical url, manifest when relevant) in the manifest/project declaration; templates generate rendered metadata from it; casu doctor/deploy validates declaration + rendered output + actual og asset/dimensions. dev nag, preview flag with deadline, prod immediate block for public web. detail: kb embed.

- `[oz]` 2026-12-07: every actual project linked on the site gets one custom home-screen touch icon shared by all its pages. detail: kb embed.

## fonts / loading

- `[oz]` hypothesis, 2026-12-08, untested: spaces that hang loading fonts.googleapis.com / fonts.gstatic.com won't open (possibly the Muse app, possibly the machine — observations conflate the two). fix regardless: strip external google fonts loading entirely — system font stacks, or self-hosted woff2. check for this first whenever a space won't open.

## applied

- infra panel typography fix 2026-12-20: removed `overflow-wrap:anywhere` from body/headings/summary/buttons/pill (kept for code + table cells), section title/badge flex row wraps with nowrap badge stacking below on narrow, type scale reduced (section headings 5.5vw→4.8vw clamp), mobile action buttons full-width stacked. kb admin-panel.

## units, tabs, chrome (oz 2026-12-22 23:22–23:26 cst)

- `[oz]` sidebar tabs desktop / hamburger slide-in mobile at top level; inside, each unit gets its own pane with a tab bar/switcher between units. scrolling is for reading, switching is for units. no scrolling through chunks that tell him nothing or restate the same thing many ways; reading scroll only for dense/useful content.
- `[oz]` tab bar at the top of its panel, first thing, reads as tabs not pills: attached/segmented strip, selected state shape+label (●/○ + underline/invert), never color alone. short labels, bar itself scrolls horizontally, page never sideways-scrolls. no explanatory chrome above it: plain title, no count pill, no filter, no narration lines, logged-in line only when logged out.
- `[oz]` show not tell, chrome sized to its job, affordance over explanation: sidebar nav = compact rows, not giant bordered buttons; search = placeholder + match-count badges, clear = small × in the input gutter; expand/collapse = one toggle. status/freshness/count lines live on the status/overview surface, never global header chrome (header = hamburger + plain title + canonical/preview marker).
- applied infra panel 2026-12-22: actions + host-audit unit tab bars (dns tenant in host-audit bar), compact sidebar, header status line moved to overview.
- `[oz]` 2026-12-23 00:58–01:00 cst: vertical cards are not the primary mobile aesthetic — "having a bunch of expanding cards is kinda Meh"; "we need to get it standardized that vertical cards should not be the primary design aesthetic for mobile. they're okay sometimes but I don't like scrolling a lot to find the data I'm looking for. scrolling is for text, not interface" — "vertical scrolling that is" (horizontal tab-bar scroll / contained table scroll remain fine). cards only where a card is actually the unit (summary stat tiles, one action body), never a vertical stack you scroll through to find data. mobile first: if finding the number takes scrolling past interface, it is wrong even if desktop looks fine.
- `[tacitus]` shape: every pane's primary structure is switcher (unit tab bar) / catalog→reader (libraries) / compact rows / table / headline numbers in the open. expanding cards (details/summary stacks) are not the default container; details survives only where expansion is the actual job: expandable settings (>2–3 items, oz's older rule), genuinely secondary material behind a primary surface (raw data viewer, queue/results history under actions, harness by-family aggregate), tree exploration — and even then prefer a unit tab for a long table that would bury the pane's headline numbers. global search reveal: searching shows every unit pane + matched catalog rows, so switched-away content still surfaces.
- `[oz]` 2026-12-23 01:00 cst, musing (discussion, not a build order): vertical stack is legitimate when order itself is the meaning (feed, timeline, checklist, today-in-sequence); parallel categories/buckets collapse into kanban columns scrolled horizontally (dashboard needs-you areas; dec 12 kanban branch: 84vw snap columns, sticky headers, column height capped). board viewport-bounded (not tallest column), sticky column headers/counts, column-internal scroll only — oz settled 2026-12-23 01:01 cst ("yeah matched"). no dashboard work in the 2026-12-23 infra pass.
- applied infra panel 2026-12-23 (oz screenshots): every tab plain unit title — doctor, git / discord, environments, projects, problems, server ec2, server cloudzy, migration, workpaths, rag, kb, audit log; no count pills, no per-section filters (global sidebar search is the one search affordance). server/problems/dns/migration/environments inner units are tab bars (structure/processes/stores/logs, ranked/advisory, records/extra, waves/guardrails, dev-preview-prod/gates/promotion); kb + workpaths are catalog→reader (compact rows, plain titles + summaries, one entry open, back to catalog, #kb/<topic> + #workpaths/<name> deep links, rendered markdown subset, no frontmatter in reader). counts/headline numbers in the open; dense reading scroll inside tables/reader. header canonical/preview marker and footer agree on prod. details remaining, named: actions queue/results/schedules/reports/audit (secondary history behind the action units), harness by-family (secondary aggregate), audit storage tree (expansion is exploration), raw data viewer. debt: workpath purpose strings + doctor deadline strings carry older narration in data (src/casu.js, other lane); kb summaries quote topic subject matter.
