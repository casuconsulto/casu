# rag — casu rag + living wiki

provenance: oz 2026-12-20 01:54-02:19 cst, discussion spec
docs/rag-living-wiki-spec.md, open calls resolved §8. not built yet;
ready for oz go.

current practice: casu kb/explain + index.md traversal is keyword/topic
lookup. living wiki scaffold exists (files+git truth, disposable index,
private repo). no retrieval layer over either corpus yet.

decisions: two corpora one engine — casu corpus public-by-default
(projects/infra), living wiki private-by-default (oz life/ideas),
conversational curated ingest with oz, agent-primary reader, raw human
input slots, majority synthesized with provenance to source. casu is
primary agentic consumption/interaction mechanism; each corpus owns its
content. schema first: small required core (id/corpus/kind/title/summary/
visibility/status/provenance/topics/relations/dates) + freeform fields.
content layers later, prior art panel/docs.

resolved 2026-12-20: slug ids with caps-api token/verb structure,
alias/delta on move, no slug reuse. api embeddings both corpora one
pipeline (local declined server heft; wiki text to provider explicit).
wiki repo private, encrypted-public declined, nodes published
deliberately. v1 both corpora small wiki seed. candidates daily+weekly+
monthly batches + subordinate in-moment surfacing. topics/nodes
ephemeral-first: provisional, retained, searchable, promote at will.
essays both substance nodes and essay meta-node rendered by
essay-builder. memory files retained, wiki absorbs+mirrors; future
experiment wiki-only vs memory-only vs hybrid on one task (spec §9).

pitfall: rag returning superseded process confidently is worse than no
rag — ranking weights provenance/freshness, superseded only with
replacement attached, index staleness visible in results.
