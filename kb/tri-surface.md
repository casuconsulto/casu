# tri-surface

provenance twin: kb/provenance/tri-surface.md.

library, not a service: an artifact-producing service declares
its operations once, in code beside its handlers, and the three
trigger surfaces generate from the one declaration — the service
api, a casu cli verb, and a casu-mcp module. spec: specs repo
tri-surface.md. repo: casuconsulto/tri-surface (js/bun, v0.1.0,
slice 1 landed; declaration validation, cli/mcp/manifest
generation, tier enforcement, async job shape, generated
list/doctor). retrofit inventory:
~/workspace/response-queue/tri-surface-inventory.md. registry
entry tri-surface: manual preview_mode, lazy static cap 0, no
channels/host/process — consumers import or vendor it, nothing
deploys.

rules that bind here:

- declare once, generate surfaces. the declaration is the
  contract; api routes, cli subcommands (argv from `x-cli`
  hints), mcp tools (`x-cli` stripped), doctor/list enumeration,
  and the manifest all generate from it. generated surfaces
  cannot drift from the declaration or each other. handlers stay
  with the owning module, keyed by operation name in a dispatch
  table; the declaration carries shape, never behavior.
- every artifact-producing service is born with all three
  surfaces or names why not. `surfaces` declares the subset
  actually generated, never inferred from what happens to be
  wired; `api: null` marks a casu-side operation (doctor,
  enumeration) generating cli + mcp only. operation names are
  dotted lowercase, unique fleet-wide; duplicates, unknown
  operations/verbs/tools, unknown params, and missing required
  params refuse by name, never fall through.
- the manifest is a generated artifact, committed beside the
  service, never hand-edited. generation is deterministic, so a
  test pins manifest == declaration and drift fails the suite.
  casu reads the manifest to learn a service; casu knows nothing
  about a service up front.
- sensitivity tiers are declared per operation and enforced by
  the library on every generated surface: read, create (audit),
  publish / send / destructive (confirmation + audit, no surface
  acts on a bare call), oz-session-only (no mcp tool generated,
  no cli path bypassing the session, visible in the manifest
  marked unexposed). tiers never widen per surface; a surface
  that cannot honour a tier does not expose the operation.
  specialized tiers are declared by name through the vendored
  extension, visible in the manifest, enforcement in handler
  code named there. an undeclared gate is a defect. domain gates
  stay in handlers, additional to tiers, never instead of them.
  a tier change between declaration versions is a scope change,
  never a refactor; doctor flags it by name in either direction.
- declared modifiers ride the operation like tiers:
  dry-run/apply (mutation defaults to dry-run), draft-forced
  (publishing is a separate operation, never a flag), token-scope
  (the manifest states the scope a surface credential actually
  holds). a modifier the library does not understand fails loud
  at load.
- async operations declare `async`; the library generates the
  job shape around the handler: submit returns a job id, status
  reports state/attempts/named failure, result returns artifact
  reference + sha256 + result data, cancel names the job id,
  subscribe pushes completion. subscribe, not poll — polling is
  a fallback for surfaces that cannot hold a subscription, never
  the designed path. large or binary artifacts transfer as
  artifacts, hash-verified, never dumped into a conversation.
- what generation cannot express — streaming, binary transfer,
  an auth dialect, a public web face, a specialized tier — is a
  vendored extension: the service ships its own adapter module
  beside its declaration and casu reads it. casu core holds the
  library and the loader, not per-service code. an extension
  that fails to load, or whose declaration_version is not
  understood, fails loud by name and still answers doctor;
  absence findings are named debt, never dropped quietly.
- languages: the libraries are js/bun and go, first-class.
  go/javascript are the primary languages; nothing new is built
  in python unless explicitly directed or python specifically
  benefits, justification stated in the brief, and build briefs
  name the language. python gets a retrofit shim at most, enough
  for an existing python service to adopt the declaration; no
  new service starts in python to use it.

casu surface: `casu tri-surface list` enumerates the declared
extensions casu knows (fetch, go — hand-built prototypes, first
conformance candidates; their operations predate declared tiers,
reported undeclared until they conform) with surfaces and
manifest freshness. `casu tri-surface doctor` is registry +
manifest debt by name (`tri-surface-unregistered`,
`tri-surface-lazy-unjustified`, `tri-surface-manifest-missing`,
`tri-surface-manifest-stale`, `tri-surface-duplicate-operation`),
sync-cheap, no network; main doctor carries the same flags.

owed, named not stranded:

- go library slice at parity for the declaration shape; timing
  (up front vs first go service adopting) is an open call in the
  spec. go proof is in flight separately, not done.
- retrofit queue: 15 services already have api + mcp and are
  missing only the casu verb (inventory above); fetch and go
  declarations conform onto the library, surfaces byte-stable.
  dismissed services stay dismissed and are not re-proposed;
  stateful or other-people surfaces stay hand adapters that
  still declare tiers/modifiers in a manifest.
- discord git-feed registration for casuconsulto/tri-surface:
  #git-misc + #git-projects, public non-registry repo.
- casu declaration in the tri-surface repo itself (type/tier in
  package.json, vendored casu-plugin.js): until it lands, doctor
  flags missing-plugin + embed-missing on the registry entry —
  a library inferred as a static site.
