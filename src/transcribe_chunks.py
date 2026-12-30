#!/usr/bin/env python3
"""ecosystem-forced python: faster-whisper chunk helper for casu
transcribe. usage: transcribe_chunks.py <audio.wav> --model
<path|name> --language <lang>; prints one json line.
wav decoded with stdlib wave+numpy (faster-whisper 1.2.1 decode_audio
is incompatible with system av 19: metadata_errors kwarg)."""
import argparse, json, wave
import numpy as np
from faster_whisper import WhisperModel

ap = argparse.ArgumentParser()
ap.add_argument("audio")
ap.add_argument("--model", default="base")
ap.add_argument("--language", default="en")
a = ap.parse_args()

with wave.open(a.audio, "rb") as w:
    rate, channels, width, frames = w.getframerate(), w.getnchannels(), w.getsampwidth(), w.getnframes()
    raw = w.readframes(frames)
dtype = {1: np.uint8, 2: np.int16, 4: np.int32}[width]
audio = np.frombuffer(raw, dtype=dtype).astype(np.float32)
audio /= float(2 ** (8 * width - 1))
if width == 1:
    audio = (audio - 0.5) * 2
if channels > 1:
    audio = audio.reshape(-1, channels).mean(axis=1)
if rate != 16000:
    n = int(len(audio) * 16000 / rate)
    audio = np.interp(np.linspace(0, len(audio) - 1, n), np.arange(len(audio)), audio).astype(np.float32)

model = WhisperModel(a.model, device="cpu", compute_type="int8")
segments, info = model.transcribe(audio, language=a.language, vad_filter=True)
out = {"language": info.language,
       "segments": [{"start": s.start, "end": s.end, "text": s.text} for s in segments]}
print(json.dumps(out))
