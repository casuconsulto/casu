# casu-example-service

bare-minimum real example of casu type `service`: long-running daemon/api/worker with unit, health, env names, logs. examples become templates — `casu new service <name>` scaffolds from this base structure instead of abstract manifesting.

## form
bun/js, index.md every folder, docs/ + docgen, tests/, casu.json manifest, casu-plugin.js plug-in signature.

## function
long-running daemon/api/worker with unit, health, env names, logs. proof route: deploy gates dev/preview dry-run + handler health proof.

## rationale
a template you can run beats a template you can only read. signature files: src/service.js, casu-example-service.service, .env.example — doctor infers type from these, manifest declares it, mismatch flags.

## use
    bun test
    bun run docgen
    casu examples verify
    casu new service my-project --dry-run

maintained fixture inside the casu repo (examples/), not a separate repo: inherits casu discord git logging, no separate enrollment. no canonical host, no secrets.
