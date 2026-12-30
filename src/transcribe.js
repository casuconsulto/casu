/**
 * casu transcribe (spec casu-transcribe). adapter dispatch:
 * youtube-transcript first (watch-page caption tracks ->
 * timedtext json3), yt-dlp+whisper local fallback. fail loud:
 * missing binaries, no track, empty segments all named errors.
 * transcript + sidecar manifest provenance; adapter loss named
 * in manifest.warnings, never silent.
 */
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileP = promisify(execFile);
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36";

export function parseVideoId(input) {
  if (!input) throw new Error("transcribe: url or video id required");
  const s = String(input).trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  let u;
  try { u = new URL(s); } catch { throw new Error(`transcribe: unparseable url/id: ${s}`); }
  if (!/(^|\.)youtube\.com$/.test(u.hostname) && u.hostname !== "youtu.be")
    throw new Error(`transcribe: not a youtube url: ${s}`);
  const id = u.hostname === "youtu.be" ? u.pathname.slice(1)
    : u.searchParams.get("v") || u.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})/)?.[1];
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) throw new Error(`transcribe: no video id in url: ${s}`);
  return id;
}

export function extractPlayerResponse(html) {
  const m = html.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\});(?:var|window|<\/script>)/s)
    || html.match(/"captionTracks":(\[.+?\])/s);
  if (!m) return null;
  try {
    const parsed = JSON.parse(m[1]);
    if (Array.isArray(parsed)) return { captions: { playerCaptionsTracklistRenderer: { captionTracks: parsed } } };
    return parsed;
  } catch { return null; }
}

export function pickTrack(tracks, lang = "en") {
  if (!tracks?.length) return { track: null, warnings: ["no caption tracks"] };
  const warnings = [];
  const inLang = tracks.filter((t) => t.languageCode === lang || t.languageCode?.startsWith(`${lang}-`));
  const pool = inLang.length ? inLang : tracks;
  if (!inLang.length) warnings.push(`language ${lang} absent, using ${pool[0].languageCode}`);
  const manual = pool.find((t) => t.kind !== "asr");
  const track = manual || pool[0];
  if (!manual) warnings.push("no manual track, using asr (auto-generated)");
  return { track, warnings };
}

export function parseJson3(data) {
  const segments = [];
  for (const ev of data?.events || []) {
    const text = (ev.segs || []).map((s) => s.utf8 || "").join("").replace(/\s+/g, " ").trim();
    if (!text) continue;
    segments.push({ start_s: (ev.tStartMs || 0) / 1000, dur_s: (ev.dDurationMs || 0) / 1000, text });
  }
  return segments;
}

async function fetchText(fetchImpl, url) {
  const res = await fetchImpl(url, { headers: { "user-agent": UA, "accept-language": "en" },
    signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`transcribe: GET ${url.split("?")[0]} -> ${res.status}`);
  return res.text();
}

/** innertube player, ios client: web watch-page timedtext urls
 * now return empty bodies (proof-of-origin token); ios client
 * tracks fetch clean. verified live 2026-12-30. */
export async function innertubePlayer(id, fetchImpl = fetch) {
  const res = await fetchImpl("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
    method: "POST",
    headers: { "content-type": "application/json",
      "user-agent": "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3 like Mac OS X)" },
    body: JSON.stringify({ context: { client: { clientName: "IOS", clientVersion: "20.10.4", hl: "en" } }, videoId: id }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`transcribe: innertube player -> ${res.status}`);
  return JSON.parse(await res.text());
}

export async function youtubeTranscript(id, { lang = "en", fetchImpl = fetch } = {}) {
  let player = null, html = "";
  try { player = await innertubePlayer(id, fetchImpl); } catch { /* watch page below */ }
  if (!player?.captions?.playerCaptionsTracklistRenderer?.captionTracks?.length) {
    html = await fetchText(fetchImpl, `https://www.youtube.com/watch?v=${id}`);
    player = extractPlayerResponse(html) || player;
  }
  const tracks = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
  const title = player?.videoDetails?.title
    || html.match(/<title>([^<]+)<\/title>/)?.[1]?.replace(/ - YouTube$/, "") || null;
  const { track, warnings } = pickTrack(tracks, lang);
  if (!track) throw new Error(`transcribe: no caption track for ${id} (${warnings.join("; ")})`);
  const sep = track.baseUrl.includes("?") ? "&" : "?";
  const raw = await fetchText(fetchImpl, `${track.baseUrl}${sep}fmt=json3`);
  let data;
  if (!raw) throw new Error(`transcribe: timedtext for ${id} returned empty body (proof-of-origin token wall)`);
  try { data = JSON.parse(raw); } catch { throw new Error(`transcribe: timedtext for ${id} returned non-json (${raw.length}b)`); }
  const segments = parseJson3(data);
  if (!segments.length) throw new Error(`transcribe: caption track for ${id} yielded zero segments`);
  return { title, language: track.languageCode, track_kind: track.kind === "asr" ? "asr" : "manual",
    segments, warnings };
}

async function resolveBinary(name, envVar, env = process.env) {
  if (env[envVar]) return env[envVar];
  try { const { stdout } = await execFileP("which", [name]); return stdout.trim() || null; }
  catch { return null; }
}

export async function whisperTranscript(id, { lang = "en", env = process.env, execImpl = execFileP } = {}) {
  const ytdlp = await resolveBinary("yt-dlp", "CASU_YTDLP", env);
  const whisper = await resolveBinary("whisper", "CASU_WHISPER", env);
  const missing = [!ytdlp && "yt-dlp (CASU_YTDLP or PATH)", !whisper && "whisper (CASU_WHISPER or PATH)"].filter(Boolean);
  if (missing.length)
    throw new Error(`transcribe: yt-dlp-whisper fallback unavailable, missing: ${missing.join(", ")}`);
  const dir = mkdtempSync(join(tmpdir(), "casu-transcribe-"));
  await execImpl(ytdlp, ["-x", "--audio-format", "wav", "-o", join(dir, "audio.%(ext)s"),
    `https://www.youtube.com/watch?v=${id}`], { timeout: 600000 });
  const audio = readdirSync(dir).find((f) => f.startsWith("audio."));
  if (!audio) throw new Error(`transcribe: yt-dlp produced no audio for ${id}`);
  await execImpl(whisper, [join(dir, audio), "--model", env.CASU_WHISPER_MODEL || "base",
    "--language", lang, "--output_format", "json", "--output_dir", dir], { timeout: 1800000 });
  const outFile = readdirSync(dir).find((f) => f.endsWith(".json"));
  if (!outFile) throw new Error(`transcribe: whisper produced no json for ${id}`);
  const data = JSON.parse(readFileSync(join(dir, outFile), "utf8"));
  const segments = (data.segments || []).map((s) => ({
    start_s: s.start, dur_s: Math.max(0, (s.end ?? s.start) - s.start), text: String(s.text || "").trim(),
  })).filter((s) => s.text);
  if (!segments.length) throw new Error(`transcribe: whisper yielded zero segments for ${id}`);
  return { title: null, language: data.language || lang, track_kind: "whisper", segments, warnings: [] };
}

export const ADAPTERS = {
  "youtube-transcript": youtubeTranscript,
  "yt-dlp-whisper": whisperTranscript,
};

export async function transcribe(input, { lang = "en", adapter = null, out = null, ...opts } = {}) {
  const id = parseVideoId(input);
  if (adapter && !ADAPTERS[adapter])
    throw new Error(`transcribe: unknown adapter ${adapter} (known: ${Object.keys(ADAPTERS).join(", ")})`);
  let result, used = adapter, fallbackReason = null;
  if (adapter) {
    result = await ADAPTERS[adapter](id, { lang, ...opts });
  } else {
    try {
      used = "youtube-transcript";
      result = await youtubeTranscript(id, { lang, ...opts });
    } catch (e) {
      fallbackReason = String(e.message || e);
      used = "yt-dlp-whisper";
      try { result = await whisperTranscript(id, { lang, ...opts }); }
      catch (e2) { throw new Error(`${fallbackReason}; fallback failed: ${e2.message || e2}`); }
    }
  }
  const transcript = result.segments.map((s) => s.text).join(" ");
  const manifest = {
    source_url: `https://www.youtube.com/watch?v=${id}`,
    video_id: id, title: result.title, adapter: used,
    language: result.language, track_kind: result.track_kind,
    fetched_at: new Date().toISOString(),
    segment_count: result.segments.length,
    transcript_sha256: createHash("sha256").update(transcript).digest("hex"),
    warnings: [...(result.warnings || []), ...(fallbackReason ? [`fell back: ${fallbackReason}`] : [])],
  };
  const outObj = { ok: true, ...manifest, segments: result.segments, transcript, manifest };
  if (out) {
    mkdirSync(out, { recursive: true });
    outObj.transcript_path = join(out, `${id}.txt`);
    outObj.sidecar_path = join(out, `${id}.transcript.json`);
    writeFileSync(outObj.transcript_path, `${transcript}\n`);
    writeFileSync(outObj.sidecar_path, `${JSON.stringify({ manifest, segments: result.segments }, null, 2)}\n`);
  }
  outObj.text = `casu transcribe ${id}: ${used} ${result.language}/${result.track_kind} ${result.segments.length} segments`
    + `${result.title ? ` "${result.title}"` : ""}${out ? ` -> ${outObj.transcript_path} + ${outObj.sidecar_path}` : ""}\n${transcript}`;
  return outObj;
}
