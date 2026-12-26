# fixtures

- rag-ranking.json: ranking fixture set (spec memory-retrieval-ranking
  slice 1) — nodes + queries with expected first/demoted/replacement/
  expired-label, seeded from real lookups. ranking changes must not
  regress it; consumed by tests/rag.test.js.
