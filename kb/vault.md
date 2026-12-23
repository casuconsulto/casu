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
- `casu vault widget <id> [--out path] [--mode client|vault-side]`
  — WAITING (oz 2026-12-23 12:18, discussing): client-side vs
  vault-side encryption not finalized. client is the default
  code path (seals in-widget); vault-side posts plaintext
  fields over tls with the fill token and the service seals
  (no paste-back fallback in that mode — plaintext never goes
  in chat). envelope downstream is identical either way, so
  request/pull-to-env don't wait on the call; only the widget
  submit path does. mints a fill token,
  writes a self-contained html fragment (default
  ~/workspace/vault-widgets/<id>.html, mode 600). hard rules:
  no widget state bridge, no localStorage; inputs
  type=password autocomplete=off; plaintext only in the inputs
  and local vars cleared on submit; POSTs ciphertext only to
  /api/requests/<id>/fill with x-fill-token; fetch failure
  shows a ciphertext paste-back block (safe in chat).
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

deliberately not here: any verb that prints a secret value, and
any fill verb — filling is oz's, in the widget.
