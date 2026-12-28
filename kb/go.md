# go

provenance twin: kb/provenance/go.md.

link minifier: long links become `go.casuconsulto.click/<code>`,
created and managed by oz, resolved by anyone holding the
link. never an open redirector — creation is the whole trust
boundary. spec: specs repo go.md. canonical
go.casuconsulto.click (reserved; flip is oz's call), preview
go.preview.casuconsulto.click (deliberate opt-in for this
public-facing redirect surface; preview data disposable,
example.com targets only until the flip).

trust shape:

- creation/management oz-only: per-host passkey (rp = serving
  host, re-enroll once per surface) + passcode bootstrap,
  enrollment from an authenticated session only (kb auth).
- tacitus agent token is create-only: create a link, get its
  codes back, nothing else — no list, edit, disable, delete
  (403 on manage routes). self-minted by the service, written
  to ~/.config/go/agent-token mode 600, hashed at rest,
  revocable by rotation. casu reads CASU_GO_TOKEN or that
  file; presence only, value never printed or audit-logged,
  and never sent on a read.
- resolve is public: byte-exact 302, unknown 404,
  disabled/expired 410, no cookies, no target fetching.

casu surface (born-visible stub; grows verbs through the api):

- `casu go list` — config presence only (base, token
  present/source). links are oz-session only and the agent
  token cannot list, so there is no link list here; links
  stay null, never invented.
- `casu go doctor` — live probe of /healthz + /api/auth
  (both unauthenticated); flags go-unreachable,
  go-auth-unconfigured, go-auth-unenrolled (no passkey on any
  rp), go-token-missing.
- base: CASU_GO_URL, else GO_URL, else the preview host until
  the canonical flip moves the default.
- main doctor, sync only, no network: go-token-missing (no
  CASU_GO_TOKEN / ~/.config/go/agent-token) and
  go-unconfigured (infra registry env_files missing
  CASU_GO_URL or its local source file absent).
  auth-unenrolled is live-only state, named by
  `casu go doctor`, not sync debt.
- infra viewer: go tenant in host-audit tab bar, health/auth
  status read-only from session-gated /api/go.json. panel
  server holds no go token — the create-only token stays off
  the panel host; only CASU_GO_URL wiring is needed, and
  until it lands the tenant names go_unconfigured. no link
  rows: listing is oz-session only.

declared debt, named not stranded:

- go-create-unwired: `casu go create` through the create-only
  agent token (POST /api/links) not yet wired; the verb
  refuses by name until it is.
- go-disable-unwired / go-list-session-only: disable and list
  stay oz-session in the service; no casu verb unless a
  scoped read/manage grant exists.
- registry entry + driver manifest + og identity at
  promotion; preview opt-in named in the registry from the
  start. static fallback (landing + stamped link-table
  snapshot, not deployed) owed with estate wiring.
- canonical flip: dns, passkey re-enroll on the canonical rp,
  default base moves to go.casuconsulto.click, first real
  link only after the flip.
