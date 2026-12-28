# go

provenance twin: kb/provenance/go.md.

link minifier: long links become `go.casuconsulto.click/<code>`,
created and managed by oz, resolved by anyone holding the
link. never an open redirector — creation is the whole trust
boundary. spec: specs repo go.md. canonical
go.casuconsulto.click live (oz flip 2026-12-28); preview
go.preview.casuconsulto.click is a separate instance (own
db/passkeys/agent token/secret; preview data disposable,
example.com targets only, never real links).

trust shape:

- creation/management oz-only: per-host passkey (rp = serving
  host, re-enroll once per surface) + passcode bootstrap,
  enrollment from an authenticated session only (kb auth).
- tacitus agent token is create-only: create a link, get its
  codes back, nothing else — no list, edit, disable, delete
  (403 on manage routes). self-minted by the service, written
  to ~/.config/go/agent-token mode 600 (canonical; preview
  token is agent-token-preview, distinct), hashed at rest,
  revocable by rotation. casu reads CASU_GO_TOKEN or that
  file; presence only, value never printed or audit-logged,
  and never sent on a read.
- resolve is public: byte-exact 302, unknown 404,
  disabled/expired 410, no cookies, no target fetching.

api surface: `api.casuconsulto.click/go/...` canonical,
`/go-preview/...` preview (caddy handle, no prefix strip,
tasks precedent; instance serves only its own prefix). same
handlers/auth as the go host: `POST /go/links` agent-token
(create-only) or session; `GET /go/links`,
`GET`/`PATCH`/`DELETE /go/links/<code>` session only;
`GET /go/healthz`, `GET /go/api/auth` public. resolve stays
on go.casuconsulto.click; the api host never redirects.
returned urls are go-host urls.

casu surface:

- `casu go create <url> [--slug S] [--expires-at UNIX]` —
  creates through the api surface with the create-only agent
  token, prints both urls.
- `casu go list` — config presence only (base, token
  present/source). links are oz-session only and the agent
  token cannot list, so there is no link list here; links
  stay null, never invented.
- `casu go doctor` — live probe of /healthz + /api/auth
  (both unauthenticated); flags go-unreachable,
  go-auth-unconfigured, go-auth-unenrolled (no passkey on any
  rp), go-token-missing.
- base: CASU_GO_URL, else GO_URL, else the api surface
  api.casuconsulto.click/go (canonical resolve host is
  go.casuconsulto.click, reported separately).
- main doctor, sync only, no network: go-token-missing (no
  CASU_GO_TOKEN / ~/.config/go/agent-token) and
  go-unconfigured (infra registry env_files missing
  CASU_GO_URL or its local source file absent).
  auth-unenrolled is live-only state, named by
  `casu go doctor`, not sync debt.
- infra viewer: go tenant in host-audit tab bar, health/auth
  status read-only from session-gated /api/go.json. panel
  server holds no go token — the create-only token stays off
  the panel host. CASU_GO_URL is wired in the infra registry
  env_files (all channels) + local source file; the live
  panel env picks it up on the next infra deploy, until then
  the tenant names go_unconfigured. no link rows: listing is
  oz-session only.

declared debt, named not stranded:

- go-disable-unwired / go-list-session-only: disable and list
  stay oz-session in the service; no casu verb unless a
  scoped read/manage grant exists.
- static fallback snapshot: regenerating from the prod db
  writes targets into static/ in git — a private/redacted
  snapshot route is owed before it runs against prod data.
- oz passkey enrollment on the canonical rp (passcode login
  at go.casuconsulto.click, then enroll; preview rp is a
  separate enrollment).
- link db backup route if links accumulate.
