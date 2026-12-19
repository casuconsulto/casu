# scripts

- docgen.js: extract docstring comments from src/ to docs/code.md.
- build-panel-preview.js: bun-build panel shell/snapshot preview-dist index/api/healthz, live server bundle fallback.
- preview-server.py: dynamic read-only preview server, fetches api.casuconsulto.click/casu/*.json live per request (5s cache), injects html/api/healthz, token route.
