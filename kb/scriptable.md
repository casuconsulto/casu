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
