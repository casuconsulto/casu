# casu-example-content

bare-minimum real example of casu type `content`: processed data fit for public consumption as a presented view. examples become templates — `casu new content <name>` scaffolds from this base structure instead of abstract manifesting.

## form
bun/js, index.md every folder, docs/ + docgen, tests/, casu.json manifest, casu-plugin.js plug-in signature.

## function
processed data fit for public consumption as a presented view. proof route: deploy gates dev/preview dry-run + render proof.

## rationale
a template you can run beats a template you can only read. signature files: content/hello.md, src/render.js, index.html — doctor infers type from these, manifest declares it, mismatch flags.

## use
    bun test
    bun run docgen
    casu examples verify
    casu new content my-project --dry-run

maintained fixture inside the casu repo (examples/), not a separate repo: inherits casu discord git logging, no separate enrollment. no canonical host, no secrets.
