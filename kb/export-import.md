# export-import — map + rebuild strategy backup

provenance: oz 2026-12-20 16:36 cst, casu batch lane B. "back up
the map and the strategy to replicate the data (if possible)", not
"back up all the data" — mostly for the casu wiki + living wiki
agentic knowledge store. built: src/export.js + `casu export` /
`casu import` verbs + tests/export.test.js + workpath
export-import.

export: `casu export [--scope private|public] [--out <path>]
[--retain N] [--json]` writes manifest json + human md summary,
default ~/.cache/casu/exports/<yyyy-mm-dd>/casu-export.{json,md}.
manifest = map, not dump: stores (casu kb/docs/index/workpaths,
registry projects from deploy-budget registry.json, living wiki
nodes/raw), sources (repo remote normalized to https clone url,
local path in ~/ form, branch, HEAD, dirty count), node schema
v1 fields + visibility/status/provenance enums, chunking
(summary + heading sections), embeddings (gemini
gemini-embedding-001, outputDimensionality 256, route
scripts/embed-gemini.py surrogate or GEMINI_API_KEY/
CASU_EMBED_API_KEY — env names only, never values), provenance
rules, exact rebuild steps per store + global (clone, checkout
HEAD, `casu rag index`, `casu rag doctor`, `casu import
<manifest>` verify, `casu doctor`), per-file sha256 + node
content_hash, counts, manifest_digest (tamper evidence over the
stable manifest body). contains_content: false — no node bodies,
titles, or summaries anywhere in the manifest, public or private;
ids + hashes + pointers only. sources in git are truth; the
index (~/.cache/casu/rag-index.json) is disposable and its meta
snapshot is recorded, not the index itself.

classification / privacy: default scope private. the manifest
carries private node ids + hashes, so it is marked
classification: private, written 0600 in a 0700 dated dir under
~/.cache, and refused inside the public casu repo (override
--allow-public-path, don't). never commit a private manifest to a
public repo; it lives local/private only. `--scope public` strips
private/internal entries and withholds the living-wiki store
entirely (no ids, titles, counts, hashes, or HEAD — same rule as
rag --scope public) and runs a leak check (structural +
forbidden strings) before writing; a failed check writes
nothing. the md summary carries counts + pointers only, no
private ids even in private scope.

import: `casu import <manifest.json> [--apply]
[--force-diverged] [--no-embed] [--json]`. dry-run by default:
digest check, per-store present/missing, HEAD match, file hashes
ok/missing/diverged (path + hash prefixes only, private content
never printed), extra files added since export (drift), rebuild
plan. clean dry-run = restore proven. --apply clones missing
repos from manifest remotes, fetches + checks out manifest HEADs,
reindexes rag (embeddings unless --no-embed), runs rag doctor,
then re-verifies. diverged private material (hash mismatch or
missing file in a private store / non-public node) refuses apply
without --force-diverged; the flag discards tracked local changes
in that repo via checkout -f, untracked extras are left in place
and reported. a tampered manifest (digest mismatch) is refused
outright. target overrides for porting/testing: --casu-dir,
--wiki-dir, --registry.

weekly backup pull to vm: cron casu-export-weekly (weekly,
retention keep 8 dated dirs): `casu export --retain 8`. silent on
success, surfaces failure. exports accumulate under
~/.cache/casu/exports/ on the vm — the map pulled down weekly,
even though the data itself already lives in git (casu +
deploy-budget public, living-wiki private).

restore sketch on a fresh machine: install bun + git, gh auth
(private wiki clone), get one private manifest onto the machine
(it is the only artifact that must travel out-of-band; everything
else clones), `casu import <manifest> --apply`, dry-run again to
prove clean. without a manifest, the rebuild steps in kb rag +
this file still replicate the store from the three repos; the
manifest adds exact HEADs + hash verification.
