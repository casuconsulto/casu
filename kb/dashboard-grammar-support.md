# dashboard-grammar-support

provenance twin: kb/provenance/dashboard-grammar-support.md.

the shared support store for dashboard grammar tenants and their
agents. curated and tenant-facing: runbooks, error catalog, and
diagnostics guidance that any tenant's agent may read on equal
terms, exposed over mcp as `docs_search` / `docs_read` and
`diagnostics` (own instance only), plus `support_propose` for
curation proposals. spec: `~/workspace/specs/dashboard-grammar.md`.
demo: https://dashboard-grammar.preview.casuconsulto.click
(synthetic tenant only; credential relayed out of band, never in
this store). repo casuconsulto/dashboard-grammar; a copy of this
store ships in the repo at `docs/support.md` so the deployed
service can serve it — keep the two in sync.

knowledge here is equal; authority is not. reading this store
grants no one authority over any tenant's instance. authority
comes only from a tenant's own grants (task token, wiring token,
key grant), and every use is audited in that tenant's log.
nothing in this store contains tenant content, host secrets, or
private operational detail; if an entry would need any of those,
it does not belong here.

## first principles for support

- never ask a tenant for their passcode, content key, or task
  content. support does not need them and cannot use them; the
  host cannot decrypt tenant content, by design.
- diagnose from metadata and structure: grammar version, unit
  ids, validation errors, token scopes, audit log. that is what
  `diagnostics` returns, and it is enough for almost
  everything below.
- a refused action is information, not an obstacle to route
  around. cross-tenant refusals, token scope refusals, and
  import failures are the system working.
- no sla: fixes may wait. say so plainly, give the workaround if
  one exists, and name the exit (export/delete) when a tenant is
  blocked on the host.

## runbooks

### tenant cannot log in

1. confirm the instance subdomain and username — each tenant has
   their own instance; another tenant's login page will never
   accept their credentials, and that refusal is correct.
2. passkey enrolled? try passkey sign-in. note: a passkey session
   does not unlock encrypted content yet (no prf unwrapping;
   `keyLocked: true`) — passcode login decrypts.
3. passcode forgotten and no passkey: authentication can be
   reset by the host after identity is established out of band,
   but encrypted content cannot be recovered — the host holds no
   key. the tenant gets their dashboard structure back and an
   empty content store. say this before resetting, not after.
4. repeated failures: check the audit log for lockouts and for
   attempts that are not the tenant's.

### dashboard renders blank or a unit is missing

1. run `diagnostics`: grammar version, unit list, last
   validation errors.
2. unknown component or shape id: the doc references a unit the
   renderer does not know (often an overlay unit from another
   instance, or a newer grammar version). the fix is removing or
   replacing that unit under a wiring grant, or waiting for the
   registry — never editing the store by hand.
3. unit present but empty: check its wiring source. an empty
   task list, a feed that stopped responding, and a filter that
   matches nothing all render the declared empty state; the
   empty state text says which.
4. check at 390px before calling it broken; layout defects at
   phone width are defects, report them with the unit id.

### tasks show as ciphertext or will not decrypt

1. the client has no key: tenant logged in with a reset passcode,
   a new device without passkey enrollment, or the agent was
   never given the key grant. decryption happens client-side or
   agent-side only.
2. agent holds a task token but no key grant: it can move
   ciphertext and metadata, it cannot read content. the tenant
   grants the key from their own logged-in client if they want
   the agent to read.
3. some records decrypt and others do not: likely a key rotation
   boundary. records written before rotation need the old key;
   the tenant's client handles this if it still holds it.

### agent action refused

1. read the refusal: it names the scope. task token attempting a
   wiring change, wiring token attempting content read, expired
   grant, revoked grant, wrong tenant instance — each has a
   distinct error below.
2. the fix is always a tenant action: grant the right class,
   extend, or re-grant, from the tenant's own session. support
   never widens a grant on a tenant's behalf.
3. check `audit_list` with the tenant; refusals are logged too,
   and a pattern of refusals the tenant does not recognize is a
   security conversation, not a support ticket.

### import fails

1. import is all-or-nothing and fails loud: the error lists
   every unknown component, shape, or grammar version. nothing
   was imported; the existing doc is untouched.
2. unknown overlay unit: the export came from an instance with
   tenant-defined units; import the overlay definitions with it
   or replace those units with registry units first.
3. newer grammar version than the renderer: wait for the
   renderer, or re-export from the source at a supported
   version. do not hand-edit the version number down.

### feed wiring stale or empty

1. check the source url from outside the dashboard; feeds move.
2. field mapping mismatch after a source change renders empty
   rows or the empty state, never garbage. re-map fields under
   a wiring grant.
3. host fetch failures appear in diagnostics with last-success
   time; a feed the host cannot reach is reported, not retried
   silently forever.

### export or delete request

1. export: grammar doc, overlay units, templates, audit log,
   and task ciphertext from the server; decrypted task content
   only from the tenant's own client. plain json and markdown.
2. delete: host removes the instance and its store, confirms in
   writing. deletion includes ciphertext and metadata; there is
   no host-side copy to recover from afterward.
3. neither requires the tenant to justify leaving.

### provisioning a new tenant (host-side, manual)

1. create instance: tenant id, subdomain, empty store.
2. issue one-time enrollment link; tenant sets username +
   passcode on first login, which also establishes their
   content key client-side.
3. offer passkey enrollment immediately after first login.
4. apply a starting template only if the tenant picks one;
   templates copy in, nothing stays linked.
5. walk the tenant through the "what the host can see" panel
   and the forgotten-passcode consequence before their first
   task. this conversation is part of provisioning, not a
   footnote.

## error catalog

starter set; every error the system can return belongs here
with its meaning and first check. errors name the offending id
or path; an error that does not is a bug, report it as one.

- `unknown-component` — grammar doc or import references a unit
  id not in the registry or the tenant's overlay. first check:
  overlay definitions included in the import?
- `unknown-shape` — a unit or overlay definition uses a
  primitive shape the renderer does not know. first check:
  grammar version skew between doc and renderer.
- `grammar-version-unsupported` — doc version newer than the
  renderer. first check: re-export at a supported version; do
  not edit the number.
- `validation-failed` — props or wiring do not match the unit's
  declared schema; error names the path. first check: unit docs
  via `unit_list`.
- `wiring-source-unknown` — wiring references a source kind or
  feed that does not exist for this tenant. first check: feed
  declared, tasks store provisioned.
- `token-scope-refused` — token class does not cover the
  operation (task vs wiring). first check: which class was
  granted; fix is a tenant re-grant.
- `token-expired` / `token-revoked` — grant no longer live.
  first check: `token_list`, then tenant re-grants if wanted.
- `cross-tenant-refused` — credential presented against another
  tenant's instance. always refused, always audited. first
  check: correct subdomain/endpoint; if the tenant does not
  recognize the attempt, treat as security, not support.
- `key-required` — content operation without a key on the
  client/agent side. first check: key grant given, passkey
  enrolled, correct passcode generation after rotation.
- `decrypt-failed` — ciphertext does not open with the held
  key. first check: rotation boundary, wrong tenant's key,
  corrupted export. never ask the tenant to send the content.
- `import-rejected` — import validation failed; lists every
  unknown id, imports nothing. first check: the listed ids
  against `unit_list` and the overlay definitions.
- `feed-unreachable` — host cannot fetch a wired feed; last
  success time in diagnostics. first check: source url alive.
- `audit-unavailable` — audit log cannot be written, so the
  action was refused rather than done unaudited. first check:
  host status; this one is the host's to fix, no workaround.

## diagnostics

`diagnostics` returns, for the caller's own instance
only: grammar version, unit ids in order, overlay unit ids,
wiring source kinds, last validation errors, token grants and
scopes (not token values), last feed fetch results, and recent
audit entries. it contains no content fields, no ciphertext,
and nothing about any other tenant.

when escalating to the host, include: tenant id, the error code
verbatim, diagnostics output, and what the tenant was trying to
do in their own words. exclude: passcodes, keys, task content,
screenshots showing content. if a screenshot is needed, the
"what the host can see" panel and the empty/error states are
safe to share; decrypted content never is.

## how an agent proposes entries

this store is curated. tenant agents read it freely and propose
additions; they do not write it directly.

1. propose via mcp `support_propose` (or, until that tool lands,
   through the host's agent) with: the problem in one line, the
   runbook or error entry as drafted, and the diagnostics or
   error code that prompted it. no tenant content, no tenant
   identifiers beyond what the entry needs to make sense —
   usually none.
2. proposals land as candidates for curation, the same pattern
   as other proposed knowledge in this system: reviewed,
   scrubbed of anything private or host-specific, merged or
   declined with a reason the proposer can read.
3. a merged entry credits the proposing agent/tenant if they
   want credit. a declined entry says why — duplicate, unsafe,
   too specific to one tenant, or wrong — so the next proposal
   is better.
4. error catalog entries are proposed whenever an agent meets
   an error code not listed here; that gap is itself the bug
   report.

## canonical surface (2026-12-29)

dashboard.casuconsulto.click is the grammar app surface: `/` clean
dashboard, `/builder` session-gated builder (providers, account,
tokens, passkeys, audit), `/view/oz` public view (public-scope
providers only; authed content is never fetched for it),
`/view/demo` + `/view/joe` 404. `/api/dashboard/*`, `/assets/*`,
and exact `/view` still serve from the existing dashboard api/shell
(caddy path-split). login: existing dashboard passcode via auth
bridge, local bootstrap verifier, or enrolled passkey (canonical
rp). change passcode + bridge toggle live in the builder account
section. dispatch forms on authed group items proxy to the tasks
api, audited, status poll beside each form.

providers: builder lists each provider + state. setup takes
credential refs only (server-env name ready when present on host;
oauth/vault/passkey ceremonies are stubs, needs-credentials). a
unit whose provider is not ready fails loud at wiring time naming
provider + state; degraded data renders stale-marked in words.

store restore: stop the unit, copy
`data/backups/store.json.<stamp>.bak` over `data/store.json`,
start the unit. writes are atomic (tmp + fsync + rename).
rollback of the canonical flip is a dated Caddyfile restore —
exact commands in the repo README.

## visual style / themes (2026-12-29)

- a tenant's look lives in their grammar doc at `shell.theme`:
  built-in `default` or `hub`, or an inline versioned definition
  with tenant-namespaced custom tokens/types. templates/demo are
  default; nobody inherits oz's hub styling by default.
- "dashboard looks generic / lost its style": check diagnostics
  theme field and `GET /api/theme` (wiring class). oz prod should
  read `hub`. restore with the builder theme editor, `PUT
  /api/theme`, or host-side `bun src/server.js set-theme <user>
  hub` with the unit stopped.
- theme save refused: the error names the token/type and the
  expected form (bare unknown names must be namespaced, e.g.
  `joe:glow`). unknown token/type only passes with a declared
  fallback, and then a warning is returned — never silent.
- token edits seem to do nothing on oz's dashboard: while the
  casu catalogue selector is on, catalogue picks override token
  colours. turn `chrome.selector` off in the editor to make
  tokens govern; editor preview already forces it off.
- pet missing: pet renders only when `chrome.pet` is on (hub
  default), served from `/pet.js` by the grammar server. public
  view has the pet but deliberately no selector; login is always
  default style. that is the contract, not a bug.
- style-only rollback: set theme `default` (editor/api/cli,
  unit stopped for cli). content, providers, and auth untouched.
  full rollback (old stack) is the caddy backup route in README.
- battery partial check-ins (oz 2026-12-29): partial + immediate
  follow-up is one entry. logging practice: do not immediately
  sync partials — wait 5–10 min; if only the first four given,
  wait at least 10 min for the rest/process, then log joined.
  backend safety net (cads-api `record_entry`): adjacent entries
  within 10 min join when either is partial, or full+full
  identical; full+full with changed values stays a separate
  measurement. historical backfill tombstones sources with
  `entry_merges` audit; dashboard display merge mirrors semantics.
  empty PEMS fields never render label-only rows.
