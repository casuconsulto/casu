import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fallbackDefaults, parseVideoId, pickTrack, parseJson3, transcribe, whisperTransientMedia } from "../src/transcribe.js";

const watchHtml = `<html><head><title>Test Vid - YouTube</title></head><body><script>var ytInitialPlayerResponse = {"videoDetails":{"title":"Test Vid"},"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=ABCDEFGHIJK&lang=en","languageCode":"en","kind":"asr"},{"baseUrl":"https://www.youtube.com/api/timedtext?v=ABCDEFGHIJK&lang=es","languageCode":"es"}]}}};</script></body></html>`;
const json3 = JSON.stringify({ events: [
  { tStartMs: 0, dDurationMs: 1200, segs: [{ utf8: "hello " }, { utf8: "world" }] },
  { tStartMs: 1200, dDurationMs: 800, segs: [{ utf8: "\n" }] },
  { tStartMs: 2000, dDurationMs: 1000, segs: [{ utf8: "second line" }] },
]});
const playerJson = JSON.stringify({ videoDetails: { title: "Test Vid" },
  captions: { playerCaptionsTracklistRenderer: { captionTracks: [
    { baseUrl: "https://www.youtube.com/api/timedtext?v=ABCDEFGHIJK&lang=en", languageCode: "en", kind: "asr" },
    { baseUrl: "https://www.youtube.com/api/timedtext?v=ABCDEFGHIJK&lang=es", languageCode: "es" },
  ] } } });
const fakeFetch = async (url) => ({
  ok: true, status: 200,
  text: async () => url.includes("youtubei") ? playerJson : url.includes("/watch") ? watchHtml : json3,
});

describe("transcribe", () => {
  test("parseVideoId forms + fail loud", () => {
    expect(parseVideoId("hiz0OSEZjy4")).toBe("hiz0OSEZjy4");
    expect(parseVideoId("https://www.youtube.com/shorts/hiz0OSEZjy4?x=1")).toBe("hiz0OSEZjy4");
    expect(parseVideoId("https://youtu.be/XH0jhbRlQYY")).toBe("XH0jhbRlQYY");
    expect(parseVideoId("https://www.youtube.com/watch?v=XH0jhbRlQYY")).toBe("XH0jhbRlQYY");
    expect(() => parseVideoId("https://example.com/watch?v=XH0jhbRlQYY")).toThrow("not a youtube");
    expect(() => parseVideoId("nope")).toThrow();
  });
  test("pickTrack manual preferred, loss named", () => {
    const tracks = [{ languageCode: "en", kind: "asr" }, { languageCode: "en" }];
    expect(pickTrack(tracks, "en").track.kind).toBeUndefined();
    const asrOnly = pickTrack([{ languageCode: "en", kind: "asr" }], "en");
    expect(asrOnly.warnings.join()).toContain("asr");
    const wrongLang = pickTrack([{ languageCode: "es" }], "en");
    expect(wrongLang.warnings.join()).toContain("absent");
    expect(pickTrack([], "en").track).toBeNull();
  });
  test("parseJson3 segments", () => {
    const segs = parseJson3(JSON.parse(json3));
    expect(segs).toEqual([
      { start_s: 0, dur_s: 1.2, text: "hello world" },
      { start_s: 2, dur_s: 1, text: "second line" },
    ]);
  });
  test("transcribe end-to-end fake fetch + sidecar", async () => {
    const out = mkdtempSync(join(tmpdir(), "casu-tr-"));
    const r = await transcribe("https://www.youtube.com/shorts/ABCDEFGHIJK", { fetchImpl: fakeFetch, fetchRoute: false, out });
    expect(r.adapter).toBe("youtube-transcript");
    expect(r.track_kind).toBe("asr");
    expect(r.title).toBe("Test Vid");
    expect(r.transcript).toBe("hello world second line");
    expect(r.manifest.transcript_sha256).toHaveLength(64);
    expect(readFileSync(r.transcript_path, "utf8")).toContain("hello world");
    const sidecar = JSON.parse(readFileSync(r.sidecar_path, "utf8"));
    expect(sidecar.manifest.video_id).toBe("ABCDEFGHIJK");
    expect(sidecar.segments).toHaveLength(2);
  });
  test("fallback defaults point at existing estate tools", () => {
    const d = fallbackDefaults({});
    expect(d.ytdlp).toEndWith("workspace/tools/yt-dlp");
    expect(d.whisperPython).toContain("whisper-venv/bin/python");
    expect(d.whisperModel).toEndWith("workspace/models/whisper-base");
    expect(d.whisperHelper).toEndWith("transcribe_chunks.py");
  });
  test("fetch route default + transient media deleted, local file kept", async () => {
    const fetchJobImpl = async (params, dir) => {
      const path = join(dir, "t.json");
      writeFileSync(path, JSON.stringify({ language: "en", segments: [{ start: 0, end: 1, text: "via fetch" }] }));
      return { path, metadata: { title: "F" } };
    };
    const r = await transcribe("ABCDEFGHIJK", { fetchJobImpl });
    expect(r.adapter).toBe("fetch-youtube-transcript");
    expect(r.transcript).toBe("via fetch");
    let mediaPath;
    const execImpl = async (bin, args) => ({ stdout: JSON.stringify({ language: "en",
      segments: [{ start: 0, end: 1, text: "whispered" }] }) });
    const w = await whisperTransientMedia(async (dir) => {
      mediaPath = join(dir, "audio.wav"); writeFileSync(mediaPath, "x"); return mediaPath;
    }, { execImpl });
    expect(w.segments[0].text).toBe("whispered");
    expect(existsSync(mediaPath)).toBe(false);
    const local = join(mkdtempSync(join(tmpdir(), "casu-local-")), "keep.wav");
    writeFileSync(local, "x");
    // media route consumes delegate stream delivery
    let mediaParams;
    const mediaImpl = async (params, dir) => {
      mediaParams = params;
      const path = join(dir, "audio.wav"); writeFileSync(path, "x");
      return { path, metadata: {} };
    };
    const { fetchRouteTranscript } = await import("../src/transcribe.js");
    const mr = await fetchRouteTranscript("ABCDEFGHIJK",
      { kind: "media", fetchJobImpl: mediaImpl, execImpl });
    expect(mediaParams.delivery).toBe("stream");
    expect(mr.segments[0].text).toBe("whispered");
    const lr = await transcribe(local, { execImpl });
    expect(lr.adapter).toBe("local-whisper");
    expect(existsSync(local)).toBe(true);
  });
  test("unknown adapter fails loud", async () => {
    await expect(transcribe("ABCDEFGHIJK", { adapter: "nope", fetchImpl: fakeFetch }))
      .rejects.toThrow("unknown adapter");
  });
  test("no captions + no fallback binaries fails loud naming both", async () => {
    const noCap = async () => ({ ok: true, status: 200, text: async () => "<html>no player</html>" });
    await expect(transcribe("ABCDEFGHIJK", { fetchImpl: noCap, fetchRoute: false,
      env: { CASU_TRANSCRIBE_NO_DEFAULTS: "1", HOME: "/nonexistent" } }))
      .rejects.toThrow(/all routes failed:.*no caption track.*yt-dlp-whisper:.*missing: yt-dlp/s);
  });
});
