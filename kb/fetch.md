# fetch

provenance twin: kb/provenance/fetch.md.

delegate fetch: one fetch service with registered kind
adapters (youtube-transcript, article-text, media), installed
on vm/ec2/cloud/flyusa-32 (macbook someday), instances
delegating to each other over tailnet abyssinian-hops. spec:
specs repo delegate-fetch.md. nothing built yet; this page and
the casu stub are the born-visible registration.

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

casu surface: `casu fetch list|doctor` (src/fetch.js), registry
entry `delegate-fetch` in deploy-budget registry, doctor debt
by name (`delegate-fetch-unregistered`,
`delegate-fetch-lazy-unjustified`,
`delegate-fetch-no-instances`) until instances install and
report. casu maintains the delegate list once instances exist;
doctor then flags offline/skew/breaker/quota per spec.
