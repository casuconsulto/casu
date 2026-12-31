# casu harness

`casu harness health|models|usage|quota|archive|doctor` — the
343-harness http api as a casu verb (anything wired gets a
verb). env `HARNESS_URL` (default http://127.0.0.1:8085),
`HARNESS_TOKEN` bearer if set.

answers carry state `ok|empty|partial|unavailable`, source, and
fetched_at; empty (searched, nothing) never masquerades as
unavailable (harness or archive down/disabled). archive
subcommands wrap the window-archive endpoints
(windows/window/search/reconcile/forget); list is metadata-only
partial, verbatim via `archive window <id>` drill-down.
doctor probes /health plus an archive tag search and flags
unavailable surfaces by name. js sdk: `sdk/` in 343-harness.
