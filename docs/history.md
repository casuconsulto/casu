# casu — history / design notes

this file preserves the README casu carried before the newcomer
readme pass of 2026-12-21 (oz authorized), which rewrote
README.md for a zero-context reader and moved the dated,
insider-shaped material here instead of deleting it. the text
below is that former README, verbatim apart from heading levels:
it records the stage-by-stage build order (doctor-core, then
deploy routes, example templates/scaffold, problems/advisory/
decision rules, the cloudzy counterpart/migration plan, and the
canonical/auth criterion), the original rationale, and the
admin-panel/canonical status as it stood when written. for
current behavior, README.md, docs/spec.md, and the kb/ notes win
over anything here.

## former README (pre-2026-12-21)

casu (latin: by chance) is the deterministic front gate and librarian for casuconsulto infrastructure. the name is the joke: eliminate by-chance happenings.

### form

bun/js cli, core modules plus project plug-ins, kb markdown truth, registry read from existing deploy-budget manifests, audit append-only jsonl, index.md every traversable folder. doctor-core plus admin panel read/audit plus stage1 deploy routes plus stage2 example templates/scaffold plus stage3 problems/advisory/decision rules plus stage4 cloudzy counterpart/migration plan + stage5 canonical/auth criterion: explain, status, doctor, workpath, where, index, panel, deploy, examples, new, problems, advisory, decide, cloudzy, canonical, ssh.

### function

bootstrap a blank-slate agent with current practice, inventory projects/type/tier, flag debt (index/docs/tests/plug-in/embed-og metadata/vercel residue/backend-name leak/git enrollment/gh/discord git logging), return workpaths with steps/prerequisites/route/verification/audit/rollback, and record audit.

git enrollment is handled through gh: repo creation, remote, push, discord git logging evaluation, branch/environment policy, scaffold committed.

### rationale

tonight's failure class was local-context action: render on wrong box, perms breaking canonicals, backend name leaking. casu forces check against live registry, policy, and kb before action. project declares local facts, casu declares policy/gates/deadlines.

### use

    bun run src/casu.js explain embed
    bun run src/casu.js explain git-enrollment
    bun run src/casu.js status
    bun run src/casu.js doctor --json
    bun run src/casu.js workpath git-enrollment
    bun run src/casu.js where dashboard
    bun run src/casu.js index
    bun run panel
    bun run src/casu.js deploy infra dev
    bun run src/casu.js deploy infra preview --approved "oz approved stage1 2026-12-19"
    bun run src/casu.js deploy infra prod
    bun run src/casu.js deploy rollback infra preview
    bun run src/casu.js panel
    bun run src/casu.js examples verify
    bun run src/casu.js new static my-project --dry-run
    bun run src/casu.js problems --limit 10
    bun run src/casu.js advisory --limit 10
    bun run src/casu.js decide --kind missing-docs --env preview
    bun run src/casu.js cloudzy
    bun run src/casu.js canonical
    bun run src/casu.js ssh doctor
    bun run src/casu.js ssh cloudzy -- uptime
    bun test
    bun run docgen

admin panel: docs/admin-panel.md, local http://127.0.0.1:4317/ (read/audit), preview https://infra.preview.casuconsulto.click/ (bun-built snapshot labeled + live ec2/cloudzy bundles at request time, under-dev pill, public read/audit + passcode/passkey-gated private/actions stage5). cloudzy counterpart https://casu-host.preview.casuconsulto.click/status.json read-only source-labeled. canonical https://infra.casuconsulto.click/ flips only when `casu canonical` criterion flip_ready (oz fully-functional criterion); dns + switch flip are part of the flip sequence, workpath canonical-flip, kb auth.

spec: docs/spec.md. discussion provenance: docs/discussion-log.md. open source, docs public, only secrets private.
