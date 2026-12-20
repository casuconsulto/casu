# scripts

- docgen.js: extract docstring comments from src/ to docs/code.md.
- build-panel-preview.js: bun-build panel shell/snapshot preview-dist index/api/healthz, live server + host audit bundle fallback (hosted panel fetches live registry/doctor/audit).
- embed-gemini.py: rag embeddings helper, stdin {texts} stdout {vectors,model}, gemini-embedding-001 via dynamic_credentials custom.gemini surrogate, batch then sequential, secret-free errors.
- preview-server.py: hosted panel server (dev/preview/canonical instances), fetches ec2+cloudzy server casu live per request (5s cache), injects html/api/healthz, token route, passcode/passkey auth gate for private/actions (stdlib webauthn verify), prod pill strip, live registry/doctor + host audit injection, /api/audit/run heavy login gate.
