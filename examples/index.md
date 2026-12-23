# examples — index

real bare-minimum example of every casu taxonomy type. examples become templates: `casu new <type> <name>` copies the base project structure (dry-run first), doctor infers type from signature files, manifest declares it.

- static/: pre-generated files, no server code. deploy gates dev/preview.
- ssr-module/: module.js + lib/ templates/ assets/ data/. deploy gates dev/preview.
- service/: daemon/api handler, unit, health, env names. deploy gates dev/preview.
- delegate-backed/: job artifact, resource class, delegate route. package/test proof.
- library-cli/: import + cli surface. package/test proof. (type `library/cli`)
- agent/: onboarding + kb + tools. package/test proof.
- system/: policy + rules + enforcement. package/test proof.
- corpus/: data itself + schema. package/test proof.
- content/: source -> presented view. deploy gates dev/preview.
- client-app/: installed artifact + update channel. package/test proof. (type `client/app`)
- mcp-connector/: mcp.json endpoint/auth/tools + CONNECTOR.md. package/test proof.

each: index/readme/docs/docgen/tests/casu.json manifest/casu-plugin.js signature. web examples (static/ssr-module/content) ship og/twitter/favicon/theme/manifest metadata + assets/og.png 1200x630; non-web declare casu.json embed.exempt reason; client-app ships app icons. casu explain embed. maintained fixtures in the casu repo, not separate repos — inherit casu discord git logging, no separate enrollment, no canonical hosts, no secrets. live dev/preview host deployment applies when a scaffolded project enrolls in the registry; fixtures prove gates dry-run + local behavior. verify: `casu examples verify`.
