# casu-example-agent

bare-minimum real example of a casu project type, `agent` (casu is the org's infrastructure tool; it checks projects against a registry, the list of projects and their deploy manifests): primary actor/user is an agent: onboarding, kb (knowledge base), tools. examples become templates — `casu new agent <name>` scaffolds from this base structure instead of abstract manifesting.

## form
bun/js, index.md every folder, docs/ + docgen, tests/, casu.json manifest, casu-plugin.js plug-in signature.

## function
primary actor/user is an agent: onboarding, kb (knowledge base), tools. proof route: package/test proof: onboarding/kb/tools declared and readable.

## rationale
a template you can run beats a template you can only read. signature files: onboarding.md, kb/start.md, tools.json — doctor infers type from these, manifest declares it, mismatch flags.

## use
    bun test
    bun run docgen
    casu examples verify
    casu new agent my-project --dry-run

maintained fixture inside the casu repo (examples/), not a separate repo: inherits casu discord git logging, no separate enrollment. no canonical (public production) host, no secrets.
