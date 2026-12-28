# provenance: egress

twin of kb/egress.md. node body states the canon clean; this file carries origin and evidence.

## moved from kb/egress.md (2026-12-23 cleanup)

provenance: oz 2026-12-20 20:38 cst "need to absorb cloudzy. need
to reduce egress". measured same evening; resize/migration not
executed, no dns/canonical flips.

- `enp1s0 TX 17.63GB since boot 2026-12-12 23:10 utc, 8.14d` — cloudzy baseline window

- root cause found: **no compression anywhere** (0 `encode` in
  either Caddyfile) and **no access logs** (/var/log/caddy empty
  both boxes), so egress was unattributable and text/json shipped
  raw.

- `## implemented 2026-12-20 (safe wins, both boxes)`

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

- `## library pubsub (implemented 2026-12-20, oz: "pubsub")`

oz rejected etag-polling as end state: no polling library.json,
caps design.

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

- `fixed 2026-12-22:` — /blog/posts.json poller

verified live: poll at 04:40 utc dec 23
returned 304, 0 bytes. commits blog dfef770, casu-gitlog 0fe6b96.

- `## steady offenders audit 2026-12-22 (ec2 caddy log, 10.3h window)`

fixed 2026-12-22 (deploy-budget f452d1f+378e9c5, driver service
deploy, tokens budget-ut2jucqqtlv6zjrutg3tkks4qe +
budget-fub4klpcav3oqyed77r3tfo2m4): html no-cache+etag

verify (shell INM returned full 4.7MB), fixed + tested.
verified live: font/og/hashed tiers, shell+lexicon INM 304 0B,
canonical wordspace .git/config 404 75B. tests toggle+ingest
69 ok; full suite 221, 1 pre-existing registry failure
(metapoiesis no box channels). spec'd-next #2/#4 above are
done for the ec2 ssr layer; cloudzy preview statics unmeasured.

- `## reflectionbot binary block 2026-12-22`

- `oz policy 2026-12-22 22:50 cst:` — Reflectionbot binary block

backup-first
(Caddyfile.bak-reflectionbot-20261222 both boxes), validate as
caddy user, reload, snapshots refreshed. verified live: bot UA
mp3 on audio host 403 0B, normal UA range 206, bot robots.txt
200, bot blog posts.json 200, bot blog/sigsegv html 200, bot
png/ico on cloudzy hosts 403.


- `snapshot prune 2026-12-28:` both ebs snapshots deleted on
  oz approval (see provenance/ec2-upsize); credit math in
  kb/egress now the prune case (~140d credits, ~$12 tail).
