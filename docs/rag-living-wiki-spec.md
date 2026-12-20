# casu rag + living wiki — base schema discussion spec

status: discussion draft 2026-12-20. not a build authorization.
oz decisions below dated 2026-12-20; everything else tacitus proposal
until oz ratifies it. provenance: casu chat 2026-12-20 01:54-02:02 cst,
living-wiki SPEC.md v0.1 (2026-12-17), casu spec/kb/index.

## 1. what this is

`casu rag` is a knowledge store + search layer over our own material:
find related topics/concepts, not just keyword hits. used often,
especially at new-chat bootstrap, so a fresh agent pulls relevant
context instead of relying on memory files and vibes (oz, 2026-12-20).

two corpora, one retrieval engine:

- **casu corpus** — projects, infra, operational knowledge: kb, specs,
  docs, indexes, registry, decisions, provenance. public by default,
  only secrets private (casu doctrine).
- **living wiki corpus** — oz's life, ideas, history, work. private by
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

- `id` — stable, path-independent. slug vs opaque: open question.
- `corpus` — `casu` | `living-wiki` (extensible).
- `kind` — corpus-defined vocabulary (casu: kb-topic, spec, workpath,
  decision, project, ...; wiki: topic, hypothesis, motif, note,
  creative, identity, method, raw-source, piece, ... from SPEC v0.1).
- `title`, `summary` — summary is the retrieval-facing abstract,
  written for an agent deciding whether to open the node.
- `visibility` — `public` | `internal` | `private`. defaults differ
  per corpus (casu public, wiki private); explicit always wins.
- `status` — `current` | `superseded` | `draft` | `archived` |
  `excluded`. superseded nodes stay, linked to what replaced them;
  retrieval down-ranks, never silently deletes.
- `provenance` — origin (`oz` | `tacitus` | `joint` | `external` |
  `legacy`), source pointer (chat + date, file + commit, url +
  accessed date), genesis note. synthesized nodes must point at raw
  input or dated conversation they were synthesized from. no orphan
  synthesis.
- `topics[]` — topic entity ids (aliases/parents live on topic nodes,
  not tags; tag-swamp lint).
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
already are); wiki corpus lives in living-wiki repo (private).
casu rag indexes both; it owns neither corpus's content.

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
- casu corpus ingest is mechanical: kb/docs/specs/indexes/registry are
  already curated by being committed. rag indexes committed state;
  uncommitted work flagged as such in results.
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

- **local**: small embedding model on vm/box (ollama-class). offline,
  private by construction, portable-workflow aligned. cost: quality
  ceiling, index rebuild compute, model choice churn.
- **api**: hosted embeddings. better quality, trivial compute. cost:
  private wiki text leaves the machine — conflicts with private-by-
  default unless wiki corpus is local-only and casu corpus uses api.
- **hybrid (tacitus lean)**: local embeddings for wiki corpus always;
  casu corpus local too unless quality proves insufficient, then api
  for casu only. one engine, per-corpus embedder config.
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

- relevance (semantic + keyword) × provenance weight × freshness:
  current > superseded, oz-stated > tacitus-inferred-unratified,
  verified > unverified, committed > uncommitted.
- superseded/contradicted nodes returned only with their replacement/
  contradiction attached, labeled. never bare.
- results carry: node id, corpus, kind, visibility, status,
  provenance line, why-matched (terms/edges/similarity), pointer to
  open full node. agent decides; rag does not summarize away evidence.

## 7. query interface

- `casu rag search <query> [--corpus casu|wiki|both] [--scope ...] [--json]`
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
  stale last_verified — flags with deadlines like other doctor debt.

## 8. open questions (oz decisions)

1. id scheme: readable slug vs opaque id + slug alias.
2. embeddings: local-only, hybrid per corpus, or api acceptable for
   casu corpus.
3. wiki repo visibility confirmed private, public face via rendering
   only (SPEC v0.1 open question, still open).
4. v1 corpus scope: casu kb/docs/specs + small curated wiki seed, or
   wiki structure first and rag indexes whatever exists.
5. candidate surfacing cadence: on-demand `propose`, or scheduled
   review queue oz works through conversationally.
6. topic entity creation gate: who/what may create topics, merge
   aliases (tag-swamp control).
7. content layer for wiki: later per oz; essay builder relationship —
   rag serves builder manifests, or builder stays separate compiler.
8. memory files relationship: rag indexes memory as candidate source
   only, or memory eventually folds into wiki nodes and retires.
