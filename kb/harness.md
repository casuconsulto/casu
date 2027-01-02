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

catalog probe (2027-01-02, spec harness-catalog-probe): tiered
profiling of the whole catalog — liveness all, deep a/b responders
only, paced per pool entry, cooldown revisit, daily quota hard
stop, full answers stored. store tables probe_runs/probe_results/
model_profiles/model_tags in the ledger sqlite; profiles feed
autopick as tiebreak-with-decay only. tags carry provenance:
probe-derived at threshold vs oz/tacitus impression vs catalog
claims, source labeled everywhere. surfaces: `harness probe
run|status|report|tags` on the harness host, `casu harness probe
status|report|tags` verb, status page harness.casuconsulto.click/
probe behind the unified-auth gate (harness:shell:use). weekly
harness-probe.timer on ec2 (liveness+deep). thresholds/pacing/
quota numbers are tacitus inference until oz ratifies.

shell floor (2027-01-02, spec harness-shell-redefinition): chat
thread messages come from message.user/message.assistant events
(payload.content) folded live and in snapshot `messages` (last
200, reload replays thread). pending (inference.started), empty,
error (inference.failed) are distinct named states, never empty
bubbles. unbound approval-card surface = approval queue.
office-floor renders unavailable until tree component is real.
token streaming: router adapters are non-streaming; fold accepts
message.assistant.delta when a streaming adapter lands.
