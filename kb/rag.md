# rag — casu rag + living wiki

provenance: oz 2026-12-20 01:54-02:02 cst, discussion draft
docs/rag-living-wiki-spec.md. not built yet.

current practice: casu kb/explain + index.md traversal is keyword/topic
lookup. living wiki scaffold exists (files+git truth, disposable index,
private repo). no retrieval layer over either corpus yet.

decisions so far: two corpora one engine — casu corpus public-by-default
(projects/infra), living wiki private-by-default (oz life/ideas),
conversational curated ingest with oz, agent-primary reader, raw human
input slots, majority synthesized with provenance to source. casu is
primary agentic consumption/interaction mechanism; each corpus owns its
content. schema first: small required core (id/corpus/kind/title/summary/
visibility/status/provenance/topics/relations/dates) + freeform fields.
content layers later, prior art panel/docs.

open: id scheme, local vs api embeddings, v1 corpus scope, candidate
surfacing cadence, memory-files relationship. see spec §8.

pitfall: rag returning superseded process confidently is worse than no
rag — ranking weights provenance/freshness, superseded only with
replacement attached, index staleness visible in results.
