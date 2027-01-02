# casu dialect

`casu dialect classify <ipa...>|phrases|coverage` — phoneme accent
classifier (spec dialect-detector, tx tx-1c959c3d277d). imports the
same classifier module the page ships from ~/workspace/dialect-detector
(env DIALECT_DIR) — parity by construction; chat route is tacitus
running this verb on ipa sent in chat.

reference: speech accent archive (accent.gmu.edu), english-native,
132 transcribed speakers of 661 samples, CC-BY-NC-SA 4.0, no audio.
knn k=5 over reference speakers; held-out region accuracy 27.3%
(6/22) published on page — resemblance, not identity.

page: guest mode (record other people, consent on page, on-device
phoneme model, opt-in save, share card). deploy: toys tier
dialect.toys.casuconsulto.click committed b59286e; server pull blocked
2027-01-02 by ssh egress reset + casu orient gate in subagent session
— driver onboarding (dialect.casuconsulto.click dev/preview/prod)
owed from a session that can orient/ssh. prod flip oz's call.
