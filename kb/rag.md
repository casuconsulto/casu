# rag — casu rag + living wiki

provenance twin: kb/provenance/rag.md.

spec: docs/rag-living-wiki-spec.md. built: src/rag.js + `casu rag` cli verb + scripts/embed-gemini.py + tests/rag.test.js.

built: two corpora one engine. casu corpus mechanical from committed
files (kb/*.md, docs/*.md, index.md files, workpaths from src/casu.js,
registry projects as casu:project/* nodes), public by default. living
wiki corpus from ~/workspace/living-wiki/wiki/nodes/*.md (yaml
frontmatter, legacy ids topic:provenance -> wiki:topic/provenance with
legacy_id + alias preserved, legacy status mapped
verified/settled/active/recorded->current, proposed/unresolved->
ephemeral) + raw/ if present (README skipped), private by default.
overrides: CASU_WIKI_DIR, CASU_ROOT, CASU_REGISTRY, CASU_RAG_INDEX,
CASU_MEMORY_DIR.

provenance twins: rationale
ranks, provenance labels. every node with recorded provenance carries
a twin in the provenance namespace (casu:kb/x ->
casu:provenance/kb/x, wiki:topic/x -> wiki:provenance/topic/x), not
only claim-bearing nodes; raw-source slots carry none (absence is the
statement). explicit twin documents (kb/provenance/*.md,
wiki/provenance/*.md) index as file truth and win; where no document
exists yet the index derives a twin from the node provenance stub +
claims/evidence pointers, labeled synthesized_twin/index-derived, no
evidence invented. node bodies document process/rationale/practice;
the twin carries origin/genesis/evidence/verdict. twins inherit
visibility as a ceiling (never more visible than the parent, whatever
the twin document declares), are excluded from default search and from
embeddings (provenance is a separate visit; twin evidence text stays
local), and surface via label/filter/flag below. minimal provenance
stub stays on the node for result labeling; casu frontmatter
provenance/topics/relations/fields now respected at collect.

core schema every node: id slug namespaced (casu:kb/deploy,
wiki:topic/provenance), corpus, kind, title, summary, visibility,
status, provenance{origin,source,genesis}, topics[], relations
[{verb,to}] caps verbs, aliases[], created/updated, fields{}, body,
source_path, source_commit, content_hash. chunking: summary chunk +
heading sections. BM25 keyword + graph neighbors always on; exact
id/alias match boosted (identifiers work model-free).

embeddings: api both corpora one pipeline, gemini
gemini-embedding-001 outputDimensionality 256. route:
scripts/embed-gemini.py (stdin {texts} stdout {vectors,model},
dynamic_credentials surrogate provider custom.gemini,
batchEmbedContents else sequential embedContent), or direct fetch
when CASU_EMBED_API_KEY/GEMINI_API_KEY/GEMINI_API_KEYS set or the
keydrop pool file ~/.config/casu/gemini-keys.txt exists (one key per
line, 600, CASU_EMBED_KEYS_FILE overrides; same keys feed 343
harness) (direct:
batch 25, rotate keys on 429/dead-key before backoff 20/40/60 or
retry-after; script honors 429 retryDelay capped 120s). harness-client
mode (standing config):
~/.config/casu/rag.json {harnessSshHost: cloudzy, harnessTokenFile,
shadowLog, rerank: true} — hook/hourly runs inherit it, env/opts
override. harness is loopback-only on cloudzy and the api relay route
exposes only chat/health/models (embeddings/rerank not routed there;
hardchats relay extension is the long-term door), so standing
transport is an on-demand ssh tunnel (casu ssh registry) to
127.0.0.1:8085, health-checked and reused. harness preferred, direct
pool fallback, failure labeled in shadow log counts-only. search
reranks top 20 via harness /v1/rerank (cohere rerank-v5.0-fast),
fusion order fallback. direct path sends gemini taskType
RETRIEVAL_DOCUMENT/QUERY by role;
index meta embeddings.space stamps model/task/dims and vector reuse
is gated on it — space change re-embeds, never mixes. CASU_EMBED_HARNESS_URL set => 343 harness
POST /v1/embeddings first ({input, model, provider?, role
document|query, dimensions 256}, bearer CASU_EMBED_HARNESS_TOKEN
when set; provider CASU_EMBED_HARNESS_PROVIDER omitted when unset).
model pinned CASU_EMBED_HARNESS_MODEL or gemini-embedding-001 and
verified against the returned model — mismatch or any harness
failure falls back to the direct pool-file path unchanged, never a
silent substitute. CASU_EMBED_SHADOW_LOG appends counts-only jsonl
{ts, route harness|fallback, texts, vectors, dimensions, model,
ok}, never text/titles/keys. search embeds with role query, index
with role document. no secret
printed ever. embedding failure => index still builds, succeeded
slices kept (meta embeddings:partial + embedded count, reused next
run by hash; zero embedded => unavailable + reason), never faked. wiki text to provider
explicit + accepted (spec §6).

index: disposable json ~/.cache/casu/rag-index.json, incremental by
chunk content hash (vectors reused), meta indexed_at + casu/wiki
source commits; query warns when index lags HEAD. uncommitted source
files flagged in results. files+git truth; index-only fact = bug.

usage:
- `casu rag index [--no-embed]`
- `casu rag search <query> [--corpus casu|wiki|both] [--scope public|internal|private] [--provenance oz|tacitus|joint|external|legacy|synthesis|unratified-inferred|inferred|explicit-twin|derived-twin] [--include-twins|--twins-only] [--limit N]`
  provenance filter comma list = or; default search returns primary
  nodes only, each labeled; twins-only/include-twins is the
  provenance-seeking visit. related takes --provenance too and shows
  the twin as a graph neighbor.
- `casu rag related <id>` graph + semantic neighbors
- `casu rag node <id>` full node, alias resolution + delta note
- `casu rag bootstrap [--topic X] [task words...] [--scope ...]` cold
  start: rules (kb process/rag + spec), active fronts (registry/node
  counts; doctor debt not recomputed), relevant nodes, open questions
- `casu rag scan <body> [--since|--until|--full|--dry-run|--out file
  --prompt-version N]` + `casu rag propose --scan <file> [--out file
  --canon-threshold X]` portable semantic candidate surfacing
  (spec: specs/rag-scan-propose.md, src/rag-scan.js +
  prompts/rag-scan-v2.md default, v1 selectable). scan is the
  llm recall layer over normalized units {id,date,text,source,type};
  body is `memory` (typed claim bullets from ~/memory daily
  files, durable types preference|boundary|correction|decision|fact
  at high|medium), gemini provider over the existing key pool,
  model/provider/prompt-version/canon-threshold from rag.json
  `scan{}` + env/flag override (flag > env > file > default),
  per-body watermark in ~/.cache/casu/rag-scan-watermarks.json,
  --dry-run sends nothing. prompt v2: calibration criteria with
  examples (promote/defer/oz-explicit; recovery/health/sharing-
  boundaries/north-star never plain promote), single-unit
  penalty, project-state-is-not-position, and a compact canon
  index (existing wiki/kb id+title) so restatements come back
  relation=update with update_target. hypotheses cite unit ids
  and carry recommendation_reason + relation; validator drops
  invented citations and (v2) missing calibration fields, and
  deterministically forces sensitive-class promote->oz-explicit
  and unjustified single-unit promote->defer. cross-chunk merge
  clusters duplicate hypotheses (title/claim token similarity +
  cited-unit overlap), citations unioned, most-conservative
  recommendation wins, merges_collapsed recorded. artifact
  ~/.cache/casu/scan-<body>-<date>.json carries units+hypotheses.
  propose --scan is deterministic: evidence pack (cited units in
  full, recurrence, nearest existing nodes with canon scores),
  status new|likely-update|already-node|excluded — likely-update
  from scan relation with a real canon target or canon score
  (0.65 title/slug dice + 0.35 claim cosine, inference weights)
  at/above threshold (default 0.25, inference, tunable), md+json,
  for any human/agent judge. neither writes a corpus; promotion is
  reviewed, skips recorded via `casu rag exclude` and read by scan.
  markdown/chat-export/stdin bodies + harness provider are specced,
  not built; unknown body/provider/prompt-version fails loud.
- `casu rag propose --cadence daily|weekly|monthly` legacy heading
  scan, kept until its scheduled jobs are rewired to scan/propose.
  routed candidates
  from recent ~/memory daily files + MEMORY.md headings not already
  nodes in either corpus; proposes only, candidate file
  ~/.cache/casu/candidates-* or stdout with --json; never writes
  either corpus. routing: casu corpus =
  operational memory (work: infra/process/project state, public kb
  nodes); living wiki = memory about oz + working relationship
  (friend, private). every candidate carries corpus + justification
  + recommendation (promote|exclude|oz-explicit); structural
  headings/mirrors/containers and single-run logs are excluded with
  reasons recorded in the candidate file, not proposed. recovery/
  health candidates route wiki private, recommendation oz-explicit.
  merged candidates dedupe by proposed_id (blog daily + lessons pass
  -> casu:kb/blog, operational practice; relationship aspect is
  provenance/cross-link). slug keeps hyphenated words whole
  (hip-hop, not hip).
- `casu rag doctor` flags: index-stale, orphan, dangling-relation
  (id-shaped topics only; bare topic labels are tags),
  private-reachable-from-public (+ public-scope leak self-test incl.
  include-twins/twins-only probes), synthesized-without-source
  (explicit twin document counts as source; index-derived does not),
  near-duplicate-topic (same namespace only), embeddings-unavailable,
  missing-provenance-twin, twin-visibility-mismatch
- `--json` everywhere, human summary default

privacy: scope default private (local cli/agent use). --scope public
returns zero private/internal nodes and no titles/counts of them
(counts only of returned); twins inherit parent visibility so public
twins search is equally clean, and a twin pointer is shown only when
the twin itself is in scope. bootstrap counts are scope-visible only
(public counts reveal no private node/twin counts, even
arithmetically). node/related outside scope answer as unknown (no
existence leak). tested.

ranking: relevance (bm25 + semantic + graph) x status weight
current>ephemeral>draft>superseded>archived>excluded x source-tier
(registry project > spec > kb topic > workpath > doc/topic > index >
raw; frontmatter `source_tier` overrides) x recency tiebreak (max
+5%, ~180d decay — a fresh restatement never outranks the canonical
record it restates). superseded and expired (`valid_until`
frontmatter) entries are demoted below any active match and labeled
(replacement / valid-until), rerank included. fixture set
`tests/fixtures/rag-ranking.json` (superseded trap, expired,
canonical-over-restatement) gates ranking changes in CI. spec:
memory-retrieval-ranking slice 1. provenance is
NOT a ranking multiplier (identical-text oz/joint/tacitus nodes
score equal):
provenance surfaces as provenance_label on every result, the
--provenance filter (scores unchanged by filtering), twin pointer,
and unratified_inferred flag. flag definition: explicit
ratified:false/unratified markers, tacitus-inferred (origin tacitus
or genesis inferred/proposal) still ephemeral/draft (promotion to
current is the ratified act), or an explicit twin verdict line
awaiting ratification (propagated to the parent at index time).
superseded returned only with replacement attached + labeled, dropped
if replacement out of scope. results carry
id/corpus/kind/visibility/status/provenance/provenance_label/
unratified_inferred/provenance_twin/why-matched/indexed_at/
source_commit/stale warning.

decisions (spec §8): slug ids caps token/verb structure, alias/delta
on move, no slug reuse. api embeddings both corpora, local declined
(server heft). wiki repo private, encrypted-public declined, nodes
published deliberately. v1 both corpora small wiki seed. candidates
daily+weekly+monthly + subordinate in-moment surfacing. topics/nodes
ephemeral-first, promote at will. essays substance nodes + essay
meta-node. memory files retained, wiki absorbs+mirrors, experiment
spec §9 later.

pitfall: rag returning superseded process confidently is worse than
no rag — ranking weights status/freshness, provenance labels/flags
(never silently down-ranks tacitus material into invisibility),
superseded only with replacement attached, index staleness visible
in results.

candidate schedule (parent/oz creates crons, not silent):
daily `casu rag propose --cadence daily`, weekly
`--cadence weekly`, monthly `--cadence monthly`; each surfaces
candidate file for conversational review, proposes only.
rebuild-on-commit: muse hook
casu-rag-rebuild-on-commit polls casu + living-wiki HEAD every 60s,
wakes worker to `casu rag index` + doctor on change (incremental,
embeddings only changed chunks). repo git hooks in hooks/ +
scripts/install-rag-hooks.sh for non-vm machines; on this vm
hatch-git core.hooksPath=/dev/null means repo hooks never run, named
blocker, muse hook is the vm mechanism. scheduled fallback: hourly
casu maintenance cron reindexes (also publish-doctor + cloudzy
watch), so a missed hook self-heals within the hour.

owed: doctor debt inside bootstrap
(currently counts + pointer); content layer / essay-builder
rendering later; living-wiki tools/build.py pre-v1 schema update.

delegate network direction (recorded, not built; full shape in
living-wiki SPEC.md settled list): wiki
aspects of casu (living + casu corpora) become a p2p/delegate network.
local instance = replica of authoritative central + local overlay
written/published freely for reasoning; casu binary handles publish
(signed candidate, twin travels) vs promote (reviewed merge into
central, case by case). promoted nodes govern work; local unpromoted
inform reasoning only, labeled. retrieval scopes work (promoted only)
vs reasoning (central + overlay). status gains local/published/
promoted.
