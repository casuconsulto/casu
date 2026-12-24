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
  (`lazy: {mode, idle_eviction, reason}`; mode `always-on`
  requires reason).
- doctor flags `always-on-undeclared`: registry projects
  with a service and no laziness declaration. aggregated,
  advisory; the fix is a declaration or a collapse, not a
  bigger box.
- env duplicates (same property × dev/preview/prod
  processes) collapse to one process, env from host suffix,
  per-env data dirs — see one-box consolidation spec.
- idle polling stays metered (AGENTS.md); laziness extends
  it: idle work and idle residency both cost.
