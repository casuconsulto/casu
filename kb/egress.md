# egress

provenance: oz 2026-12-20 20:38 cst "need to absorb cloudzy. need
to reduce egress". measured same evening; resize/migration not
executed, no dns/canonical flips.

## measured baseline

- ec2: NetworkOut 80.3GB/16.14d ≈ 149GB/30d, last 7d ≈184GB/30d
  (cloudwatch, kb/ec2-upsize). free tier 100GB/mo, overage
  $0.09/GB ≈ $4.44/mo at lifetime rate.
- cloudzy: enp1s0 TX 17.63GB since boot 2026-12-12 23:10 utc,
  8.14d ≈ 2.17GB/d ≈ 65GB/mo. RX 41.5GB (ingest/sync inbound,
  unbilled on aws but disk/cpu cost). absorbing cloudzy serving
  onto ec2 naively: ≈214GB/mo egress, ~114GB over free ≈
  $10.3/mo — busts the $21.04/mo credit budget alone.
- root cause found: **no compression anywhere** (0 `encode` in
  either Caddyfile) and **no access logs** (/var/log/caddy empty
  both boxes), so egress was unattributable and text/json shipped
  raw.

## implemented 2026-12-20 (safe wins, both boxes)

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

## top sources (first access-log sample, ~7 min)

ec2: add.casuconsulto.click /api/library.json dominant — 9 req,
1.33MB wire post-compression; journal shows cloudzy undici
poller ~every 45s, pre-compression that was 1.09MB × ~1,850/d
≈ 60GB/mo, plausibly the single largest ec2 egress item.
encode alone saves ≈51GB/mo at that rate. next: api
/blog/posts.json, mcp /bouncer, casu audit/structure jsons —
all compressible, all now compressed. steady-state sample
≈14GB/mo, far below 149GB/mo average: egress is bursty
(audio sessions, downloads, syncs), attribution needs days of
access log, now collecting.

cloudzy: tunes-prod.preview serves 639,136-byte spa shell for
any path including scanner probes (/xmlrpc.php, /wp/...) —
6 req = 2.56MB in sample. infra panel 305KB raw per load.
tacitus + tacitus.preview ~170 req each in sample (polling,
small bytes).

found, not caused: tunes canonical switch proxy :8093 hangs
33s then 501 direct on box; prod origin :8094 answers 639KB in
0.09s. pre-existing, own fix lane.

fixed 2026-12-20 (oz: "fix tunes shell 501"): root cause was
preview origin, not the proxy. switch keeps preview, so canonical
proxies to preview-server :8012, which rendered ssr pages via a
fresh node subprocess per cache miss (~3s idle, 60s cache, 30s
timeout): under load / crawler bursts of unique track pages,
renders exceeded 30s and returned 501, and the shell proxied
hang+501 onto canonical. fix, two layers: (1) player
4dca4c18 — preview-server renders through one persistent node
worker (json-lines, LIBRARY_SUBSCRIBE=1 like prod; in-process
render 0-600ms), stale-while-revalidate cache (expired serves
immediately, background singleflight refresh, last-good on
failure), prewarm on start. (2) deploy-budget 1f433c3 —
canonical-shell fails open to prod on preview GET/HEAD 5xx or
no-headers within 10s (SHELL_PREVIEW_TIMEOUT_MS), POST never
replayed; deployed to tunes/blog/aohell shells, switch modes
unchanged. proof: preview tests 17/17, shell tests 3/3, 10 cold
unique track pages concurrent on box 1.93s wall all 200 (was
30s timeouts), box-local :8012/ 7ms, :8093/ 338ms, canonical +
preview 200, driver tokens minted player preview + 3 shells.

## library pubsub (implemented 2026-12-20, oz: "pubsub")

oz rejected etag-polling as end state: no polling library.json,
caps design. pond 1.8.0 (retention-pond e4051a1+c8948e3):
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

proof 2026-12-21 03:24 utc, pond journal window: library.json 0,
snapshot 0, replay hello every ~3s (preview ssr render cadence,
~120B each). before: 166KB compressed every ~45s from cloudzy
poller alone. deploys: pond service token add-zp2555b5pnr372b445oywe6qly,
player-prod tunes-mkkiv55pfu3n3sy2kmrkyt2g7u, player-api
player-api-5k4gevrucxtn3hrvmtavdvgkvy, player-api-preview
player-api-preview-f26ag6qswyjetvqu2idqoanu2i, player preview
tunes-mk4qlgheyjjsfe4g4llh5xiqe4. tests pond 7, player ssr+pubsub 22.

deck relay: la.playa deck does not fetch pond library.json
(checked laplaya-remote 2026-12-20); if deck ever caches the
library, adopt snapshot+events, never poll. relay to casu-deck
chat owed by parent.

## spec'd next (quantified, not executed)

1. ~~library.json etag/304~~ superseded by pubsub above; etag
   shipped as legacy compat only.
2. spa shell cache: cache-control on hashed assets + shell
   must-revalidate with etag; 404 scanner paths instead of
   shell. 639KB → ~90KB compressed, ~0 repeat. saves whatever
   share of cloudzy 65GB/mo is shell repeats/scanners; measure
   from access log after 7d.
3. audio/static delegate: music-audio 12.5GB on ec2, mp3
   incompressible, likely the bursty remainder. options:
   cloudfront (1TB/mo free tier, dns flip oz authority),
   github pages for static previews, vm/delegate serving.
   quantify from access log audio host bytes after 7d before
   choosing.
4. cache headers generally: fonts/images already long-cache on
   some cloudzy vhosts; extend pattern, never long-cache
   preview html/json (freshness/token proof).
5. weekly egress check in maintenance: cloudwatch NetworkOut
   pace vs 100GB free + access-log top hosts; surface in
   cloudzy watch / panel.

## budget consequence

encode + library etag plausibly bring combined absorbed egress
from ~214GB/mo toward/under 100GB free if compressible share
is as large as sample suggests; audio share is the unknown.
re-measure 7d post-encode before resize go/no-go: t3a.small
fits credits 162d only if egress ≤ ~100GB/mo (kb/ec2-upsize).

fixed 2026-12-22: /blog/posts.json poller identified — casu-gitlog
blog feed announcer on ec2 itself (discord #blog, every 120s,
Go-http-client/2.0 from the box's private ip, so hairpin traffic:
counted in cloudwatch NetworkOut and caddy wire bytes, not billed
internet egress). it re-downloaded the full 264kb gzipped archive
per poll (~190mb/day wire). blog api now emits sha256 etags on
cacheable gets and answers If-None-Match with bodyless 304;
casu-gitlog polls conditionally, adopting the etag only after
announcements land. verified live: poll at 04:40 utc dec 23
returned 304, 0 bytes. commits blog dfef770, casu-gitlog 0fe6b96.

## steady offenders audit 2026-12-22 (ec2 caddy log, 10.3h window)

565MB/10.3h ≈ 55MB/h. audio 330MB (Reflectionbot alone
304MB/139 req — crawler pulling full mp3s, audio slice's call).
non-audio 235MB ≈ 547MB/day: posts.json 204MB/day (fixed above),
/ssr/* 273MB/day (wordspace 118: shell 470KB gz no-store +
1.2MB symbols font x14 + scanner probes), mcp /bouncer
31MB/day (own python poller, 25KB x537, no etag either side),
ipa lexicon.json 22, suno data.json 18, projects-hub og png
17 (facebookexternalhit 554KB x13), scanner-probe shells
39MB/day (.git/config/@vite/client answered with full spa
shell). root cause: ssr assets max-age=60 with NO etag, html
no-store — every repeat load refetched everything.

fixed 2026-12-22 (deploy-budget f452d1f+378e9c5, driver service
deploy, tokens budget-ut2jucqqtlv6zjrutg3tkks4qe +
budget-fub4klpcav3oqyed77r3tfo2m4): html no-cache+etag
(revalidation hits router, flip instant, unchanged 304),
hashed asset names immutable 1y, fonts/wasm 1w, images 1d,
unhashed js/css/json 60s+etag, preview assets cap 60s+etag,
token no-store, probe paths 404 (exact bundle dotfiles still
serve). trap: caddy encode suffixes forwarded etags
("<sha>-gzip"); origin must strip the suffix in If-None-Match
comparison or compressed bodies never 304 — caught by live
verify (shell INM returned full 4.7MB), fixed + tested.
verified live: font/og/hashed tiers, shell+lexicon INM 304 0B,
canonical wordspace .git/config 404 75B. tests toggle+ingest
69 ok; full suite 221, 1 pre-existing registry failure
(metapoiesis no box channels). spec'd-next #2/#4 above are
done for the ec2 ssr layer; cloudzy preview statics unmeasured.

remaining steady: mcp bouncer+pond polling (~37MB/day, needs
etag both sides or delta/poll-interval change in casu-mcp +
poller), registry/projects.json go poller 1.6MB/day no etag,
player/command+now go polling ~20k req/10h tiny bytes (log
churn), audio vhost etag+last-modified but no cache-control,
wordspace shell itself 4.7MB raw/470KB gz inline html.

## reflectionbot binary block 2026-12-22

oz policy 2026-12-22 22:50 cst: Reflectionbot (reflection ai
training crawler; 304MB of audio in 10.3h window above) fine
anywhere on the site for text, blocked on binary stuff (music
files and similar) — gains little crawling them, costs egress.
implemented server-side both boxes: every caddy site block
(ec2 52, cloudzy 103) gained marker `reflectionbot-binary` —
matcher header_regexp User-Agent (?i)Reflectionbot +
path_regexp binary extensions (audio/video/archives/pdf/wasm/
images/fonts/executables), respond 403. text/html/json allowed.
audio host also serves robots.txt disallowing Reflectionbot on
binary extensions. backup-first
(Caddyfile.bak-reflectionbot-20261222 both boxes), validate as
caddy user, reload, snapshots refreshed. verified live: bot UA
mp3 on audio host 403 0B, normal UA range 206, bot robots.txt
200, bot blog posts.json 200, bot blog/sigsegv html 200, bot
png/ico on cloudzy hosts 403. note: extensionless binary urls
(e.g. /img/<id> up-service) are not covered by the matcher —
follow-up if logs show bot traffic there. same policy
recommendation for other training crawlers (GPTBot, ClaudeBot,
CCBot etc): apply identical binary-only block when/if they show
up in logs at volume; not preemptively executed, oz call.
