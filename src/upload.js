/**
 * casu upload — publish content to places. adapter registry:
 * each adapter {name, kinds, status(), upload(job)} where job =
 * {file, title, description, tags, privacy, ...adapter opts}.
 * fail loud: unknown adapter, missing file/title, missing creds,
 * api errors all named; never silent fallback to another route.
 * youtube first adapter: data api v3 resumable upload, oauth
 * refresh-token creds at ~/.config/youtube-upload/credentials.json
 * (client_id/client_secret/refresh_token/channel_id). no creds =
 * named error pointing at browser route (saved youtube login via
 * browser task), never attempted implicitly. secrets never logged.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join } from "node:path";

export const UPLOAD_USAGE =
  "casu upload <file> --to <adapter> --title <title> [--description D] [--tags a,b] [--privacy public|unlisted|private] [--category N] [--dry-run] | casu upload adapters | casu upload status <adapter> (publish content to places; youtube first adapter)";

const MIME = { ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".mkv": "video/x-matroska", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg" };
export const mimeFor = (file) => MIME[extname(file).toLowerCase()] || "application/octet-stream";

export const YOUTUBE_CREDS = join(homedir(), ".config/youtube-upload/credentials.json");
export const LEDGER = join(homedir(), ".config/casu/upload-ledger.jsonl");

export function loadYoutubeCreds(path = YOUTUBE_CREDS) {
  if (!existsSync(path))
    throw new Error(`upload youtube: no oauth creds at ${path}; browser route: upload via saved youtube login in a browser task, or provision data api oauth creds there`);
  const c = JSON.parse(readFileSync(path, "utf8"));
  for (const k of ["client_id", "client_secret", "refresh_token"])
    if (!c[k]) throw new Error(`upload youtube: creds at ${path} missing ${k}`);
  return c;
}

export async function youtubeAccessToken(creds, fetchImpl = fetch) {
  const r = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: creds.client_id, client_secret: creds.client_secret, refresh_token: creds.refresh_token, grant_type: "refresh_token" }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token)
    throw new Error(`upload youtube: oauth refresh failed ${r.status} ${j.error || ""} ${j.error_description || ""}`.trim());
  return j.access_token;
}

export function youtubeMetadata(job) {
  return {
    snippet: { title: job.title, description: job.description || "", tags: job.tags || [], categoryId: String(job.category || 10) },
    status: { privacyStatus: job.privacy || "public", selfDeclaredMadeForKids: false },
  };
}

export async function youtubeUpload(job, { fetchImpl = fetch, credsPath, readFile = readFileSync } = {}) {
  const creds = loadYoutubeCreds(credsPath);
  const token = await youtubeAccessToken(creds, fetchImpl);
  const bytes = readFile(job.file);
  const init = await fetchImpl(
    "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
    { method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json",
        "x-upload-content-type": mimeFor(job.file), "x-upload-content-length": String(bytes.length) },
      body: JSON.stringify(youtubeMetadata(job)) });
  if (!init.ok) throw new Error(`upload youtube: resumable init failed ${init.status} ${(await init.text().catch(() => "")).slice(0, 300)}`);
  const session = init.headers.get("location");
  if (!session) throw new Error("upload youtube: resumable init returned no session location");
  const put = await fetchImpl(session, { method: "PUT", headers: { "content-type": mimeFor(job.file) }, body: bytes });
  const j = await put.json().catch(() => ({}));
  if (!put.ok || !j.id) throw new Error(`upload youtube: upload put failed ${put.status} ${JSON.stringify(j).slice(0, 300)}`);
  return { adapter: "youtube", id: j.id, url: `https://www.youtube.com/watch?v=${j.id}`,
    title: j.snippet?.title || job.title, privacy: j.status?.privacyStatus || job.privacy || "public",
    channel_id: creds.channel_id || null };
}

export const ADAPTERS = {
  youtube: {
    name: "youtube", kinds: ["video"],
    status: ({ credsPath } = {}) => {
      try { const c = loadYoutubeCreds(credsPath);
        return { adapter: "youtube", ready: true, route: "data-api-v3 oauth resumable", channel_id: c.channel_id || null, account: c.account || null, creds: credsPath || YOUTUBE_CREDS };
      } catch (e) { return { adapter: "youtube", ready: false, route: "browser (saved login) until oauth creds provisioned", error: e.message }; }
    },
    upload: youtubeUpload,
  },
};

export function parseUploadArgs(args) {
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  const file = args[1] && !args[1].startsWith("--") ? args[1] : null;
  return { file, to: flag("--to"), title: flag("--title"), description: flag("--description"),
    tags: (flag("--tags") || "").split(",").map((s) => s.trim()).filter(Boolean),
    privacy: flag("--privacy") || "public", category: flag("--category"),
    dryRun: args.includes("--dry-run") };
}

export function validateJob(job) {
  if (!job.file) throw new Error(`usage: ${UPLOAD_USAGE}`);
  if (!existsSync(job.file)) throw new Error(`upload: file not found: ${job.file}`);
  if (!statSync(job.file).isFile()) throw new Error(`upload: not a file: ${job.file}`);
  if (!job.to) throw new Error("upload: --to <adapter> required (casu upload adapters)");
  if (!ADAPTERS[job.to]) throw new Error(`upload: unknown adapter ${job.to}; known: ${Object.keys(ADAPTERS).join(", ")}`);
  if (!job.title) throw new Error("upload: --title required");
  if (!["public", "unlisted", "private"].includes(job.privacy))
    throw new Error(`upload: --privacy must be public|unlisted|private, got ${job.privacy}`);
  return job;
}

export async function uploadRun({ arg, args }, deps = {}) {
  if (arg === "adapters")
    return { adapters: Object.values(ADAPTERS).map((a) => ({ name: a.name, kinds: a.kinds, ...a.status(deps) })) };
  if (arg === "status") {
    const name = args[2];
    if (!ADAPTERS[name]) throw new Error(`upload status: unknown adapter ${name}; known: ${Object.keys(ADAPTERS).join(", ")}`);
    return ADAPTERS[name].status(deps);
  }
  const job = validateJob(parseUploadArgs(args));
  const size = statSync(job.file).size;
  if (job.dryRun)
    return { dry_run: true, adapter: job.to, file: job.file, name: basename(job.file), bytes: size,
      mime: mimeFor(job.file), title: job.title, privacy: job.privacy, status: ADAPTERS[job.to].status(deps) };
  const out = await ADAPTERS[job.to].upload(job, deps);
  const entry = { ts: new Date().toISOString(), file: job.file, bytes: size, ...out };
  try { mkdirSync(dirname(deps.ledger || LEDGER), { recursive: true });
    appendFileSync(deps.ledger || LEDGER, JSON.stringify(entry) + "\n"); } catch { /* ledger best-effort, upload already landed */ }
  return entry;
}
