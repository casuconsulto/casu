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

## spec'd next (quantified, not executed)

1. library.json etag/304 + poller conditional request or longer
   interval (retention-pond app.py; consumer is cloudzy player
   undici fetch, no cache headers today): remaining wire
   166KB × 1,850/d ≈ 9.2GB/mo → ~0 when unchanged.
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
