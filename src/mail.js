/**
 * casu mail slice 1 (spec casu-mail): ses->s3 ingest, store/index,
 * read/search/send api with scoped bearers + draft gate +
 * verified-recipient gate, cli verb. javascript/bun, sigv4 in-module
 * (no aws cli). ses sandbox: send refuses non-allowlist recipients.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export const MAIL_USAGE = "casu mail list|read <id>|search <q>|status|ingest|draft --to A --subject S --body B|send --to A --subject S --body B [--confirm] (spec casu-mail, kb mail)";

const storePathOf = (vars = {}) => vars.CASU_MAIL_STORE ||
  path.join(os.homedir(), ".cache/casu/mail.json");

export function loadMailStore(p) {
  try {
    const d = JSON.parse(fs.readFileSync(p, "utf8"));
    return { messages: d.messages || [], drafts: d.drafts || [],
      audit: d.audit || [], last_ingest_at: d.last_ingest_at || null };
  } catch { return { messages: [], drafts: [], audit: [], last_ingest_at: null }; }
}
export function saveMailStore(p, store) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, p);
}

// ---------- mime parse (minimal, honest limits in spec) ----------
const decodeQP = (s) => s.replace(/=\r?\n/g, "")
  .replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
function decodeBody(body, enc) {
  const e = (enc || "").toLowerCase();
  if (e === "base64") { try { return Buffer.from(body.replace(/\s/g, ""), "base64").toString("utf8"); } catch { return ""; } }
  if (e === "quoted-printable") return decodeQP(body);
  return body;
}
const decodeWord = (s) => (s || "").replace(/=\?[^?]+\?([bqBQ])\?([^?]*)\?=/g,
  (_, e, t) => e.toLowerCase() === "b"
    ? Buffer.from(t, "base64").toString("utf8") : decodeQP(t.replace(/_/g, " ")));

export function parseMime(raw) {
  const text = Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw);
  const split = text.search(/\r?\n\r?\n/);
  const head = split < 0 ? text : text.slice(0, split);
  let body = split < 0 ? "" : text.slice(split).replace(/^\r?\n\r?\n/, "");
  const headers = {};
  for (const line of head.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  const attachments = [];
  const ct = headers["content-type"] || "text/plain";
  const boundary = ct.match(/boundary="?([^";]+)"?/)?.[1];
  if (boundary && ct.includes("multipart/")) {
    let plain = "", html = "";
    for (const part of body.split(`--${boundary}`)) {
      const p = parseMime(part.replace(/^\r?\n/, ""));
      const pct = p.headers["content-type"] || "text/plain";
      const disp = p.headers["content-disposition"] || "";
      const name = disp.match(/filename="?([^";]+)"?/)?.[1] ||
        pct.match(/name="?([^";]+)"?/)?.[1];
      if (disp.includes("attachment") || (name && !pct.startsWith("text/")))
        attachments.push(name || "unnamed");
      else if (pct.startsWith("text/plain") && !plain) plain = p.body_text;
      else if (pct.startsWith("text/html") && !html) html = p.body_text;
    }
    body = plain || html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return { headers, body_text: body.trim(), attachments };
  }
  return { headers,
    body_text: decodeBody(body, headers["content-transfer-encoding"]).trim(),
    attachments };
}

export function messageFromMime(raw, meta = {}) {
  const { headers, body_text, attachments } = parseMime(raw);
  return {
    id: meta.id || randomUUID(),
    direction: "in", source: meta.source || "ses-s3",
    s3_key: meta.s3_key || null,
    message_id: (headers["message-id"] || "").replace(/[<>]/g, "") || null,
    from: decodeWord(headers.from || ""), to: decodeWord(headers.to || ""),
    subject: decodeWord(headers.subject || "(no subject)"),
    date: headers.date ? new Date(headers.date).toISOString() : (meta.date || new Date().toISOString()),
    body_text, snippet: body_text.replace(/\s+/g, " ").slice(0, 200),
    attachments, indexed_at: new Date().toISOString(),
  };
}

// ---------- store ops ----------
export function indexMessage(store, msg) {
  const dup = store.messages.find((m) =>
    (msg.s3_key && m.s3_key === msg.s3_key) ||
    (msg.message_id && m.message_id === msg.message_id));
  if (dup) return { added: false, id: dup.id };
  store.messages.push(msg);
  return { added: true, id: msg.id };
}
const pub = (m, full = false) => full ? m :
  { ...m, body_text: undefined };
export function listMessages(store, { limit = 50, offset = 0 } = {}) {
  const sorted = [...store.messages].sort((a, b) => b.date.localeCompare(a.date));
  return { total: sorted.length,
    messages: sorted.slice(offset, offset + Math.min(limit, 200)).map((m) => pub(m)) };
}
export function searchMessages(store, q, { limit = 50 } = {}) {
  const needle = String(q || "").toLowerCase();
  if (!needle) throw new Error("search q required");
  const hits = store.messages.filter((m) =>
    [m.from, m.to, m.subject, m.body_text].join("\n").toLowerCase().includes(needle))
    .sort((a, b) => b.date.localeCompare(a.date));
  return { total: hits.length, messages: hits.slice(0, Math.min(limit, 200)).map((m) => pub(m)) };
}
export function createDraft(store, { to, subject, body, created_by = "cli" }) {
  if (!to || !subject || body == null) throw new Error("draft needs to, subject, body");
  const draft = { id: randomUUID(), to, subject, body, created_by,
    state: "draft", created_at: new Date().toISOString(), sent_at: null, ses_message_id: null };
  store.drafts.push(draft);
  return draft;
}
export const verifiedRecipients = (vars = {}) =>
  (vars.CASU_MAIL_VERIFIED_RECIPIENTS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

// ---------- sigv4 ----------
export function sigv4Headers({ method, url, region, service, accessKey, secretKey, body = "", headers = {}, now = new Date() }) {
  const u = new URL(url);
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = amzDate.slice(0, 8);
  const payloadHash = createHash("sha256").update(body).digest("hex");
  const hdrs = { host: u.host, "x-amz-date": amzDate,
    "x-amz-content-sha256": payloadHash, ...headers };
  const names = Object.keys(hdrs).sort();
  const canonical = [method, u.pathname,
    [...u.searchParams.entries()].sort().map(([k, v]) =>
      `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&"),
    names.map((n) => `${n}:${String(hdrs[n]).trim()}\n`).join(""),
    names.join(";"), payloadHash].join("\n");
  const scope = `${date}/${region}/${service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope,
    createHash("sha256").update(canonical).digest("hex")].join("\n");
  let k = createHmac("sha256", `AWS4${secretKey}`).update(date).digest();
  for (const part of [region, service, "aws4_request"])
    k = createHmac("sha256", k).update(part).digest();
  const signature = createHmac("sha256", k).update(toSign).digest("hex");
  return { ...hdrs, authorization:
    `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` };
}
const awsVars = (vars) => ({
  accessKey: vars.AWS_ACCESS_KEY_ID, secretKey: vars.AWS_SECRET_ACCESS_KEY,
  region: vars.AWS_REGION || "us-east-1",
  from: vars.CASU_MAIL_FROM || vars.SES_FROM || vars.AUTH_MAIL_FROM,
});

// ---------- ses send ----------
export async function sesSend(vars, { to, subject, body }, fetchImpl = fetch) {
  const aws = awsVars(vars);
  if (!aws.accessKey || !aws.secretKey || !aws.from)
    throw new Error("ses unconfigured: AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY/SES_FROM required");
  const payload = JSON.stringify({ FromEmailAddress: aws.from,
    Destination: { ToAddresses: [to] },
    Content: { Simple: { Subject: { Data: subject, Charset: "UTF-8" },
      Body: { Text: { Data: body, Charset: "UTF-8" } } } } });
  const url = `https://email.${aws.region}.amazonaws.com/v2/email/outbound-emails`;
  const headers = sigv4Headers({ method: "POST", url, region: aws.region,
    service: "ses", accessKey: aws.accessKey, secretKey: aws.secretKey,
    body: payload, headers: { "content-type": "application/json" } });
  const res = await fetchImpl(url, { method: "POST", headers, body: payload });
  const text = await res.text();
  if (!res.ok) throw new Error(`ses send failed ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text).MessageId;
}

export async function sendDraft(store, vars, { draft_id, confirm }, fetchImpl = fetch) {
  if (confirm !== true) throw new Error("draft gate: confirm:true required");
  const draft = store.drafts.find((d) => d.id === draft_id);
  if (!draft) throw new Error(`unknown draft ${draft_id}`);
  if (draft.state !== "draft") throw new Error(`draft ${draft_id} already ${draft.state}`);
  const allow = verifiedRecipients(vars);
  if (!allow.length)
    throw new Error("send closed: CASU_MAIL_VERIFIED_RECIPIENTS empty (ses sandbox)");
  if (!allow.includes(draft.to.toLowerCase()))
    throw new Error(`recipient not verified-allowlisted: ${draft.to}`);
  const sesId = await sesSend(vars, draft, fetchImpl);
  draft.state = "sent"; draft.sent_at = new Date().toISOString();
  draft.ses_message_id = sesId;
  const msg = { id: randomUUID(), direction: "out", source: "ses-send",
    s3_key: null, message_id: sesId, from: awsVars(vars).from, to: draft.to,
    subject: draft.subject, date: draft.sent_at, body_text: draft.body,
    snippet: draft.body.replace(/\s+/g, " ").slice(0, 200),
    attachments: [], indexed_at: draft.sent_at };
  indexMessage(store, msg);
  store.audit.push({ at: draft.sent_at, action: "send", draft_id,
    to: draft.to, ses_message_id: sesId });
  return { draft, message: pub(msg) };
}

// ---------- s3 ingest ----------
export async function ingestS3(store, vars, fetchImpl = fetch) {
  const bucket = vars.CASU_MAIL_S3_BUCKET;
  if (!bucket) throw new Error("ingest unconfigured: CASU_MAIL_S3_BUCKET unset (ses receipt rule -> s3 not provisioned)");
  const aws = awsVars(vars);
  if (!aws.accessKey || !aws.secretKey)
    throw new Error("ingest unconfigured: aws credentials unset");
  const prefix = vars.CASU_MAIL_S3_PREFIX || "";
  const base = `https://${bucket}.s3.${aws.region}.amazonaws.com`;
  const listUrl = `${base}/?list-type=2&prefix=${encodeURIComponent(prefix)}`;
  const lh = sigv4Headers({ method: "GET", url: listUrl, region: aws.region,
    service: "s3", accessKey: aws.accessKey, secretKey: aws.secretKey });
  const lr = await fetchImpl(listUrl, { headers: lh });
  if (!lr.ok) throw new Error(`s3 list failed ${lr.status}: ${(await lr.text()).slice(0, 200)}`);
  const xml = await lr.text();
  const keys = [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1])
    .filter((k) => !k.endsWith("/"));
  let added = 0, skipped = 0;
  for (const key of keys) {
    if (store.messages.some((m) => m.s3_key === key)) { skipped++; continue; }
    const url = `${base}/${key.split("/").map(encodeURIComponent).join("/")}`;
    const h = sigv4Headers({ method: "GET", url, region: aws.region,
      service: "s3", accessKey: aws.accessKey, secretKey: aws.secretKey });
    const r = await fetchImpl(url, { headers: h });
    if (!r.ok) throw new Error(`s3 get ${key} failed ${r.status}`);
    const res = indexMessage(store, messageFromMime(await r.text(), { s3_key: key }));
    res.added ? added++ : skipped++;
  }
  store.last_ingest_at = new Date().toISOString();
  store.audit.push({ at: store.last_ingest_at, action: "ingest", added, skipped });
  return { added, skipped, keys: keys.length };
}

export function mailStatus(store, vars = {}) {
  return { ok: true, service: "casu-mail",
    messages: store.messages.length,
    inbound: store.messages.filter((m) => m.direction === "in").length,
    outbound: store.messages.filter((m) => m.direction === "out").length,
    drafts: store.drafts.filter((d) => d.state === "draft").length,
    last_ingest_at: store.last_ingest_at,
    ingest_configured: !!vars.CASU_MAIL_S3_BUCKET,
    send_configured: !!(awsVars(vars).accessKey && awsVars(vars).from),
    verified_recipients: verifiedRecipients(vars).length,
    from: awsVars(vars).from || null };
}

// ---------- api handler ----------
const bearerOk = (req, token) => {
  if (!token) return false;
  const got = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(got), b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
};
const SCOPES = { read: "CASU_MAIL_TOKEN_READ", draft: "CASU_MAIL_TOKEN_DRAFT",
  send: "CASU_MAIL_TOKEN_SEND", ingest: "CASU_MAIL_TOKEN_INGEST" };

export function createMailHandler(vars = {}, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const json = (status, obj) => new Response(JSON.stringify(obj, null, 1) + "\n",
    { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  const gate = (req, scope) => {
    const token = vars[SCOPES[scope]];
    if (!token) return json(503, { ok: false, error: `mail ${scope} closed: ${SCOPES[scope]} unconfigured` });
    if (bearerOk(req, token)) return null;
    const other = Object.entries(SCOPES).some(([s, v]) => s !== scope && bearerOk(req, vars[v]));
    return json(other ? 403 : 401, { ok: false,
      error: other ? `wrong scope: mail:${scope} required` : "unauthorized" });
  };
  return async function handleMail(req, rel, url) {
    const p = storePathOf(vars);
    const store = loadMailStore(p);
    const save = () => saveMailStore(p, store);
    try {
      if (rel === "/mail/health") return json(200, { ok: true, service: "casu-mail" });
      if (rel === "/mail/status") { const g = gate(req, "read"); if (g) return g;
        return json(200, mailStatus(store, vars)); }
      if (rel === "/mail/messages" && req.method === "GET") {
        const g = gate(req, "read"); if (g) return g;
        return json(200, listMessages(store, {
          limit: +(url.searchParams.get("limit") || 50),
          offset: +(url.searchParams.get("offset") || 0) })); }
      const one = rel.match(/^\/mail\/messages\/([\w-]+)$/);
      if (one && req.method === "GET") { const g = gate(req, "read"); if (g) return g;
        const m = store.messages.find((x) => x.id === one[1]);
        return m ? json(200, { message: m }) : json(404, { ok: false, error: "unknown message" }); }
      if (rel === "/mail/search" && req.method === "GET") {
        const g = gate(req, "read"); if (g) return g;
        return json(200, searchMessages(store, url.searchParams.get("q") || "",
          { limit: +(url.searchParams.get("limit") || 50) })); }
      if (rel === "/mail/drafts" && req.method === "POST") {
        const g = gate(req, "draft"); if (g) return g;
        const draft = createDraft(store, { ...(await req.json()), created_by: "api" });
        save(); return json(201, { draft }); }
      if (rel === "/mail/send" && req.method === "POST") {
        const g = gate(req, "send"); if (g) return g;
        const out = await sendDraft(store, vars, await req.json(), fetchImpl);
        save(); return json(200, out); }
      if (rel === "/mail/ingest" && req.method === "POST") {
        const g = gate(req, "ingest"); if (g) return g;
        const out = await ingestS3(store, vars, fetchImpl);
        save(); return json(200, out); }
      return json(404, { ok: false, error: "unknown mail route" });
    } catch (e) { return json(400, { ok: false, error: String(e.message || e) }); }
  };
}

// ---------- cli ----------
const flag = (args, name) => { const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null; };

export async function mailRun({ arg, args = [] }, env = process.env, fetchImpl = fetch) {
  const sub = arg || "status";
  if (args[0] === "mail") args = args.slice(2);
  const remote = env.CASU_MAIL_URL;
  const call = async (scope, method, route, body) => {
    const token = env[SCOPES[scope]];
    if (!token) throw new Error(`${SCOPES[scope]} required for remote mail ${scope}`);
    const r = await fetchImpl(`${remote.replace(/\/$/, "")}${route}`, { method,
      headers: { authorization: `Bearer ${token}`,
        ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(out.error || `mail api ${r.status}`);
    return out;
  };
  const p = storePathOf(env);
  const store = loadMailStore(p);
  const draftInput = { to: flag(args, "--to"), subject: flag(args, "--subject"),
    body: flag(args, "--body") };
  let out;
  switch (sub) {
    case "status": out = remote ? await call("read", "GET", "/status")
      : mailStatus(store, env); break;
    case "list": out = remote ? await call("read", "GET",
        `/messages?limit=${flag(args, "--limit") || 50}`)
      : listMessages(store, { limit: +(flag(args, "--limit") || 50) }); break;
    case "read": { const id = args[0];
      if (remote) out = await call("read", "GET", `/messages/${id}`);
      else { const m = store.messages.find((x) => x.id === id);
        if (!m) throw new Error(`unknown message ${id}`); out = { message: m }; }
      break; }
    case "search": { const q = args.join(" ");
      out = remote ? await call("read", "GET", `/search?q=${encodeURIComponent(q)}`)
        : searchMessages(store, q); break; }
    case "ingest": out = remote ? await call("ingest", "POST", "/ingest", {})
      : await ingestS3(store, env, fetchImpl).then((r) => (saveMailStore(p, store), r));
      break;
    case "draft": out = remote
      ? await call("draft", "POST", "/drafts", draftInput)
      : { draft: createDraft(store, draftInput) };
      if (!remote) saveMailStore(p, store); break;
    case "send": {
      const draft = remote
        ? (await call("draft", "POST", "/drafts", draftInput)).draft
        : createDraft(store, draftInput);
      if (!args.includes("--confirm")) {
        if (!remote) saveMailStore(p, store);
        out = { draft, gate: "draft created; re-run with --confirm to send (draft gate)" };
        break;
      }
      out = remote ? await call("send", "POST", "/send",
          { draft_id: draft.id, confirm: true })
        : await sendDraft(store, env, { draft_id: draft.id, confirm: true }, fetchImpl);
      if (!remote) saveMailStore(p, store);
      break; }
    default: throw new Error(`unknown mail subcommand ${sub}\n${MAIL_USAGE}`);
  }
  return out;
}
