# casu-example-static

bare-minimum real example of a casu project type, `static` (casu is the org's infrastructure tool; it checks projects against a registry, the list of projects and their deploy manifests): pre-generated files, no server code. examples become templates — `casu new static <name>` scaffolds from this base structure instead of abstract manifesting.

## form
bun/js, index.md every folder, docs/ + docgen, tests/, casu.json manifest, casu-plugin.js plug-in signature.

## function
pre-generated files, no server code. proof route: deploy gates dev/preview (pre-production) dry-run + local file/health proof.

## rationale
a template you can run beats a template you can only read. signature files: index.html, healthz.json, assets/style.css — doctor infers type from these, manifest declares it, mismatch flags.

## use
    bun test
    bun run docgen
    casu examples verify
    casu new static my-project --dry-run

maintained fixture inside the casu repo (examples/), not a separate repo: inherits casu discord git logging, no separate enrollment. no canonical (public production) host, no secrets.
