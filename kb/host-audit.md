# host audit

provenance: oz 2026-12-20 15:33 cst spec+build approved. spec:
docs/audit-spec.md. workpath: host-audit.

collectors on server casu both hosts (ec2 api.casuconsulto.click/casu,
cloudzy casu-host.preview.casuconsulto.click), same server/app.py:
specs, memory, cpu, load, uptime, storage, storage-audit (where usage
sits: top dirs/largest files under scan roots), historical (series/
trends from stored results). independent: subset or full battery, one
failing never poisons others. partial preferred ad hoc (oz explicit);
full battery requestable but interface advises against; storage-audit
heavy, scheduled daily in-process, cached, ad hoc panel run
login-gated. cooldown + single-flight + walk budget host-side; cached
results labeled cached with age, never faked fresh.

store: per-host append-only audit-history.jsonl beside app.py
(CASU_AUDIT_STORE), 90d retention prune past size cap. cheap sample
set every 15m, specs + storage-audit daily; scheduler checks last-run
on start, missed day catches up once. endpoints: /audit.json (cached
latest + trends, never runs), /audit/run.json?collectors=load,memory
(or full), /audit/history.json?collector=load.

use: `casu audit` cached latest both hosts; `casu audit cloudzy
load,memory,storage` partial run preferred; `casu audit both full`
advised against. panel host audit section: viewer layer over
captured data (oz 2026-12-20 23:25 cst) — `src/audit-viewers.js`
registry (gauge/trend/facts/bars/tree/treemap/series/raw),
per-collector default + selectable viewers, human units, contained
sparklines, hatch+label never color alone; storage-audit treemap
default with tree explorer alternative. run from panel per
collector, selected subset, partial preset, or full battery
(heavy login-gated, advised against). hosted server embeds live
audit json, same viewer code renders client-side; no python
markup mirror. collapsed/search/mobile stacked cards.

live registry/doctor (same lane): doctor facts are vm-local, so
`casu publish-doctor` computes status+doctor on vm, publishes over ssh
to both hosts, server casu serves /registry-doctor.json, panel
fetches at request time. generated_at/age labeled, stale after 2h,
build snapshot fallback only labeled stale/unavailable. hourly
maintenance cron publishes + rag reindex fallback + cloudzy watch.

pitfall: host audit ≠ casu audit log (audit/audit.jsonl, casu
actions). names stay distinct in code and panel.

daemon trim (oz 2026-12-23 01:35 cst "we definitely don't need
most of those daemons"): ec2 disabled+masked multipathd
(single nvme, ~19mb), snapd + amazon-ssm-agent (only snap was
ssm, ~28mb; recovery route is instance-connect/console per
kb/hosts, ssm session manager no longer available until
re-enabled), fwupd, udisks2, ModemManager, acpid; disabled
irqbalance, networkd-dispatcher (no scripts), motd-news /
update-notifier / fwupd-refresh / snapd.snap-repair timers.
cloudzy already had snapd/multipath/udisks/ModemManager masked;
disabled same noise timers, masked fwupd. kept ssh, tailscale,
cron, journald, chrony/timesyncd, rsyslog (syslog used in
incidents), polkit, dbus, logind, resolved, networkd, udevd,
getty/serial console, qemu-guest-agent (cloudzy provider),
unattended-upgrades + apt-daily timers. all reversible:
systemctl unmask + enable --now. freed ~57mb resident on ec2
(sum MemoryCurrent pre-disable); verified 0 failed units both
boxes, api/tunes 200, infra 302.
