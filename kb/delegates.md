# delegates

provenance twin: kb/provenance/delegates.md.

casu maintains delegate network, capabilities, live status, routing policy, what/when delegate. delegation library/service implements execution. heavy renders never ec2 by accident; vm is a delegate candidate. kinetic video: explain, workpath, route vm/delegate, verify artifact, audit.

cloudzy counterpart live (casu-host.preview, read-only, source-labeled); move cloudzy to ec2 plan only, payment unreliable, execute on trigger/oz go: waves static previews -> preview services -> canonical+shim set -> heavy delegate, ec2 guardrails 2core/909MiB, preview counterparts before switch, per-property dns/switch rollback. kb: cloudzy-migration. workpath: cloudzy-to-ec2. verb: casu cloudzy.

delegate model v1 (docs/delegate-model-spec.md): cloudzy delegate (/srv/projects/casu-delegate/delegate.mjs, hourly systemd timer casu-delegate) reports disk/services/applied-registry as typed signed (ed25519, key generated on host, public pinned snapshots/delegate-keys.json) timestamped evidence-hashed redacted report v1. vm ingest/doctor/spot-check: `casu delegate status|doctor|ingest [cloudzy|ec2|both] [--spot] [--no-refresh] [--json]` (status/doctor judge cached latest per host, ingest pushes desired + delegate re-observes over ssh then fetches/caches; standalone `node src/delegate.js ingest --host <h> --spot` same core, maintenance cron route). percentages whole. doctor flags no-report/stale/desired-stale/divergence/extra/disk-low/spot-mismatch/bad-signature. divergence baseline (spec divergence-baseline): known divergences recorded in snapshots/delegate-divergence-baseline.json with reason/owner/expiry (max 45d); ingest reports diff only — ok means no new and no expired, acknowledged counted not listed, resolved named once, new/expired named in full; `--full-divergence` is the old full-list escape hatch. baseline edits are deliberate, never auto-acknowledged. no public surface, no canonical flip; mcp exposure discussion only.

ec2 delegate: same shape second host — /home/ubuntu/casu-delegate/delegate.mjs, hourly systemd timer casu-delegate (User=ubuntu, --delegate ec2 --host ec2), ed25519 key generated on host 0600, public pinned snapshots/delegate-keys.json (key_id 447d39c5e0087d80). desired manifest = 15 ec2 registry entries; unit names derived from registry unit/unit_file/sync_sets *.service (never guessed from project name — blog-api->blog, casu-api->casu), all 15 units named. ingest now pushes current desired + delegate re-observes before fetch (`casu delegate ingest both --spot`, --no-refresh fetches standing report), so hourly doctor judges current desired; timers still report hourly if vm/cron down. hourly ingest both wired into casu-maintenance-hourly step 5 (updated in place, not duplicated). delegate-extra informational: ec2 20 running units not in desired (preview instances + unregistered archive/bidipoqo/bouncer/casu-mcp/kinesys/tcpbot/caddy etc), cloudzy 8. no canonical flip, no public surface.

phantom preview hosts: a manual `preview_host` with no caddy vhost and no preview origin is not a surface — wildcard `*.preview` dns resolves, caddy closes unknown sni (curl 000, same as a nonexistent label), so registry `preview_host` is set only for real vhosts. delegate spot-check samples manifest-declared verify/health urls (spot_urls in desired/applied), never a bare manual preview_host.
delegate list (enumeration verb): `casu delegate list [--no-probe] [--timeout-ms n] [--json]` lists delegates and capabilities — fetch instances (planned per spec, registry-recorded, and peers the local instance advertises; reachable ones capability-probed live with short timeout: presence, version, kinds, capabilities, breaker/wall state; unreachable named with the error, never hidden) plus host-report delegates (cloudzy/ec2 presence from cached signed report age). tailnet peers included when `tailscale status` carries a peer table here, named unreadable when it does not. knowledge surface, not a delegation trigger: status|doctor|ingest still judge host reports, fetch submit is the trigger. declared as delegate.list in src/fetch-operations.js (tri-surface declaration, kb fetch); implementation src/delegate-list.js, separate because src/delegate.js ships standalone to delegate hosts.

delegate invariant: the system only relays messages to
delegate instances and enumerates/queries instances for
capabilities. consumers find a delegate advertising the
capabilities they need and ship it a control message plus
payload. the delegation system knows nothing about the
logic or structure of its consumers — it is infrastructure
for communication and discovery, ferrying bytes blissfully
ignorant; individual properties may vendor their own
specific extensions on top. tailnet presence is itself a
strong trust signal, not something needing heavy discovery
gating; candidate-only discovery is the local-network case.
