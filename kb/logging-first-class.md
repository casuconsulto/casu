# logging-first-class

provenance twin: kb/provenance/logging-first-class.md.

logging is a first-class citizen in every component: an
api and library modules can include, ideally present by
default rather than wired per component. all output routes
to the log, tagged with metadata about origin, time,
logging level, and anything else relevant. the log is a
rich object stream, not merely a text stream, so actual
objects can be embedded for reporting.

all errors get trapped and redirected to the logging
system immediately, including unrecoverable errors, which
are still redirected there to be logged before the process
dies. an error that only reaches a terminal nobody is
watching, or vanishes with the process, is a defect in
the component, not bad luck. related:
kb/log-consult-practice.md.

## polybius, the central apparatus

estate components emit structured log objects to central
polybius. capture is automatic: wrapper/shell capture
with fail-closed argv redaction and no opt-out, stderr
never logged, ingest-down counted-drop. agent attribution
is dual-stamped — the work's property plus a first-class
agent facet — under a unified-auth logs:emit principal;
producers enroll per-property with their own tokens. one
stream, filterable by property/level/kind/time/fields,
query api predicate-shaped from the start; viewer at
polybius.casuconsulto.click, embedded in infra, and
`casu logs` on the cli — one reusable component, not
separate viewers. secrets log kinds only, never values.
stream sorts by received_at with producer-ts skew flagged.
built-not-live pieces stay labeled as such wherever state
is reported; verify live before claiming a mount works.
