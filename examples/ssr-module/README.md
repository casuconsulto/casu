# casu-example-ssr-module

bare-minimum real example of a casu project type, `ssr-module` (casu is the org's infrastructure tool; it checks projects against a registry, the list of projects and their deploy manifests): ssr-host module: module.js, lib/, templates/, assets/, data/. examples become templates — `casu new ssr-module <name>` scaffolds from this base structure instead of abstract manifesting.

## form
bun/js, index.md every folder, docs/ + docgen, tests/, casu.json manifest, casu-plugin.js plug-in signature.

## function
ssr-host module: module.js, lib/, templates/, assets/, data/. proof route: deploy gates dev/preview (pre-production) dry-run + render proof.

## rationale
a template you can run beats a template you can only read. signature files: module.js, lib/render.js, templates/page.html, assets/style.css, data/data.json — doctor infers type from these, manifest declares it, mismatch flags.

## use
    bun test
    bun run docgen
    casu examples verify
    casu new ssr-module my-project --dry-run

maintained fixture inside the casu repo (examples/), not a separate repo: inherits casu discord git logging, no separate enrollment. no canonical (public production) host, no secrets.
