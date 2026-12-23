# mockup wording

production ui does not narrate how it is built (oz 2026-12-22, quoting
the infra header "login required · sensitive sections absent logged
out · snapshot generated <iso> · live server fetched at request time ·
registry /home/hatch/workspace/deploy-budget/registry.json").

scope: prod only — fine in dev environments (oz 2026-12-22). rule: chrome and copy say the plain thing — canonical/preview,
generated local time (america/chicago), live/stale, unavailable,
login required. no mockup honesty (not wired, placeholder,
documentation pass pending, proof of concept, named-not-faked), no
implementation leaks (filesystem/registry paths, snapshot/generated
iso stamps, fetched-at-request-time, vm/filesystem narration), no
auth narration where the gate already says it (sensitive absent,
secrets never rendered, audit-logged, signed vm queue in chrome).
dead or unwired features get wired or removed, not named. content
where the word is the subject (lyrics, posts, rng retro joke, alias
placeholder syntax, audio samples), code that never renders, and the
gated preview pill / canonical-switch badge do not count.

tally: `~/workspace/mockup-wording-tally/report.md` (criteria, counts
per product, severity, fix status; sweep.py reruns it). first sweep
2026-12-22: 69 registry entries / 58 source dirs, 16 confirmed
product rows, infra fixed + deployed preview and canonical same day,
docs/wiki documentation-pass-pending the biggest open row.

sibling class: over-explanation (copy doing the reader's concluding,
flattening what it explains; sigsegv upgrades the named offender) —
tally `~/workspace/ux-slips-tally/over-explanation.md`, same prod-only scope.

second infra pass 2026-12-23 (oz screenshots, server ec2 + rag/
problems/dns/migration panes): the first pass cleaned header/footer
only; pane bodies still narrated (live fetched <iso> from <url> ·
source label · structure derived/registry fallback · freshness at
request, log inventory content-never-shown, public read-only
sensitive-excluded auth-owed, sources/rules/records-only, plan-only,
read/report-only cli/driver-gated, indexed_at iso + privacy/candidates
bullets, raw MemTotal kB, bytes/mtime iso, guardrail key=value
decimals). all rendered plain now: live/stale + local time, counts as
text, human sizes, whole percents; bundle source/auth/endpoint
strings never render whatever the payload carries. pinned by tests
(panel mockup pin with oz-screenshot strings in the fixture bundle,
preview-server render_live_html/banner/audit-embed, header/footer
environment agreement) instead of a scheduled sweep — oz explicitly
declined the hourly check. data-layer strings (api mode/source,
doctor flag detail) stay records; chrome does not surface them.
