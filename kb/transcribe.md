# transcribe

provenance twin: kb/provenance/transcribe.md.

`casu transcribe <youtube-url|id> [--lang l] [--out dir]
[--adapter youtube-transcript|yt-dlp-whisper]` — transcript +
sidecar manifest (`<id>.txt`, `<id>.transcript.json` with
source/title/adapter/language/track_kind/fetched_at/sha256/
warnings). spec: specs repo casu-transcribe.md.

adapter order: youtube-transcript first (innertube ios-client
player caption tracks -> timedtext json3; web watch-page
timedtext urls return empty bodies, proof-of-origin wall,
verified 2026-12-30), local yt-dlp+whisper fallback
(`CASU_YTDLP`/`CASU_WHISPER` or PATH). missing binaries, no
track, empty segments fail loud named. manual track preferred
over asr; language/asr loss named in manifest.warnings.
delegate-fetch youtube-transcript kind is the delegated route
when an instance is reachable; this verb is local, no instance
dependency.
