# scriptable widget adapter

spec: specs/component-registry-generalization.md (scriptable
rendering). ios home/lock widgets via Scriptable, bootstrap +
manifest delivery:

- api `/casu/scriptable/*` on casu server: health (unauth,
  minimal), enroll + enroll/status (device secret), approve /
  revoke / pin / devices (admin bearer
  `CASU_SCRIPTABLE_ADMIN_TOKEN`), manifest.json + script/<id>/
  <version>.js (hmac-signed device token, scope
  scriptable:read, device must stay approved). unauth 401,
  unconfigured 503 fail-closed.
- enrollment: bootstrap generates device secret on-phone into
  scriptable keychain, enroll returns 6-digit pairing code
  (15 min, pending cap, rate cap); oz relays code, tacitus
  runs `casu scriptable approve <code>`; status then mints
  signed token into keychain. secret/token never in chat,
  logs, or bootstrap file.
- manifest pins version server-side; `casu scriptable pin
  sober-counts 0.9.0` is rollback, pin forward to restore.
  bootstrap caches script + meta in scriptable icloud folder
  (casu-widgets/), checks manifest each refresh, offline runs
  cache with failure note shown in widget.
- first payload sober-counts: start dates are private server
  config (`CASU_SCRIPTABLE_SOBER_SINCE`,
  `CASU_SCRIPTABLE_NICOTINE_SINCE`,
  `CASU_SCRIPTABLE_NICOTINE_NOTE_DATE/LABEL` via registry
  env_files), injected into auth-served script only; counts
  computed on-device at render from dates (2026-12-18 ruling).
  registry component carries no dates/counts.
- store `CASU_SCRIPTABLE_STORE` or ~/.cache/casu/
  scriptable-<base>.json mode 600 atomic; audit capped.
- cli `casu scriptable status|devices|approve|revoke|pin`;
  admin token file ~/.config/casu/CASU_SCRIPTABLE_ADMIN_TOKEN,
  base override `CASU_SCRIPTABLE_URL`.
- multi-widget (2027-01-01): one bootstrap, `args.widgetParameter`
  selects component id (default sober-counts). facts widgets get
  auth-gated `GET /scriptable/facts/<id>.json` (same device gate),
  manifest `facts_url`, bootstrap caches facts beside the script,
  passes `__casuFacts`/`__casuFactsNote`; only ok:true overwrites
  cache, failure serves cached + stale age note.
- status v1.0.0: registry-doctor picked fields + cached host probe
  (10m ttl stale-while-revalidate, cold = probe pending).
- today v1.0.0: appointments + lkg bus plan from dashboard
  producer feed `scope=public` (bearer `DASHBOARD_PRODUCER_TOKEN`
  or `CASU_SCRIPTABLE_DASH_TOKEN`, base
  `CASU_SCRIPTABLE_DASH_BASE`); trimmed server-side, private,
  auth-served oz phone only, never logged. oz ruling: lkg +
  occasional recheck, never live-fetch on render.
- queue v1.0.0: tx/agent progress read in-process from the
  progress store (`CASU_PROGRESS_STORE` or default), facts
  ship truncated label (48) + phase (32) only — never note/
  owner/id/endpoint/history, terminal text reduced to kind
  enum. buckets fresh / stale-recent / stale-old >24h
  (count only) / finished <=2h (cap 3); items cap 8
  fresh-first; pct null when total=0; store missing/corrupt
  is ok:false unavailable, never zeros. refresh ~10m.
- battery v1.0.0: last cads values per axis (9 axes, 5
  negatives + 4 paired positives, nicotine unpaired) from
  `CASU_SCRIPTABLE_CADS_BASE` (default
  https://api.casuconsulto.click/cads) `/latest.json`, read
  server-side with no credential (public by oz call, never the
  cads write token), served only through the pairing gate to
  oz's phone; values never logged, never public. axes are
  last-known per dimension and can differ in time: as-of =
  newest axis, per-axis age on large, null renders — never 0.
  valid all-null = ok empty "no check-in yet"; upstream down/
  timeout/non-200/garbage = ok:false unavailable (bootstrap
  keeps cached + stale note). upstream cache 60s accepted.
  ◆ stale past 36h is inference from noon+daily cadence, age
  always labeled. refresh ~20m. parameter `battery`.
