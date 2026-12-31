# built-but-undeployed

prod-direct drift signal: registry deployable properties whose
last-touched commit is newer than the newest deploy artifact on
record, aged past one business week (five business days).

- detection: `src/undeployed.js` scanUndeployed — registry
  deployables (channels/canonical_host/deploy_set, not retired)
  × last commit touching source_dir (last thing + date) vs
  deploy artifacts (deploy ledger via driver ledger-latest subprocess, casu audit, driver pending
  log). rows carry evidence source.
- verdicts: deployed-current, undeployed-fresh,
  built-undeployed (aged), deploy-evidence-unknown.
  driver-direct deploys invisible to casu audit land in
  unknown, never claimed undeployed.
- doctor kind `built-undeployed`, aged only, named per
  property with last thing + date. problems remediation:
  deploy through driver, verify token live, or name why held.
- surface: `casu deploy undeployed [--shape
  full|weekly-stale|daily-collapsed]`. one line per property:
  name — last thing (date, age business days, dirty count).
- daily async-note section shape is oz's call among full
  (aged named daily), weekly-stale (count daily, named
  weekly), daily-collapsed (count + oldest three named).
  not picked silently; cron wording follows his choice.
