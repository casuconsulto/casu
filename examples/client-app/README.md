# casu-example-client-app

bare-minimum real example of a casu project type, `client/app` (casu is the org's infrastructure tool; it checks projects against a registry, the list of projects and their deploy manifests): installed artifact with an update channel. examples become templates — `casu new client/app <name>` scaffolds from this base structure instead of abstract manifesting.

## form
bun/js, index.md every folder, docs/ + docgen, tests/, casu.json manifest, casu-plugin.js plug-in signature.

## function
installed artifact with an update channel. proof route: package/test proof: app manifest + update-channel check logic (no install from fixture).

## rationale
a template you can run beats a template you can only read. signature files: app.json, update.json, src/app.js — doctor infers type from these, manifest declares it, mismatch flags.

## use
    bun test
    bun run docgen
    casu examples verify
    casu new client/app my-project --dry-run

maintained fixture inside the casu repo (examples/), not a separate repo: inherits casu discord git logging, no separate enrollment. no canonical (public production) host, no secrets.
