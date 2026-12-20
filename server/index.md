# casu server — index

agents: read this first. server-side casu read-only slice v1, python stdlib, existing api host namespace.

- app.py: GET/HEAD inventory api, structure-derived, no secrets/actions; host audit collectors + history store + daily storage-audit scheduler + /registry-doctor.json (docs/audit-spec.md).
- casu.service / casu-preview.service: systemd units ec2 api box, ports 8034/8033, bases /casu and /casu-preview, host_label ec2.
- casu-cloudzy.service: cloudzy counterpart unit, port 8097, base "", scan roots /srv/*, host_label cloudzy, preview property casu-host.preview.
- README.md: endpoints, auth, deploy, rollback.
