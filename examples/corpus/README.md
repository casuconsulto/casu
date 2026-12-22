# casu-example-corpus

bare-minimum real example of a casu project type, `corpus` (casu is the org's infrastructure tool; it checks projects against a registry, the list of projects and their deploy manifests): body of data for processing, public as data itself, not a presented view. examples become templates — `casu new corpus <name>` scaffolds from this base structure instead of abstract manifesting.

## form
bun/js, index.md every folder, docs/ + docgen, tests/, casu.json manifest, casu-plugin.js plug-in signature.

## function
body of data for processing, public as data itself, not a presented view. proof route: package/test proof: records parse + schema validation.

## rationale
a template you can run beats a template you can only read. signature files: data/records.jsonl, data/schema.json, src/corpus.js — doctor infers type from these, manifest declares it, mismatch flags.

## use
    bun test
    bun run docgen
    casu examples verify
    casu new corpus my-project --dry-run

maintained fixture inside the casu repo (examples/), not a separate repo: inherits casu discord git logging, no separate enrollment. no canonical (public production) host, no secrets.
