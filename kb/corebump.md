# corebump

provenance twin: kb/provenance/corebump.md.

synthesized architecture summary — gist plus index, not a
spec recreation. spec: ~/workspace/specs/corebump.md;
repo: ~/workspace/corebump. related: kb/pattern-declared-capabilities.md,
kb/pattern-copyleft-ratchet.md, kb/environments.md,
wiki:method/offline-first-default.

emulator platform: cores run client-side, never
network-bound. the frontend is complete without a backend —
offline drag-in-and-play is the default state, the server
enhances (library, registry, sharing), and netplay is the
named multi-party exception. all core plugins ship with the
full thing so offline play keeps the whole surface.

capabilities are declared with a strict mandatory subset —
the bare minimum a core must provide to function as
intended; optional capabilities are declared when present,
providers can be bolt-on shims/overlays, and first-party
cores use the same pattern with no privileged path. named
platform-promise exceptions (snapshot/restore, determinism)
are allowed because they are named. pattern:
kb/pattern-declared-capabilities.md.

licensing direction: core redistribution must require
staying open source, file/core scope, built-on-top
untouched, agpl-style network clause, ratchet mechanism
recorded as recommendation not ruling, lawyer read owed
before text governs a real release:
kb/pattern-copyleft-ratchet.md.

shape in brief: layer stack with local-wins provenance and
shadowed history (atlas), ingestion from all sources
unverified with no auto-promotion, deterministic
quantum-boundary timing with replay-exact traces,
event-sourced trace/rewind/branch, default-deny sandboxed
plugins, registry list-immediately-unreviewed with human
deciding. property deploys channel=dev freely; promotion
to channel=prod is oz's call (kb/environments.md).
slice-by-slice state lives in the repo and spec, not here.
