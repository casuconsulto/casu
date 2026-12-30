# tests

- affect.test.js: decay, thresholds, edit-as-event, privacy doctor, shadow labeling, replay determinism/counterfactual, import provenance, partial progress, baseline rates.
- casu.test.js: cli/doctor/explain/workpath/where/index/audit/git-enrollment flags.
- deploy.test.js: host naming, dev nag/preview approval+deadline/prod strict gates, driver routing token/health, dev box-local fallback, rollback token change.
- panel.test.js: panel data/render/handler/read-only/audit parsing, auth gate controls.
- canonical.test.js: stage5 criterion flip-ready vs dns/auth/plugin/live blockers, warnings named owed, vendored plugin/workpath/kb.
- problems.test.js: stage3 ranking hard order + in-band cap, live adapter healthy/sick/unreachable, authority dev/preview/flipped, hard gates promotion/boundary/heavy/rollback, portable decide provenance, advisory records.
- migration.test.js: stage4 hosting classification/waves, ec2 guardrails, trigger watch vs fired, plan/unregistered, problems dual-host source labels.
- examples.test.js: stage2 every-type examples, signature inference/mismatch, verify counts+gates (incl. embed), scaffold dry-run/copy proof (binary assets).
- rag.test.js: schema normalize/legacy map, frontmatter (legacy + seed nested), chunking, bm25, public-scope privacy leak, alias/delta, superseded replacement, incremental hash reuse fake embedder, embedding failure labeled, propose no wiki write, doctor dangling/synthesized/private-reachable, bootstrap.
- audit.test.js: host audit collector ids/advice, registry-doctor payload, cloudzy watch tripwire levels/distances, panel audit render/spark.
- ssh.test.js: host registry, explicit ssh/scp argv (durable known_hosts pin), root config ensure, known_hosts seeding idempotent/missing handled, doctor checks.
- live.test.js: publish-doctor targets pin /home/hatch identity, scp argv explicit known-hosts/identity, missing known_hosts handled.
- snapshots.test.js: dns derivation/wildcard coverage/observed mismatch+unobserved, caddy scrub/import-follow/fail-loud-no-write, switches live positions-only/derived fallback, write-if-changed, all-parts partial failure.
- automation.test.js: snapshot schema (entries/discord ids null/env names only/exact muse cron schedules), drift mentions, tabula-stale clean+drift fixtures, doctor debt/ledger.
- embed.test.js: og/embed applicability by type/tier/declaration, metadata parse, asset/dimension proof, doctor flag, dev nag/preview flag/prod block gates, infra panel pass.
- dns.test.js: core ensure/conflict/doctor/cli vs fake provider (no porkbun shapes), porkbun adapter vs fake transport (mapping, headers-only keys, ttl clamp, error redaction), core-over-adapter e2e.
- stores.test.js: store derivation/classification (env names only, kind/hints, rebuildable vs unknown api surfaces, documented backup), live remote_dir matching vs shell-label collision, unregistered live entries, counts/enums, unreachable labeled, snapshot round-trip.
- readme-freshness.test.js: 30d interval, override suppress/reflag, git-date authoritative, doctor summary/ledger, problems+panel surfaces.
- readme-lint.test.js: dated narration, local paths, undefined jargon gloss heuristics, status-before-subject, doctor summary/deadline, problems+panel surfaces, own README clean.
- ../examples/*/tests/example.test.js: per-type signature behavior + manifest/plug-in (discovered by root bun test too).

run bun test, read counts.
- egress-proxy.test.js: patterns/wildcard/expiry, hard-deny, pending coalesce, proxy redirect re-check, web login tap grant/batch/revoke, cli read-only.
- server.test.js: server structure/stores/logs no-content, status auth note, host audit collectors/cooldown/storage-audit budget/trends, registry-doctor stale labeling, env partition, handler seam (slice 5 port of test_server.py).
- test_panel_action_runner.py: ed25519 rfc8032 vector + sign/verify/tamper, pubkey formats, expiry/allowlist/param/origin refusals, fixed argv mapping, ssh pinning, idempotency + delivery-retry + dry-run writes nothing, report compose whole percentages.
- test_preview_server.py: live bundle render/inject/merge/health/fallback + problems banner + stage5 auth synthetic ES256 register/login/refusals, passcode/session/rate-limit, http gate flow, prod pill strip, live registry/doctor injection + stale fallback, audit render/advice/buttons.
run python3 -m unittest discover -s tests -p 'test_*.py', read counts.
- lanes.test.js: brief validation field-named rejects, excluded pinned/peer, one-call set round-trip + seed-touch clears stale, list stale labeling, seeded record shape.

- api-verbs
