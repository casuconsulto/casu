# vercel exit — billing-disabled, canonicals box-direct

provenance twin: kb/provenance/vercel-exit.md.

canonicals are box-direct; vercel is out.

consequences, still current practice:

- vercel is out. deploys go through the driver process
  (deploy-budget driver + registry manifests), never vercel, never
  hand-copy. see kb deploy.
- a deploy that cannot be verified live (token/health observed) is
  not done; the outage is why proof levels are named.
- this inflection is part of why casu exists: one deterministic
  entry point instead of stale instructions and by-chance deploys.
  see kb rag, docs/rag-living-wiki-spec.md.

doctor flags only dead vercel files (missing, unparseable, or no rewrites/headers/redirects). `vercel.json` in deploy/preview sets is the shell rewrite/header config the box shim consumes today — legacy filename, current routing, not residue; renaming shell config off the vercel filename is a future lane touching live serving.

pitfall: older docs/recipes mentioning vercel deploys are historical
unless current kb says otherwise. do not frame "retry when vercel
unblocks" as a path.
