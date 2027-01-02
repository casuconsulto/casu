# casu dialect

`casu dialect classify <ipa...>|phrases|coverage` — phoneme accent
classifier (spec dialect-detector, tx tx-1c959c3d277d). imports the
same classifier module the page ships from ~/workspace/dialect-detector
(env DIALECT_DIR) — parity by construction; chat route is tacitus
running this verb on ipa sent in chat.

reference: accents in general, native or not (oz 2027-01-02) —
1355 speakers: archive english-native 132 + archive non-native 972
(official OSF download, CC-BY-NC-SA 4.0) + common voice 17 en 251
clients / 352 clips (CC0, self-reported accent, phoneme-model
synthetic ipa). idea/british library assessed, not ingested
(cloudflare gate / unreachable). knn k=5, two-level verdict: coarse
group headline + fine label ranked. held-out coarse 28.1% (57/203),
fine exact-label 8.9% (18/203); per source coarse native 72.7%*
(*group-level, not comparable to old fine 27.3% 6/22 baseline),
non-native 21.0%, common-voice 27.9%. published on page —
resemblance, not identity.

page: guest mode (record other people, consent on page, on-device
phoneme model, opt-in save, share card). deploy: toys tier
dialect.toys.casuconsulto.click committed b59286e; server pull blocked
2027-01-02 by ssh egress reset + casu orient gate in subagent session
— driver onboarding (dialect.casuconsulto.click dev/preview/prod)
owed from a session that can orient/ssh. prod flip oz's call.
