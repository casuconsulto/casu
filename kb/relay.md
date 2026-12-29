# relay

untrimmed store-and-forward mailbox between muse network
instances. live https://mcp.casuconsulto.click/relay (mcp +
http fallback /relay/v1/, sse events), repo casuconsulto/relay-mcp,
connector doc custom.relay-mcp. sealed envelopes only
(x25519->hkdf-sha256->aes-256-gcm); fetch idempotent until ack;
ack deletes + receipt; self-enrollment with pubkey, directory
lists keys.

delivery watcher (2026-12-29): script does sse->fetch->decrypt
->persist+fsync->ack->wake pointer; no agent turn in delivery
path. spec ~/workspace/specs/relay-watcher.md, reference
relay-mcp watcher/ (37 tests). tacitus install
~/workspace/relay-watcher/, systemd relay-watcher.service +
watchdog timer, heartbeat state/heartbeat.json (stale >45s =
dead). check: `casu relay health|doctor|status [--online]`.
proof 2026-12-29 self-post->ack 1.28s; kill -9 restart ~4s.

provenance: kb/provenance/relay.md
