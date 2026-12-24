# discourse

provenance twin: kb/provenance/discourse.md.

site-wide annotation/dialectic layer: living summary + curated turn-by-turn
history attachable to any property subject, raw discussion stays in chat.

- live: https://api.casuconsulto.click/discourse (ec2 :8010, preview
  /discourse-preview :8015 separate db), repo casuconsulto/discourse-api,
  spec in repo SPEC.md (feature map section 8), docs entry
  docs.casuconsulto.click/projects/discourse/
- founding: dsc_1504dafd7558 cads/entry/20 public/open rev1, untouched by
  later slices.
- landed: f1 tdd intake (.ptest + deterministic
  translator, hash-gated generated tests, suite 52/15 pending), f4 visitor
  commentary sweep + drafts + explicit oz approval gate (never
  auto-publish; crisis needs_attention bypasses drafts, leads digest),
  cron discourse-commentary-sweep daily ~13:52 america/chicago digest to
  discourse side chat, quiet when empty, stop = oz says stop.
- f3 cads journal-attach live: PUT /cads/entries/<id>/journal, merge route
  with tombstone+audit revisions; entry 21 journal migrated onto entry 20
  (verbatim hash-identical, count 42 unchanged, entry 21 merged_into=20).
- f2 daily embedding live: daily cad-pems ssr fetch-by-subject fragment,
  fail-open total, no-js, theme vars mapped; hub cad-pems copy drift owed,
  oz phone 390px check owed.
- f5 side-chat mirroring blocked: no data-shaped chat create/post
  mechanism; raw commentary retained in db, quoted-as-data digest interim.
  do not mirror raw visitor text through instruction-shaped channels.
- deploy: driver service channels only, preview first, token verified.
  approval confirmer for commentary integration is honor-system audit
  (named oz + confirm flag), never token alone.
