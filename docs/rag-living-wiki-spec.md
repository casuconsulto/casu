# casu rag + living wiki — base schema discussion spec

status: v1 built 2026-12-20, oz go 02:20 cst. open calls resolved
by oz 2026-12-20 02:05-02:19 cst (§8). implementation: src/rag.js,
kb/rag.md current practice. everything else tacitus proposal until
oz ratifies it.
provenance: casu chat 2026-12-20 01:54-02:19 cst, living-wiki
SPEC.md v0.1 (2026-12-17), casu spec/kb/index, caps-negotiation
seed 2026-12-12.

## 1. what this is

`casu rag` is a knowledge store + search layer over our own material:
find related topics/concepts, not just keyword hits. used often,
especially at new-chat bootstrap, so a fresh agent pulls relevant
context instead of relying on memory files and vibes (oz, 2026-12-20).

two corpora, one retrieval engine:

- **casu corpus** — operational memory (work): projects, infra,
  processes, project state: kb, specs, docs, indexes, registry,
  decisions, provenance. public by default, only secrets private
  (casu doctrine).
- **living wiki corpus** — memory about oz and the working
  relationship (friend): oz's life, ideas, history. private by
  default. conversational curated ingest: oz + tacitus define what is
  in and what is out, together. primary reader is an agent navigating
  and operating, not a human browsing. slots for raw human input from
  oz; majority of content generated/synthesized by agents from raw
  material and conversations (oz, 2026-12-20).

casu and living wiki each own their corpus. casu is the primary
mechanism an agent uses to consume and interact with both. content
layers may come later for the wiki; prior art exists — casu already
has one (admin panel / docs surface over its corpus) (oz, 2026-12-20).

build order: structure and schemata first, at least a base schema.
flexible enough for freeform fields, on a consistent underlying
infrastructure everything builds on (oz, 2026-12-20).

## 2. evaluation against current system

- **already**: casu kb topics + `explain`, workpaths, index.md
  traversal, doctor/status, audit log; living wiki scaffold (files+git
  truth, index db disposable, 9 proof nodes, node header sketch,
  entry kinds + research/discourse overlay, promotion gate).
- **partial**: kb is keyword/topic lookup, not related-concept search;
  wiki schema is sketched, not settled; no shared core schema; no
  retrieval layer over either corpus.
- **missing**: chunking, embeddings/index, ranking with provenance
  weighting, query interface shaped for cold-start agents, conversational
  ingest/promotion path from chat/memory into wiki nodes.
- **conflict**: none with casu doctrine. one tension to resolve in
  schema: casu corpus public-by-default vs wiki private-by-default —
  same engine, opposite defaults, enforced per corpus, never blended
  silently.

## 3. core schema (shared, lives in casu)

small required core, freeform extension hanging off it, validated
loosely. too rigid and life material won't fit; too loose and
retrieval/provenance break.

### required fields (every node, both corpora)

- `id` — slug id (oz, 2026-12-20): namespaced slug path, e.g.
  `wiki:recovery/battery`, `casu:kb/deploy`. human/agent-guessable,
  traversable. caps-api structure applies (oz, 2026-12-20): slug
  tokens with verbs on them — relations are the verbs, query declares
  tokens wanted rather than hardcoding paths, binding resolved at
  query time. renames/moves keep old slug as alias with delta
  recorded; superseded slug stays valid pointing at replacement,
  never reused for a different node (caps no-path-reuse rule).
- `corpus` — `casu` | `living-wiki` (extensible).
- `kind` — corpus-defined vocabulary (casu: kb-topic, spec, workpath,
  decision, project, ...; wiki: topic, hypothesis, motif, note,
  creative, identity, method, raw-source, piece, ... from SPEC v0.1).
- `title`, `summary` — summary is the retrieval-facing abstract,
  written for an agent deciding whether to open the node.
- `visibility` — `public` | `internal` | `private`. defaults differ
  per corpus (casu public, wiki private); explicit always wins.
- `status` — `ephemeral` | `current` | `superseded` | `draft` |
  `archived` | `excluded`. ephemeral-first (oz, 2026-12-20): topics
  and nodes may be provisionally created in ephemeral status —
  real, searchable, retained, never deleted for being unpromoted.
  promotion to actual structure happens at will by review; existence
  first, status second, structure earned. superseded nodes stay,
  linked to what replaced them; retrieval down-ranks, never silently
  deletes. ranking weights current > ephemeral > superseded.
- `provenance` — origin (`oz` | `tacitus` | `joint` | `external` |
  `legacy` | `synthesis`), source pointer (chat + date, file +
  commit, url + accessed date), genesis note. synthesized nodes must
  point at raw input or dated conversation they were synthesized
  from. no orphan synthesis. twin rule (oz 2026-12-20, built
  2026-12-21): every node with recorded provenance carries a twin in
  the provenance namespace (`casu:kb/x` -> `casu:provenance/kb/x`,
  `wiki:topic/x` -> `wiki:provenance/topic/x`), not only
  claim-bearing nodes; raw-source slots carry none. explicit twin
  documents (`kb/provenance/`, `wiki/provenance/`) are file truth;
  missing twins are index-derived from the node stub and labeled as
  such. node bodies document process/rationale/practice; twins carry
  origin/genesis/evidence/verdict. twins inherit visibility (ceiling:
  never more visible than the parent). minimal stub stays on the node
  for result labeling.
- `topics[]` — topic entity ids (aliases/parents live on topic nodes,
  not tags; tag-swamp lint). topic creation is ephemeral-first (oz,
  2026-12-20): anyone/anything may provisionally create a topic,
  retained and searchable; promotion to structural taxonomy by
  review at will; doctor flags near-duplicates for merge. no gated
  review blocking existence.
- `relations[]` — typed edges declared once, reverse derived:
  `about`, `evidence-for`, `contradicts`, `supersedes`, `derived-from`,
  `contested-in`, ... vocabulary extensible, core set fixed.
- `created`, `updated` — dates. `last_verified` where the node makes
  checkable claims.

### freeform extension

- `fields{}` — arbitrary structured fields per kind/corpus. schema
  registry declares known fields per kind for validation hints;
  unknown fields allowed, indexed, not rejected.
- body — markdown. human-readable secondary, agent-navigable primary:
  headings, links by id, no meaning carried only by formatting.
- raw-input slots (wiki): `raw/` material from oz verbatim, immutable
  once filed; synthesis cites it, never edits it.

### storage

files + git as truth, database/index disposable and rebuildable
(settled 2026-12-17). any fact existing only in the index is a bug.
casu corpus lives in casu + project repos (kb/docs/indexes where they
already are); wiki corpus lives in living-wiki repo (private, oz
2026-12-20; encrypted-content-in-public-repo considered and declined
— same access control as private plus key management, kills diffs/
search/traversal; schema/engine public in casu, nodes published
deliberately one by one when oz wants them public).
casu rag indexes both; it owns neither corpus's content.

essay nodes (oz, 2026-12-20): essays are both — wiki nodes provide
the substance, and an essay is itself a node kind, a meta-node
composed of other nodes plus the relations between them.
essay-builder renders the meta-node. one provenance system,
composition explicit in relations[].

## 4. corpus privacy rules

- casu corpus: public by default, secrets never indexed (names/presence
  only, per secrets module). private nodes explicit.
- wiki corpus: private by default, every node. public rendering is a
  separate reviewed promotion (essay builder / content layer), never
  a visibility flip by accident. private nodes never render and are
  not counted publicly (SPEC v0.1).
- retrieval respects caller scope: a query running in a public-facing
  context cannot return private wiki nodes, not even titles/counts.
  scope is declared per query, default narrowest.
- recovery/health/people material: inclusion only through conversational
  curation with oz, node by node or category by category. never bulk
  scraped from chats/memory. other people's names/business stay
  redacted per standing rule.
- exclusion nodes: considered-and-not-included, with reason. the honesty
  node; prevents re-import by completeness instinct.

## 5. ingestion / promotion (conversational)

- no automatic scraping of chats or memory into the wiki. candidate
  surfacing is allowed (agent proposes), promotion is a reviewed act
  with oz: include / exclude / defer, recorded as decision/exclusion
  nodes with provenance.
- candidate cadence (oz, 2026-12-20): daily + weekly + monthly
  batches — some patterns need a week to show, some dissolve under
  time but are real in compressed spans, monthly catches the slow
  ones. in-the-moment surfacing also allowed, subordinate: never
  devote more time to surfacing than to the work in progress.
- casu corpus ingest is mechanical: kb/docs/specs/indexes/registry are
  already curated by being committed. rag indexes committed state;
  uncommitted work flagged as such in results.
- corpus routing (oz, 2026-12-20 14:31 cst): casu = operational
  memory (work), living wiki = oz + working relationship (friend).
  `casu rag propose` routes every candidate to a corpus with
  justification + recommendation (promote|exclude|oz-explicit);
  structural headings, mirrors/containers, and single-run logs are
  excluded with reasons recorded, never proposed as nodes.
  recovery/health routes wiki private and promotes only on oz's
  explicit say-so (given 2026-12-20 14:32 cst for the recovery
  node, other people's names/business minimized; private node
  ids/titles are not named in this public spec). borderline practices route by primary
  kind: blog daily practice is casu operational, its autonomy-grant
  relationship aspect is provenance/cross-link.
- legacy wiki migration in passes from legacy branch, editorial
  selection not completeness (settled 2026-12-17; night packets and
  topic queues excluded).
- synthesized nodes: generated by agents, majority of wiki content,
  each carrying provenance to raw input/conversation. drift control:
  periodic re-verification pass flags synthesized nodes whose sources
  changed or whose claims no longer trace.
- artifact feedback: published pieces return as creative/piece nodes
  by reviewed promotion only. wiki must not cite its own outputs as
  evidence (SPEC v0.1).

## 6. retrieval architecture (options, oz decision)

### chunking

- node-level first: summary + title as primary retrieval unit, body
  sections (heading-delimited) as secondary chunks pointing at node id.
- code/specs chunk by section, not fixed token windows, where structure
  exists. fixed-window fallback for raw sources.

### embeddings

decided (oz, 2026-12-20): **api embeddings, both corpora, one
pipeline.** local/hybrid declined: any local model is hefty for the
servers we have (ec2 2 cores/909mb, cloudzy load-watched), and one
pipeline avoids doing the same work twice. explicit consequence oz
accepted with eyes open: wiki node text is sent to the embedding
provider on index/reindex, including recovery/health/people material
present in the corpus. provider choice + retention terms to verify
at build time; chunk text sent is the minimum needed.
- keyword/BM25 + graph edges always on, embeddings additive: exact
  terms, ids, and relations must work with no model at all. rag that
  only works semantically fails on identifiers.

### index freshness

- rebuild on commit (hook/ci) for casu corpus; wiki rebuild on
  promotion commit. incremental by content hash; full rebuild always
  possible and tested.
- staleness visible: every result carries indexed-at + source commit;
  query warns when index lags HEAD. stale confident answers are the
  failure mode this system exists to prevent.

### ranking

- relevance (semantic + keyword) × status/freshness only:
  current > superseded, verified > unverified, committed >
  uncommitted. provenance is NOT a ranking multiplier (oz
  2026-12-20, supersedes the earlier provenance-weight line; built
  2026-12-21): rationale ranks, provenance labels — result
  provenance_label, --provenance filter (incl. unratified-inferred),
  twin pointer, unratified-inferred flag on tacitus-inferred material
  awaiting ratification. twins excluded from default search and
  embeddings; --include-twins/--twins-only for provenance-seeking
  queries.
- superseded/contradicted nodes returned only with their replacement/
  contradiction attached, labeled. never bare.
- results carry: node id, corpus, kind, visibility, status,
  provenance line, why-matched (terms/edges/similarity), pointer to
  open full node. agent decides; rag does not summarize away evidence.

## 7. query interface

- `casu rag search <query> [--corpus casu|wiki|both] [--scope ...] [--provenance ...] [--include-twins|--twins-only] [--json]`
- `casu rag related <node-id>` — graph + semantic neighbors.
- `casu rag node <id>` — full node + relations + provenance.
- `casu rag bootstrap [--topic ...]` — new-chat cold start: current
  rules, active fronts, relevant nodes for a stated task, open
  questions. the intended frequent use (oz, 2026-12-20).
- `casu rag propose` — candidate nodes from recent conversation/memory
  for conversational promotion review. proposes only, never writes
  wiki without oz.
- doctor integration: index staleness, orphan nodes, dangling
  relations, private-reachable-from-public, synthesized-without-source,
  missing-provenance-twin, twin-visibility-mismatch, stale
  last_verified — flags with deadlines like other doctor debt.

## 8. open calls — resolved (oz, 2026-12-20 02:05-02:19 cst)

1. id scheme: slug ids, namespaced paths; caps-api structure
   relevant — tokens + verbs, binding at query time, alias/delta on
   move, no slug reuse (§3).
2. embeddings: api, both corpora, one pipeline. local declined
   (server heft), hybrid declined (duplicated work). wiki text to
   provider explicit and accepted (§6).
3. wiki repo: private. encrypted-public declined. schema/engine
   public in casu; nodes published deliberately (§3 storage).
4. v1 scope: both corpora, small curated wiki seed — proves whole
   shape including privacy boundary.
5. candidate cadence: daily + weekly + monthly batches + subordinate
   in-moment surfacing (§5).
6. topic gate: ephemeral-first hybrid — provisional creation,
   retained/searchable, promotion to structure at will (§3).
7. essays: both — substance nodes + essay meta-node composed of
   nodes/relations, rendered by essay-builder (§3).
8. memory files: retained (how tacitus is built to work); wiki
   absorbs and mirrors them; retirement into wiki only if it proves
   itself, via experiment (§9).

## 9. memory-vs-wiki experiment (oz, 2026-12-20)

memory files stay. wiki absorbs + mirrors memory content. if wiki
proves itself, test retiring memory into wiki with one devised task
run under three configurations:

1. wiki-only: memory content retained but temporarily blanked;
   operate on wiki/rag alone.
2. memory-only: memory restored, no wiki access.
3. hybrid: both.

same task, same success criteria, compare effectiveness (correctness,
provenance quality, time/turns, missed context). blanking is
temporary and reversible; no memory content destroyed. run only
after v1 seed + mirror exist and oz calls it.
