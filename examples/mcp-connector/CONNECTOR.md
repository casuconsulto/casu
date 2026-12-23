# thing (mcp-connector example)

- connects an agent to thing through its mcp server at
  `https://mcp.example.invalid/thing`. authenticates via oauth2.
- tools: `thing_list`, `thing_get`. read-only; writes are
  deliberately not exposed.
- unauthenticated requests must fail closed with 401
  (`casu mcp doctor` probes this).
