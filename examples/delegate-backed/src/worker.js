/** delegate-backed worker: validate a job artifact, produce an artifact descriptor. dispatch/routing is the delegation service, not this fixture. */
/** validate job shape; returns problems list. */
export function validateJob(job) {
  const p = [];
  if (!job?.id) p.push("missing id");
  if (!job?.kind) p.push("missing kind");
  if (!job?.artifact) p.push("missing artifact");
  return p;
}
/** run one job locally (proof path); real runs go through the delegate route. */
export function runJob(job) {
  const problems = validateJob(job);
  if (problems.length) return { ok: false, problems };
  return { ok: true, artifact: job.artifact, output: { echoed: job.input?.text ?? null } };
}
