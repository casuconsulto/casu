# provenance: dns

twin of kb/dns.md. node body states the canon clean; this file carries origin and evidence.

## moved from kb/dns.md (2026-12-23 cleanup)

provenance: oz 2026-12-20 22:53 cst, after harness.casuconsulto.click had to be created through the porkbun browser ui because no api access existed and the driver deploy blocked on dns; muse connector vault declined porkbun (multi-secret pk+sk, one-secret deposit), so casu holds the pair server-side. oz correction same minute: provider-agnostic core, porkbun as extension/adapter — no porkbun shapes in core, second provider = new adapter only. same boundary as 343 router/provider adapters.

correction 2026-12-23: pair still issued, secret shown once; casu-dns fill carried pk1_ only and bearer was refused "Invalid Token" live. new key + both fields needed.

- `## standing debt surfacing (oz 2026-12-22 23:19 cst)`

lesson: built-unprovisioned = standing debt, and doctor must surface it without being asked the specific question. this module shipped 2026-12-20, was never provisioned (`~/.config/casu/dns.env` absent, no porkbun key), and nothing said so until elicit canonical NXDOMAIN'd while its dev host resolved — oz: "casu should already have reported this". `casu dns doctor` knew; main doctor didn't ask.

- `(measured 2026-12-22)` — two queries/host at doctor scale throttled through vm egress into all-unchecked


- intentional-no-record (oz 2026-12-30): five canonical NXDOMAIN classified in casu chat — gmp/gmp-spike/pentest stranded, records created via ensure-host --apply and DoH-verified; noctis-remix (flip oz's call) + wanderlust (private) declared dns_intentional_no_record in registry so doctor stops flagging honest absence.
