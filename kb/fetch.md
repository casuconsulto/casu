# fetch

provenance twin: kb/provenance/fetch.md.

delegate fetch: one fetch service with registered kind
adapters (youtube-transcript, article-text, media), installed
on vm/ec2/cloud/flyusa-32 (macbook someday), instances
delegating to each other over tailnet abyssinian-hops. spec:
specs repo delegate-fetch.md. vm instance live v0.1.0 at
127.0.0.1:47835, recorded in the registry entry; flyusa-32 and
cloud are configured peers, currently unreachable (named by
`casu delegate list`, never hidden).

rules that bind here:

- scope is the control: adapter schema + caps bound every job,
  delegation needs no per-job approval. installing a capability
  or widening an adapter is oz's decision.
- unknown kind fails loud; no arbitrary-url kind. media
  generalizes mu /dl (url + format auto|video|audio|image|text,
  yt-dlp/gallery-dl, ssrf guard, public only); /dl becomes a
  consumer.
- transitive delegation with visited chain, never back to the
  delegating source, hop cap. routing filters capability +
  wall state, preference order prioritizes.
- failure classes: wall re-delegates without consuming
  attempts and trips per-instance-per-source breaker; permanent
  fails immediately with reason; transient consumes attempts
  to cap. adapters classify.
- tailscale presence is the auth; enrollment is installing on
  a tailnet machine. no public surface.
- instances self-update from releases, version advertised;
  hash-verified, staged swap, boot health, rollback, downgrade
  refused unless rollback.
- always-on, reason in registry: instance must be reachable to
  receive delegated jobs and hold subscriptions.

casu surface (tri-surface, kb delegates): operations declared
once in src/fetch-operations.js — fetch.submit, fetch.status,
fetch.result, fetch.list, fetch.doctor, delegate.list — with
params/schemas/descriptions; cli usage and mcp tool declarations
generate from the declaration, and
manifests/fetch-operations.json is the generated manifest
artifact (`bun run gen:fetch-manifest`, test-pinned equal).
declaration in code is the source, manifest is generated.
vendored extension seam: a specialized service declares its own
operations as an extension object ({service,
declaration_version, operations}) and casu reads the declaration
(registerFetchExtension) rather than knowing the service up
front; duplicate operation names fail loud. casu-mcp lane
imports { fetchOperations, mcpTools, generateManifest } from
src/fetch.js / src/fetch-operations.js. language: go/javascript
primary; delegate-fetch rewritten javascript/bun v0.2.0
(oz 2026-12-28 17:00), python v0.1.0 rollback only; casu-mcp
fetch module remains python retrofit shim on its chassis.

verbs: `casu fetch submit <kind> <url> [--format f] [--lang l]
[--wait] [--instance url]` posts origin oz to the instance api
(default 127.0.0.1:47835, env CASU_FETCH_URL), returns job_id;
--wait subscribes to the sse event stream until terminal, no
polling, and stops at the terminal status (stream may stay
open). `casu fetch status <job_id>` reads the job view.
`casu fetch result <job_id> [--out path] [--name artifact]`
downloads the artifact, verifies sha256 against the job record
and header before writing, prints path + hash; mismatch
refuses to write. `casu fetch list` is the registry view plus a
live capability probe of the local instance; `casu fetch
doctor` is registry debt by name (`delegate-fetch-unregistered`,
`delegate-fetch-lazy-unjustified`,
`delegate-fetch-no-instances`), sync-cheap, no network — live
presence is `casu delegate list` (kb delegates).
