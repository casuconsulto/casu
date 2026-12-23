# mcp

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
  (casu_* tools, read-mostly; only write is elicit create).
  casu is almost entirely for tacitus; the mcp layer is the
  door for other agents. no shell passthrough, allowlisted
  verbs only, spec_new deliberately excluded (scaffold writes
  to the specs repo; box has no specs checkout or push creds).

project type `mcp-connector` (oz 2026-12-23): signature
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
