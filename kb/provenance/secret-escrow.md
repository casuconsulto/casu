# secret-escrow — provenance

twin of kb/secret-escrow.md. body states the current rule;
origin and evidence live here.

- 2026-12-30: oz ruled the usb secret escrow (s.krow)
  design — disaster recovery first, general secret store
  second; provider/name entries with note/status; push
  appends a version, never overwrites; no delete; pull
  latest or specific version; rollback promotes an old
  version as new latest. memory 2026-12-30 line 463,
  claim d01be6c569c4d626ab8bdd539d54a593.
- 2026-12-30: enrollment is oz's own step so passphrase,
  recovery phrase, and totp secret never enter tacitus's
  context; staging/enrollment output deleted only after
  oz confirms both are stored elsewhere. memory
  2026-12-30 line 478, claim
  0217c634c05a5d6555e8e869fc864c80. enrollment completion
  state at claim time is not carried as current fact.
- promoted 2026-12-31 from the manual dec 24-30 candidate
  sample, oz-approved cohort.
