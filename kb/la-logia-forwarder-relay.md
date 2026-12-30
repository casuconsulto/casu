# la.logia forwarder — deck lane relay (contract stub)

provenance twin: kb/provenance/la-logia-forwarder-relay.md

status: contract stub only, forwarder not built. deck lane owns
the build (casu-deck/la.logia); central side is live
(spec central-logging slices 1–3).

## contract

- la.logia forwards `error` + `warning` only, up to
  `POST https://api.casuconsulto.click/casu/logs/ingest`,
  under its own enrolled property token (`la-logia`, enroll via
  `casu logs enroll --property la-logia --apply` when building;
  token lives in deck secret storage, never git, never printed).
- `info`/`debug` stay local. central rejects `debug` outright.
- store-and-forward: local store is the buffer, cursor on local
  event id, central unreachable never blocks local logging,
  bounded retry with dropped counted and surfaced in the viewer.
- event shape: `{ts, property: "la-logia", level, kind, msg,
  fields}`; `fields.local_id` carries the local event id and
  `fields.source` the originating module, so a central line
  traces back to the local record. kind namespaced
  `logia.<source>.<event>` unless the source already namespaces.
- redaction at the producer before anything leaves the machine
  (vendored `log-producer.js` contract: msg/fields scrubbed,
  batch ≤100, never throws at the log site).
- verification when built: one synthetic warning end to end,
  `casu logs la-logia --level warning` shows it with local_id;
  kill central route, local logging unaffected, backlog drains
  on restore.

## relay

deck chat: this file + spec central-logging "la.logia relation"
are the whole ask. no central changes needed to start.
