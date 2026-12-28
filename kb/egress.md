# egress

provenance twin: kb/provenance/egress.md.

absorb cloudzy, reduce egress: compression + access logs both boxes, library pubsub instead of polling, cache tiers on the ssr layer, binary-crawler block. resize/migration not executed, no dns/canonical flips.

## measured baseline

- ec2: NetworkOut 80.3GB/16.14d ≈ 149GB/30d, last 7d ≈184GB/30d
  (cloudwatch, kb/ec2-upsize). free tier 100GB/mo, overage
  $0.09/GB ≈ $4.44/mo at lifetime rate.
- cloudzy: enp1s0 TX 17.63GB over 8.14d since boot
  ≈ 2.17GB/d ≈ 65GB/mo. RX 41.5GB (ingest/sync inbound,
  unbilled on aws but disk/cpu cost). absorbing cloudzy serving
  onto ec2 naively: ≈214GB/mo egress, ~114GB over free ≈
  $10.3/mo — busts the $21.04/mo credit budget alone.
- root cause was **no compression anywhere** and **no access
  logs**, so egress was unattributable and text/json shipped raw.
  both implemented below.

## implemented (safe wins, both boxes)

every caddy site block (ec2 11, cloudzy 94) gained, marker
comment `casu-egress`:

```
@notsse not header Accept *text/event-stream*
encode @notsse zstd gzip
log { output file /var/log/caddy/access.log { roll_size 10mb; roll_keep 3 } }
```

backup-first (`Caddyfile.bak-egress-20261220`), validate, reload,
verified live: add library.json 1,087,745 → 166,137 wire bytes
(-85%), infra panel 304,779 → 51,143 (-83%), wiki 7,924 →
2,098 (-74%). sse excluded by matcher; audio/mp3 excluded by
encode default content-type matcher. snapshots refreshed
(hourly snapshot captured it; `casu snapshot caddy` changed=false
after).

traps: `caddy validate` as root creates /var/log/caddy/access.log
root-owned 600, reload then fails permission denied (old config
keeps serving). pre-touch as caddy user, validate as caddy.
cloudzy is cpu-saturated 1 core; compression trades cpu for
egress there — acceptable, box is leaving; ec2 has headroom.

## top sources

library.json polling was the dominant ec2 egress item; pubsub
(below) replaced it. spa shells served for scanner-probe paths
are answered 404 with cache tiers on the ssr layer (below).
egress is bursty (audio sessions, downloads, syncs); attribution
comes from the access logs, now collecting.

## library pubsub

no polling library.json as end state; etag is legacy compat
only. pond 1.8.0 (retention-pond e4051a1+c8948e3):
`GET /api/library/snapshot` sync-once `{epoch, version,
ttl_seconds, entries}`; `GET /api/library/events?epoch=&since=`
sse versioned deltas `{epoch, version, changes:[upsert/delete]}`,
diffed centrally in save_library so download/delegate/tag/retag/
delete all publish; replay retained 512, heartbeat 25s,
Last-Event-ID `epoch:version` wins on reconnect; epoch/gap/ahead
=> `event: resync`. `?replay=1` closes after replay for
short-lived clients. legacy library.json gains ETag epoch:version
+ 304, polling deprecated.

clients: player `_ssr.js` (player a0d885d+45a3e15) syncs snapshot
once, caches, applies deltas, resyncs gap/epoch/ttl. long-lived
player-prod/player-api/player-api-preview hold sse
(LIBRARY_SUBSCRIBE=1 in registry units); preview ssr is
process-per-request, so it disk-caches the snapshot
(.library-cache.json) and delta-syncs via replay=1 per render
(~120B hello when unchanged) -- a held stream would leak the
render process. web /add (pond ui/add.js, build-synced into
player assets; build.py reads media-downloader/tunes-add-repo
clone -- pull it before player builds or stale ui ships)
EventSource subscribe, queue-done no longer refetches library.

deck relay: la.playa deck does not fetch pond library.json; if
deck ever caches the library, adopt snapshot+events, never poll.

## spec'd next (quantified, not executed)

1. audio/static delegate: music-audio 12.5GB on ec2, mp3
   incompressible, likely the bursty remainder. options:
   cloudfront (1TB/mo free tier, dns flip oz authority),
   github pages for static previews, vm/delegate serving.
   quantify from access log audio host bytes after 7d before
   choosing.
2. weekly egress check in maintenance: cloudwatch NetworkOut
   pace vs 100GB free + access-log top hosts; surface in
   cloudzy watch / panel.
3. cloudzy preview statics cache tiers unmeasured (ec2 ssr layer
   done, below).

## budget consequence

encode + library etag plausibly bring combined absorbed egress
from ~214GB/mo toward/under 100GB free if compressible share
is as large as sample suggests; audio share is the unknown.
re-measure 7d post-encode before resize go/no-go: t3a.small
fits credits 162d only if egress ≤ ~100GB/mo (kb/ec2-upsize).

blog posts.json poller: casu-gitlog
blog feed announcer on ec2 itself (discord #blog, every 120s,
Go-http-client/2.0 from the box's private ip, so hairpin traffic:
counted in cloudwatch NetworkOut and caddy wire bytes, not billed
internet egress). it re-downloaded the full 264kb gzipped archive
per poll (~190mb/day wire). blog api now emits sha256 etags on
cacheable gets and answers If-None-Match with bodyless 304;
casu-gitlog polls conditionally, adopting the etag only after
announcements land.

## steady offenders audit (ec2 caddy log, 10.3h window)

565MB/10.3h ≈ 55MB/h. audio 330MB (Reflectionbot alone
304MB/139 req — crawler pulling full mp3s, audio slice's call).
non-audio 235MB ≈ 547MB/day: posts.json 204MB/day (fixed, above),
/ssr/* 273MB/day (wordspace 118: shell 470KB gz no-store +
1.2MB symbols font x14 + scanner probes), mcp /bouncer
31MB/day (own python poller, 25KB x537, no etag either side),
ipa lexicon.json 22, suno data.json 18, projects-hub og png
17 (facebookexternalhit 554KB x13), scanner-probe shells
39MB/day (.git/config/@vite/client answered with full spa
shell). root cause: ssr assets max-age=60 with NO etag, html
no-store — every repeat load refetched everything.

ssr cache tiers: html no-cache+etag
(revalidation hits router, flip instant, unchanged 304),
hashed asset names immutable 1y, fonts/wasm 1w, images 1d,
unhashed js/css/json 60s+etag, preview assets cap 60s+etag,
token no-store, probe paths 404 (exact bundle dotfiles still
serve). trap: caddy encode suffixes forwarded etags
("<sha>-gzip"); origin must strip the suffix in If-None-Match
comparison or compressed bodies never 304 — caught by live
verify (shell INM returning the full body is that signature).

remaining steady: mcp bouncer+pond polling (~37MB/day, needs
etag both sides or delta/poll-interval change in casu-mcp +
poller), registry/projects.json go poller 1.6MB/day no etag,
player/command+now go polling ~20k req/10h tiny bytes (log
churn), audio vhost etag+last-modified but no cache-control,
wordspace shell itself 4.7MB raw/470KB gz inline html.

## reflectionbot binary block

policy: Reflectionbot (reflection ai
training crawler; 304MB of audio in 10.3h window above) fine
anywhere on the site for text, blocked on binary stuff (music
files and similar) — gains little crawling them, costs egress.
implemented server-side both boxes: every caddy site block
(ec2 52, cloudzy 103) gained marker `reflectionbot-binary` —
matcher header_regexp User-Agent (?i)Reflectionbot +
path_regexp binary extensions (audio/video/archives/pdf/wasm/
images/fonts/executables), respond 403. text/html/json allowed.
audio host also serves robots.txt disallowing Reflectionbot on
binary extensions. backup-first, validate as caddy user,
reload, snapshots refreshed. note: extensionless binary urls
(e.g. /img/<id> up-service) are not covered by the matcher —
follow-up if logs show bot traffic there. same policy
recommendation for other training crawlers (GPTBot, ClaudeBot,
CCBot etc): apply identical binary-only block when/if they show
up in logs at volume; not preemptively executed, oz call.

## 7-day re-measure (2026-12-27 21:42 cst, window since encode)

window 2026-12-20 20:51 cst → 2026-12-27 ~21:45 cst (7.04d).
cloudwatch NetworkOut, sar, and caddy access logs both boxes;
cost explorer still denied, not retried.

- ec2 NetworkOut: 17.34GB/7.04d = 2.46GB/d ≈ **74GB/mo**,
  vs prior 7d 42.92GB = 6.13GB/d ≈ 184GB/mo. aligned days
  (GB): 6.77, 1.64, 3.07, 0.86, 0.83, 2.83, 1.30 — first day
  is pre-pubsub/etag tail; last 4 full days avg 1.45GB/d
  ≈ 44GB/mo. december month-to-date 97.7GB, so december
  likely ends just over the 100GB free tier (~$0.30 overage
  if all NetworkOut billed; hairpin/internal pollers counted
  in NetworkOut are not all billed internet egress).
- cloudzy enp1s0 TX: 43.70GB since boot, delta vs dec-20
  baseline (17.63GB) = 26.07GB/7.04d = 3.70GB/d ≈ 111GB/mo
  naive — but sar daily shows two sync/migration-shaped
  spikes (dec 21: 11.1GB, dec 26: 8.2GB) and steady days
  0.75–1.74GB/d (ex-spike avg 1.36GB/d ≈ 41GB/mo). caddy
  serving is only ~0.30GB/d of that (0.77GB/62.5h retained
  log ≈ 9GB/mo); the rest is inter-box sync/proxy/delegate
  traffic that mostly disappears or goes local on absorb.
- caddy wire, retained logs (roll_keep 3 caps history: ec2
  9.3h, cloudzy 62.5h — recent-window attribution only):
  ec2 0.136GB/9.3h ≈ 0.35GB/d; audio 15.9% of wire
  (22MB, ~1.7GB/mo at that rate, bursty), Reflectionbot
  effectively gone post-block (22 log lines). library
  paths 558 req / ~1MB — pubsub landed, polling dead.
  posts.json etag landed: 278/301 answered 304, remaining
  22MB/9.3h is full-archive refetches on change, hairpin.
  cloudzy top wire: up images, deck shell zips
  (casu-deck-updater 0.159GB/62.5h), glitch/wordspace
  shells+fonts; audio ~0.
- absorbed projection: serving-based ≈ ec2 steady 44–52
  + cloudzy caddy ~9 + surviving non-caddy residual
  (unknown, half of ~32GB/mo steady residual ≈ 16)
  ≈ **70–80GB/mo, inside the 100GB free tier**.
  conservative bound (ec2 full-window 74 + cloudzy steady
  ex-spike 41, no absorb savings) = 115GB/mo, 15GB over
  ≈ $1.35/mo overage. egress is no longer the blocker;
  audio delegate/cloudfront not needed on these numbers.
- credit consequence: egress gate passes, but the spec's
  t3a.small+40GB fit no longer describes the box — disk
  was expanded to 75GB (dec 23). both ebs snapshots
  (dec 2 aws-triggered, dec 23 pre-expansion,
  ~$1.95/mo stored) were deleted 2026-12-28 on oz's
  approval; zero self-owned snapshots remain, verified
  not-found. t3a.small+75GB+ipv4 = $23.37/mo vs
  ~$21.2/mo sustainable (~$108 credits est. remaining
  over ~155d): credits last ~140d, cash tail ~$12.
  fits only via that small accepted cash
  tail, a 40GB rebuild (not a resize; ebs cannot shrink),
  or t4g.small arm rebuild ($21.91/mo at 75GB). staying
  t3.micro+75GB ($17.24/mo) fits credits but mem available
  185MB / swap 1069MB used leaves no absorb headroom.
  resize/migration/dns flips remain oz's call, not executed.
