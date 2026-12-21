# ec2 upsize

provenance: oz 2026-12-20 ~18:12-18:15 cst, aws free-plan credits
$119.96 total / $112.04 remaining / $7.96 used in 18d, 162 days
left, budget $0.6916/day ≈ $21.04/mo; spec requested, resize not
executed. full spec: docs/ec2-upsize-spec.md.

current verified live 2026-12-20: t3.micro us-east-1 x86_64,
2 vcpu / 909MiB / 30GB (23 used), swap 1092MB used, load 0.13.
cloudzy same moment 1 core / 961MiB / load ~2.1 / `/srv` 11GB.
combined resident ~1.34GB.

recommendation: **t3a.small (2GiB) + 40GB gp3**, in-place resize,
$20.57/mo all-in (instance + disk + public ipv4), $109.58 over
162d, $2.46 spare. only x86 shape that fits; t3.small misses by
$1-5, 50GB disk misses by $1.80. 4GiB (any family) exhausts
credits ~day 92-109 — not purchasable for the full window.
t4g.small arm fits comfortably ($19.91/mo at 50GB) but is a
rebuild/migration, not a resize; own spec if oz picks it.

risks named in spec: egress beyond free 100GB/mo (+50GB/mo =
$23.97/162d, busts everything — read console egress before go),
burstable surplus cpu ($0.05/vcpu-hr above 0.4 vcpu baseline;
small and medium share the same baseline, medium buys ram only),
snapshot kept ≈ $1.50/mo. budget alarm + weekly credit-pace
check against $0.69/day are part of the plan.

procedure summary: snapshot, verify elastic ip (auto-assigned ip
changes on stop/start; dns + registry ssh_host must match after),
stop, change type, volume 40GB gp3, start, growpart/resize2fs,
verify imds/free/df/units/api health/panel, rollback = change
type back (disk cannot shrink). downtime ~5-15 min, api host
blinks. execution is oz go + window, never automatic.
