# casu-example-system

bare-minimum real example of a casu project type, `system` (casu is the org's infrastructure tool; it checks projects against a registry, the list of projects and their deploy manifests): operating framework: procedural policy with optional code enforcement. examples become templates — `casu new system <name>` scaffolds from this base structure instead of abstract manifesting.

## form
bun/js, index.md every folder, docs/ + docgen, tests/, casu.json manifest, casu-plugin.js plug-in signature.

## function
operating framework: procedural policy with optional code enforcement. proof route: package/test proof: policy evaluation allow/deny with reasons.

## rationale
a template you can run beats a template you can only read. signature files: policy.md, rules.json, src/policy.js — doctor infers type from these, manifest declares it, mismatch flags.

## use
    bun test
    bun run docgen
    casu examples verify
    casu new system my-project --dry-run

maintained fixture inside the casu repo (examples/), not a separate repo: inherits casu discord git logging, no separate enrollment. no canonical (public production) host, no secrets.
