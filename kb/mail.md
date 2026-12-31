# casu mail

spec: specs/casu-mail.md. slice 1 live shape:

- api `/casu/mail/*` on casu server: health/status/messages/
  messages/<id>/search/drafts/send/ingest. scoped bearers
  read/draft/send/ingest (`CASU_MAIL_TOKEN_*`), closed unconfigured.
- draft gate: send only `{draft_id, confirm:true}`; verified
  allowlist `CASU_MAIL_VERIFIED_RECIPIENTS` checked before ses
  (sandbox, kb/auth). empty allowlist = send closed.
- ingest: ses->s3 raw mime, sigv4 list/get, parse + index, dedupe
  s3 key/message-id. bucket `CASU_MAIL_S3_BUCKET`; unconfigured
  named, not empty-success.
- cli `casu mail list|read|search|status|ingest|draft|send`;
  remote `CASU_MAIL_URL` + scoped tokens, local store fallback.
  send without --confirm stops at draft.
- mcp casu-mcp mail module: list/read/search/status/draft +
  confirm-gated send, tokens server-side.
- store `CASU_MAIL_STORE` or ~/.cache/casu/mail.json, atomic.
