# casu server — index

agents: read this first. server-side casu read-only slice v1, python stdlib, existing api host namespace.

- app.py: GET/HEAD inventory api, structure-derived, no secrets/actions.
- casu.service / casu-preview.service: systemd units ec2 api box, ports 8024/8023, bases /casu and /casu-preview.
- README.md: endpoints, auth, deploy, rollback.
