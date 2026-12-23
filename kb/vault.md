# vault

scoped secret drop: tacitus opens a request naming fields, a
recipient, and a scope; oz fills it in a widget that encrypts
in-widget; the service stores ciphertext only; tacitus pulls
and decrypts locally to an env file. dev service
vault.dev.casuconsulto.click (VAULT_API_BASE overrides).

dogfooding default (oz 2026-12-23 17:33 cst): the vault
widget is the default fill surface for secrets tacitus needs
to use — api keys, key pairs, tokens, env-shaped secrets.
present the widget + start `casu vault wait` in the same
turn; don't route these through the muse secure vault.
muse secure vault stays for website logins the browser fills
(saved-login sign-in). both remain available; vault-first is
deliberate dogfooding to learn how well it works, so friction
found in real fills gets fixed in vault, not routed around.

crypto contract, identical widget/service/pull:

- plaintext json `{fields:{NAME:value}}`, AES-256-GCM, random
  12-byte iv, tag appended to ciphertext (webcrypto shape).
- AAD = canonical scope json: recursive sorted keys, compact.
  pull with a different scope fails at the service (403) and
  would fail GCM even if it didn't.
- data key wrapped RSA-OAEP SHA-256 to the recipient pubkey
  (spki, base64). recipient keys live
  ~/.config/casu/vault-recipients/<recipient>.pem (mode 600)
  and <recipient>.pub.b64; private keys never leave this host.
- agent bearer ~/.config/vault/agent-token (CASU_VAULT_TOKEN
  env wins). missing token refuses by name.

casu surface:

- `casu vault request --name N --purpose P --recipient R
  --scope '<json>' --fields A,B [--expires-hours H]` — labels
  are the field names; prints id + fill_url.
- `casu vault list` / `status <id>` / `wait <id> [--timeout S]`
  — metadata only, allowlisted before printing.
- `casu vault cancel <id>` — agent bearer on server
  POST /api/requests/<id>/cancel (oz 2026-12-23): agent
  withdraws its own dummy/test/superseded requests so doctor
  stops nagging before expiry; audited via=agent. real pending
  requests stay oz's to fill/cancel in the widget — cancel
  only known noise, ids from list/doctor.
- `casu vault widget <id> [--out path]` — client-side
  encryption, details from vault via signed manifest (oz
  2026-12-23 12:18). mints a fill token, fetches
  GET /api/identity and GET /api/requests/<id>/manifest
  (generator-side, x-fill-token), verifies the envelope,
  writes a fixed versioned template (default
  ~/workspace/vault-widgets/<id>.html, mode 600) containing
  only request id + fill token + vault base + pinned
  identity pubkey + the vault-signed manifest envelope
  embedded verbatim + template version/hash (footer shows
  `vault-widget/7 · sha256:<12 hex>`; hash is sha256 of the
  fixed template body before cfg substitution, same for
  every request). v4 (2026-12-23 evening): zero manifest
  fetch in the widget. v3 fetched the manifest on load with
  no timeout and sat at "fetching signed manifest…" on oz's
  ios for >40min while preflight (204, ACAO *, x-fill-token
  allowed), manifest GET with the widget token (200), and
  healthz all verified fine server-side — an ios chat-widget
  iframe fetch can hang indefinitely with no error, so no
  widget fetch is ever unbounded and load-time fetches are
  designed out where the data can ride signed instead.
  second v3 defect found by the v4 dummy e2e parse check:
  the generated widget script did not parse at all
  (single-escaped quotes inside the template literal in
  field rendering), so it sat at its initial status forever
  regardless of fetch — a regression test now parses the
  generated script. the
  generator is transport only for the envelope: it cannot
  forge or alter recipient pubkey/algorithm/scope/fields,
  because the widget verifies ECDSA P-256 SHA-256
  (sig_format ecdsa-der, DER converted to raw r||s for
  webcrypto) over canonical manifest json against the pin
  before rendering inputs, and refuses — error shown, no
  inputs — on signature mismatch, unknown suite (only
  RSA-OAEP-3072-SHA256+AES-256-GCM), request_id mismatch, or
  expiry. no envelope, no widget: generation fails closed,
  and there is no fallback encryption with unverified
  details. after verification it renders
  fields/scope/recipient from the manifest and seals
  client-side; inputs clear only once sealing succeeds (a
  sealing failure keeps the entered values). submit POSTs
  ciphertext only to the manifest fill_endpoint with
  x-fill-token (body carries scope echo + ciphertext fields;
  service refuses scope mismatch) through a sender with a
  10s AbortController timeout: timeout/http failure shows a
  visible error plus a retry button, and retry re-POSTs the
  same sealed ciphertext byte-for-byte — no re-entry, no
  re-seal. hard rules: no localStorage; inputs
  type=password autocomplete=off; plaintext only in inputs
  and local vars cleared on submit; no paste-back fallback
  (oz 2026-12-23 16:26: no fallback, make it work). sealed
  ciphertext also rides the widget state bridge (setState,
  ciphertext only, incl. the sealed_send_failed state) so
  the agent can land it in-chat via fill-paste if the POST
  is blocked. cors: manifest/identity/fill carry ACAO *
  no-credentials on every response incl errors + preflight
  — missing manifest cors was the ios "Load failed" root
  cause; second bug: unread POST body corrupted keep-alive
  next request ("{}GET" 501), fixed by consuming body up
  front.
- `casu vault pull-to-env <id> --scope '<json>' --out <path>
  [--recipient R]` — decrypts locally, atomic write mode 600,
  prints name/out/field count only. values are never printed,
  logged, or audit-logged.
- `casu vault doctor` — service /api/doctor flags plus local:
  vault-token-missing, vault-recipient-key-missing for pending
  requests, vault-unreachable.
- main doctor, sync only: vault-token-missing and
  vault-unconfigured (infra registry env_files missing
  CASU_VAULT_URL/CASU_VAULT_TOKEN or local source files absent).
- infra viewer: vault tenant in host-audit tab bar, request
  metadata read-only from session-gated /api/vault.json, panel
  server holds the token, field allowlist (no ciphertext,
  pubkey, or fill url), named error states.

generic widget form builder (oz 2026-12-23): `casu vault
widget <id>` is the one callable builder for every request —
fixed template + embedded signed manifest drive
name/purpose/recipient/scope display, fields by kind
(secret=password, text, textarea; unknown kind/dup/bad name
refuses, no inputs), required-empty refuses without sealing,
submit seals + POSTs ciphertext with timeout/retry.
`VAULT_FORM_BUILDER` + `normalizeVaultFormFields` +
`createVaultFillSender` in src/vault.js (sources embedded
verbatim in widget); spec vault-secret-store "generic widget
form builder". new requests are data, never new widget code.
v7 visual (oz screenshot 2026-12-23): muse secure-entry
language — centered lock icon, title, muted purpose subtitle,
small scope chips under it, grouped rounded surface fields
with placeholder labels + dividers, 20px padding, big pill
submit, cancel affordance, tiny hash footer. sent
collapses to title + chips + ● sent, persisted across replay.
v9 cancel (oz redesign 2026-12-23): local-only terminal
state, no communication required — widget state
{status:cancelled, request_id} persisted across replay is
the agent's cancel signal (read widget state); no server
POST, no retry/error surface. server request expires
unfilled, doctor reconciles. no reopen.

deliberately not here: any verb that prints a secret value, and
any fill verb — filling is oz's, in the widget.

## wake on form interaction (submit and cancel)

oz ruling 2026-12-23: acting on the form must wake +
react the agent. submit and cancel are both submissions.
presenting a widget without a watcher is the bug oz hit
twice ("sealed + sent", no reaction; cancel invisible).

presenting pattern, same turn as embedding the widget:
spawn ONE watcher subagent whose brief is: poll (a) widget
state for the embedded widget_id (widget.state tool, or
muse.db `runtime.widgets.state_bundle_json`) and (b)
`casu vault status <request-id>`, every ~10-15s, until a
terminal state or the request expiry; return immediately
on filled / cancelled / expired with the evidence. the
watcher's return is the wake; parent then reacts in chat
(filled → pull-to-env + verify; cancelled → acknowledge,
no nagging; expired → name it) without oz saying done.

why a subagent: background exec cannot read widget state
(muse.db/widget.state are agent tools, no shell route);
`casu vault wait` alone only sees server states
(filled/expired), never local cancel. the watcher covers
both. doctor filled-never-pulled is backstop, not mechanism.
