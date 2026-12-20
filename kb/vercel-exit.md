# vercel exit — billing-disabled, canonicals box-direct

provenance: oz + tacitus, 2026-12-16 evening; recorded from memory
2026-12-16 and standing doctrine since. operational history node
(casu corpus = work memory, oz routing 2026-12-20).

2026-12-16 ~22:15 cst the vercel account went billing-disabled:
every canonical returned 402 DEPLOYMENT_DISABLED and the vercel api
token was invalid. oz ~22:43 cst: "get everything up and working
again pls". canonicals were cut over box-direct (caddy on our own
boxes) the same night and origins verified.

consequences, still current practice:

- vercel is out. deploys go through the driver process
  (deploy-budget driver + registry manifests), never vercel, never
  hand-copy. see kb deploy.
- a deploy that cannot be verified live (token/health observed) is
  not done; the outage is why proof levels are named.
- this inflection is part of why casu exists: one deterministic
  entry point instead of stale instructions and by-chance deploys.
  see kb rag, docs/rag-living-wiki-spec.md.

pitfall: older docs/recipes mentioning vercel deploys are historical
unless current kb says otherwise. do not frame "retry when vercel
unblocks" as a path.
