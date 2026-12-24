# provenance: vercel-exit

twin of kb/vercel-exit.md. node body states the canon clean; this file carries origin and evidence.

## moved from kb/vercel-exit.md (2026-12-23 cleanup)

provenance: oz + tacitus, 2026-12-16 evening; recorded from memory
2026-12-16 and standing doctrine since. operational history node
(casu corpus = work memory, oz routing 2026-12-20).

2026-12-16 ~22:15 cst the vercel account went billing-disabled:
every canonical returned 402 DEPLOYMENT_DISABLED and the vercel api
token was invalid. oz ~22:43 cst: "get everything up and working
again pls". canonicals were cut over box-direct (caddy on our own
boxes) the same night and origins verified.

pitfall: older docs/recipes mentioning vercel deploys are historical
unless current kb says otherwise. do not frame "retry when vercel
unblocks" as a path.

doctor debt batch 2026-12-20 (oz approved): registry
`vercel_project`/`vercel_link_dir` fields removed (38 fields; all
equalled the project name, driver falls back to it), `.vercel`
linkage dirs deleted from source trees (29, incl. docs-site
`.vercel-wiki`/`.vercel-docs`). named exception: `vercel.json`
in deploy/preview sets (30 projects) is the shell rewrite/header
config the box shim consumes today — legacy filename, current
routing, not residue. doctor flags only dead vercel files
(missing, unparseable, or no rewrites/headers/redirects).
renaming shell config off the vercel filename is a future lane
touching live serving, not done here.
