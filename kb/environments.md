# environments

provenance twin: kb/provenance/environments.md.
decisions: convention:prod-direct-default,
convention:preview-switch-opted-in,
convention:autonomous-prod-direct. related:
kb/conventions-deploy.md, kb/progression-over-promotion.md.

a project is an orchestration of components. every
property is one property; dev/preview/prod are channels
of it, inherent from birth — never separate properties,
never opt-in additions, nobody creates a dev property
separately. a project with no property yet gets one
created as part of starting it.

- dev: deploying channel=dev, anytime, no approval, no
  dns record needed (wildcards), not promotion-shaped.
  creating the dev channel is never a promotion wall.
  autonomous slice work deploys here freely.
- preview: channel=preview, same property, no dns record
  needed (wildcards).
- prod: promotion is deploying the same property with
  channel=prod — not a ceremony, not a separate property.
  when to promote is oz's call. web-frontend properties
  get their prod subdomain record created at onboarding,
  placeholder tenant serving until promotion.

environment selection is per-visitor, no switch-flip:
query string drops into an environment, a cookie stores
it until cleared, default prod. each environment is a
lazy-loaded tenant serving its channel's content.
dev/preview show an informative pill fixed at viewport
bottom naming the environment and carrying the exit; tap
clears the cookie back to prod.

history: preview-first deployment is retired; prod-direct
with inherent channels is current. preview-first text
anywhere else is stale.
