# casu

casu is a command-line tool that keeps track of a small fleet of
software projects and the servers they run on, and checks them
against a shared set of rules before anything is deployed or
changed. it is built for casuconsulto, the organization that owns
those projects, and for the AI agents and humans who maintain
them: instead of relying on whoever happens to remember how a
project is set up, casu reads the recorded facts and reports what
is missing, stale, or out of policy. the name is latin for "by
chance" — the joke is that casu exists to eliminate by-chance
happenings. casu also stands for "casu ain't su": the gated front
door, not a root shell.

## what it does

- **inventory and health checks.** `casu status` summarizes every
  known project; `casu doctor` checks each one for debt: missing
  docs, tests, or index files, stale or newcomer-hostile READMEs,
  missing social-preview (Open Graph) metadata on public web
  pages, git enrollment problems, and leftover configuration from
  retired hosting setups. each finding comes with a severity
  deadline, such as "nag in development, block in production".
- **a knowledge base.** policy and practice live as markdown
  notes in `kb/` (the knowledge base); `casu explain <topic>`
  prints one, so an agent or a new maintainer can look up how
  deploys, environments, or git enrollment are supposed to work
  instead of guessing.
- **workpaths.** a workpath (a named procedure with steps,
  prerequisites, a verification check, and a rollback) describes
  how to do recurring jobs — deploy a project, enroll it in git,
  fix a README — the same way every time. `casu workpath <name>`
  prints one.
- **deploy gates.** projects move through three environments:
  dev (a development deployment, checks only nag), preview (a
  pre-production deployment used to verify a change before it
  goes public), and prod (the live production deployment, where
  failing checks block). `casu deploy` routes a project to an
  environment through those gates and verifies the result is
  actually live.
- **project scaffolding.** `examples/` holds a minimal template
  for each project type (static site, service, library/cli,
  content, corpus, and others); `casu new <type> <name>` copies
  one as the starting point for a new project, so new projects
  satisfy the checks from the start.
- **problems and decisions.** `casu problems` ranks everything
  doctor and the live servers report, worst first;
  `casu advisory` turns that into assignment records, and
  `casu decide` applies the same ranking rules to a single
  described problem.
- **server and DNS bookkeeping.** casu tracks the two servers
  the projects run on, cloudzy and ec2 (both are rented virtual
  servers), their DNS records, SSH access, data stores, and
  periodic snapshots of that configuration in `snapshots/`.
- **convention surfacing.** `casu conventions <task-type>` prints
  the standing conventions that bind a kind of task (deploy, git,
  ui, code, and others) as short rules with provenance and a
  pointer into `kb/`, capped small enough to read at task start.
  `casu conventions doctor` checks the map against the knowledge
  base and flags the agent instruction file when it grows past
  its size budget; `casu conventions miss` records when a
  convention was violated and whether it had been surfaced.
- **search over its own notes.** `casu rag search <query>`
  searches the knowledge base and docs (retrieval-augmented
  generation plumbing: keyword search always, embeddings when
  configured; build the index first with `casu rag index`).
- **an admin panel.** a small web page showing the doctor
  ledger, ranked problems, environments, and server state.
  reading is public; anything private or action-taking sits
  behind a passcode/passkey login.
- **an audit log.** actions casu takes or records are appended
  to `audit/audit.jsonl`, one JSON record per line, so there is
  a durable trail of what was done and why.

## how it works

casu itself is a Bun/JavaScript CLI with no dependencies. it does
not own the list of projects: it reads a registry (a JSON file
listing every project, its source directory, its type, and its
hostnames) maintained by deploy-budget, the deployment
registry/driver that ships projects to the servers. by default
casu looks for that file in a deploy-budget checkout in the
maintainer's workspace; set the `CASU_REGISTRY` environment
variable to point it at a registry file anywhere else, which is
also how the tests run it against fixtures.

the rules casu enforces are deliberately split in two: each
project declares its own local facts (in its manifest and files),
and casu declares the shared policy — what counts as debt, which
environment blocks on what, what a README must look like. a
project cannot quietly move its own goalposts. most commands are
read-only; the ones that act (deploy, DNS changes, scaffolding)
record what they did in the audit log. changing the canonical
hostname of a project (its public production address) is gated
by a checklist command that verifies the replacement is live and
authenticated before the switch is allowed.

two smaller pieces sit beside the CLI: `server/` is a small
Python service that runs on each server and publishes read-only
JSON about that host (structure, processes, stores, logs), which
the panel and problem ranking consume; and `affect/` holds an
experimental instrumentation subsystem that records events and
derives state from them — it runs in observation-only mode and
nothing depends on its output yet.

## structure

- `src/` — the CLI and its modules, one file per concern
  (doctor checks, deploy, DNS, search, the panel, and so on).
  `src/index.md` maps them.
- `kb/` — the knowledge base: one markdown note per topic,
  printed by `casu explain`.
- `docs/` — longer design documents and the spec;
  `docs/history.md` holds the project's history/design notes.
- `examples/` — a minimal template project per project type.
- `tests/` — the test suite (Bun tests, plus Python tests for
  the server pieces).
- `server/` — the per-server read-only status service.
- `snapshots/` — periodic exported copies of DNS, web-server,
  and environment-switch configuration, kept in git so changes
  are visible as diffs.
- `scripts/` — maintenance scripts, including the doc generator.
- `audit/` — the append-only audit log.
- `index.md` files throughout the tree summarize each folder for
  a reader (human or agent) arriving cold.

## run / use

prerequisites: [Bun](https://bun.sh) (the version is pinned in
`.bun-version`); `git` and the GitHub CLI (`gh`) for the checks
that inspect repositories. there is nothing to install — casu
has no package dependencies and runs from a clone. the commands
below invoke it through Bun; `package.json` also declares a
`casu` binary (`src/casu.js`) for anyone who links it onto their
path, which is the form used in the descriptions above:

```
bun run src/casu.js explain embed
bun run src/casu.js status
bun run src/casu.js doctor --json
bun run src/casu.js workpath git-enrollment
bun run src/casu.js where embed
bun run src/casu.js index
bun run src/casu.js examples verify
bun run src/casu.js new static my-project --dry-run
bun run src/casu.js problems --limit 10
bun run src/casu.js readme
bun run src/casu.js rag search "deploy gates"
bun run src/casu.js ssh doctor
bun run src/casu.js dns doctor
```

running it with no command prints the full usage line; most
commands accept `--json` for structured output. `status`,
`doctor`, `where`, `problems`, `readme`, and `deploy` need the project
registry described above; `explain`, `workpath`, `index`, and
`examples` work from the clone alone.

the admin panel runs locally with `bun run panel`
(http://127.0.0.1:4317/ by default). tests and generated docs:

```
bun test
bun run docgen
```

## status / notes

casu is personal infrastructure: it is shaped around one
organization's projects, servers, and habits, and parts of it
(the panel, the per-server service, the experimental `affect/`
subsystem) only make sense in that setting. the general shape —
a registry of projects, policy checks with environment-aware
gates, procedures as data, an audit trail — is the reusable
idea. documentation is public; only secrets are private, and
none live in this repository.

history/design notes: [docs/history.md](docs/history.md). the
full design spec is [docs/spec.md](docs/spec.md), and the admin
panel is described in [docs/admin-panel.md](docs/admin-panel.md).
