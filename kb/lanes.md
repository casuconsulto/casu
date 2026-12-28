# lanes

lane status briefs: side chats publish small work-state records to
casu so main chat reads state instead of being state. spec:
`specs/lane-status-relay.md` in the specs repo.

- record: `snapshots/lane-briefs.json`, versioned in git. one brief
  per official lane: `lane_id`, `property_ids`, `current_work`
  (one line, max 140 chars), `blocked_on` (`{who, what}` — who is
  mandatory), `pending_oz` (decisions only oz can make),
  `last_touched`, `updated_by`.
- write is one call: `casu lane set <lane_id> --work "<one line>"
  [--blocked who:what] [--pending "<decision>"] [--properties a,b]
  [--clear-blocked] [--clear-pending]`. omitted lists keep their
  prior values; touching a brief refreshes `last_touched`.
- read: `casu lane list` (stale labeled with age) and
  `casu lane show <lane_id>`. no brief reads as unknown, never idle.
- stale: seed briefs are stale from birth until the lane touches
  them; any brief untouched for 7 days is stale.
- seed: `scripts/seed-lane-briefs.js` builds seed briefs from the
  pending census + side-chat routing table. re-seeding replaces
  seed briefs only; lane-touched briefs survive.
- excluded by construction: pinned chats (cad/pems, lifelog,
  dashboard, daily standup + weekly meeting) and the peer chat have no briefs and cannot be written.
- briefs carry work state only, no narrative. census query and the
  relay queue are later slices of the same spec.
