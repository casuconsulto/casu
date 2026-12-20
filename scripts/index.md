# scripts

- docgen.js: extract docstring comments from src/ to docs/code.md.
- build-panel-preview.js: bun-build panel shell/snapshot preview-dist index/api/healthz, live server bundle fallback.
- preview-server.py: hosted panel server (dev/preview/canonical instances), fetches ec2+cloudzy server casu live per request (5s cache), injects html/api/healthz, token route, passcode/passkey auth gate for private/actions (stdlib webauthn verify), prod pill strip.
