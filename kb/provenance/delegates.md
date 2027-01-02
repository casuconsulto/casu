# provenance: delegates

twin of kb/delegates.md. node body states the canon clean; this file carries origin and evidence.

## moved from kb/delegates.md (2026-12-23 cleanup)

- `delegate model v1 first slice live 2026-12-21 (oz go 04:14 cst, docs/delegate-model-spec.md):`

- `(verb wired 2026-12-21;` — casu delegate verb

first run: 49 applied entries, divergence 0, disk free 19%, spot disk+units match, https spot caught aohell-shell.preview + approve.preview unreachable.

- `ec2 delegate live 2026-12-21 (oz go same day):`

first runs: ec2 divergence 0, disk free 18%, spot disk+5 units+5 https match; cloudzy divergence 0, disk free 19%, spot match.

2026-12-21 phantom preview hosts: aohell-shell.preview + approve.preview unreachable root cause was registry, not service: both preview_mode manual with nominal preview_host but no caddy vhost and no preview origin (aohell preview is aohell.preview :8079 behind canonical switch; approve is static prod only). wildcard *.preview dns resolves to cloudzy, caddy closes unknown sni (curl 000 empty reply, same as nonexistent label). canonical aohell/approve + aohell.preview 200 throughout, shell unit active. fix: preview_host removed from both registry entries; delegate spot-check now samples manifest-declared verify/health urls (spot_urls in desired/applied), never a bare manual preview_host. note 9 of 15 manual preview_hosts were dead (60%), 6 live origins (40%). residual cleared same day (oz 2026-12-21): remaining 7 phantom preview_hosts removed from registry — add (retention-pond), budget (deploy-budget), digest (digest-api), agenda, blog-shell, tunes-shell, casu-clown — each verified no caddy vhost on cloudzy or ec2, no switch slug, https 000 same as nonexistent-label control under wildcard dns, real surface 200 (canonical/api health, blog.preview + tunes.preview origins behind blog/tunes switches, clown deploy-token); preview_label/preview_mode/canonicals kept. remaining 6 manual preview_hosts are real vhosts, kept: preview.casuconsulto.click (preview-host), hardchats.preview, tunes-prod.preview (player-prod), ssr-host.preview (specific dns a to ec2, vhost ec2 :8032), casu-host.preview, api.casuconsulto.click (casu-gitlog) — 6 of 6 live (100%), phantom residual 0%. deploy-budget 8eea7a2 pushed casuconsulto org, driver tests 210 ok; delegate ingest --spot rerun cloudzy + ec2 both ok, divergence 0, spot https/units match, applied preview_host null for the 7.


2026-12-28: oz asked for a delegate enumeration verb (available
delegates + capabilities, knowledge surface not delegation
trigger) and triggerable casu fetch; built as `casu delegate
list` + fetch submit/status/result over the tri-surface
operations declaration (kb fetch). first live list: vm fetch
reachable v0.1.0 kinds article-text/media/youtube-transcript
breakers healthy, flyusa-32 + cloud unreachable named, ec2
fetch planned, cloudzy/ec2 host-report reporting.

## merge 2026-12-31

- 2026-12-24: oz delegate architecture invariant — relay
  messages plus enumerate/query capabilities only;
  consumers ship control message and payload to a delegate
  advertising what they need; system knows nothing of
  consumer logic, properties vendor their own extensions.
  memory 2026-12-24 line 142, claim
  927c38034f5ff0f73c66337422fec41d.
- 2026-12-24: oz pushed back on heavy discovery-trust
  gating for tailnet delegates; tailnet presence is a
  strong trust signal, local-network discovery is the
  candidate-only case. memory 2026-12-24 line 117, claim
  fcd609191da536cc82c0e345487485a0.
- merged 2026-12-31 from the manual dec 24-30 candidate
  sample, oz-approved cohort (updates as merges).
- 2027-01-01: spot sample measured 4/5 dev/preview on-demand urls
  on ec2 desired (205 on-demand of 272 entries); resting tenants
  spot-https-down read as mismatch. fix: resident-prod-only spot
  urls/units, informational kinds unified.
