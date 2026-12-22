# affect

track-1 affect-state chassis data (shadow only through baseline
2026-12-22..2027-01-05). spec casuconsulto/specs
affect-state-chassis.md, kb affect-state.

- config.json: mode shadow/off/live (kill switch; live refused in baseline).
- events.jsonl: append-only event log, source of truth. state recomputes/replays from it.
- baseline.jsonl: daily fresh-baseline counts, gaps named never backfilled.
- shadow.jsonl: shadow computations, labeled, never injected.
- readout.json: live readout numeric json for dash/corner pet, stale-labeled; published by `casu affect publish` to https://api.casuconsulto.click/affect/readout.json (affect-api, digest pattern). producers: src/affect-producers.js, kb affect-state slice A call sites.
