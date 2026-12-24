# verb-inventory provenance

- direction: oz, 2026-12-22 23:54 cst, elicit chat. dictation readings: "Cassie" = casu, "parliament for James" = provenance (separate). substance: casu for capture with provenance separate; a casu spec verb for capturing and pulling up specs; a spec can live in rag, wiki, or a github repo; identify all verbs for things done a lot, each an action under casu.
- context same night: vault secret store + blocking request primitive specced (specs repo), elicit prod live, dns doctor debt landed, spec-body verbatim-quote correction. recurring-action list drawn from that night plus AGENTS.md standing rules.
- inventory method: tacitus ran the cli usage path and read dispatch in src/casu.js, listed casu-mcp modules and panel actions from source. mapping, proposed namespaces, spec-verb design, and gap ranking are tacitus inference, unratified.
- status: proposed. no verb built by this document.

## moved from kb/verb-inventory.md (2026-12-23 cleanup)

verified 2026-12-22 by running the cli usage path and reading dispatch in src/casu.js; not from memory.

- `(kb vault, built 2026-12-23)` — casu vault namespace

gaps ranked by frequency × pain (as written; spec/secret/elicit gaps since built — kb spec, kb vault, kb elicit):

1. **spec capture** — multiple times a day, every time by hand with format drift (verbatim quotes in bodies recurred tonight). verb + scaffold + doctor ends the class.
2. **secret request/pull** — every provisioning step; tonight it blocked dns programmatic proof. vault spec exists; verb is its cli face.
3. **blocking request/wake** — every human-in-loop step currently ends with a chat doorbell. one primitive, three tenants already built separately.
4. **elicit verb** — sessions are now routine; cli/mcp split means no audit trail in casu and no doctor view of open/stale sessions.
5. **git enroll/feed** — every new project; doctor flags unverified feeds that a verb could verify at creation.
6. **rename sweep** — rare but brutal; tonight's rename half-landed silently. checklist verb with named remainders.

| spec capture / pull up | specs repo by hand, subagent briefs | **missing** |

| elicit session create/results | casu-mcp elicit module + tools/elicit.py | elsewhere |

| secret request / pull | keydrop page by hand; vault specced only | **missing** |


## superseded snapshot: 26-verb inventory (recount 2026-12-23)

recount method: dispatch `verb ===` names in src/casu.js (40 incl. 5 aliases = 35 canonical), subverbs from module cmd dispatch, panel actions from PANEL_ACTIONS, mcp modules from casu-mcp/casu_mcp/modules/. prior body below verbatim as history; current body is the recount.

> # verb inventory
> 
> provenance twin: kb/provenance/verb-inventory.md.
> 
> principle: every recurring action in the estate is a casu verb (namespace + subverb), or is named debt. casu is the front gate; a verb may delegate to a driver, mcp module, panel action, or service api, but the name, gates, audit record, and doctor visibility live in casu. an action done by hand more than twice without a verb is a gap ranked by frequency × pain.
> 
> ## current cli verbs (26)
> 
> usage string and dispatch agree, with aliases noted.
> 
> | verb | subverbs / shape | module |
> |---|---|---|
> | explain | `explain <topic>` kb text | casu.js |
> | status | registry counts/types/tiers | casu.js |
> | doctor | `[project] [--no-dns]` debt ledger + dns flags | casu.js |
> | workpath | `workpath <name>` route/prereqs/proof | casu.js |
> | where | `where <project>` registry lookup | casu.js |
> | index | `index [dir]` index.md check | casu.js |
> | panel | `panel [port]` admin panel server | panel.js |
> | deploy | `<project> <dev\|preview\|prod>`, `rollback <project>` | deploy.js → driver |
> | examples | `[verify]` template signatures | scaffold.js |
> | new | `new <type> <name>` (alias scaffold) | scaffold.js |
> | problems | `[--no-live] [--limit] [--project]` ranked debt+live | problems.js |
> | advisory | assignment records, no execution | problems.js |
> | decide | authority/blocker decision for a change | problems.js |
> | cloudzy | plan + `watch` (aliases migration, hosts) | migration.js |
> | canonical | flip-readiness check | canonical.js |
> | ssh | `<host> [-- cmd]\|ensure\|doctor\|git-env` | ssh.js |
> | rag | `index\|search\|related\|node\|bootstrap\|propose\|doctor` | rag.js |
> | export / import | backup manifest out/in | export.js |
> | audit | `[host] [collectors\|full]` host-audit collectors | audit.js |
> | publish-doctor | ship registry/doctor to hosts | live.js |
> | snapshot | `dns\|caddy\|switches\|all` (alias snapshots) | snapshots.js |
> | automation | cron/process inventory report | automation.js |
> | dns | `list\|ensure\|ensure-host\|create\|edit\|delete\|doctor`, dry-run default | dns.js + adapter |
> | readme | freshness+lint sweep, `override <project> --reason` | readme-*.js |
> | delegate | `status\|doctor\|ingest [host]` (alias delegates) | delegate.js |
> | affect | `show\|log\|event\|adjust\|replay\|import\|baseline\|doctor\|shadow\|config\|set-mode` | affect.js |
> | stores | state-store inventory (dispatch only; missing from usage string — fix) | stores.js |
> 
> panel actions (infra actions tab, gated + confirm + audit): audit-run, registry-doctor-refresh, cloudzy-watch, rag-reindex, delegate-ingest, publish-doctor, report-generate, schedule-create, schedule-cancel. these are panel surfaces over verbs above plus vm-queue actions with no cli verb (rag-reindex, delegate-ingest, report-generate, schedule-*).
> 
> casu-mcp modules (per-property tool endpoints, not cli verbs): bouncer, cads, discord, elicit, gigglebitch, kinesys, local (local-agent proposals), player, pond, tacitus, tasks, up.
> 
> ## recurring actions mapped
> 
> | action | where it lives now | state |
> |---|---|---|
> | deploy preview/prod, rollback | casu deploy → driver, token verify | verb |
> | dns ensure/record | casu dns (unprovisioned key = doctor debt) | verb |
> | doctor / problems / advisory | casu doctor/problems/advisory + panel | verb |
> | host audit run/report | casu audit + panel host-audit tab | verb |
> | backup/snapshot | casu snapshot, export/import | verb |
> | delegate route/status | casu delegate | verb |
> | readme pass | casu readme sweep + lint | verb |
> | new project scaffold | casu new + examples | verb |
> | rag search/bootstrap | casu rag | verb |
> | spec capture / pull up | casu spec (kb spec) | verb |
> | elicit session create/results | casu elicit + casu-mcp elicit module (kb elicit) | verb |
> | secret request / pull | casu vault (kb vault) | verb |
> | approval request / wake | local-agent proposals via casu-mcp local; muse cards | elsewhere, fragmented |
> | ledger explore (harness) | infra host-audit tenant | elsewhere (panel only) |
> | rename sweep | ad hoc coordinator briefs | **missing** |
> | tally (mockup/over-explanation/echo) | tally files by hand | **missing** |
> | git enroll / discord feed | kb procedure + casu-gitlog config by hand | partial (doctor flags, no verb) |
> | theme/palette apply | per-property selector, themes repo | elsewhere |
> | passkey enroll | per-host rp, per-property ui | elsewhere, fragmented |
> | schedule action | panel schedule-create only | partial |
> | report generate | panel vm-queue only | partial |
> | prod flip (canonical switch) | driver switch.py by hand | partial (canonical verb checks, does not flip) |
> | og/embed identity check | doctor gate | verb-adjacent |
> | session/chat rename, handoff relay | chat tools by hand | elsewhere (not casu's to own) |
> 
> ## proposed namespaces
> 
> namespaces for things with a lifecycle; flat verbs stay flat. every namespace gets `doctor` (standing debt by name) and audit-logged mutations.
> 
> - `casu spec new|show|list|search|doctor` — capture/pull, design below.
> - `casu elicit create|list|results|close|reopen|doctor` — thin verb over the elicit api/mcp module; session link + done-state in audit log. answers/done remain the human's, never a verb.
> - `casu vault request|list|status|wait|doctor|pull-to-env|widget` — scoped secret drop (kb vault); widget encrypts in-widget, pull decrypts locally to env file, audit by name never value. filling is the human's, never a verb.
> - `casu request create|wait|status|cancel` — blocking human-request primitive; elicit session, vault drop, approval grant are tenants. wait = long-poll/wake with submitted/denied/expired/cancelled as outcomes.
> - `casu git enroll|feed|doctor` — repo creation under org, discord git-feed routing by visibility, webhook verify; doctor already flags, verb closes the loop.
> - `casu rename <old> <new> [--dry-run]` — sweep plan: dir, repo, registry, dns, mcp module, spec, kb, connector doc; executes checklist, reports unverified remainders by name.
> - `casu tally add|list|report` — append finding to named tally, dedupe by id, counts for doctor.
> - `casu flip <project> <preview|prod>` — canonical switch through driver with canonical-check gate + dns gate + ledger record. flip remains a human call; verb executes a named approval, never decides.
> - `casu schedule create|list|cancel`, `casu report generate|list` — promote panel-only vm actions to verbs; panel becomes a surface over them.
> - `casu ledger <source> [query]` — read-side explorer over ledger-kind sources (harness first), same data the panel tenant renders.
> - `casu auth enroll|status|doctor` — passkey enrollment state per host/rp, doctor nags unenrolled surfaces. enrollment ceremony stays in browser; verb tracks and links.
> 
> ## casu spec design
> 
> capture and retrieval of specifications as a casu action. storage is the specs github repo (source of truth), indexed into rag (casu corpus) and linkable from wiki nodes; spec bodies are specification only, provenance in a separate twin document.
> 
> - `casu spec new <slug> [--title T] [--status proposed|ratified]`: scaffolds `specs/<slug>.md` (status line, one-line provenance pointer, empty section skeleton: shape, contract, open calls) and `specs/provenance/<slug>.provenance.md` (attribution, quotes, dictation readings, incident narrative). refuses if slug exists. secret scan both files, commit + push, rag reindex hook. never writes discourse into the spec body; the scaffold has no field for it.
> - `casu spec show <slug>`: print spec body; `--provenance` prints the twin; `--path` prints repo path.
> - `casu spec list [--status S]`: slug, title, status, last commit date; status parsed from the status line, missing status = doctor flag.
> - `casu spec search <query>`: rag search scoped to specs, falls back to grep over the repo when index is stale, labels which.
> - `casu spec doctor`: specs missing provenance twin, twins without specs, verbatim-quote blocks detected in spec bodies, missing status line, unpushed spec commits, rag index staleness for specs. debt by name, same ledger as everything else.
> - amendments are edits to the spec body; new discourse goes to the twin. ratification flips the status line in its own commit so git log shows the decision point.
> 
> ## gaps ranked by frequency × pain
> 
> 1. **blocking request/wake** — every human-in-loop step currently ends with a chat doorbell. one primitive, three tenants already built separately.
> 2. **git enroll/feed** — every new project; doctor flags unverified feeds that a verb could verify at creation.
> 3. **rename sweep** — rare but brutal; a rename half-landing silently is the failure mode. checklist verb with named remainders.
> 4. **flip** — prod flips are deliberate and infrequent, but hand-run switch steps are exactly where silent half-states breed.
> 5. **tally** — frequent, low pain per instance, findings currently die in files nobody re-reads; doctor surfacing is the value.
> 6. **schedule/report promotion** — panel-only actions are invisible to agents; verb makes them composable.
> 7. **auth/ledger read verbs** — visibility gaps; panel tenants exist, agents cannot query them.
> 
> small fixes noted while inventorying: `stores` verb missing from usage string; panel vm actions (rag-reindex, delegate-ingest, report-generate) have no cli equivalent.
