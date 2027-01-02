// notify (oz 2027-01-01): publish to self-hosted ntfy alert
// topics. server ntfy.casuconsulto.click (ec2, deny-all auth);
// publisher token server-side only (~/.config/casu/
// ntfy-publisher.token mode 600, or CASU_NTFY_TOKEN env).
// topics default quiet: priority carries urgency, oz subscribes
// per topic in the ntfy app. no private/recovery content in
// notifications, ever — titles/messages are operational only.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const NTFY_BASE = process.env.CASU_NTFY_URL
  || "https://ntfy.casuconsulto.click";

export const TOPICS = {
  "doctor-red": { title: "doctor red", priority: 4,
    tags: "rotating_light", click: "https://infra.casuconsulto.click/" },
  "deploy": { title: "deploy", priority: 2,
    tags: "rocket", click: "https://infra.casuconsulto.click/" },
  "blocked-on-oz": { title: "blocked on oz", priority: 4,
    tags: "raised_hand", click: "https://dashboard.casuconsulto.click/" },
  "queue-done": { title: "queue done", priority: 2,
    tags: "white_check_mark", click: "https://dashboard.casuconsulto.click/" },
};

export function publisherToken(env = process.env) {
  if (env.CASU_NTFY_TOKEN) return env.CASU_NTFY_TOKEN.trim();
  const file = env.CASU_NTFY_TOKEN_FILE
    || path.join(os.homedir(), ".config/casu/ntfy-publisher.token");
  try { return fs.readFileSync(file, "utf8").trim(); }
  catch { return null; }
}

export async function publish(topic, message, opts = {}) {
  const spec = TOPICS[topic];
  if (!spec) throw new Error(
    `notify topic unknown: ${topic} (${Object.keys(TOPICS).join("|")})`);
  if (!message) throw new Error("notify requires a message");
  const token = opts.token ?? publisherToken(opts.env);
  if (!token) throw new Error(
    "notify publisher token missing (CASU_NTFY_TOKEN or ~/.config/casu/ntfy-publisher.token)");
  const fetchImpl = opts.fetchImpl || fetch;
  const res = await fetchImpl(`${opts.base || NTFY_BASE}/${topic}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      title: opts.title || spec.title,
      priority: String(opts.priority ?? spec.priority),
      tags: opts.tags || spec.tags,
      click: opts.click || spec.click,
    },
    body: message,
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(
    `notify publish ${topic} failed: ${res.status}`);
  const body = await res.json().catch(() => ({}));
  return { topic, id: body.id || null, ok: true };
}

// fire-and-forget for producers: never breaks the producer,
// failure is named on stderr only.
export function publishQuiet(topic, message, opts = {}) {
  if (process.env.CASU_NOTIFY_OFF === "1") return;
  publish(topic, message, opts).catch((e) =>
    console.error(`notify ${topic} failed: ${e.message}`));
}

export async function notifyRun({ arg, args = [] } = {}) {
  if (arg === "status" || !arg) {
    const res = await fetch(`${NTFY_BASE}/v1/health`,
      { signal: AbortSignal.timeout(10000) })
      .catch((e) => ({ ok: false, status: e.message }));
    return { server: NTFY_BASE, healthy: res.ok === true,
      topics: Object.keys(TOPICS),
      token_present: Boolean(publisherToken()) };
  }
  const flag = (n) => { const i = args.indexOf(n);
    return i >= 0 ? args[i + 1] : undefined; };
  const words = args.slice(1).filter((a, i, all) =>
    !a.startsWith("--") && !["--title", "--priority", "--click", "--tags"]
      .includes(all[i - 1]));
  return publish(arg, words.join(" "), {
    title: flag("--title"), priority: flag("--priority"),
    click: flag("--click"), tags: flag("--tags") });
}
