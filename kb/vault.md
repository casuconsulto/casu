# vault

scoped secret drop: tacitus opens a request naming fields, a
recipient, and a scope; oz fills it in a widget that encrypts
in-widget; the service stores ciphertext only; tacitus pulls
and decrypts locally to an env file. dev service
vault.dev.casuconsulto.click (VAULT_API_BASE overrides).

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
- `casu vault widget <id> [--out path]` — client-side
  encryption, details from vault via signed manifest (oz
  2026-12-23 12:18). mints a fill token, fetches
  GET /api/identity, writes a fixed versioned template
  (default ~/workspace/vault-widgets/<id>.html, mode 600)
  containing only request id + fill token + vault base +
  pinned identity pubkey + template version/hash (footer
  shows `vault-widget/3 · sha256:<12 hex>`; hash is sha256
  of the fixed template body before cfg substitution, same
  for every request). the generator never supplies recipient
  pubkey/algorithm/scope/fields. widget on load fetches
  GET /api/requests/<id>/manifest with x-fill-token, verifies
  ECDSA P-256 SHA-256 (sig_format ecdsa-der, DER converted to
  raw r||s for webcrypto) over canonical manifest json
  against the pin, and refuses — error shown, no inputs —
  on signature mismatch, unknown suite (only
  RSA-OAEP-3072-SHA256+AES-256-GCM), request_id mismatch, or
  expiry. manifest fetch failure refuses too: no fallback
  encryption with unverified details. after verification it
  renders fields/scope/recipient from the manifest, seals
  client-side, POSTs ciphertext only to the manifest
  fill_endpoint with x-fill-token (body carries scope echo +
  ciphertext fields; service refuses scope mismatch), clears
  fields. hard
  rules: no localStorage; inputs type=password
  autocomplete=off; plaintext only in inputs and local vars
  cleared on submit; no paste-back fallback (oz 2026-12-23
  16:26: no fallback, make it work). sealed ciphertext also
  rides the widget state bridge (setState, ciphertext only)
  so the agent can land it in-chat via fill-paste if the
  POST is blocked. cors: manifest/identity/fill carry
  ACAO * no-credentials on every response incl errors +
  preflight — missing manifest cors was the ios "Load
  failed" root cause; second bug: unread POST body corrupted
  keep-alive next request ("{}GET" 501), fixed by consuming
  body up front.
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
fixed template + signed manifest drive name/purpose/recipient/
scope display, fields by kind (secret=password, text,
textarea; unknown kind/dup/bad name refuses, no inputs),
required-empty refuses without sealing, submit seals +
POSTs ciphertext. `VAULT_FORM_BUILDER` +
`normalizeVaultFormFields` in src/vault.js (normalizer source
embedded verbatim in widget); spec vault-secret-store
"generic widget form builder". new requests are data, never
new widget code.

deliberately not here: any verb that prints a secret value, and
any fill verb — filling is oz's, in the widget.
