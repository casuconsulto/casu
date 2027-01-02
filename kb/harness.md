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

public api route (2027-01-02): `api.casuconsulto.click/harness/*`
(hardchats relay, ec2) serves `POST /v1/chat/completions`,
`GET /health`, `GET /v1/models` from the ec2 harness loopback
127.0.0.1:18085. auth is unified-auth api tokens only: mint in
auth.casuconsulto.click/account with scope `harness:inference:use`
(named service principal, chip picker knows the scope), relay
introspects every bearer as client `hardchats`, caps per
principal (30/min, 2000/day env defaults, tacitus inference).
deck session bearer + shared HARNESS_DECK_TOKEN dropped
2027-01-02 (oz call) — casu-deck prompt dispatch and cors toy
callers need minted tokens. all inference routes through 343;
corebump operator is the first intended minter.
