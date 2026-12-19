# casu-example-ssr-module

bare-minimum real example of casu type `ssr-module`: ssr-host module: module.js, lib/, templates/, assets/, data/. examples become templates — `casu new ssr-module <name>` scaffolds from this base structure instead of abstract manifesting.

## form
bun/js, index.md every folder, docs/ + docgen, tests/, casu.json manifest, casu-plugin.js plug-in signature.

## function
ssr-host module: module.js, lib/, templates/, assets/, data/. proof route: deploy gates dev/preview dry-run + render proof.

## rationale
a template you can run beats a template you can only read. signature files: module.js, lib/render.js, templates/page.html, assets/style.css, data/data.json — doctor infers type from these, manifest declares it, mismatch flags.

## use
    bun test
    bun run docgen
    casu examples verify
    casu new ssr-module my-project --dry-run

maintained fixture inside the casu repo (examples/), not a separate repo: inherits casu discord git logging, no separate enrollment. no canonical host, no secrets.
