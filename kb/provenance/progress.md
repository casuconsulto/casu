# progress provenance

- oz 2026-12-28: progress-counter observability default, progress viewer component in infra plus overarching section enumerating all active progress reports.
- oz 2026-12-30: "the progress reader should probably strve to be realtime as uch as it can (eg for anything running on the machineitself) but i imagine a lot of things (eg agent work and all that) will have to just be serving the last known update"
- oz 2026-12-30: "i think that the producers thing is something that should be built as its own syste. we have a casu verb for it, and vlikely that means we can also end up making an mcp surface for it" / "and then that can be wired into infra"
- oz 2026-12-30 (relayed): tx progress feeds back through casu progress, which pushes to the central progress reporting apparatus on ec2; correction same night: ec2/infra may read a thing's state directly when a mechanism exists (local/socket/queryable endpoint), that direct read is the realtime path for machine producers, push is for producers with no queryable mechanism; record names push vs direct-query + endpoint; mechanism detail may need discussion.
- mechanism detail beyond oz's direction (thresholds, token shapes, grouping, poll cadence) is tacitus inference, labeled in spec infra-progress-viewer amendments.
