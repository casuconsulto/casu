import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ADAPTERS, loadYoutubeCreds, mimeFor, parseUploadArgs, uploadRun, validateJob, youtubeMetadata } from "../src/upload.js";

const dir = mkdtempSync(join(tmpdir(), "casu-up-"));
const vid = join(dir, "clip.mp4"); writeFileSync(vid, Buffer.alloc(64, 7));
const creds = join(dir, "credentials.json");
writeFileSync(creds, JSON.stringify({ client_id: "cid", client_secret: "cs", refresh_token: "rt", channel_id: "UCx", account: "oz" }));

const fakeFetch = async (url, opts = {}) => {
  if (url.includes("oauth2.googleapis.com"))
    return { ok: true, status: 200, json: async () => ({ access_token: "at" }) };
  if (url.includes("uploadType=resumable")) {
    expect(opts.headers.authorization).toBe("Bearer at");
    expect(JSON.parse(opts.body).snippet.title).toBe("dj - everybody hates everyone (kinetic)");
    expect(JSON.parse(opts.body).status.privacyStatus).toBe("public");
    return { ok: true, status: 200, headers: new Headers({ location: "https://upload.example/session" }), text: async () => "" };
  }
  if (url === "https://upload.example/session")
    return { ok: true, status: 200, json: async () => ({ id: "abc123XYZ_-", snippet: { title: "dj - everybody hates everyone (kinetic)" }, status: { privacyStatus: "public" } }) };
  throw new Error(`unexpected ${url}`);
};

describe("upload", () => {
  test("parse + validate fail loud", () => {
    const job = parseUploadArgs(["upload", vid, "--to", "youtube", "--title", "t", "--tags", "a, b"]);
    expect(job.tags).toEqual(["a", "b"]); expect(job.privacy).toBe("public");
    expect(validateJob(job)).toBe(job);
    expect(() => validateJob({ ...job, to: "vimeo" })).toThrow("unknown adapter");
    expect(() => validateJob({ ...job, file: join(dir, "nope.mp4") })).toThrow("not found");
    expect(() => validateJob({ ...job, title: null })).toThrow("--title");
    expect(() => validateJob({ ...job, privacy: "friends" })).toThrow("--privacy");
    expect(mimeFor("x.MP4")).toBe("video/mp4");
  });
  test("creds missing = named browser-route error, status not ready", () => {
    expect(() => loadYoutubeCreds(join(dir, "none.json"))).toThrow("browser route");
    const st = ADAPTERS.youtube.status({ credsPath: join(dir, "none.json") });
    expect(st.ready).toBe(false); expect(st.route).toContain("browser");
    expect(ADAPTERS.youtube.status({ credsPath: creds }).ready).toBe(true);
  });
  test("metadata shape", () => {
    const m = youtubeMetadata({ title: "t", privacy: "unlisted" });
    expect(m.snippet.categoryId).toBe("10"); expect(m.status.privacyStatus).toBe("unlisted");
    expect(m.status.selfDeclaredMadeForKids).toBe(false);
  });
  test("dry-run uploads nothing", async () => {
    const out = await uploadRun({ arg: vid, args: ["upload", vid, "--to", "youtube", "--title", "t", "--dry-run"] }, { credsPath: creds });
    expect(out.dry_run).toBe(true); expect(out.bytes).toBe(64); expect(out.status.ready).toBe(true);
  });
  test("youtube resumable end-to-end fake fetch + ledger", async () => {
    const ledger = join(dir, "ledger.jsonl");
    const out = await uploadRun(
      { arg: vid, args: ["upload", vid, "--to", "youtube", "--title", "dj - everybody hates everyone (kinetic)", "--privacy", "public"] },
      { credsPath: creds, fetchImpl: fakeFetch, ledger });
    expect(out.url).toBe("https://www.youtube.com/watch?v=abc123XYZ_-");
    expect(out.privacy).toBe("public"); expect(existsSync(ledger)).toBe(true);
    expect(JSON.parse(readFileSync(ledger, "utf8")).id).toBe("abc123XYZ_-");
  });
  test("adapters listing", async () => {
    const out = await uploadRun({ arg: "adapters", args: ["upload", "adapters"] }, { credsPath: creds });
    expect(out.adapters[0].name).toBe("youtube"); expect(out.adapters[0].ready).toBe(true);
  });
});
