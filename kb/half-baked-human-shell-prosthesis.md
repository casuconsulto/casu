# half-baked: human shell prosthesis

oz, 2026-12-29. half-baked idea, experiment later, not a plan.

## idea

a small local model watches a human typing in a command line,
keystroke-level, and intercepts/suggests intent as they type:
"are you trying to do this?" before the command is even complete.
a prosthesis for humans at the shell, the way casu-shell hooks
introject casu into the agent's command stream — except the
human surface is incremental typing, so the watcher can work
mid-command, not just at exec boundaries.

## why not the agent lane

agents send whole commands; there is no keystroke stream to
watch. agent-side equivalent already exists: exec.pre/exec.post
hooks + conditions + actions (tx-lifecycle), orient injection
into stdout. this idea is human-only.

## sketch, unresolved

- watcher: small local model, latency budget per keystroke
  unknown, probably debounced on pauses/word boundaries.
- intercept points: suggestion inline (ghost text), correction
  of likely-wrong flags/paths, intent completion ("git chekout"
  -> checkout branch?), danger warning before enter.
- context: cwd, repo state, casu registry/kb, recent commands —
  same knowledge store, human surface.
- failure mode to avoid: clippy. suggestion must beat silence;
  dismissal cheap, never blocking typing.
- relation: casu-shell js extensions / conditions catalog could
  host the predicates; the model proposes, conditions dispose.

## status

parked. revisit as experiment when casu-shell dogfooding has
more friction data; no spec, no build commitment.
