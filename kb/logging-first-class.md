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
