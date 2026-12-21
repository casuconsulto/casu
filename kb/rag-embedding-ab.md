# rag embedding a/b — dual index, blind judging

provenance: oz approved 2026-12-21 16:17 cst ("spec the embedding
a/b: dual index + blind judging"), after the gemini key-pool fix
(ad17586 partial-progress + rotation, 4423e19 pool file) and the
nvidia nim key landing the same day. spec only; no implementation
authorized by this document beyond what a later go names.

## why

two embedding providers are now reachable at near-zero marginal cost:

- gemini `gemini-embedding-001`, outputDimensionality 256, via the
  keydrop pool `~/.config/casu/gemini-keys.txt` (rotation on 429 /
  dead key, partial slices kept, reused by hash). incumbent.
- nvidia nim, key in `~/.config/casu/nvidia-keys.txt`, free tier is a
  rate limit (~40 rpm, no credits, no daily cap, no per-token
  billing), not a quota bucket.

"which embeds our corpus better" is an empirical question. vector
spaces are not comparable across models — a cosine in one space means
nothing in the other — so the only honest comparison is retrieval
outcomes on the same chunks and the same queries, judged blind.
keeping both indexes costs one extra embedding pass per changed chunk
and one extra json file; that is cheap enough to run for weeks and
let evidence accumulate instead of arguing from model cards.

## activation gate (blocking)

the nvidia side does not exist until an embed endpoint actually
answers. probed 2026-12-21 against
`https://integrate.api.nvidia.com/v1/embeddings` with oz's key; the
catalog lists 7 embedding models, none callable that day:

- `nvidia/nv-embedqa-mistral-7b-v2`, `snowflake/arctic-embed-l`,
  `nvidia/embed-qa-4`, `nvidia/llama-3.2-nv-embedqa-1b-v1` — 404.
- `nvidia/nemotron-3.5-embed-8b` — 400, "degraded function cannot be
  invoked".
- `nvidia/nemotron-3.5-embed-1b` — timeout (twice, 60s and 30s).

gate: a probe script (or `casu rag embed-probe`) that sends one
passage + one query embedding request per candidate model and records
status, dimension, latency. a/b activates only when one model answers
both, twice, on different days or at least hours apart (one lucky
response is not a lane). until then this spec is parked and gemini
remains sole embedder. re-probe at most daily; a 404/degraded catalog
is nvidia's state, not something to hammer.

candidate preference once answering: nemotron-3.5-embed-1b first
(small, current), then nv-embedqa-mistral-7b-v2, then arctic-embed-l.
dimension is whatever the model returns; do not force 256 to match
gemini — matching dimensions buys nothing across spaces. record
dimension in index meta.

## architecture

core/adapter boundary (standing rule): rag core knows chunks, hashes,
ranking, judging. it does not know gemini or nvidia shapes. each
provider is an adapter implementing one contract:

```
embed(texts, role) -> { vectors, model, dimension }
  role: "passage" | "query"   // asymmetric models care; gemini
                              // adapter maps to taskType, nvidia to
                              // input_type; core never sees either
  throws EmbedError{ kind: quota|dead-key|unavailable|bad-request,
                     retry_after_s? }   // secret-free, always
```

existing gemini direct-fetch + script-surrogate paths become the
gemini adapter unchanged (pool file, rotation, batch 25, backoff,
partial slices). nvidia adapter: bearer key from
`~/.config/casu/nvidia-keys.txt`, openai-shaped `/v1/embeddings`,
batch size probed at activation (start 25, same as gemini), 429 =>
backoff honoring retry-after, no rotation (one key; if oz adds nim
keys later, same pool-file pattern).

### dual index, same chunks

one collect + chunk pass, two embedding passes. chunk identity is the
existing content hash; both indexes embed exactly the same embeddable
chunk set (twins excluded, as today — provenance stays a separate
visit and its text does not go to either provider).

index files, per model, never merged:

- `~/.cache/casu/rag-index.json` — incumbent (gemini), path and shape
  unchanged so every current consumer keeps working untouched.
- `~/.cache/casu/rag-index.<model-slug>.json` — challenger, same
  schema, `meta.embeddings.model` naming its model.

each index carries its own embeddings meta (status ok/partial/
unavailable, embedded, reused, twins_excluded, dimension). partial-
progress semantics apply per index independently: a challenger failure
never degrades the incumbent index, and vice versa. vectors reused by
chunk hash within a model only — never across models.

rebuild triggers are the existing ones (rebuild-on-commit hook,
hourly maintenance fallback). challenger embedding rides the same
runs; if it would slow the hook materially (measure; nvidia batch
latency unknown until activation), challenger pass moves to hourly
only and its index meta says so. staleness is labeled, never hidden:
doctor reports each index's indexed_at, embeddings status, and chunk
count delta vs incumbent.

### query routing: shadow mode

default search behavior does not change. incumbent answers every real
query exactly as today.

shadow: when a real `casu rag search` runs (cli or mcp), the same
query is also run against the challenger index, results recorded to
the a/b log, nothing shown to the caller. shadow failures (endpoint
down, timeout) are logged as failure-rate data and never surface as
search errors. shadow can be disabled by env/flag; disabling is a
config change, not a code change.

explicit comparison mode for judging sessions:
`casu rag ab next` presents one unjudged query's two result sets
anonymized (below); `casu rag ab judge <id> a|b|tie` records the
verdict. exact cli shape is implementation's choice; the protocol
below is not.

## query corpus

three sources, provenance recorded per query:

1. real queries: every shadowed search, logged with timestamp and
   caller surface (cli/mcp/hook), query text stored locally only.
   this is the distribution that matters most.
2. synthetic from corpus: generated from node titles/summaries —
   e.g. title paraphrases, "how does X work", "where is Y decided" —
   seeded once at activation, regenerated when corpus grows >20%.
   synthetic queries are labeled synthetic forever; they never count
   as real-usage evidence.
3. oz-posed: questions oz actually asks in chat that rag should
   answer, added by hand when they occur.

privacy: living-wiki node titles/ids and query text that touches them
never appear in public reports, commits, or chat summaries — counts
and rates only, same rule as rag doctor today. the a/b log lives
beside the indexes in `~/.cache/casu/` (not in git); judged verdicts
may be summarized in kb as aggregates with provenance.

target mix for a decision: at least half real queries. if real volume
is too low after a month, that itself is a finding (rag search is not
being used enough for embedder choice to matter) and synthetic carries
more weight, labeled as such in the decision record.

## blind judging protocol

- presentation: two result lists labeled only `a` and `b`, assignment
  randomized per query by a seeded rng whose seed is recorded in the
  log (reproducible, not guessable at judging time). model names,
  scores, and dimensions hidden until verdict recorded. scores are
  never shown even after — cross-space numbers invite false reads;
  ranks and chunk content are the evidence.
- same k both sides (k=5 default), same chunk rendering, same
  metadata labels (corpus, status, provenance label) — the only
  difference is which chunks each model ranked top.
- judge: oz when he wants it, tacitus otherwise, judge identity
  recorded per verdict. tacitus judging its own retrieval is a known
  bias; oz spot-checks a sample (suggested 1 in 5) and disagreement
  rate is reported. if disagreement is high, tacitus verdicts are
  discounted, not silently trusted.
- rubric, in order: (1) does the top result actually answer the
  query; (2) how many of top-k are relevant vs noise; (3) is a
  clearly-better chunk missing entirely from one list. verdict is
  a / b / tie. "both bad" is a tie with a both-bad flag — it counts
  against the corpus/chunking, not either model, and is reported
  separately.
- no re-judging after unblinding. a verdict recorded is final;
  corrections are new records referencing the old, never edits.

log record per judged query: query id + provenance class, timestamp,
a/b assignment seed, chunk hashes per side in rank order, verdict,
both-bad flag, judge, latency per side, failure flags. chunk hashes,
not chunk text — the log stays small and privacy-safe; text is
recoverable from the index by hash while the chunk lives.

## metrics

reported as aggregates, percentages not decimals:

- win rate per model over decided (non-tie) verdicts, with n.
- tie rate and both-bad rate.
- top-k overlap: mean jaccard of the two top-5 sets. high overlap +
  high tie rate = models are equivalent for this corpus, which is a
  decision-relevant result, not a failed experiment.
- latency: median and p95 query-embedding + search per side.
- failure rate: shadow/query embedding failures per side (429,
  timeout, degraded, 404).
- quota cost: gemini requests/day against pool (rotation makes this
  soft, still record), nvidia rpm headroom vs the ~40 ceiling.
- index health: embedded/reused/partial counts per rebuild, chunk
  delta between indexes (should be zero; nonzero is a bug alarm).

## decision rule

minimum evidence before any switch: **n >= 60 judged queries, at
least 30 real**, spanning at least two weeks of corpus states (one
afternoon of synthetic queries decides nothing).

- challenger wins >= 60% of decided verdicts and failure rate <=
  incumbent's: challenger becomes incumbent. gemini index keeps
  building for one more month as rollback, then stops.
- incumbent wins >= 60%: challenger index stops rebuilding; spec
  closes with the numbers recorded. re-open only if a new model or a
  corpus shift (e.g. wiki doubles) changes the question.
- between 40-60% either way at n=60: equivalent for this corpus.
  decide on secondary criteria — failure rate, latency, quota shape
  (rate-limit lane vs daily buckets), operational simplicity — and
  say plainly that retrieval quality did not decide it. extend to
  n=120 only if oz wants the sharper read.
- both-bad rate > 25%: stop comparing embedders; the problem is
  chunking/corpus/query formulation. fix that first, then re-run.

decision recorded in this file with date, n, rates, judge mix, and
who decided. oz's call overrides the rule; the rule exists so the
default is evidence, not vibes.

## rollout / rollback

rollout is shadow-first by construction: nothing user-visible changes
until a decision flips the incumbent pointer. the flip is config —
which index path default search reads — not a code change, and the
losing index remains on disk.

rollback: flip the pointer back. no re-embedding needed while the
old index is within its one-month grace; after that, rollback costs
one full embedding pass, which the pool/rate-limit lanes make cheap.
any flip is announced in chat with the numbers that justified it.

## non-goals

- no hybrid/fusion ranking across models (rrf of two spaces) in this
  spec. if both models win different query classes consistently,
  that is a finding to bring back to oz, not a license to build
  fusion unasked.
- no fine-tuning, no local embedder lane (discussed 2026-12-21, not
  chosen; a local model would enter as a third adapter under this
  same protocol if oz revives it).
- no change to bm25/graph ranking, chunking, or twin exclusion.
  embedder is the only variable; changing two things voids the test.

## open questions for implementation time

- nvidia batch size + per-request text limits (probe at activation).
- query-embedding caching: real queries repeat; cache by query hash
  per model, invalidate on model change only.
- does shadow run on mcp searches too, or cli only first? (lean:
  both, it is the real distribution; failure isolation makes it
  safe.)
- judging surface: cli is enough to start; a small web view only if
  oz actually judges regularly and asks.
