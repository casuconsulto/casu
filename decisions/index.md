# decisions

- store.json: canonical decisions store (current rulings,
  superseded archive, candidate queue, miss log, taxonomy,
  surface backfill state). written by `casu decisions`, atomic.
- rendered.md: generated view, generated-from marker + hash;
  hand-edit is drift. kb decisions.
