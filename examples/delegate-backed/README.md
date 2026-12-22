# casu-example-delegate-backed

bare-minimum real example of a casu project type, `delegate-backed` (casu is the org's infrastructure tool; it checks projects against a registry, the list of projects and their deploy manifests): queue/job artifact, resource class, delegate route; heavy work never on the wrong box by accident. examples become templates — `casu new delegate-backed <name>` scaffolds from this base structure instead of abstract manifesting.

## form
bun/js, index.md every folder, docs/ + docgen, tests/, casu.json manifest, casu-plugin.js plug-in signature.

## function
queue/job artifact, resource class, delegate route; heavy work never on the wrong box by accident. proof route: package/test proof: job validation + local worker run (no delegate dispatch from fixture).

## rationale
a template you can run beats a template you can only read. signature files: delegate.json, jobs/example-job.json, src/worker.js — doctor infers type from these, manifest declares it, mismatch flags.

## use
    bun test
    bun run docgen
    casu examples verify
    casu new delegate-backed my-project --dry-run

maintained fixture inside the casu repo (examples/), not a separate repo: inherits casu discord git logging, no separate enrollment. no canonical (public production) host, no secrets.
