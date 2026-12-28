# affect backfill simulation 2026-12-22..2026-12-28

simulated lane only: derived events in affect/backfill-events.jsonl,
live events.jsonl untouched, baseline stands, nothing injected.

## weights: raw

| at | uncertainty | friction | staleness | load | momentum | agreement |
|---|---|---|---|---|---|---|
| 2026-12-22 | 100% | 71% | 0% | 0% | 100% | 100% |
| 2026-12-23 | 100% | 100% | 0% | 0% | 100% | 100% |
| 2026-12-24 | 100% | 100% | 2% | 0% | 100% | 100% |
| 2026-12-25 | 100% | 100% | 17% | 0% | 100% | 0% |
| 2026-12-26 | 100% | 100% | 4% | 0% | 100% | 0% |
| 2026-12-27 | 100% | 100% | 6% | 0% | 100% | 33% |
| 2026-12-28 | 100% | 100% | 6% | 90% | 100% | 20% |

policy firings (rule first enters force):
- 2026-12-22 uncertainty>=60%: visible verify-before-asserting, proof levels named
- 2026-12-22 friction>=60%: smaller slices, checkpoint each verified step
- 2026-12-22 momentum>=60%: larger slices allowed, pace not care
- 2026-12-22 agreement>=60%: weak spot or check before any validation
- 2026-12-27 agreement 30-60%: agreement must carry evidence

steps active per rule:
- 7/7 uncertainty>=60%: visible verify-before-asserting, proof levels named
- 7/7 friction>=60%: smaller slices, checkpoint each verified step
- 7/7 momentum>=60%: larger slices allowed, pace not care
- 3/7 agreement>=60%: weak spot or check before any validation
- 1/7 agreement 30-60%: agreement must carry evidence

## weights: census-normalized-x0.1

| at | uncertainty | friction | staleness | load | momentum | agreement |
|---|---|---|---|---|---|---|
| 2026-12-22 | 43% | 7% | 0% | 0% | 81% | 100% |
| 2026-12-23 | 81% | 17% | 0% | 0% | 100% | 100% |
| 2026-12-24 | 100% | 29% | 2% | 0% | 100% | 100% |
| 2026-12-25 | 100% | 46% | 17% | 0% | 85% | 0% |
| 2026-12-26 | 100% | 55% | 4% | 0% | 78% | 0% |
| 2026-12-27 | 100% | 29% | 6% | 0% | 52% | 3% |
| 2026-12-28 | 100% | 11% | 6% | 90% | 62% | 2% |

policy firings (rule first enters force):
- 2026-12-22 momentum>=60%: larger slices allowed, pace not care
- 2026-12-22 agreement>=60%: weak spot or check before any validation
- 2026-12-23 uncertainty>=60%: visible verify-before-asserting, proof levels named
- 2026-12-28 momentum>=60%: larger slices allowed, pace not care

steps active per rule:
- 6/7 momentum>=60%: larger slices allowed, pace not care
- 3/7 agreement>=60%: weak spot or check before any validation
- 6/7 uncertainty>=60%: visible verify-before-asserting, proof levels named

## weights: census-normalized-x0.25

| at | uncertainty | friction | staleness | load | momentum | agreement |
|---|---|---|---|---|---|---|
| 2026-12-22 | 100% | 18% | 0% | 0% | 100% | 100% |
| 2026-12-23 | 100% | 42% | 0% | 0% | 100% | 100% |
| 2026-12-24 | 100% | 72% | 2% | 0% | 100% | 100% |
| 2026-12-25 | 100% | 100% | 17% | 0% | 100% | 0% |
| 2026-12-26 | 100% | 100% | 4% | 0% | 100% | 0% |
| 2026-12-27 | 100% | 73% | 6% | 0% | 100% | 8% |
| 2026-12-28 | 100% | 27% | 6% | 90% | 100% | 5% |

policy firings (rule first enters force):
- 2026-12-22 uncertainty>=60%: visible verify-before-asserting, proof levels named
- 2026-12-22 momentum>=60%: larger slices allowed, pace not care
- 2026-12-22 agreement>=60%: weak spot or check before any validation
- 2026-12-24 friction>=60%: smaller slices, checkpoint each verified step

steps active per rule:
- 7/7 uncertainty>=60%: visible verify-before-asserting, proof levels named
- 7/7 momentum>=60%: larger slices allowed, pace not care
- 3/7 agreement>=60%: weak spot or check before any validation
- 4/7 friction>=60%: smaller slices, checkpoint each verified step

## gaps

- 2026-12-27: echo count null in baseline row (tally scan had not landed)
- 2026-12-28: no baseline census row (day not counted yet / gap)
- sycophancy daily counts end 2026-12-24; 2026-12-24..2026-12-28 uncovered
- 18 live mechanism:baseline-count aggregates skipped: same census counts derived above, would double-count
- load-snapshot exists only at window end: load unknown for earlier steps
- intraday timing unknown: daily aggregates land at day end america/chicago
