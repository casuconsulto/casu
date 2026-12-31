# provenance: kb/mcp

- oz 2026-12-23 00:24 cst: mcp tools aren't just for tacitus,
  other agents too (gemini mcp eventually); casu almost
  entirely for tacitus, expose an mcp layer as well.
- oz 2026-12-23 00:25 cst: casu mcp verb enumerating mcp
  sources; project type for mcp connectors if not already one.
- classification of existing connectors + type shape:
  tacitus, from connector docs read 2026-12-23.
- oz 2026-12-23 00:27 cst: mcp scan for things that could
  benefit from a connector, flag them, never break or
  stall, prompt that they might be beneficial; manifest
  interface declaration questioned as the mechanism.
- oz 2026-12-23 00:32 cst: build casu mcp scan advisory.
- three layers (declared/inferred/usage), weights,
  threshold, dismissal signature: tacitus design,
  ratified by the build go.

## moved from kb/mcp.md (2026-12-23 cleanup)

- `(oz 2026-12-23)` — project type mcp-connector



## 2026-12-23 foreign-agent test (gemini)

oz ran gemini developer mode against casu-mcp cold. findings
that changed this page: consent defaulting by resource granted
full scope once (revoked; narrow now always pre-picked);
gemini dedupes custom apps by authorization server, so one
endpoint carries the foreign surface; no http fetch in that
runtime, so the front door moved inside mcp (casu_welcome);
wiki tools repointed from the november docs-site dataset to
the living-wiki nodes, scope-aware by oz's ruling. boundary
probe round: private node reads answer not-found, writes are
elicit create + wiki candidate only.

## merge 2026-12-31

- 2026-12-24: oz corrected the casu-mcp framing — all mcp
  endpoints designed for an agent to operate, tacitus also
  a foreign caller, access tiers are grant scope not
  foreign-safety classes. memory 2026-12-24 line 310,
  claim c948b9c990156946e5fbbdd550ad0481.
- 2026-12-24: oz wants a foreign agent on the casu
  connector able to act as operator, cleanup of its own
  test artifacts included. memory 2026-12-24 line 321,
  claim b709ba83bdd7de1650811da5560c0a2b. (named agent in
  the claim scrubbed to role; the operator point stands.)
- merged 2026-12-31 from the manual dec 24-30 candidate
  sample, oz-approved cohort (updates as merges).
