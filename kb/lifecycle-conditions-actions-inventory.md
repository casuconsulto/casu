# lifecycle conditions/actions estate inventory

scan 2026-12-29: registry 102 properties (211 verify urls, 10 structured
verify_checks, 8 auth declarations), kb 88 topics, specs, snapshots,
doctor debt families, current catalog 27 conditions / 19 actions
(incl action.noop). lifecycle wins are event-shaped; periodic work
already scheduled is not lifecycle-automatable without a time.tick hook.

## implemented: action.noop

`action.noop` (alias `noop`): deliberate cancellation. does nothing
itself; condition match cancels whatever is happening in hook context —
remaining bindings at that hook never fire; at exec.pre the pending
command is cancelled, exit 126, decision `cancel`, distinct from
refuse/deny (no invalid transition, no remedy owed). recorded
outcome `cancelled`.

## implemented: top proposals

`lifecycle.queue-depth` → `lifecycle.jobs-drain` (tx.open/tx.sealed/
time.tick, rag-reindex deduped per drain); `endpoint.verify` +
`deploy.head-drift` → `deploy.verify-live`, deploy close blocked on
verify fail/head drift; `generated.stale` → `generated.regen` before
feature close auto-commit; `secret.scan-clean` → `secret.scan`
exec.pre git-push refuse (pattern names only); `expiry.within` +
`time.tick` hook → notify (`casu lifecycle tick [--days N]`, delegate
baseline expiries by default).

## implemented: batch2

`snapshot.stale` → `snapshot.refresh` (time.tick + registry.json
modified exec.post; daemon job, deduped per drain); `spec.registered`
+ `spec.provenance-twin` → `spec.register` close-requested (scaffolds
spec+twin or twin-only, never overwrites body); `repo.github-exists`
→ `discord.feed-evaluate` sealed (slug-declared only, private
fail-closed, owed enrollment surfaced, registration stays manual);
`publish.rider-present` → `publish.rider-check` close refuse
(mirrors blog check_rider granularity, solo author inapplicable);
`api.casu-verb-or-exception` → `api.verb-scaffold` close (verb table
parsed from casu.js, named exception from this audit file, stub +
kb-gap queued, no auto-edit); `registry.manifest-valid` →
`registry.enroll-check` close (driver manifest rules: source_dir,
preview_mode, channels, no *_script/shell build, verify urls, host);
`readme.evaluated` → `readme.lint` feature close (freshness +
lint, inapplicable without readme); `lang.new-python-justified` →
`lang.python-justify` exec.post file.created *.py surface (declared,
existing-python ecosystem, or file-header justification).
catalog 42 conditions / 31 actions.

## ranked proposals

1. **lifecycle.queue-depth → lifecycle.jobs-drain** — 72 queued
   post-seal jobs, 0 done. hook tx.sealed/tx.open × queue-depth>0 →
   drain (existing runJobs, dedupe rag-reindex per drain). prerequisite
   for enqueue-shaped proposals below.
2. **endpoint.verify → record/surface** — registry verify_urls +
   verify_checks per property/channel after deploy exec.post; fail
   blocks tx close. endpoint.token is single-url/single-token today.
3. **generated.stale → generated.regen** — close-requested ×
   file.modified generator source → regen before git.auto-commit.
   doctor flags tri-surface/playbook/index stale after the fact today.
4. **snapshot.stale → snapshot.refresh** — registry.json modified →
   refresh dns/switches/stores snapshots + publish-doctor. stores
   snapshot 2026-12-20, 69 properties vs 102 now.
5. **expiry.within(days) → surface/notify** — delegate baseline
   expiring 2027-01-09, doctor-ast nag/block window, readme override
   reflag 30d, mcp-scan dismissals no expiry. needs time.tick, interim
   tx.open.
6. **property overlay wiring** — tx path → registry source_dir →
   property bindings; overlay exists, zero adopters. delivery mechanism
   for per-property verify/auth/lazy bindings.
7. **git.feed-registered → surface** — repo create/first push × feed
   absent → owed surface. doctor flags discord-git-logging-missing.
8. **auth.surface-unenrolled → surface** — deploy/tx.open on auth
   property × no passkey record → enrollment link surface. ceremony
   stays human.
9. **dns.host-resolves → refuse** — exec.pre deploy prod × missing
   record → refuse with exact record. dns writes stay gated external.
10. **doctor.kind-new → surface** — close-requested × debt kinds new
    since open, scoped touched properties. attribution at close vs
    next manual doctor.
11. **lane.age / queue.age → propose** — generalize tx.stale: 40 lane
    briefs untouched since 2026-12-26, 13 pending oz, 10 blocked.
12. **automation.uninventoried → surface** — cron/timer/hook file
    created × absent automation.json → surface same feature set.
13. **eyeball.owed-age → surface** — preview switches past age bound
    (9/44 preview); oz.eyeball is tx-local today, owed dies with tx.
    flip stays oz call.

## namespaces

reuse core/git/file/time/tx/command/doctor/orient where subject lives;
new lifecycle, deploy/endpoint, generated, snapshot, expiry, property,
auth, dns, lane/queue, automation. each maps to an existing doctor
debt family or snapshot store: conditions read same records doctor
reads, at event time instead of audit time.

## non-candidates

periodic host work (backup/host-audit/gitlog pollers) already
scheduled; canonical flips, dns writes, passkey enrollment, prod
approval, divergence acknowledgement human-gated — lifecycle role
refuse/surface at right moment only. stores backup-unknown after
snapshot refresh makes data trustworthy.

## kb/specs/conventions scan additions

312 markdown files, 166 convention entries. ranked additions:
deploy.head-drift/channel-mismatch → deploy.verify-live; secret.scan-clean
→ secret.scan exec.pre push/publish refuse; spec.registered/provenance-twin
→ spec.register close; repo.github-exists → discord-feed-evaluate sealed;
approval.scope-matches-shown/visibility-proven refuse; publish.rider-present;
api.casu-verb-or-exception → verb-scaffold/kb-gap close; registry.manifest-valid/
tier-declared → enroll-check promotion; embed.identity-valid-live deploy gate;
readme.evaluated-this-change → lint close; code.no-empty-catch/no-switch-over-open-set
→ ast-lint; lang.new-python-justified file.created *.py; ui.no-autocomplete-off/
no-mockup-wording/phone-width-clean; static.fallback-fresh → regenerate;
queue.progress-moving/aging; cron.next-run-set → repair-reschedule;
calendar.commitment-linked close; archive.hash-tombstone-restore-drilled refuse;
limits.documented/live-matches-registry drift-check. just outside:
dns.record-resolves, auth.rp-per-host, snapshot.zombie-writer, egress.polling-metered.
