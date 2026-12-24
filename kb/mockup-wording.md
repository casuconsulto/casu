# mockup wording

provenance twin: kb/provenance/mockup-wording.md.

production ui does not narrate how it is built.

scope: prod only — fine in dev environments. rule: chrome and copy say the plain thing — canonical/preview,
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
per product, severity, fix status; sweep.py reruns it).

sibling class: over-explanation (copy doing the reader's concluding,
flattening what it explains; sigsegv upgrades the named offender) —
tally `~/workspace/ux-slips-tally/over-explanation.md`, same prod-only scope.

pane bodies count too, not only header/footer: live/stale + local
time, counts as text, human sizes, whole percents; bundle
source/auth/endpoint strings never render whatever the payload
carries. pinned by tests (panel mockup pin, preview-server
render_live_html/banner/audit-embed, header/footer environment
agreement) instead of a scheduled sweep. data-layer strings (api
mode/source, doctor flag detail) stay records; chrome does not
surface them.