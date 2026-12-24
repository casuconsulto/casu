# examples / templates

provenance twin: kb/provenance/examples.md.

real example project of every type, each tested; examples become the templates, future projects scaffolded from base project structure, casu generates from a base project instead of abstract manifesting a template.

`examples/` maintained fixtures in the casu repo — not separate repos, so no separate discord git logging enrollment: they inherit the casu repo feed (#git-misc + #git-projects, #git-log move owed api registry record). separate repo only when a scaffolded project becomes real, then git-enrollment workpath applies.

types/slugs/proof: static, ssr-module, service, content = dev/preview deploy-gate dry-run + local render/handler/file proof; delegate-backed, library/cli (library-cli), agent, system, corpus, client/app (client-app), mcp-connector = package/test proof appropriate to the type (job run, import/cli, onboarding/kb/tools, policy evaluation, records/schema, update-channel check, endpoint/auth/tools declaration). fixtures are not registry properties and declare no canonical host: live dev/preview host deployment happens when a scaffolded project enrolls in the registry. dev public dns `*.dev` wildcard landed porkbun — dev verify public, box-local labeled only on dns regression, never faked.

each example: index.md every folder, README form/function/rationale/use, docs/ + scripts/docgen.js, tests/, casu.json manifest (type/tier/plug-in/docs/tests/signature/proof/embed identity or exempt), casu-plugin.js plug-in signature, type signature files. web examples generate og/twitter/favicon/theme/manifest metadata from embed.identity + ship assets; scaffold rename rewrites identity, binary assets copy byte-exact. doctor infers type from signature files (manifest ignored for inference), declared-vs-inferred mismatch flags `type-signature-mismatch`.

verbs: `casu examples`, `casu examples verify` (manifest/plug-in/index/inference, tests counts read, gates), `casu new <type> <name> [--dir] [--tier] [--dry-run]` copy+rename scaffold, refuses non-empty target, next steps git enrollment/registry/hosts/discord evaluation named not done silently. workpaths: example-templates, new-project.
