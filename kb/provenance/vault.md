# vault — provenance

oz ratified vault 2026-12-23. contract (api shape, crypto,
recipient key locations, widget hard rules) handed to the casu
lane same day while the service lane builds the dev service;
casu verb/widget/panel shape tacitus, following elicit
(kb elicit, standing practice 2026-12-23: new infrastructure
born visible in casu + infra viewer, debt by name).

## moved from kb/vault.md (2026-12-23 cleanup)

- `(oz 2026-12-23 17:33 cst)` — dogfooding default

- `(oz 2026-12-23)` — casu vault cancel

- `(oz 2026-12-23 12:18)` — widget details from vault via signed manifest

- `vault-widget/7` — footer template version as written (superseded by later widget versions)

v4 (2026-12-23 evening): zero manifest
  fetch in the widget. v3 fetched the manifest on load with
  no timeout and sat at "fetching signed manifest…" on oz's
  ios for >40min while preflight (204, ACAO *, x-fill-token
  allowed), manifest GET with the widget token (200), and
  healthz all verified fine server-side — an ios chat-widget
  iframe fetch can hang indefinitely with no error, so no
  widget fetch is ever unbounded and load-time fetches are
  designed out where the data can ride signed instead.
  second v3 defect found by the v4 dummy e2e parse check:
  the generated widget script did not parse at all
  (single-escaped quotes inside the template literal in
  field rendering), so it sat at its initial status forever
  regardless of fetch — a regression test now parses the
  generated script. the

- `(oz 2026-12-23 16:26: no fallback, make it work)` — no paste-back fallback

missing manifest cors was the ios "Load failed" root
  cause; second bug: unread POST body corrupted keep-alive
  next request ("{}GET" 501), fixed by consuming body up
  front.

- `(oz 2026-12-23)` — generic widget form builder

- `v7 visual (oz screenshot 2026-12-23):`

- `v9 cancel (oz redesign 2026-12-23):`

oz ruling 2026-12-23: acting on the form must wake +
react the agent. submit and cancel are both submissions.
presenting a widget without a watcher is the bug oz hit
twice ("sealed + sent", no reaction; cancel invisible).

