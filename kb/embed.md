# embed — og / twitter / favicon / theme / manifest gate

provenance: oz 2026-12-19 18:37 cst — og image and embed information included in deployment; missing at least flag, maybe block prod. casu ruling implemented: dev nag, preview flag with generous deadline, prod immediate block for public/canonical web surfaces.

## applicability

- web by default: `static`, `ssr-module`, `content`.
- conditional: `service`, `system`, `agent`, `delegate-backed`, `client/app` — gated only when declared web, because an api/daemon/installed artifact is not an embed surface by itself. infra panel is `service` in registry, declared web in package.json `casu.embed`.
- exempt by type: `library/cli`, `corpus`, unless declared web.
- explicit exemption any type: `embed.exempt: "<reason>"`. archived tier exempt.
- declaration: source `casu.json` `embed` wins, then `package.json` `casu.embed`. fields: `web`, `exempt`, `entry`, `rendered_entry`, `image_asset`, `favicon_asset`, `manifest_asset`, `pwa`, `identity`, `applies_to` (scope declaration to named registry properties sharing one source tree).
- identity: `embed.identity` declares title/description/canonical_url/image/image_alt/twitter_card/theme_color/favicon/manifest. scaffold/template generates rendered metadata from identity (scaffold rename rewrites template identity host/title); doctor/deploy validates rendered output against identity, mismatch flags. missing identity on an applicable web surface flags.
- rendered truth: `embed.rendered_entry` (e.g. panel preview-dist/index.html) validated instead of source entry when present on disk; stale rendered output flags until build refreshes it. deploy verification fetches deployed home, parses rendered metadata, fetches og/favicon/manifest asset paths on the deployed origin.

## required metadata

html entry (declared `embed.entry`, else index.html / public / dist / preview-dist / templates/page.html / src/render.js / src/panel.js / module.js):

- `<title>`, meta `description`, link `rel=canonical` (absolute https)
- `og:title`, `og:description`, `og:type`, `og:url`, `og:image`, `og:image:alt`, `og:image:width`, `og:image:height`
- `twitter:card` (summary_large_image target), `twitter:title`, `twitter:description`, `twitter:image`
- link `rel=icon` favicon, meta `theme-color` hex
- link `rel=manifest` required when `embed.pwa` or declared-web `client/app`; validated whenever linked (name/short_name, icons in source, theme_color hex)

## asset proof

- `og:image` absolute https; host matches canonical when known (`og:url` too).
- image must resolve to a declared local asset (`embed.image_asset`) or a file shipped in the source tree by url pathname. external url with no local asset = unverified, flagged, never a pass.
- real dimensions parsed from png/jpeg/gif/webp/svg bytes; minimum 600x315, target 1200x630; declared width/height must match actual.
- favicon and manifest/icon assets must exist in source when local.
- assets ship in the deploy set through the driver; preview proof checks og:image/favicon/manifest urls reachable live.

## gates

evaluation (process kb): already doctor flags/deploy gates/examples/panel; partial title-only panel, no example metadata, hosted server `/` only; missing embed module/identity/assets/rendered verification; conflict registry schema unknown-key refusal (declaration in source, not registry), conditional service type, stale rendered dist, shared source trees (declaration applies_to scopes one property, e.g. infra panel vs casu-api).

doctor flags `embed-missing` / `embed-invalid` (one per project, detail lists every missing/invalid fact). deploy: dev nag, preview flag + 14d deadline, prod blocker. canonical criterion includes embed-metadata for infra. examples: web templates ship metadata + assets, non-web templates declare `embed.exempt` reason; `casu examples verify` checks both. workpath: `casu workpath embed-metadata`.
