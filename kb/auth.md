# auth — passcode + passkey (stage5)

provenance: oz dec 17 2026 passkey everywhere a passcode is required, passcode fallback stays; dashboard pattern `api/dashboard/_auth.js` + `_passkey.js` (rp casuconsulto.click apex, origins allowlisted per property, enrollment only from session, identical session cookie). music/bownser chose subdomain rp ids — credentials are not portable across rp ids or stores; casu infra follows dashboard apex so one authenticator can enroll per property.

infra panel: public read/audit open; `/api/private.json` + `/api/actions` gated. `POST /api/auth` passcode -> `infra_session` hmac cookie 24h (HttpOnly, SameSite=Strict, Secure on https). `POST /api/auth/passkey` actions login-options/login (public), register-options/register/list/remove (session required). attestation none, ES256/EdDSA/RS256 verified stdlib-only in `scripts/preview-server.py`, challenge stateless hmac 5min, counter regression refused, origin allowlist infra/infra.preview/infra.dev, passcode attempts rate-limited 10/5min/ip.

secrets: `CASU_UI_PASSCODE_HASH` sha256 hex + `CASU_UI_SECRET` via manifest env_files (`~/.config/casu/`, driver-assembled .env mode 600 on box, values never in git/docs/audit). auth fails closed 503 when unconfigured, never a placeholder secret. credential store `passkeys.json` beside the instance (public keys only, mode 600, per-environment store; canonical enrollment is oz's device act after flip).

proof: synthetic ES256 authenticator tests register->login + wrong-origin/bad-sig/unknown refusals + http gate flow (tests/test_preview_server.py); preview live proof = auth configured, private 401 unauth, login-options rp, register-options 401 unauth. oz passcode login + passkey enrollment on his device is the remaining human proof, named owed until done.

canonical criterion: `casu canonical`, workpath canonical-flip. flip only when fully functional (oz 2026-12-19); blockers stop it, warnings named owed.

ui: auth buttons full-width stacked large tap targets; status/feedback aria-live; state-aware visibility (oz 2026-12-19): logged in + passkey = log out only, logged in + no passkey = enroll + log out, logged out + passkey = passkey + passcode fallback, logged out + none = passcode only; passcode field hidden entirely when logged in. inline panel script must parse as rendered (test extracts + parses it) — template-literal escape collapse once produced invalid regex and dead controls.
