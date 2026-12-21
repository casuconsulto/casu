# ec2 upsize — spec

status: spec only, oz 2026-12-20 ~18:15 cst ("yeah" to spec with
candidate types costed against $0.69/day incl disk + egress). no
resize executed by this document; execution is a separate oz go.
kb: ec2-upsize. related: kb cloudzy-migration (waves/guardrails),
kb hosts (boxes/keys), docs/tabula-rasa.md.

## 1. budget (oz-reported, 2026-12-20)

- aws free plan: 162 days remaining; started ~18 days ago.
- credits: $119.96 total, $112.04 remaining, $7.96 used over 18d.
  (oz corrected an earlier $199.96 misread to $119.96.)
- current burn: $7.96 / 18d = **$0.44/day**.
- sustainable budget: $112.04 / 162d = **$0.6916/day ≈ $21.04 per
  730-hour month** = 1.56x current burn, landing at ~$0 on day 162.
- goal (oz): everything needed + a little extra room (kinesys-class
  work named) and still stretch the full 162 days.

model validation: current shape priced below (t3.micro + 30GB gp3 +
public ipv4) = $13.64/mo = $0.448/day, against observed $0.442/day.
the model reproduces the actual burn within ~1%, so candidate
totals are trustworthy at that level; egress/surplus are the
unmodeled variance (§5).

## 2. current state (verified live 2026-12-20 ~18:16 cst)

via `casu ssh ec2`, imds + host reads; instance id deliberately not
recorded in git (kb hosts: console is the record).

- **t3.micro, us-east-1 (us-east-1c), x86_64**, 2 vcpu, 909MiB ram.
- disk: 30GB nvme root, 23GB used, 5.3GB free (82%). music-audio
  alone is 12.5GB of the used space (kb cloudzy-migration).
- memory: 685MB used, 223MB available, **swap 1092MB of 2047MB
  used** — the box is already swapping under its current load.
- load 0.13/0.10/0.09, up 16d, 59 services running.
- role: api/mcp/bidipoqo/audio/add/bownser/archive/tcpbot/relay/
  gigglebitch/kinesys/tunes + server casu (kb hosts).

cloudzy same moment: 1 core, 961MiB, 656MB used, 304MB available,
swap 815MB used, load 1.66/2.10/2.21 (cpu-saturated + thrashing),
disk 19GB/24GB used, `/srv` 11GB.

combined resident working set ≈ 685 + 656 = **~1.34GB**, plus
~1.9GB of swap in use across both boxes. that is the number the
upsize has to hold, minus dedupe (infra x3, casu-host on both,
preview counterparts) and minus heavy work that stays delegate
(ransom corpus, 343-harness, deck-edge, player/kinesys renders).

## 3. rates (us-east-1, linux on-demand, checked 2026-12-20)

instance $/hr: t3.micro .0104, t3.small .0208, t3.medium .0416,
t3a.small .0188, t3a.medium .0376 (amd, x86_64, ~10% under t3),
t4g.small .0168, t4g.medium .0336 (graviton **arm64**).
ebs gp3 $0.08/GB-month; gp2 $0.10. public ipv4 $0.005/hr
($3.65/mo, charged attached or idle). egress: first 100GB/mo free
account-wide, then $0.09/GB. snapshots $0.05/GB-month stored.
burstable surplus cpu (unlimited mode, the t3/t3a/t4g default):
$0.05/vcpu-hour t3/t3a, $0.04 t4g, only for 24h-average usage
above baseline that earned credits cannot pay back.

sources: aws t3 instance page + price-list-derived tables read
2026-12-20 (instances.usage.ai burstable table, updated
2026-12-20; whichvm t3a family). re-verify in console pricing
before execution; rates move.

## 4. candidates costed over 162 days

all-in = instance + gp3 disk + 1 public ipv4, egress assumed
inside the free 100GB/mo (§5 sensitivity). budget line $112.04.

| shape | ram | $/mo | 162d | credits last | verdict |
|---|---|---|---|---|---|
| t3.micro + 30GB (current) | 1GiB | 13.64 | 72.66 | 250d | fits, no capacity |
| **t3a.small + 40GB** | 2GiB | **20.57** | **109.58** | **166d** | **fits, $2.46 spare** |
| t3a.small + 50GB | 2GiB | 21.37 | 113.84 | 159d | over by $1.80 |
| t3.small + 30GB | 2GiB | 21.23 | 113.09 | 161d | over by $1.05 |
| t3.small + 40GB | 2GiB | 22.03 | 117.35 | 155d | over by $5.31 |
| t4g.small + 50GB (arm rebuild) | 2GiB | 19.91 | 106.06 | 171d | fits, $5.98 spare |
| t4g.small + 60GB (arm rebuild) | 2GiB | 20.71 | 110.32 | 165d | fits, $1.72 spare |
| t3a.medium + 40GB | 4GiB | 34.30 | 182.67 | 99d | over by $70.63 |
| t3.medium + 40GB | 4GiB | 37.22 | 198.22 | 92d | over by $86.18 |
| t4g.medium + 40GB (arm) | 4GiB | 31.38 | 167.12 | 109d | over by $55.08 |

readings:

- **4GiB does not fit the credit window in any family.** cheapest
  4GiB (t4g.medium) exhausts credits around day 109, leaving ~53
  days to pay cash or downsize. a medium-then-small blend does not
  rescue it: with 40GB disk, every t3a.medium day costs ~$0.45
  more than t3a.small, and the small-only plan already spends all
  but $2.46 — so ~5 medium days is all the slack there is.
- **2GiB x86 fits only as t3a.small with disk held at 40GB**, and
  the margin ($2.46 over 162d) is thinner than one month of
  egress overage. t3.small (intel) misses by $1-5; the amd t3a is
  the same shape 10% cheaper and is a stop/change-type/start on
  the existing instance, no rebuild.
- **t4g.small is the comfortable fit** ($5.98 spare at 50GB) but
  arm64 cannot be a resize of an x86 instance: new instance, new
  ami/arch, every binary/native dep re-verified (node/bun/python
  fine; anything prebuilt x86 breaks), ip/dns cutover, old box
  decommission. that is a migration project, not an upsize, and
  it lands in the same weeks as the cloudzy waves.
- disk: 40GB is enough for the consolidation as scoped. ec2 used
  23GB + cloudzy non-heavy `/srv` ≈ 2.4GB (11GB minus ransom
  6.1GB, 343-harness 2.6GB, deck-edge 0.5GB, which stay
  delegate/vm per kb cloudzy-migration) ≈ 25.4GB, ~14GB free.
  ebs only grows, never shrinks, and grows online; start 40GB,
  grow later only on evidence. 50GB now spends the whole margin
  on empty space. freeing/relocating music-audio (12.5GB) is the
  alternative lever, oz call, not assumed.
- cpu: small and medium have the **same** baseline (20%/vcpu =
  0.4 vcpu sustained, 24 credits/hr). medium buys ram only.
  cloudzy load ~2.1 on 1 core is saturation + swap thrash, not
  2.1 cores of real demand; ec2 load is 0.13. merged sustained
  cpu is the real unknown and the surplus meter is the risk (§5).

## 5. variance the table does not include

- **egress: MEASURED 2026-12-20 ~20:33 cst, assumption false.**
  vm `~/.aws` default (us-east-1) works: sts ok (iam user),
  ec2/cloudwatch readable; cost explorer denied ("user not
  enabled for cost explorer access"), so billed
  data-transfer-out and credits are not api-readable here —
  oz console numbers in §1 stand. cloudwatch NetworkOut,
  running t3.micro (launched 2026-12-04): **80.3GB in 16.14d
  = 4.98GB/day = ~149GB/30d**, ~49GB/mo beyond free 100GB =
  **$4.44/mo = $23.97/162d**. last 7d hotter: 42.9GB,
  6.13GB/day, ~184GB/30d, $7.55/mo overage. december
  month-to-date both instances 80.4GB, still under free
  100GB, which is why observed burn matched the no-egress
  model; at lifetime rate december ends ~134GB. NetworkOut
  is an upper bound on billed egress (intra-region/aws
  traffic differs), magnitude settles it regardless.
  consequence: t3a.small+40GB true all-in ≈ $25.01/mo,
  $133.55/162d, credits last ~136d, over budget by $21.51
  (last-7d rate: ~121d). egress is owed regardless of
  upsize — staying t3.micro fits credits ($18.08/mo with
  overage) but holds no cloudzy merge. fitting the window
  now requires egress reduction (identify top source,
  cloudfront/cache, move heavy serving delegate), a
  cheaper shape, or accepting cash after ~day 136.
  merging cloudzy serving onto ec2 adds its egress on top.
  also verified same pass: surplus cpu charged 0 to date,
  one 20GB snapshot kept (~$1/mo), elastic ip count 0
  (auto-assigned ip — §6.4 warning is live).
- **surplus cpu**: sustained 0.1 vcpu above baseline = $3.65/mo.
  mitigations: weekly check of cpu credit balance /
  CPUSurplusCreditsCharged, budget alarm at 50/80/100% of the
  $0.69/day pace, standard mode as the hard cap if surplus
  appears (throttles to baseline instead of billing — protects
  credits, risks latency; oz call if it ever triggers).
- **snapshots**: a kept 30GB snapshot ≈ $1.50/mo. take the
  pre-resize snapshot (§6), delete it after verification week.
- taxes/fees, other services on the account: unmodeled, assumed
  small; the $2.46 margin does not cover surprises, which is why
  the alarm + weekly pace check are part of the spec, not garnish.
- credit eligibility: assumed credits offset ec2/ebs/ipv4/egress
  as they have for the first 18 days (burn model matches).
  reserved/savings plans excluded: 1-year commitment outlives the
  162-day window and credit treatment is unverified. spot
  excluded: interruption on the canonical api host.

## 6. resize procedure (when oz says go; not executed here)

t3.micro → t3a.small + root volume 30GB → 40GB gp3.

1. pre: announce window (api host: mcp/bidipoqo/tunes/kinesys
   front all blink). confirm console access (oz logged in
   2026-12-20, proven). read egress + credit pace (§5 owed).
   budget alarm set. snapshot root volume, tag with date.
2. stop instance (not terminate). downtime starts. expected
   total blink ~5-15 min: stop, change type, modify volume,
   start, services up. ebs volume modification can also be done
   running; do it stopped in the same window, one blink total.
3. change instance type t3.micro → t3a.small. modify root volume
   to 40GB gp3 (convert gp2→gp3 in the same modify if it is gp2).
4. start. public ip: if it is an elastic ip it survives; if
   auto-assigned it changes on stop/start — **verify which before
   stopping**; dns for api.casuconsulto.click + registry ssh_host
   (ubuntu@54.204.96.124 in casu ssh list) must match after.
   allocating an eip first is the safe move if none exists
   (same $0.005/hr either way).
5. grow filesystem: `growpart` + `resize2fs` (or xfs_growfs) —
   volume bigger does not mean filesystem bigger.
6. verify: imds instance-type = t3a.small, free shows ~2GiB,
   df shows 40GB, swap pressure drops, units running count back
   to ~59 with 0 failed, api.casuconsulto.click/casu health,
   casu ssh ec2, panel ec2 source live, doctor hosting green.
7. rollback: stop, change type back to t3.micro, start (disk
   stays 40GB — ebs cannot shrink; rollback cost is the disk
   delta $0.80/mo, acceptable). snapshot restore only if the
   volume itself is damaged. delete pre-resize snapshot after
   one clean week.
8. after: update kb hosts box line (2 core / 2GiB / 40GB),
   tabula-rasa stage notes, audit specs collector will show the
   new shape; watch credit pace weekly against $0.69/day.

arm alternative procedure is out of scope here; if oz picks t4g,
it gets its own migration spec (new instance, arch audit of every
unit, dns cutover, old-box decommission) sequenced against the
cloudzy waves, not folded into this resize.

## 7. recommendation

**t3a.small + 40GB gp3, resize in place — shape stands,
credit fit does not.** it is the only x86 shape that holds
the merged working set (~1.34GB resident + dedupe headroom
+ kinesys-class extra room in the freed swap pressure), no
rebuild, one short downtime window. but measured egress
(§5) puts true cost $133.55/162d against $112.04 credits:
resize only with an egress plan or accepted cash tail. honest edges: 2GiB is consolidation without
growth — heavy work stays delegate, and if merged ram or egress
proves hotter than modeled, the exits are (a) accept some cash
after credits, (b) t4g rebuild for the cheaper shape, or
(c) medium for a bounded season knowing credits end ~day 99.
4GiB comfort for the full 162 days is not purchasable with these
credits; that is arithmetic, not preference.

owed oz: go/no-go + window, now with egress measured (§5):
pick egress reduction, cheaper shape, or cash after ~day 136.
elastic ip: none exists, allocate before stop (§6.4).
