# cloudzy counterpart + cloudzy-to-ec2 migration

provenance: oz 2026-12-19 17:16-17:22 cst plan-now/execute-on-trigger, payment unreliable; stage4 oz approved order 17:29 cst.

counterpart: same `server/app.py` read-only inventory both hosts, source-labeled. ec2 `api.casuconsulto.click/casu/{status,structure,processes,stores,logs,units}.json` (+ `/casu-preview`), cloudzy `casu-host.preview.casuconsulto.click/{...}.json` preview property only, no canonical. GET/HEAD only; names/sizes/mtimes/rss/unit names only — env values, process args, log content, secret values never read. panel/doctor/problems carry ec2/cloudzy source labels; doctor hosting per project, problems live adapter per host (host-overloaded/memory-low/unit-failed kinds).

capacity verified live 2026-12-19 ~17:49 cst: ec2 2 core, MemTotal 931292 kB (~909MiB), MemAvailable ~279MB, disk 30.1GB/~5.8GB free, load ~0, 59 units running 0 failed. cloudzy 1 core, MemTotal 984532 kB, MemAvailable ~305MB, disk 24.9GB/~5.3GB free, load ~2.6/core, 39 units running 0 failed, /srv/preview ~1.19GB, /srv/projects ~9.66GB (ransom db 318MB x2, tcpbot art sqlite 69MB). cloudzy cpu-saturated, not dying: no immediate migration execution proven.

guardrails (ec2): mem_available >=200MB, load/core <0.7, disk free >=15%, wave added rss <=100MB, wave added disk <=1GB, one wave at a time + 24h observation, heavy/render/stems vm/delegate never ec2 by accident.

waves: 0 counterpart+inventory+reconcile unregistered structure; 1 static/generic previews (+preview-host counterpart) ec2 caddy file serving; 2 preview services within rss budget; 3 canonical services + vercel-shim tenant set (one node process, moves as set), preview counterpart + store backup/restore proof first, per-property dns/switch oz authority; 4 heavy/delegate vm/delegate, ec2 thin front. rollback per property dns/switch back to cloudzy while retained; decommission only after all waves verified + oz call.

triggers (any fires execution planning with oz; none = parked): cloudzy payment failure/suspension notice; cloudzy unreachable >1h with ec2 healthy; cloudzy degrading (failed units, disk free <10%, mem available <10%, load/core >2 sustained 24h with failures); ec2 guardrails green 7d + preview counterparts token-verified (oz go/no-go wave2+); oz says execute named wave.

decision rules `casu-migration-v1` in `src/migration.js`: static first, preview counterpart before canonical, stateful store restore proof before switch, shim set together, heavy delegate, unregistered reconcile first, dns/canonical/secrets oz-authority never advisory-autonomous. casu delegate routing/registry decides route; piece delegation implements execution.

watch (oz 2026-12-20): `casu cloudzy watch` tripwire report, levels ok/watch/near/fired, distance-to-threshold per signal: payment-failure (no billing api; signal = suspension symptoms/unreachable + oz notice, named honestly), unreachable, load sustained (audit load series fraction >2 over 24h + failed units = fired; spike alone = watch), storage (free <20% watch/<15% near/<10% fired + days-to-fired projection from audit storage series), memory (<25/15/10%), failed units. hourly maintenance cron runs watch + publish-doctor + rag reindex fallback, surfaces near/fired only. watch reports only; migration execution oz go named wave, never automatic.

use: `casu cloudzy [--no-live] [--json]`, `casu cloudzy watch [--json]`, `casu workpath cloudzy-to-ec2`, `casu explain delegates`.
