# laziness — provenance

oz, 2026-12-23 18:21 cst, elicit chat, rejecting a 2gb
upgrade for one-box consolidation:

> "We're not doing the two gigabyte thing I've told you that
> we can't do that Like we should be able to if we have
> everything in one box redesign everything so it uses less
> fucking memory and not have to have everything running."

> "yeah laziness should be the default design pattern for
> everything not everything loaded at once. There's no need
> for that ever. Maybe in UIs like on the front end where
> the browser can handle all that but not in the back end."

incident behind it: cloudzy thrash 2026-12-23 17:59 cst —
1 cpu / 961mb, 53 units, ~763mb rss, swap 963mb used
permanently; our own deploy burst tipped it into swap
thrash, infra tenants stuck loading. ec2 load 0.09 by
contrast. combined working set ~1.39gb across both boxes;
env-duplicate processes (infra×3, markus×3,
canonical-shell×3, tunes 4 procs) named in the one-box
brief same evening.

tacitus framing, unratified beyond the ruling: registry
`lazy` declaration shape, `always-on-undeclared` doctor
flag, intake question. oz ratified the pattern, not these
mechanisms specifically.
