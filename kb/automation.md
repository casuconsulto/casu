# automation

provenance: oz 2026-12-20 tabula rasa gap g4 fix. inventory of record:
`snapshots/automation.json`; print + drift check: `casu automation`
(`--json` structured). kb tabula-rasa, docs/tabula-rasa.md stage 11/12.

what is inventoried: every casu-scoped cron/hook/timer/poller/service
with name/kind/host/schedule/purpose/source/status
(verified|residual) — budget-backup.timer (ec2 hourly), host-audit
scheduler (both hosts, cheap 15m, specs+storage daily), casu-gitlog
service (ec2 :8024, api/gitlog) + blog poller 2m #blog + join hailer
2m #welcome, tasks export cron (registry manifest), rag repo hooks
post-commit/post-merge (non-vm), muse casu-maintenance-hourly
(interval@1h: publish-doctor + rag fallback + cloudzy watch), muse
hook casu-rag-rebuild-on-commit (60s HEAD poll), wiki-candidates
daily 13:52:43 / weekly Sun 13:52:43 / monthly dom1 13:52:43,
casu-export-weekly Sun 14:59:39 user_current retain 8. muse cron
schedules are parent-record (cron.list verified 2026-12-20), marked
in each entry's source; definitions are platform state, recreate by
hand at restore from this inventory.

discord: channels #git-log (forum), #git-misc, #git-projects
(forum), #blog, #welcome, #devlog with purpose + env names only.
guild/channel ids are `null` residual by design — ids and token
values are box env data (ec2 service env mode 600) / discord portal,
never in git. casu-discord-admin `config/casuconsulto-server.json`
records desired server structure (names/types, no ids);
casu-gitlog README is the env-name source.

drift: `casu automation` checks every entry/channel name (or its
declared `mentions`) against docs/tabula-rasa.md and lists
`missing_from_doc`. `casu doctor` carries the sibling check as debt
kind `tabula-stale`: registry project count vs doc stated count, env
name classes (registry `env_files` names; backup-*/guest variants
collapse to the class the doc names) vs appendix mentions, host
classes (apex/prod/preview/dev + ec2/cloudzy boxes) vs doc mentions —
one flag per drift, detail names the doc section to update.

rules: new/deleted cron, hook, timer, poller, or channel lands in
snapshots/automation.json in the same feature set, and in
docs/tabula-rasa.md stage 11/12; doctor tabula-stale + casu
automation drift are the tripwires, not substitutes for updating
both. names/schedules only — a secret value or channel id in the
snapshot is a schema failure (tests/automation.test.js).
