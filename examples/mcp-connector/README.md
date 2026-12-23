# casu-example-mcp-connector

bare-minimum real example of a casu project type, `mcp-connector`
(casu is the org's infrastructure tool; it checks projects against
a registry, the list of projects and their deploy manifests): an
mcp (model context protocol) tool surface an agent connects to —
endpoint, auth mode, and tool list declared, connector doc beside
it. examples become templates — `casu new mcp-connector <name>`
scaffolds from this base structure instead of abstract manifesting.

## form
bun/js, index.md every folder, docs/ + docgen, tests/, casu.json
manifest, casu-plugin.js plug-in signature, mcp.json declaration,
CONNECTOR.md.

## function
declare the mcp surface so casu can inventory and doctor it:
`casu mcp list|doctor` enumerates sources, probes health and
unauth refusal. proof route: package/test proof: mcp.json
endpoint/auth/tools + CONNECTOR.md declared.

## rationale
a template you can run beats a template you can only read.
signature files: mcp.json, CONNECTOR.md — doctor infers type from
these, manifest declares it, mismatch flags. tool list is the
contract; writes deliberately excluded are named in the doc.

## use
    bun test
    bun run docgen
    casu examples verify
    casu new mcp-connector my-project --dry-run

maintained fixture inside the casu repo (examples/), not a
separate repo: inherits casu discord git logging, no separate
enrollment. no canonical (public production) host, no secrets.
