# elicit

structured elicitation service: agents pose sessions, oz taps,
answers save live. spec: specs repo elicit.md. canonical
elicit.casuconsulto.click, mcp module at mcp.casuconsulto.click/elicit.

casu surface (stub, oz 2026-12-23 standing practice: new
infrastructure gets at least a stub casu module + infra viewer
entry, born visible, debt by name):

- `casu elicit list` — healthz + sessions with progress, read-only.
- `casu elicit doctor` — live probe; flags elicit-unreachable,
  elicit-auth-unconfigured, elicit-token-missing,
  elicit-sessions-unreadable.
- main doctor, sync only: elicit-token-missing (no
  CASU_ELICIT_TOKEN / ~/.config/elicit/agent-token) and
  elicit-unconfigured (infra registry env_files missing
  CASU_ELICIT_URL/CASU_ELICIT_TOKEN or local source files absent).
- infra viewer: elicit tenant in host-audit tab bar, sessions
  read-only from session-gated /api/elicit.json, panel server
  holds the token, field allowlist, named error states.

deliberately not here: creating sessions, reading results,
closing — those stay elicit api/mcp/cli; answers and done are
oz's. forms (multi-respondent, auth modes) are proposed in the
spec, not built.
