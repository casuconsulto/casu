# manifests

generated operation manifests. declaration in code is the
source, manifest is the generated artifact (oz 2026-12-28,
kb fetch); do not hand-edit, regenerate and commit the diff.

- fetch-operations.json: tri-surface operations declaration for
  delegate-fetch (api + casu verb + mcp), generated from
  src/fetch-operations.js via `bun run gen:fetch-manifest`,
  test-pinned equal to the declaration.
