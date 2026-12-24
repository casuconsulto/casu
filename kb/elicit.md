# elicit

provenance twin: kb/provenance/elicit.md.

structured elicitation service: agents pose sessions, oz taps,
answers save live. spec: specs repo elicit.md. canonical
elicit.casuconsulto.click, mcp module at mcp.casuconsulto.click/elicit.

casu surface (standing practice: new infrastructure gets at
least a stub casu module + infra viewer entry, born visible,
debt by name; stub grows verbs through the api):

- `casu elicit list` — healthz + sessions with progress.
- `casu elicit doctor` — live probe; flags elicit-unreachable,
  elicit-auth-unconfigured, elicit-token-missing,
  elicit-sessions-unreadable.
- `casu elicit create [--file F|-]` — payload passthrough to
  POST /api/sessions: {title, items:[{kind,payload}], purpose?,
  created_by?, decision_rule?, id?}. sealed mappings never in
  the payload; join on item_id in results.
- `casu elicit results <id>` / `close <id>` / `reopen <id>`.
- token: CASU_ELICIT_TOKEN or ~/.config/elicit/agent-token;
  missing token refuses by name. every verb audit-logged.
- mcp layer: mcp.casuconsulto.click/elicit for any agent, and
  /casu exposes casu itself (kb verb-inventory). mcp tools are
  not tacitus-only (gemini mcp eventually); casu is almost
  entirely for tacitus.
- main doctor, sync only: elicit-token-missing (no
  CASU_ELICIT_TOKEN / ~/.config/elicit/agent-token) and
  elicit-unconfigured (infra registry env_files missing
  CASU_ELICIT_URL/CASU_ELICIT_TOKEN or local source files absent).
- infra viewer: elicit tenant in host-audit tab bar, sessions
  read-only from session-gated /api/elicit.json, panel server
  holds the token, field allowlist, named error states.

deliberately not here: respond/done — answers and the done
button are oz's, in every surface. forms (multi-respondent,
auth modes) are proposed in the spec, not built.
