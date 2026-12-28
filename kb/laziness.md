# laziness

provenance twin: kb/provenance/laziness.md.

laziness is the default backend design pattern. nothing
loaded at once, ever: no always-on process per property, no
eager module graph, no resident working set for idle
surfaces. on-demand spin-up, lazy modules, idle eviction,
socket activation / shared multi-tenant host process,
static-first where the surface allows it. memory budget per
tenant; idle means not resident.

frontend is the exception: the browser can handle eager
loading, so ui may load up front where that serves the
interaction. backend never gets that excuse — resident ram
on a 1gb box is the scarce resource, and dozens of idle
15–35mb services are how it runs out.

consequences:

- new backend surface declares its laziness shape at intake
  (kb/intake.md): shared-host tenant, on-demand unit with
  idle shutdown, or static. a dedicated always-on process
  needs a named reason (stateful worker, auth boundary,
  latency-critical) recorded in the registry manifest
  (`lazy: {mode, idle_eviction, reason, evidence, cap_mb}`;
  mode one of `static` / `lazy-module` / `socket-activated`
  / `always-on` — S/L/K/A in the one-box spec; `always-on`
  requires reason naming the held thing). driver manifest
  schema validates the same shape.
- doctor flags `always-on-undeclared` /
  `always-on-unjustified` / `always-on-invalid-mode`:
  registry projects with a service and no (valid, justified)
  laziness declaration. aggregated, advisory; the fix is a
  declaration or a collapse, not a bigger box. all 46
  service entries classified: 14 static, 26 lazy-module,
  2 socket-activated, 4 always-on with named reasons.
- env duplicates (same property × dev/preview/prod
  processes) collapse to one process, env from host suffix,
  per-env data dirs — see one-box consolidation spec.
- idle polling stays metered (AGENTS.md); laziness extends
  it: idle work and idle residency both cost.

## consolidation wave 2026-12-28 (oz go)

before: 702mb used / 207 available / swap 1089mb / 48 units.
after: 644 used / 264 available / swap 773 / 45 units (43 at
socket-idle trough; bgutil/archive wake on demand).

- retired duplicates: preview-host (caddy preview vhosts
  8013→host-router 8145, same /srv/preview root, byte-checked),
  casu + casu-preview standalone (tenant already serving;
  audit scheduler extracted to casu-audit.timer 15m oneshot,
  casu 0e7e1b1), stray dec-25 duplicate lazy hosts killed.
  rollback: caddyfile.bak-consolidate-20261228 + enable units.
- socket-activated + idle-exit 10m: bgutil-pot (:4416),
  archive (:8014) via proxy units, wake verified. kinesys /
  casu-dl / tunes-add blockers named in lane report, still
  always-on.
- caddy capped: GOMEMLIMIT=128MiB + MemoryHigh=160M drop-in
  (no MemoryMax, Restart=no), reload verified.
- lazy-node: heap-pressure eviction 80mb, recycle gate 96mb,
  max resident 6h, per-tenant load/evict/heap logging +
  accounting (deploy-budget f9f8db0, driver-deployed,
  token-verified). suspect pinned player delta rebuild +
  dashboard resident-forever; logging attributes next growth.
- lazy-python: ASGI tenants; tasks onboarded cap12 both envs,
  proof handle /lazy-py/tasks health prod 47 / preview 1,
  canonical /tasks + units untouched — flip is oz's.
  budget/bidipoqo/up/archive verdicts in tenant-hosts README
  lane C. vault/mcp/gigglebitch stay isolated.
- owed: tasks canonical flip + retire tasks/tasks-preview;
  player preview env-collapse arithmetic (pinned35+hot47);
  deck-edge cron stream-hash + interval (canonical script
  moved out of laplaya-remote, deck lane); kinesys/casu-dl/
  tunes-add socket shapes.
