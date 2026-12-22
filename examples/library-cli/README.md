# casu-example-library-cli

bare-minimum real example of a casu project type, `library/cli` (casu is the org's infrastructure tool; it checks projects against a registry, the list of projects and their deploy manifests): import/run surface with tests/docs/package. examples become templates — `casu new library/cli <name>` scaffolds from this base structure instead of abstract manifesting.

## form
bun/js, index.md every folder, docs/ + docgen, tests/, casu.json manifest, casu-plugin.js plug-in signature.

## function
import/run surface with tests/docs/package. proof route: package/test proof: import + cli argv.

## rationale
a template you can run beats a template you can only read. signature files: src/lib.js, src/cli.js, package.json — doctor infers type from these, manifest declares it, mismatch flags.

## use
    bun test
    bun run docgen
    casu examples verify
    casu new library/cli my-project --dry-run

maintained fixture inside the casu repo (examples/), not a separate repo: inherits casu discord git logging, no separate enrollment. no canonical (public production) host, no secrets.
