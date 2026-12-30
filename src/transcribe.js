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
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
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


/** fallback defaults (existing estate tools, env overrides win):
 * yt-dlp ~/workspace/tools/yt-dlp, whisper venv python
 * ~/workspace/suno/whisper-venv, model ~/workspace/models/whisper-base,
 * chunk helper beside this module (ecosystem-forced python). */
export function fallbackDefaults(env = process.env) {
  const home = env.HOME || homedir();
  const noDefaults = env.CASU_TRANSCRIBE_NO_DEFAULTS === "1";
  const pick = (envVal, def) => envVal || (noDefaults ? null : (existsSync(def) ? def : null));
  return {
    ytdlp: pick(env.CASU_YTDLP, join(home, "workspace/tools/yt-dlp")),
    whisperPython: pick(env.CASU_WHISPER_PYTHON, join(home, "workspace/suno/whisper-venv/bin/python")),
    whisperHelper: pick(env.CASU_TRANSCRIBE_CHUNKS,
      join(dirname(fileURLToPath(import.meta.url)), "transcribe_chunks.py")),
    whisperModel: env.CASU_WHISPER_MODEL
      || (noDefaults ? "base" : join(home, "workspace/models/whisper-base")),
  };
}

export async function whisperLocalFile(file, { lang = "en", env = process.env, execImpl = execFileP } = {}) {
  const d = fallbackDefaults(env);
  const missing = [!d.whisperPython && "whisper venv python (CASU_WHISPER_PYTHON)",
    !d.whisperHelper && "transcribe_chunks.py (CASU_TRANSCRIBE_CHUNKS)"].filter(Boolean);
  if (missing.length)
    throw new Error(`transcribe: local whisper unavailable, missing: ${missing.join(", ")}`);
  const { stdout } = await execImpl(d.whisperPython,
    [d.whisperHelper, file, "--model", d.whisperModel, "--language", lang],
    { timeout: 1800000, maxBuffer: 64 * 1024 * 1024 });
  const data = JSON.parse(stdout.trim().split("\n").at(-1));
  const segments = (data.segments || []).map((s) => ({
    start_s: s.start, dur_s: Math.max(0, (s.end ?? s.start) - s.start), text: String(s.text || "").trim(),
  })).filter((s) => s.text);
  if (!segments.length) throw new Error(`transcribe: whisper yielded zero segments for ${basename(file)}`);
  return { title: null, language: data.language || lang, track_kind: "whisper", segments, warnings: [] };
}

/** fetched media is transient: temp dir deleted on success AND
 * failure. local files never pass through here. */
export async function whisperTransientMedia(produce, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), "casu-transcribe-"));
  try {
    const file = await produce(dir);
    if (!file || !existsSync(file)) throw new Error("transcribe: fetched media produced no file");
    return await whisperLocalFile(file, opts);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export async function whisperTranscript(id, { lang = "en", env = process.env, execImpl = execFileP } = {}) {
  const d = fallbackDefaults(env);
  if (!d.ytdlp)
    throw new Error("transcribe: yt-dlp-whisper fallback unavailable, missing: yt-dlp (CASU_YTDLP or ~/workspace/tools/yt-dlp)");
  return whisperTransientMedia(async (dir) => {
    await execImpl(d.ytdlp, ["-x", "--audio-format", "wav", "-o", join(dir, "audio.%(ext)s"),
      `https://www.youtube.com/watch?v=${id}`], { timeout: 600000 });
    const audio = readdirSync(dir).find((f) => f.startsWith("audio."));
    if (!audio) throw new Error(`transcribe: yt-dlp produced no audio for ${id}`);
    return join(dir, audio);
  }, { lang, env, execImpl });
}

/** route through casu fetch module (delegate-fetch adapters):
 * kind youtube-transcript artifact, or kind media audio artifact
 * post-processed by local whisper as transient media. */
export async function fetchRouteTranscript(id, { lang = "en", kind = "youtube-transcript",
    fetchJobImpl = null, ...opts } = {}) {
  const run = fetchJobImpl || (async (params, dir) => {
    const { submitFetchJob, resultFetchJob } = await import("./fetch.js");
    const job = await submitFetchJob({ ...params, wait: true }, opts);
    if (job.status !== "done") throw new Error(`fetch ${params.kind} job ${job.job_id} ${job.status}: ${job.error || ""}`);
    const res = await resultFetchJob({ job_id: job.job_id }, { ...opts, outDir: dir });
    if (!res.ok) throw new Error(`fetch result: ${res.error}`);
    return res;
  });
  const url = `https://www.youtube.com/watch?v=${id}`;
  if (kind === "media") {
    return whisperTransientMedia(async (dir) => {
      // stream delivery: delegate stores, uplink is the destination,
      // bytes land in transient dir, ack removes delegate copy
      const res = await run({ kind: "media", url, format: "audio", delivery: "stream" }, dir);
      return res.path;
    }, { lang, ...opts });
  }
  const dir = mkdtempSync(join(tmpdir(), "casu-transcribe-"));
  try {
    const res = await run({ kind: "youtube-transcript", url, lang, format: "json" }, dir);
    const raw = readFileSync(res.path, "utf8");
    let segments = [], language = lang, title = res.metadata?.title || null;
    try {
      const data = JSON.parse(raw);
      const list = data.segments || data.events || [];
      segments = list.map((s) => s.text != null
        ? { start_s: s.start_s ?? s.start ?? 0, dur_s: s.dur_s ?? Math.max(0, (s.end ?? 0) - (s.start ?? 0)), text: String(s.text).trim() }
        : null).filter((s) => s?.text);
      if (!segments.length && data.events) segments = parseJson3(data);
      language = data.language || language; title = data.title || title;
    } catch { segments = raw.split(/\n+/).map((t, i) => ({ start_s: i, dur_s: 0, text: t.trim() })).filter((s) => s.text); }
    if (!segments.length) throw new Error(`transcribe: fetch youtube-transcript artifact empty for ${id}`);
    return { title, language, track_kind: "fetch", segments, warnings: [] };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export const ADAPTERS = {
  "youtube-transcript": youtubeTranscript,
  "yt-dlp-whisper": whisperTranscript,
  "fetch-youtube-transcript": (id, o) => fetchRouteTranscript(id, { ...o, kind: "youtube-transcript" }),
  "fetch-media-whisper": (id, o) => fetchRouteTranscript(id, { ...o, kind: "media" }),
};

export async function transcribe(input, { lang = "en", adapter = null, out = null, ...opts } = {}) {
  if (adapter && !ADAPTERS[adapter])
    throw new Error(`transcribe: unknown adapter ${adapter} (known: ${Object.keys(ADAPTERS).join(", ")})`);
  // local file: whisper post-process, file never deleted, transcript retained
  if (typeof input === "string" && existsSync(input) && statSync(input).isFile()) {
    const result = await whisperLocalFile(input, { lang, ...opts });
    return finishTranscribe({ id: null, source: input, used: "local-whisper", result, out, fallbackReason: null });
  }
  const id = parseVideoId(input);
  let result, used = adapter, fallbackReason = null;
  if (adapter) {
    result = await ADAPTERS[adapter](id, { lang, ...opts });
  } else {
    // verb decides route default: fetch youtube-transcript ->
    // local captions -> fetch media + whisper -> local yt-dlp + whisper.
    // fetched media transient (deleted success+failure); transcript retained.
    const routes = [
      ["fetch-youtube-transcript", () => fetchRouteTranscript(id, { lang, kind: "youtube-transcript", ...opts })],
      ["youtube-transcript", () => youtubeTranscript(id, { lang, ...opts })],
      ["fetch-media-whisper", () => fetchRouteTranscript(id, { lang, kind: "media", ...opts })],
      ["yt-dlp-whisper", () => whisperTranscript(id, { lang, ...opts })],
    ].filter(([name]) => opts.fetchRoute !== false || !name.startsWith("fetch-"));
    const failures = [];
    for (const [name, run] of routes) {
      try { used = name; result = await run(); break; }
      catch (e) { failures.push(`${name}: ${e.message || e}`); }
    }
    if (!result) throw new Error(`transcribe: all routes failed: ${failures.join("; ")}`);
    if (failures.length) fallbackReason = failures.join("; ");
  }
  return finishTranscribe({ id, source: `https://www.youtube.com/watch?v=${id}`, used, result, out, fallbackReason });
}

function finishTranscribe({ id, source, used, result, out, fallbackReason }) {
  const transcript = result.segments.map((s) => s.text).join(" ");
  const manifest = {
    source_url: source,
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
    outObj.transcript_path = join(out, `${id || basename(source)}.txt`);
    outObj.sidecar_path = join(out, `${id || basename(source)}.transcript.json`);
    writeFileSync(outObj.transcript_path, `${transcript}\n`);
    writeFileSync(outObj.sidecar_path, `${JSON.stringify({ manifest, segments: result.segments }, null, 2)}\n`);
  }
  outObj.text = `casu transcribe ${id || source}: ${used} ${result.language}/${result.track_kind} ${result.segments.length} segments`
    + `${result.title ? ` "${result.title}"` : ""}${out ? ` -> ${outObj.transcript_path} + ${outObj.sidecar_path}` : ""}\n${transcript}`;
  return outObj;
}
