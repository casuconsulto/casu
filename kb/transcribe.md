# transcribe

provenance twin: kb/provenance/transcribe.md.

`casu transcribe <youtube-url|id|local-file> [--lang l] [--out dir]
[--adapter a]` — transcript + sidecar manifest. wrapper around
the casu fetch module; verb decides route default:
fetch-youtube-transcript -> local youtube-transcript (innertube
ios captions) -> fetch-media-whisper -> yt-dlp-whisper.
`--adapter` forces one. spec: specs repo casu-transcribe.md.

fetched media transient: temp deleted success+failure.
transcript retained. local file never deleted.

fallback defaults (env overrides win): yt-dlp
`~/workspace/tools/yt-dlp`, whisper venv
`~/workspace/suno/whisper-venv/bin/python` +
`src/transcribe_chunks.py`, model
`~/workspace/models/whisper-base`. forced-local proven
2026-12-30 on 94s short: 36 segments, temp gone, transcript kept.
missing tools / no track / empty segments fail loud named;
route failures + language/asr loss in manifest.warnings.
