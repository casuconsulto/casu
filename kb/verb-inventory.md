# verb inventory

provenance twin: kb/provenance/verb-inventory.md.

principle: every recurring action in the estate is a casu verb (namespace + subverb), or is named debt. casu is the front gate; a verb may delegate to a driver, mcp module, panel action, or service api, but the name, gates, audit record, and doctor visibility live in casu. an action done by hand more than twice without a verb is a gap ranked by frequency × pain.

## current cli verbs (40)

dispatch in src/casu.js: 48 names, 8 aliases (scaffold→new, advisory→problems, migration/hosts→cloudzy, snapshots→snapshot, import→export, delegates→delegate, lanes→lane), 40 canonical verbs. usage is generated from the verb table; tests pin no drift.

| verb | subverbs / shape | module |
|---|---|---|
| explain | `explain <topic>` kb text | casu.js |
| status | registry counts/types/tiers | casu.js |
| doctor | `[project] [--no-dns]` debt ledger + dns/spec/elicit/vault/go/mcp flags | casu.js |
| workpath | `workpath <name>` route/prereqs/proof | casu.js |
| where | `where <project>` registry lookup | casu.js |
| index | `index [dir]` index.md check | casu.js |
| panel | `panel [port]` admin panel server | panel.js |
| deploy | `<project> <dev\|preview\|prod>`, `rollback <project>` | deploy.js → driver |
| examples | `[verify]` template signatures | scaffold.js |
| intake | `questions\|recommend [--file] [--elicit]` placement interview (kb intake) | intake.js |
| new | `new <type> <name> --intake <answers.json>` (alias scaffold); intake gates scaffold | scaffold.js + intake.js |
| problems | `[--no-live] [--limit] [--project]` ranked debt+live | problems.js |
| advisory | assignment records, no execution | problems.js |
| decide | authority/blocker decision for a change | problems.js |
| cloudzy | plan + `watch` (aliases migration, hosts) | migration.js |
| canonical | flip-readiness check (checks, does not flip) | canonical.js |
| ssh | `list\|<host> [-- cmd]\|ensure\|doctor\|git-env` | ssh.js |
| rag | `index\|search\|related\|node\|bootstrap\|propose\|doctor` | rag.js |
| export / import | backup manifest out/in | export.js |
| audit | `[host] [collectors\|full]` host-audit collectors | audit.js |
| publish-doctor | ship registry/doctor to hosts | live.js |
| snapshot | `dns\|caddy\|switches\|all` (alias snapshots) | snapshots.js |
| automation | cron/process inventory report | automation.js |
| dns | `list\|ensure\|ensure-host\|create\|edit\|delete\|doctor`, dry-run default | dns.js + adapter |
| readme | freshness+lint sweep, `overrides`, `override <project> --reason` | readme-*.js |
| delegate | `status\|doctor\|ingest [host]` (alias delegates) | delegate.js |
| affect | `show\|log\|event\|adjust\|replay\|import\|baseline\|doctor\|shadow\|config\|set-mode` | affect.js |
| stores | `[--no-live] [--write] [--project]` state-store inventory | stores.js |
| spec | `new\|show\|list\|search\|doctor` (kb spec) | spec.js |
| elicit | `list\|doctor\|create\|results\|close\|reopen` (kb elicit); no respond/done | elicit.js |
| vault | `request\|list\|status\|wait\|cancel\|doctor\|pull-to-env\|widget\|fill-paste` (kb vault); no fill | vault.js |
| mcp | `list\|doctor\|scan\|dismiss <project> --reason` (kb mcp) | mcp.js + mcp-scan.js |
| trackist | `projects\|doctor` (kb trackist) | trackist.js |
| go | `create\|list\|doctor` (kb go); list redacted, disable oz-session only | go.js |
| fetch | `submit\|status\|result\|list\|doctor` (kb fetch); delegate-fetch trigger surface | fetch.js |
| tri-surface | `list\|doctor` (kb tri-surface); declared extensions + manifest freshness | tri-surface.js |
| triage | `box\|services\|logs <unit>\|doctor [--host]` (kb triage) | triage.js |

panel actions (infra actions tab, gated + confirm + audit): audit-run, registry-doctor-refresh, cloudzy-watch, rag-reindex, delegate-ingest, publish-doctor, report-generate, schedule-create, schedule-cancel. panel surfaces over verbs above plus vm-queue actions with no cli verb (rag-reindex, report-generate, schedule-*).

casu-mcp modules (per-property tool endpoints, not cli verbs): blog, bouncer, cads, casu, dashboard, discord, elicit, gigglebitch, kinesys, local, player, pond, ransom, tacitus, tasks, trackist, up, vault, wiki.

## recurring actions mapped

| action | where it lives now | state |
|---|---|---|
| deploy preview/prod, rollback | casu deploy → driver, token verify | verb |
| dns ensure/record | casu dns | verb |
| doctor / problems / advisory | casu doctor/problems/advisory + panel | verb |
| host audit run/report | casu audit + panel host-audit tab | verb |
| backup/snapshot | casu snapshot, export/import | verb |
| delegate route/status | casu delegate | verb |
| readme pass | casu readme sweep + lint | verb |
| project intake + scaffold | casu intake + casu new --intake | verb |
| rag search/bootstrap | casu rag | verb |
| spec capture / pull up | casu spec | verb |
| elicit session create/results | casu elicit + casu-mcp elicit module | verb |
| secret request / pull | casu vault + casu-mcp vault module | verb |
| mcp candidate scan/dismiss | casu mcp scan/dismiss | verb |
| box triage | casu triage + casu-mcp casu module | verb |
| trackist projects | casu trackist + casu-mcp trackist module | verb |
| approval request / wake | local-agent proposals via casu-mcp local; muse cards; vault widget watcher | elsewhere, fragmented |
| ledger explore (harness) | infra host-audit tenant | elsewhere (panel only) |
| rename sweep | ad hoc coordinator briefs | **missing** |
| tally (mockup/over-explanation/echo) | tally files by hand | **missing** |
| git enroll / discord feed | kb procedure + casu-gitlog config by hand | partial (doctor flags, no verb) |
| theme/palette apply | per-property selector, themes repo | elsewhere |
| passkey enroll | per-host rp, per-property ui | elsewhere, fragmented |
| schedule action | panel schedule-create only | partial |
| report generate | panel vm-queue only | partial |
| prod flip (canonical switch) | driver switch.py by hand | partial (canonical verb checks, does not flip) |
| og/embed identity check | doctor gate | verb-adjacent |
| session/chat rename, handoff relay | chat tools by hand | elsewhere (not casu's to own) |

## proposed namespaces (not built)

namespaces for things with a lifecycle; flat verbs stay flat. every namespace gets `doctor` (standing debt by name) and audit-logged mutations.

- `casu request create|wait|status|cancel` — blocking human-request primitive; elicit session, vault drop, approval grant are tenants. wait = long-poll/wake with submitted/denied/expired/cancelled as outcomes.
- `casu git enroll|feed|doctor` — repo creation under org, discord git-feed routing by visibility, webhook verify; doctor already flags, verb closes the loop.
- `casu rename <old> <new> [--dry-run]` — sweep plan: dir, repo, registry, dns, mcp module, spec, kb, connector doc; executes checklist, reports unverified remainders by name.
- `casu tally add|list|report` — append finding to named tally, dedupe by id, counts for doctor.
- `casu flip <project> <preview|prod>` — canonical switch through driver with canonical-check gate + dns gate + ledger record. flip remains a human call; verb executes a named approval, never decides.
- `casu schedule create|list|cancel`, `casu report generate|list` — promote panel-only vm actions to verbs; panel becomes a surface over them.
- `casu ledger <source> [query]` — read-side explorer over ledger-kind sources (harness first), same data the panel tenant renders.
- `casu auth enroll|status|doctor` — passkey enrollment state per host/rp, doctor nags unenrolled surfaces. enrollment ceremony stays in browser; verb tracks and links.

## gaps ranked by frequency × pain

1. **blocking request/wake** — every human-in-loop step ends with a chat doorbell or a bespoke watcher. one primitive, three tenants already built separately.
2. **git enroll/feed** — every new project; doctor flags unverified feeds that a verb could verify at creation.
3. **rename sweep** — rare but brutal; a rename half-landing silently is the failure mode. checklist verb with named remainders.
4. **flip** — prod flips are deliberate and infrequent, but hand-run switch steps are exactly where silent half-states breed.
5. **tally** — frequent, low pain per instance, findings die in files nobody re-reads; doctor surfacing is the value.
6. **schedule/report promotion** — panel-only actions are invisible to agents; verb makes them composable.
7. **auth/ledger read verbs** — visibility gaps; panel tenants exist, agents cannot query them.

small fixes noted while inventorying: panel vm actions (rag-reindex, report-generate) have no cli equivalent.
