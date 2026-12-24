# provenance: auth

twin of kb/auth.md. node body states the canon clean; this file carries origin and evidence.

## moved from kb/auth.md (2026-12-23 cleanup)

provenance: oz dec 17 2026 passkey everywhere a passcode is required, passcode fallback stays; dashboard pattern `api/dashboard/_auth.js` + `_passkey.js` (origins allowlisted per property, enrollment only from session, identical session cookie). SUPERSEDED rp rule (oz 2026-12-22, iphone): shared apex rp `casuconsulto.click` + shared user handle = one resident-credential slot per authenticator — infra picker offered the harness passkey (did not work there) and enrolling infra would have overwritten the harness credential. rp is now the property host itself, every surface: `infra.casuconsulto.click`, `infra.preview.casuconsulto.click`, `infra.dev...`, `harness.casuconsulto.click`, etc. shared auth shape stays (residentKey required, transports [internal, hybrid], passcode bootstrap/fallback, enrollment session-only); store may be shared but records keyed `rp_id`, every ceremony/list/remove/exclude scoped to request host's rp, rp derived server-side from allowlisted origin/host (never client field), challenge token binds rp. preview/dev hosts are their own rp (canonical rp is not a suffix of preview host, browser would refuse) — enroll per host you use. legacy apex records (no `rp_id`) are dead for per-host surfaces: re-enroll once per surface via passcode; summary reports `enrolled_by_rp` with legacy labeled. `CASU_RP_ID` env pins one rp (tests/localhost escape hatch only).

- `(oz 2026-12-22)` — infra panel login required

- `actions v2 oz 2026-12-21:`

- `(oz 2026-12-19)` — flip only when fully functional

state-aware visibility (oz 2026-12-19, revised oz 2026-12-22 iphone): enrolled is a store-wide count, not this device — canonical store held 2, so logged-in ui hid enroll on the phone and the store-id allowlist picker offered nothing selectable.

inline panel script must parse as rendered (test extracts + parses it) — template-literal escape collapse once produced invalid regex and dead controls.

- `(oz 2026-12-20)` — harness gate

- `(per-host, oz 2026-12-22; apex credential orphaned, re-enroll harness once via passcode)` — passkey rp harness.casuconsulto.click

- `cross-device (oz 2026-12-20 23:41 cst, per-device enrollment is annoying, github shape wanted):`

- 2026-12-24 ~00:38 cst oz: approve approver enrollment correctly under approve.casuconsulto.click, but approve page login/enrollment associated apex casuconsulto.click; half the passkey surfaces say no passkey found after enrollment. audit found casu-mcp webauthn apex-rp design (dec 20) never migrated to dec 22 per-host ruling; fixed per-host + apex legacy dual-rp, deployed, live rpId approve host verified. doctor auth check added same night; it immediately flagged infra.dev live apex rp (stale dev server).
