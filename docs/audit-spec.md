# casu host audit — spec

status: oz approved build 2026-12-20 15:33 cst (spec first, then build;
supersedes spec-only). hosts ec2 + cloudzy first, vm later. kb: host-audit.
workpath: host-audit.

## 1. purpose

answer "what is this host, how loaded is it, where did the disk go, and
how is that trending" from casu, per host, without ssh archaeology and
without hammering prod. audit is read-only inventory/measurement; it
never mutates hosted work, never reads env values, process args, log
content, or secret material. names/sizes/counts/timestamps only, same
public-summary boundary as server casu (kb server).

not the casu audit log: `audit/audit.jsonl` records casu actions.
host audit records host measurements. distinct names in code
(`host-audit`, collectors) so the two never merge.

## 2. collectors

each collector is independent: own id, cost class, cooldown, schedule,
result schema, history series. any subset runs; a failing/slow
collector never blocks or poisons the others (error recorded per
collector, others still return).

| id | measures | cost | cooldown | schedule |
|---|---|---|---|---|
| specs | cpu model/cores, mem total, disk total, kernel, os, python, boot time | cheap | 1h | daily + on start |
| memory | mem total/available/used, swap, available ratio | cheap | 60s | 15m sample |
| cpu | usage % (proc/stat delta), per-core count, steal/iowait when present | cheap | 60s | 15m sample |
| load | loadavg 1/5/15, load/core, runnable/total tasks | cheap | 60s | 15m sample |
| uptime | uptime seconds, boot time, unit running/failed counts | cheap | 60s | 15m sample |
| storage | disk total/used/free + free ratio per filesystem root | cheap | 60s | 15m sample |
| storage-audit | where usage sits: top dirs by bytes under scan roots, largest files, file/dir counts, per-root totals | heavy | 6h ad hoc | daily, cached |
| historical | series + trends derived from stored results: last, previous, 1h/24h/7d deltas, sparkline points | cheap (derived) | 60s | on read |

historical is a collector like the others (runs, timestamps, subset
membership) but reads the store instead of the host.

## 3. run modes

- partial (preferred ad hoc, oz explicit): named subset, e.g.
  `casu audit cloudzy load,memory,storage`. cheap collectors run
  fresh subject to cooldown; cached-within-cooldown results return
  labeled `cached` with age, never presented as just-run.
- full battery: every collector incl. storage-audit. requestable ad
  hoc, but every interface advises against it (panel copy + cli
  warning): heavy walk + full sample set is for incidents/migration
  checks, not routine. panel gates full battery + ad hoc
  storage-audit behind the passcode/passkey session; cheap partial
  runs are public but cooldown/single-flight bound (see §6).
- scheduled: in-process scheduler on each host (server/app.py thread,
  no new systemd timer to deploy/drift): cheap sample set every 15m,
  specs daily, storage-audit daily. scheduler checks last-run in the
  store on start, so restarts do not re-run heavy work early and a
  missed day catches up once, not in a burst.

## 4. store / retention

per-host append-only jsonl beside server casu
(`CASU_AUDIT_STORE`, default `audit-history.jsonl` next to app.py):
one record per collector run `{ts, host_label, collector, trigger,
duration_ms, ok, values{...scalar series fields}, detail{...}}`.
scalar `values` are the trendable series; `detail` carries the rich
payload (top dirs etc.) for latest-result rendering.

retention: 90 days, pruned on write when the file passes a size cap;
storage-audit detail kept for latest + daily records only within
retention (its records are the big ones). store is host-local truth
for history; losing it loses trends, never current state (collectors
re-measure). no cross-host store v1; panel/cli gather both hosts and
label source. vm host later = same collector contract, vm adapter.

## 5. endpoints (server casu, both hosts)

- `GET /audit.json` — latest cached result per collector + last-run
  timestamps + trend summary. never triggers a run.
- `GET /audit/run.json?collectors=load,memory` — run subset
  (cooldown/single-flight/budget enforced server-side; skipped
  collectors return cached labeled). `collectors=full` = battery.
  GET because server casu is read-only v1 and run = bounded
  measurement refresh, not mutation of hosted work; the panel is the
  gated surface for heavy runs (§3), and host-side budget (§6) is the
  real protection, not method choice.
- `GET /audit/history.json?collector=load&limit=96` — series points.
- `GET /registry-doctor.json` — live registry/doctor source for the
  panel (item 2, same server): vm casu computes status+doctor from
  vm-local facts (source dirs, git, gh — facts only the vm has),
  publishes over ssh to both hosts (`casu publish-doctor`, hourly
  maintenance cron), server casu serves it, panel fetches at request
  time. payload carries `generated_at`; age labeled everywhere;
  stale threshold 2h; snapshot is fallback only, labeled
  stale/unavailable, never presented current.

## 6. budget / caching (never hammer prod)

- single-flight per collector: concurrent run requests share one run.
- cooldown per collector (§2): inside cooldown, cached result +
  `cached:true` + age; no re-measure.
- storage-audit walk budget: scan roots only, symlinks not followed,
  entry cap + wall-clock cap (partial result labeled `partial:true`
  with reason), largest-files list capped, depth-capped dir rollup.
- cheap sample schedule 15m is the trend cadence; panel reads are
  cache reads. panel fetch cache 5s like live bundles.
- run responses carry `duration_ms` per collector so cost is visible
  and regressions are data, not vibes.

## 7. panel component

infra admin panel section "host audit — ec2 + cloudzy", collapsed by
default with count badge (collectors with data / total), global +
section search/filter like every section. per host, per collector
card (stacked labeled cards on mobile, no sideways scroll, page
mobile-width):

- collector id + cost class label (cheap/heavy, shape+text, never
  color alone — protanomaly rule)
- last-run timestamp + age + trigger (scheduled/ad-hoc/panel)
- latest headline values + trend: delta vs previous and vs 24h with
  ▲/▼/● shape + signed number, sparkline text bars + numeric range
- run button per collector (partial preferred copy); storage-audit
  and full-battery buttons carry the advise-against copy and require
  login (session), stated on the button/section, not discovered by
  failure
- full battery button present but de-emphasized with warning text
  (oz: requestable, interface advises against)
- errors/stale shown as ▲ labeled states with reason, never blank

run results update the section in place (fragment swap) + status
line; no full page reload required. owed: oz device/mobile eyeball
after deploy (proof level curl/jsdom until then).

viewer layer (oz 2026-12-20 23:25 cst, after screenshot of raw
key=value cards): data captured separate from viewers.
`src/audit-viewers.js` is a unified viewer registry — gauge,
trend, facts, bars, tree, treemap, series, raw — patterns extracted
once, collectors declare default + selectable viewers over the same
captured data (storage-audit: treemap default, tree/bars/facts/raw;
memory/cpu/load: gauge; specs/uptime: facts; storage: bars;
historical: series). human units everywhere, contained svg
sparklines, hatch patterns + labels (never color alone). one
implementation two runtimes: server-rendered snapshot + same
functions inlined client-side; hosted preview-server embeds live
audit json only (no python markup mirror), run endpoint returns
data and the section re-renders. run controls: per-collector,
selected subset (checkboxes), partial preset, full battery —
existing gates unchanged (full/storage-audit login-gated).

## 8. cli

- `casu audit [ec2|cloudzy|both] [collector,...|full] [--json]`
  default both hosts, cached latest (no run) unless collectors named.
  full prints the advise-against warning before running.
- `casu publish-doctor [--json]` vm-computed registry/doctor publish.
- `casu cloudzy watch [--json]` tripwire report (item 4): thresholds
  vs current + audit-history sustained/trend inputs; near/fired
  labeled; payment-failure signal = host unreachable/suspension
  symptoms + oz notice (no billing api exists; named honestly).

## 9. cloudzy watch feed

watch thresholds (kb cloudzy-migration): load/core >2 sustained 24h
with failures (audit load series = sustained proof, not one spike),
disk free <10% (storage series projects days-to-threshold), mem
available <10%, failed units >0, host unreachable >1h, payment
failure/suspension notice. tripwire levels ok/watch/near/fired with
distance-to-threshold per signal. plan doc stays kb
cloudzy-migration; no migration execution from watch, ever — report
only, execution is oz go on a named wave.

## 10. proof bar

tests: collector units (fixture proc/disk), cooldown/single-flight,
subset/full, storage-audit budget/partial, history/trend math,
registry-doctor stale labeling, panel render (collapsed/search/
mobile classes, advise copy, shape labels), preview-server injection
+ run gating. live: deploy casu-api + casu-host-cloudzy + infra
preview then canonical (already canonical, normal ship, no flip),
token/curl verify, panel counts match `casu doctor` same moment,
audit run partial on both hosts + storage-audit cached daily record
present. device eyeball owed oz.
