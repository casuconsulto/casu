# casu-example-agent

bare-minimum real example of casu type `agent`: primary actor/user is an agent: onboarding, kb, tools. examples become templates — `casu new agent <name>` scaffolds from this base structure instead of abstract manifesting.

## form
bun/js, index.md every folder, docs/ + docgen, tests/, casu.json manifest, casu-plugin.js plug-in signature.

## function
primary actor/user is an agent: onboarding, kb, tools. proof route: package/test proof: onboarding/kb/tools declared and readable.

## rationale
a template you can run beats a template you can only read. signature files: onboarding.md, kb/start.md, tools.json — doctor infers type from these, manifest declares it, mismatch flags.

## use
    bun test
    bun run docgen
    casu examples verify
    casu new agent my-project --dry-run

maintained fixture inside the casu repo (examples/), not a separate repo: inherits casu discord git logging, no separate enrollment. no canonical host, no secrets.
