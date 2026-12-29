# casu server — index

agents: read this first. server-side casu read-only slice, javascript/bun js core (`../src/server.js`), existing api host namespace. the python `app.py` shim was deleted in bun-estate slice 5; rollback is reverting that commit.

- ../src/server.js: GET/HEAD inventory api, structure-derived, no secrets/actions; host audit collectors + history store + /registry-doctor.json (docs/audit-spec.md). native module handler `(req, ctx)`, config in ctx.vars.
- ../src/server-main.js: standalone unit entry, only process-env reader; `--audit-run-due` scheduler pass.
- casu.service / casu-preview.service: systemd units ec2 api box, ports 8034/8033, bases /casu and /casu-preview, host_label ec2.
- casu-cloudzy.service: cloudzy counterpart unit, port 8097, base "", scan roots /srv/*, host_label cloudzy, preview property casu-host.preview.
- casu-audit.service / casu-audit.timer: timer-owned audit due pass for prod+preview stores.
- README.md: endpoints, auth, deploy, rollback.
