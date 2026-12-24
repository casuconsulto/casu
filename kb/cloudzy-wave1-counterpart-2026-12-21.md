# cloudzy wave1 statics counterpart on ec2 2026-12-21

provenance twin: kb/provenance/cloudzy-wave1-counterpart-2026-12-21.md.

context kb
cloudzy-migration (cloudzy may disappear ~2027-01-02 inferred from
one dec 2 charge, not a recorded renewal date) + wave0 backup
restore-proven same day. counterpart only; canonical switches and
dns untouched. rollback = dns never moved; removing the marked
caddy section + preview-host unit on ec2 undoes everything.

## inventory (live 2026-12-21 ~20:41 utc)

registry 64 projects: 24 cloudzy, 25 cloudzy-generic-preview, 15
ec2. migration waves: wave1 25 (24 generic-preview projects +
preview-host; kinesys generic preview sits in wave4 for its heavy
canonical), wave2 7, wave3 14, wave4 3, wave0/stay-ec2 15.
cloudzy /srv/preview: 42 label dirs, 1.2GB raw. canonical static
roots: canonical-statics 141MB (dashboard/hub/sigsegv/trackist
handles), 343-prod/www 89MB, hardchats-prod/www 37MB,
approve-prod/www, daily-prod/www, journal/essays/game canonical
root = their preview dist. most other canonicals already proxy to
ec2 api ssr or the cloudzy shim; they are wave3, not statics.
ec2 before: t3.micro 2vcpu/909MiB, mem available 236MB, disk free
18%, load 0.11, port 8013 free. cloudzy disk free 18%, load 0.10.

fit math: raw preview tree does not fit guardrails (wave disk
<=1GB, ec2 disk free floor 15% leaves ~750MB). two cuts make it
fit: exclude `*.bak*` (suno data.json baks alone 136MB, 12 files)
and hardlink-dedupe byte-identical files (fonts vendored per
label, ~20MB x 25 labels). dedupe: 9,357 files, 2,333 hardlinked,
770MB saved. counterpart on ec2 after: /srv/preview 471MB,
343-prod 68MB, canonical-statics/hardchats-prod/approve-prod/
daily-prod under 1MB each post-dedupe (shared inodes). net disk
added ~566MB; ec2 disk free 16% after, mem available 239MB,
load 0.15, preview-host rss 26MB, 0 failed units. all guardrails
green, disk headroom above floor is thin (~300MB).

## what stood up

tooling in preview-host repo: `counterpart.py` (caddy section
generator + dedupe + labels; tests in tests/test_counterpart.py,
suite 14/14) and `counterpart-sync.sh` (tar stream cloudzy -> vm
-> ec2 same paths, excludes baks/backup dirs, copies preview-host
driver token, dedupes, chmod a+rX static roots). rerun the sync
before any dns flip; cloudzy trees keep changing until cutover.

ec2: preview-host.service (User=ubuntu variant of the cloudzy
unit) on 127.0.0.1:8013 serving synced /srv/preview; caddy
counterpart section appended between wave1 markers (backup
Caddyfile.bak-wave1-20261221, validate as caddy user, reload):
35 `http://<label>.preview...` blocks + prefix host
preview.casuconsulto.click proxying :8013, static canonical
blocks 343/approve/journal/essays/game file_server, tracker
static handles only (/chiptunes/*, /fonts/*, /demo.xrns).
encode+access-log egress shape on every block.

http-only is deliberate: dns *.preview still points cloudzy, so
acme http/tls-alpn cannot pass on ec2 and ec2 caddy has no
dns-challenge plugin. at dns flip, dropping the `http://` prefix
starts cert issuance. verify today from ec2 itself:
`curl --resolve <host>:80:127.0.0.1 http://<host>/` (vm direct to
ec2 ip:80 does not route; vm proxy answers with cloudzy's 308 —
that trap cost one verify run).

## verification (from ec2, counterpart vs cloudzy https)

- 35/35 preview labels 200; 34 byte-size identical to cloudzy.
  wiki differs by design: counterpart serves static dist (1,068B),
  cloudzy serves preview-wiki service ssr (7,924B) — wave2.
- deploy tokens: 37 match, 0 mismatch, 2 none-on-both (baph
  placeholder, tracker demo file). journal/essays/game canonical
  token readable on counterpart only (see below).
- static canonicals 343 + approve 200 byte-identical; tracker
  /demo.xrns 200 byte-identical (123,494B); prefix host token
  matches cloudzy and /wordspace/ serves 200.
- found pre-existing breakage: journal/essays/game canonical on
  cloudzy 404 today — dist perms 640/750, caddy user cannot read
  (preview-host as tacitus can, so previews work). counterpart
  chmod a+rX makes those three canonicals 200 on ec2; cloudzy
  itself left untouched.
- fixed: chmod -R a+rX on cloudzy
  journal/essays/game/themes dist (themes same shape, canonical
  404) + ec2 themes dist; all four canonical + preview 200
  byte-identical cloudzy, counterpart previews 200. root cause
  was stale trees: last deploys dec 20 07:53 utc predated driver
  preview rsync --chmod=a+rX (dec 20 21:39 utc, 799c8b1), so
  durable ingest already existed; regression test pins it
  (deploy-budget test_rsync_world_readable_chmod_for_caddy_statics)
  and counterpart-sync chmod list now includes themes.

## what does not fit / not wave1, and why

- preview services docs/wiki/trackist/infra (wave2) and
  tunes/player preview (wave4): dists synced inside /srv/preview,
  but their ssr preview-server counterparts are not stood up.
  mem available 239MB vs 200MB floor leaves ~39MB; six python
  services at 10-26MB rss each breach the wave rss budget.
  resize decision (dec 27 egress remeasure) gates wave2.
- canonical shim set dashboard/hub/rng/themes/music/daily/
  hardchats/sigsegv (wave3): preview dists counterpart-verified;
  canonical service moves as one shim process later. approve is
  registry-wave3 but caddy-static in fact; its counterpart is done.
- ssr canonicals (~20: wordspace, glitch, barback, suno, ...):
  content already on ec2 api; only caddy blocks + dns at flip.
  no counterpart block added wave1; flip-prep owed.
- deck-edge 149MB: wave0-backed-up, per-minute sync, wave4/vm
  route; adding it eats the remaining disk headroom and goes
  stale immediately. toys service + on-demand tls: service, not
  static. ransom/aohell/blog preview+canonical services: wave2/3.
- unregistered preview dirs baph/setproj/testproj/casu synced;
  baph has a label+block (placeholder 200), setproj/testproj/casu
  have no label/block (casu.preview redirects to infra on
  cloudzy). reconcile or drop-list owed, wave0 note stands.
- suno data.json baks excluded from counterpart by design;
  current data.json synced and token-verified.

## owed

rerun counterpart-sync.sh before any flip; wave2 gated on resize/
egress remeasure dec 27; ssr canonical caddy flip-prep; registry
approve wave reclassify; ec2 caddy snapshot refresh will capture
the counterpart section (hourly snapshot). dns flip itself is oz
authority, per property, not done here.
