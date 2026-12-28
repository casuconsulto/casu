# ec2 upsize

provenance twin: kb/provenance/ec2-upsize.md.

full spec: docs/ec2-upsize-spec.md. instance resize not executed; disk expansion executed (below).

current: t3.micro us-east-1 x86_64, 2 vcpu / 909MiB, disk 75GB gp3 (below), swap 4GB total. ram/resize decision still open — consolidation-to-one-box is the live question; any resize is gated on egress (kb egress) and is oz go + window, never automatic. arm shapes (t4g) are a rebuild/migration, not a resize. procedure for a resize: snapshot, verify elastic ip (auto-assigned ip changes on stop/start; dns + registry ssh_host must match after), stop, change type, start, growpart/resize2fs, verify imds/free/df/units/api health/panel, rollback = change type back (disk cannot shrink). downtime ~5-15 min, api host blinks.

egress reduction is a resize precondition: encode zstd/gzip + access logs both boxes (kb egress); resize fits the credit window only if egress stays at/under the free tier. re-measure after encode changes before any resize go/no-go.

disk expansion executed (30→75GB): vol-010c149746416639e gp3 30→75GB online, snapshot
snap-05f62a70b89a8ba4b taken first, growpart+resize2fs live,
df 72G total / 46G avail / 36% after adding /swapfile2.
swap now 4GB total (/swapfile + /swapfile2, both in fstab).
cost +45GB × $0.08 = +$3.60/mo; all-in micro ≈ $17.24/mo.
instance type unchanged t3.micro; ram/resize decision still
open, consolidation-to-one-box plan is the live question.

snapshots: none kept. the dec 23 pre-expansion snapshot and
the dec 2 aws-triggered snapshot of the old bouncer volume
were both deleted 2026-12-28 on oz's approval (~$1.95/mo
stored cost removed); verified zero self-owned snapshots in
us-east-1. pre-change snapshots get pruned promptly, not
left billing.
