# mcp

provenance twin: kb/provenance/mcp.md.

mcp (model context protocol) tool surfaces: how agents call
tools. tools are for any agent, not tacitus only (gemini mcp
eventually); casu keeps the inventory and doctors it.

- `casu mcp list` — enumerate sources: casu-mcp modules
  (endpoint per property at mcp.casuconsulto.click/<name>,
  tool counts from module files, oauth2/bearer), custom
  connectors classified mcp-client / hosted-mcp /
  api-connector from their CONNECTOR.md head, hosted servers
  (suno api.suno.com/mcp, oauth2).
- `casu mcp doctor` — healthz properties vs modules on disk
  both directions, unauth POST per endpoint must be 401,
  endpoint declared for every mcp source. flags by name:
  mcp-unreachable, mcp-module-not-live, mcp-live-not-in-repo,
  mcp-unauth-not-401, mcp-endpoint-undeclared.
- casu itself is exposed at mcp.casuconsulto.click/casu
  (casu_* tools plus mounted wiki_* tools, read-mostly; writes
  are elicit create and wiki_propose, the latter landing a
  candidate review task, never a direct wiki write).
  casu is almost entirely for tacitus; the mcp layer is the
  door for other agents. no shell passthrough, allowlisted
  verbs only, spec_new deliberately excluded (scaffold writes
  to the specs repo; box has no specs checkout or push creds).
- foreign-agent grants (oauth consent, dec 23): consent offers
  casu+wiki only / casu only / everything, narrow pre-picked;
  a narrow token 403s other endpoints and refreshes 24h. one
  endpoint must carry the whole foreign surface (gemini dedupes
  custom apps by authorization server), so wiki tools mount on
  /casu and casu_welcome serves the onboarding front door
  inside mcp. wiki visibility is scope-aware: full grant reads
  all living-wiki nodes, foreign grant public nodes only.
  wiki.casuconsulto.click is the public human-facing wiki, a
  different surface from the private agent corpus.

project type `mcp-connector`: signature
mcp.json + CONNECTOR.md. mcp.json declares endpoint,
transport, auth, tools[], writes[]; CONNECTOR.md carries the
usage rules and deliberately-excluded writes. doctor flags
mcp-endpoint-undeclared, mcp-auth-undeclared,
mcp-tools-undocumented, mcp-connector-doc-missing. example
fixture examples/mcp-connector, `casu new mcp-connector <name>`.

existing things classified: casu-mcp = mcp server (modules
are endpoints, not separate projects); custom.casu-mcp +
custom.local-agent = mcp-client connectors; custom.suno =
hosted-mcp; bidipoqo/gemini/groq/substack = api-connectors,
not mcp. none declared type mcp-connector in the registry
yet — classification is inventory, enrollment is a registry
edit when a connector becomes a project.

## scan advisory

`casu mcp scan [--json] [--cached]` flags projects that
might benefit from an mcp connector. advisory only: never
blocks or stalls deploy or doctor. three signal layers,
evidence attached per candidate, strongest first:

1. declared — manifest `interfaces[]` (registry entry or
   casu.json) with `mcp.status` none/stub/undeclared.
   schema: `interfaces: [{kind: http-api|cli|store|
   cron-report|form|mcp, base?, auth?}]`,
   `mcp: {status: none|stub|live, endpoint}`. `casu new`
   writes both from type at scaffold; edit as shape firms.
2. inferred — bounded repo-shape probe (root + one level
   into src/tools/bin/scripts/api, capped route-pattern
   content probe): http-api routes, cli tools, sqlite
   store, cron/report scripts, service shape. labeled a
   guess in the evidence.
3. usage — casu audit records naming the project; manual
   operation repeated is revealed demand.

covered projects (existing casu-mcp module/connector,
declared mcp live/endpoint) never flag; registry faces
sharing one source_dir scan once. doctor carries one
aggregated `mcp-candidate` advisory flag (cached scan,
1h ttl); problems lists candidates dev-band lowest
weight. dismissal: `casu mcp dismiss <project> --reason
<text>` records reason + evidence signature in
snapshots/mcp-scan-dismissals.json; re-flags only when
the evidence kinds change. prompt shape: build a stub
(`casu new mcp-connector <name>`), later, or never —
dismissal is the never with a reason attached.

grant scope, not foreign-safety: every mcp endpoint is
designed for an agent to operate, and tacitus is also a
foreign caller from the mcp system's perspective. access
tiers are grant scope — what this credential may do — not
foreign-safety classes that assume outside agents get a
lesser kind of access. a foreign agent within its grant
acts as an operator, including cleanup operations on its
own test artifacts; designing an endpoint as tacitus-only
with foreign access bolted on is the framing error.
