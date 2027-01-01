/**
 * scriptable adapter (spec component-registry-generalization,
 * scriptable rendering; oz go 2027-01-01): ios home/lock
 * widgets via Scriptable, delivered bootstrap + manifest.
 * one bootstrap pasted once fetches the manifest (component
 * id, version, script url, sha256), caches the versioned
 * widget script in scriptable's icloud folder, runs it; each
 * refresh checks the manifest first. rollback = manifest pin
 * points back. offline runs cache with failure state shown.
 *
 * auth: device secret generated on-phone into scriptable
 * keychain (never chat/logs/bootstrap file), pairing code
 * approved through the admin-gated path, server issues an
 * hmac-signed token (device id + scriptable:read) stored in
 * keychain. manifest + script require it; device must still
 * be approved. unauth 401, unconfigured 503 fail-closed.
 *
 * first payload sober-counts: start dates are private server
 * config (env), injected into the auth-served script only;
 * counts computed on-device at render from dates alone
 * (oz ruling 2026-12-18). dates/counts never in repo, logs,
 * or public endpoints. javascript/bun.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, createHmac, randomInt, randomUUID,
  timingSafeEqual } from "node:crypto";
import { streakDay } from "./components.js";

export const SCRIPTABLE_USAGE =
  "casu scriptable status|devices|approve <pairing-code>|revoke <device-id>|pin <component> <version> (scriptable widget adapter; approve is oz pairing-code relay, admin token file ~/.config/casu/CASU_SCRIPTABLE_ADMIN_TOKEN)";

export const PAIRING_TTL_MS = 15 * 60 * 1000;
const ENROLL_PENDING_CAP = 5;
const ENROLL_RATE_PER_HOUR = 20;

// ---------- widget script source (runs in scriptable) ----------

/** counts widget source for one version. facts (start dates)
 * injected by the server at serve time from private config.
 * adapter owns styling/layout per family; labels + glyphs
 * carry meaning, never color alone (protanomaly). */
export function countsWidgetSource(facts, version) {
  // note line only in 1.0.0 (rollback shape); oz 2027-01-01:
  // "that note doesn't have to be there at all" — 1.0.1+ drops
  // it at every size and the note facts never reach the phone.
  const showNote = version === "1.0.0";
  const shipped = showNote ? facts
    : { soberSince: facts.soberSince, nicotineSince: facts.nicotineSince };
  return `// casu widget: sober-counts v${version} (scriptable rendering,
// component registry). counts computed on-device from start
// dates at render; deployed via manifest, do not edit on phone.
const FACTS = ${JSON.stringify(shipped)};
const VERSION = ${JSON.stringify(version)};
const SHOW_NOTE = ${showNote};
${streakDay.toString()}
function countsNow() {
  const now = new Date();
  const strict = FACTS.nicotineNote && FACTS.nicotineNote.date
    ? streakDay(FACTS.nicotineNote.date, now) : null;
  return {
    sober: streakDay(FACTS.soberSince, now),
    nicotine: streakDay(FACTS.nicotineSince, now),
    strictDays: strict != null ? strict - 1 : null,
  };
}
function buildCountsWidget(family, statusNote) {
  const c = countsNow();
  const w = new ListWidget();
  w.backgroundColor = new Color("#0d1014");
  w.setPadding(12, 14, 12, 14);
  const ink = new Color("#f2f2f2");
  const dim = new Color("#b8bcc4");
  const line = (parent, text, size, bold, color) => {
    const t = parent.addText(text);
    t.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
    t.textColor = color || ink;
    t.minimumScaleFactor = 0.6;
    return t;
  };
  const block = (parent, glyph, count, label, size, labelSize) => {
    const s = parent.addStack();
    s.layoutVertically();
    line(s, glyph + " " + (count == null ? "?" : count), size, true);
    line(s, label, labelSize || 12, false, dim);
    return s;
  };
  if (family && family.indexOf("accessory") === 0) {
    line(w, "● " + c.sober + " sober · ◆ " + c.nicotine + " nicotine-free", 13, true);
  } else if (family === "small") {
    w.addSpacer();
    block(w, "●", c.sober, "days sober", 34, 12);
    w.addSpacer(10);
    block(w, "◆", c.nicotine, "days nicotine-free", 34, 12);
    w.addSpacer();
    if (statusNote) line(w, statusNote, 10, false, dim);
  } else {
    const big = family === "large" ? 64 : 52;
    w.addSpacer();
    const row = w.addStack();
    row.layoutHorizontally();
    block(row, "●", c.sober, "days sober", big, 14);
    row.addSpacer();
    block(row, "◆", c.nicotine, "days nicotine-free", big, 14);
    if (SHOW_NOTE && FACTS.nicotineNote) {
      w.addSpacer(8);
      line(w, "▸ note " + FACTS.nicotineNote.date + ": " +
        FACTS.nicotineNote.label +
        (c.strictDays != null ? " · strict " + c.strictDays + " days since" : ""),
        11, false, dim);
    }
    if (family === "large") {
      w.addSpacer(14);
      line(w, "● sober since " + FACTS.soberSince, 13, false, dim);
      line(w, "◆ nicotine-free since " + FACTS.nicotineSince, 13, false, dim);
    }
    w.addSpacer();
    line(w, statusNote || ("casu · sober-counts v" + VERSION), 10, false, dim);
  }
  const next = new Date();
  next.setHours(24, 5, 0, 0);
  const hour = new Date(Date.now() + 60 * 60 * 1000);
  w.refreshAfterDate = next < hour ? next : hour;
  return w;
}
(async () => {
  const family = (typeof config !== "undefined" && config.widgetFamily) || "medium";
  const note = typeof globalThis !== "undefined" ? globalThis.__casuStatusNote : null;
  const w = buildCountsWidget(family, note || null);
  if (typeof config !== "undefined" && config.runsInWidget) Script.setWidget(w);
  else if (typeof config !== "undefined" && config.runsInApp) {
    if (family === "small") await w.presentSmall();
    else if (family === "large") await w.presentLarge();
    else await w.presentMedium();
  }
  Script.complete();
})();
`;
}

/** widget catalogue: component id -> versions. latest is the
 * default manifest pin; admin pin overrides (rollback). */
export const SCRIPTABLE_WIDGETS = {
  "sober-counts": {
    component: "sober-counts",
    latest: "1.0.1",
    versions: ["0.9.0", "1.0.0", "1.0.1"],
    source: (facts, version) => countsWidgetSource(facts, version),
  },
};

const factsOf = (vars = {}) => {
  const soberSince = vars.CASU_SCRIPTABLE_SOBER_SINCE;
  const nicotineSince = vars.CASU_SCRIPTABLE_NICOTINE_SINCE;
  if (!soberSince || !nicotineSince) return null;
  return {
    soberSince, nicotineSince,
    nicotineNote: vars.CASU_SCRIPTABLE_NICOTINE_NOTE_DATE ? {
      date: vars.CASU_SCRIPTABLE_NICOTINE_NOTE_DATE,
      label: vars.CASU_SCRIPTABLE_NICOTINE_NOTE_LABEL || "",
    } : null,
  };
};

// ---------- store ----------

const storePathOf = (vars = {}) => vars.CASU_SCRIPTABLE_STORE ||
  path.join(os.homedir(), ".cache/casu",
    `scriptable-${(vars.CASU_BASE || "/casu").replace(/[^\w]+/g, "-")}.json`);

export function loadScriptableStore(p) {
  try {
    const d = JSON.parse(fs.readFileSync(p, "utf8"));
    return { devices: d.devices || [], pins: d.pins || {},
      enroll_attempts: d.enroll_attempts || [], audit: d.audit || [] };
  } catch {
    return { devices: [], pins: {}, enroll_attempts: [], audit: [] };
  }
}
export function saveScriptableStore(p, store) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, p);
}
const audit = (store, kind, fields = {}) => {
  store.audit.push({ at: new Date().toISOString(), kind, ...fields });
  if (store.audit.length > 200) store.audit = store.audit.slice(-200);
};

// ---------- auth ----------

const sha256 = (s) => createHash("sha256").update(String(s)).digest("hex");
const b64url = (buf) => Buffer.from(buf).toString("base64url");
const safeEq = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};
const bearerOf = (req) => {
  const h = req.headers.get("authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7) : null;
};

/** hmac-signed device token: v1.<payload>.<sig>, scope
 * scriptable:read. revocation is store state checked at use. */
export function mintToken(secret, deviceId, now = Date.now()) {
  const payload = b64url(JSON.stringify(
    { sub: deviceId, scope: "scriptable:read", iat: Math.floor(now / 1000) }));
  const sig = b64url(createHmac("sha256", secret)
    .update(`v1.${payload}`).digest());
  return `v1.${payload}.${sig}`;
}
export function verifyToken(secret, token) {
  if (!secret || !token) return null;
  const parts = String(token).split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  const sig = b64url(createHmac("sha256", secret)
    .update(`v1.${parts[1]}`).digest());
  if (!safeEq(sig, parts[2])) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString());
    return claims.scope === "scriptable:read" && claims.sub ? claims : null;
  } catch { return null; }
}

// ---------- handler ----------

export function createScriptableHandler(vars = {}, opts = {}) {
  const now = opts.now || (() => Date.now());
  const json = (status, obj) => new Response(JSON.stringify(obj, null, 1) + "\n",
    { status, headers: { "content-type": "application/json",
      "cache-control": "no-store" } });

  return async function handleScriptable(req, rel, url) {
    const p = storePathOf(vars);
    const store = loadScriptableStore(p);
    const save = () => saveScriptableStore(p, store);
    const signing = vars.CASU_SCRIPTABLE_SIGNING_SECRET;
    const admin = vars.CASU_SCRIPTABLE_ADMIN_TOKEN;
    const base = vars.CASU_BASE ?? "/casu";

    const deviceGate = () => {
      if (!signing) return { error: json(503, { ok: false,
        error: "scriptable closed: CASU_SCRIPTABLE_SIGNING_SECRET unconfigured" }) };
      const claims = verifyToken(signing, bearerOf(req));
      const device = claims &&
        store.devices.find((d) => d.id === claims.sub);
      if (!device || device.state !== "approved")
        return { error: json(401, { ok: false, error: "unauthorized" }) };
      return { device };
    };
    const adminGate = () => {
      if (!admin) return json(503, { ok: false,
        error: "scriptable admin closed: CASU_SCRIPTABLE_ADMIN_TOKEN unconfigured" });
      return safeEq(bearerOf(req) || "", admin) ? null
        : json(401, { ok: false, error: "unauthorized" });
    };
    const manifestFor = (component) => {
      const w = SCRIPTABLE_WIDGETS[component];
      if (!w) return null;
      const version = store.pins[component] || w.latest;
      const facts = factsOf(vars);
      const source = facts ? w.source(facts, version) : "";
      // public base: host-router rewrites origin/base internally,
      // so script_url must come from config/env, never req url.
      const publicBase = vars.CASU_SCRIPTABLE_PUBLIC_BASE ||
        (vars.CASU_ENV === "preview"
          ? "https://api.casuconsulto.click/casu-preview"
          : vars.CASU_ENV === "prod"
            ? "https://api.casuconsulto.click/casu"
            : `${url.origin}${base}`);
      return { ok: true, component, version,
        rendering: "scriptable",
        script_url: `${publicBase}/scriptable/script/${component}/${version}.js`,
        sha256: source ? sha256(source) : null,
        generated_at: new Date(now()).toISOString() };
    };

    try {
      if (rel === "/scriptable/health")
        return json(200, { ok: true, service: "casu-scriptable",
          configured: !!signing });

      if (rel === "/scriptable/enroll" && req.method === "POST") {
        if (!signing) return json(503, { ok: false,
          error: "scriptable closed: CASU_SCRIPTABLE_SIGNING_SECRET unconfigured" });
        const body = await req.json().catch(() => ({}));
        const secret = String(body.secret || "");
        if (secret.length < 32)
          return json(400, { ok: false, error: "device secret too short" });
        const t = now();
        store.enroll_attempts = store.enroll_attempts
          .filter((a) => t - a < 3600000);
        if (store.enroll_attempts.length >= ENROLL_RATE_PER_HOUR)
          return json(429, { ok: false, error: "enrollment rate cap" });
        store.enroll_attempts.push(t);
        // re-enroll of a known secret returns its standing state
        const hash = sha256(secret);
        let device = store.devices.find((d) => safeEq(d.secret_hash, hash));
        if (device && device.state === "approved") {
          save();
          return json(200, { ok: true, device_id: device.id,
            state: "approved" });
        }
        const pending = store.devices.filter((d) =>
          d.state === "pending" && t - d.created_at < PAIRING_TTL_MS);
        if (!device && pending.length >= ENROLL_PENDING_CAP) {
          save();
          return json(429, { ok: false, error: "too many pending enrollments" });
        }
        if (!device) {
          device = { id: randomUUID(), secret_hash: hash,
            label: String(body.label || "iphone").slice(0, 40),
            state: "pending", created_at: t };
          store.devices.push(device);
        }
        device.pairing_code = String(randomInt(0, 1000000)).padStart(6, "0");
        device.pairing_expires_at = t + PAIRING_TTL_MS;
        device.state = "pending";
        audit(store, "enroll", { device_id: device.id });
        save();
        return json(201, { ok: true, device_id: device.id,
          state: "pending", pairing_code: device.pairing_code,
          pairing_expires_at: new Date(device.pairing_expires_at).toISOString() });
      }

      if (rel === "/scriptable/enroll/status" && req.method === "GET") {
        const secret = bearerOf(req) || "";
        const device = store.devices.find((d) =>
          safeEq(d.secret_hash, sha256(secret)));
        if (!device) return json(401, { ok: false, error: "unauthorized" });
        if (device.state !== "approved")
          return json(200, { ok: true, device_id: device.id,
            state: device.state });
        if (!signing) return json(503, { ok: false,
          error: "scriptable closed: CASU_SCRIPTABLE_SIGNING_SECRET unconfigured" });
        return json(200, { ok: true, device_id: device.id,
          state: "approved", token: mintToken(signing, device.id, now()) });
      }

      if (rel === "/scriptable/approve" && req.method === "POST") {
        const g = adminGate(); if (g) return g;
        const body = await req.json().catch(() => ({}));
        const code = String(body.code || "");
        const device = store.devices.find((d) =>
          d.state === "pending" && d.pairing_code &&
          safeEq(d.pairing_code, code) &&
          now() < d.pairing_expires_at);
        if (!device) return json(404, { ok: false,
          error: "no pending enrollment for that code (expired or wrong)" });
        device.state = "approved";
        device.approved_at = now();
        delete device.pairing_code;
        audit(store, "approve", { device_id: device.id });
        save();
        return json(200, { ok: true, device_id: device.id,
          label: device.label, state: "approved" });
      }

      if (rel === "/scriptable/revoke" && req.method === "POST") {
        const g = adminGate(); if (g) return g;
        const body = await req.json().catch(() => ({}));
        const device = store.devices.find((d) => d.id === body.device_id);
        if (!device) return json(404, { ok: false, error: "unknown device" });
        device.state = "revoked";
        audit(store, "revoke", { device_id: device.id });
        save();
        return json(200, { ok: true, device_id: device.id, state: "revoked" });
      }

      if (rel === "/scriptable/pin" && req.method === "POST") {
        const g = adminGate(); if (g) return g;
        const body = await req.json().catch(() => ({}));
        const w = SCRIPTABLE_WIDGETS[body.component];
        if (!w) return json(404, { ok: false, error: "unknown component" });
        if (!w.versions.includes(body.version))
          return json(400, { ok: false,
            error: `unknown version ${body.version} (known: ${w.versions.join(", ")})` });
        store.pins[body.component] = body.version;
        audit(store, "pin", { component: body.component, version: body.version });
        save();
        return json(200, manifestFor(body.component));
      }

      if (rel === "/scriptable/devices" && req.method === "GET") {
        const g = adminGate(); if (g) return g;
        return json(200, { ok: true, pins: store.pins,
          devices: store.devices.map((d) => ({ id: d.id, label: d.label,
            state: d.state,
            created_at: new Date(d.created_at).toISOString(),
            approved_at: d.approved_at
              ? new Date(d.approved_at).toISOString() : null })) });
      }

      if (rel === "/scriptable/manifest.json" && req.method === "GET") {
        const { error } = deviceGate(); if (error) return error;
        const component = url.searchParams.get("component") || "sober-counts";
        const m = manifestFor(component);
        return m ? json(200, m)
          : json(404, { ok: false, error: `unknown component: ${component}` });
      }

      const scriptMatch = rel.match(
        /^\/scriptable\/script\/([\w-]+)\/([\w.]+)\.js$/);
      if (scriptMatch && req.method === "GET") {
        const { error } = deviceGate(); if (error) return error;
        const [, component, version] = scriptMatch;
        const w = SCRIPTABLE_WIDGETS[component];
        if (!w || !w.versions.includes(version))
          return json(404, { ok: false, error: "unknown component/version" });
        const facts = factsOf(vars);
        if (!facts) return json(503, { ok: false,
          error: "scriptable counts closed: start-date config unconfigured" });
        return new Response(w.source(facts, version), { status: 200,
          headers: { "content-type": "text/javascript; charset=utf-8",
            "cache-control": "no-store" } });
      }

      return json(404, { ok: false, error: "unknown scriptable route" });
    } catch (e) {
      return json(400, { ok: false, error: String(e.message || e) });
    }
  };
}

// ---------- bootstrap source (pasted once into scriptable) ----------

export const BOOTSTRAP_SOURCE = `// casu bootstrap — paste once into scriptable, name it "casu counts".
// fetches the widget manifest from casuconsulto, caches the
// versioned widget script in the scriptable icloud folder, runs
// it. updates deploy from casu; no re-paste. contains no secret:
// the device secret + signed token live in the ios keychain.
const BASE = "https://api.casuconsulto.click/casu/scriptable";
const COMPONENT = "sober-counts";
const K_SECRET = "casu.scriptable.deviceSecret";
const K_TOKEN = "casu.scriptable.token";
const K_CODE = "casu.scriptable.pairingCode";

const fm = FileManager.iCloud();
const dir = fm.joinPath(fm.documentsDirectory(), "casu-widgets");
if (!fm.fileExists(dir)) fm.createDirectory(dir, true);
const cachePath = fm.joinPath(dir, COMPONENT + ".js");
const metaPath = fm.joinPath(dir, COMPONENT + ".json");

async function req(url, opts) {
  const r = new Request(url);
  r.method = (opts && opts.method) || "GET";
  r.headers = Object.assign({ "content-type": "application/json" },
    (opts && opts.headers) || {});
  if (opts && opts.body) r.body = JSON.stringify(opts.body);
  try { r.timeoutInterval = 15; } catch (e) {}
  const text = await r.loadString();
  let data = null;
  try { data = JSON.parse(text); } catch (e) {}
  return { status: r.response ? r.response.statusCode : 0, text, data };
}

function messageWidget(title, lines) {
  const w = new ListWidget();
  w.backgroundColor = new Color("#0d1014");
  w.setPadding(12, 14, 12, 14);
  const t = w.addText(title);
  t.font = Font.boldSystemFont(15);
  t.textColor = new Color("#f2f2f2");
  for (const line of lines) {
    w.addSpacer(6);
    const x = w.addText(line);
    x.font = Font.systemFont(12);
    x.textColor = new Color("#b8bcc4");
    x.minimumScaleFactor = 0.6;
  }
  w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);
  return w;
}

async function present(w) {
  if (config.runsInWidget) Script.setWidget(w);
  else await w.presentMedium();
  Script.complete();
}

async function ensureToken(status) {
  if (Keychain.contains(K_TOKEN)) return Keychain.get(K_TOKEN);
  if (!Keychain.contains(K_SECRET)) {
    Keychain.set(K_SECRET,
      (UUID.string() + UUID.string()).replace(/-/g, ""));
  }
  const secret = Keychain.get(K_SECRET);
  const st = await req(BASE + "/enroll/status",
    { headers: { authorization: "Bearer " + secret } });
  if (st.status === 200 && st.data && st.data.token) {
    Keychain.set(K_TOKEN, st.data.token);
    return st.data.token;
  }
  if (st.status === 200 && st.data && st.data.state === "pending" &&
      Keychain.contains(K_CODE)) {
    status.pendingCode = Keychain.get(K_CODE);
    return null;
  }
  const en = await req(BASE + "/enroll", { method: "POST",
    body: { label: "iphone", secret } });
  if (en.data && en.data.state === "approved") {
    return ensureToken(status);
  }
  if (en.data && en.data.pairing_code) {
    Keychain.set(K_CODE, en.data.pairing_code);
    status.pendingCode = en.data.pairing_code;
    status.newCode = true;
    return null;
  }
  throw new Error("enroll failed: http " + en.status);
}

(async () => {
  const status = {};
  let note = null;
  try {
    const token = await ensureToken(status);
    if (!token) {
      if (config.runsInApp && status.newCode) {
        const a = new Alert();
        a.title = "casu pairing code";
        a.message = status.pendingCode +
          "\\n\\ntell tacitus this code to approve this phone. " +
          "it expires in 15 minutes.";
        a.addAction("ok");
        await a.presentAlert();
      }
      await present(messageWidget("◆ casu counts: pairing",
        ["code " + (status.pendingCode || "?"),
         "tell tacitus this code to approve this phone"]));
      return;
    }
    const auth = { authorization: "Bearer " + token };
    const man = await req(BASE + "/manifest.json?component=" + COMPONENT,
      { headers: auth });
    if (man.status === 401) {
      Keychain.remove(K_TOKEN);
      throw new Error("token refused; re-pair on next run");
    }
    if (man.status !== 200 || !man.data || !man.data.script_url)
      throw new Error("manifest failed: http " + man.status);
    let meta = null;
    try {
      if (fm.fileExists(metaPath)) {
        await fm.downloadFileFromiCloud(metaPath);
        meta = JSON.parse(fm.readString(metaPath));
      }
    } catch (e) {}
    if (!meta || meta.version !== man.data.version ||
        !fm.fileExists(cachePath)) {
      // construct from own base: manifest script_url host is
      // advisory (host-router rewrites origins server-side).
      const scriptUrl = BASE + "/script/" + COMPONENT + "/" +
        man.data.version + ".js";
      const script = await req(scriptUrl, { headers: auth });
      if (script.status !== 200 || !script.text)
        throw new Error("script download failed: http " + script.status);
      fm.writeString(cachePath, script.text);
      fm.writeString(metaPath, JSON.stringify(
        { version: man.data.version, sha256: man.data.sha256 }));
    }
  } catch (e) {
    note = "◆ offline · cached widget · " + String(e.message || e);
    if (!fm.fileExists(cachePath)) {
      await present(messageWidget("▲ casu counts unavailable",
        [String(e.message || e), "no cached widget yet; run in app on wifi"]));
      return;
    }
  }
  await fm.downloadFileFromiCloud(cachePath);
  globalThis.__casuStatusNote = note;
  eval(fm.readString(cachePath));
})();
`;

// ---------- cli ----------

const adminTokenOf = (env) => {
  if (env.CASU_SCRIPTABLE_ADMIN_TOKEN) return env.CASU_SCRIPTABLE_ADMIN_TOKEN;
  try {
    return fs.readFileSync(path.join(os.homedir(),
      ".config/casu/CASU_SCRIPTABLE_ADMIN_TOKEN"), "utf8").trim();
  } catch { return null; }
};

export async function scriptableRun({ arg, args = [] },
  env = process.env, fetchImpl = fetch) {
  const sub = arg || "status";
  const rest = args[0] === "scriptable" ? args.slice(2) : args.slice(1);
  const base = env.CASU_SCRIPTABLE_URL ||
    "https://api.casuconsulto.click/casu/scriptable";
  const call = async (route, opts = {}) => {
    const token = adminTokenOf(env);
    if (!token && opts.admin)
      throw new Error("admin token missing: ~/.config/casu/CASU_SCRIPTABLE_ADMIN_TOKEN");
    const r = await fetchImpl(base + route, {
      method: opts.method || "GET",
      headers: { "content-type": "application/json",
        ...(opts.admin ? { authorization: `Bearer ${token}` } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `http ${r.status}`);
    return data;
  };
  if (sub === "status") return call("/health");
  if (sub === "devices") return call("/devices", { admin: true });
  if (sub === "approve") {
    if (!rest[0]) throw new Error("usage: casu scriptable approve <pairing-code>");
    return call("/approve", { admin: true, method: "POST",
      body: { code: rest[0] } });
  }
  if (sub === "revoke") {
    if (!rest[0]) throw new Error("usage: casu scriptable revoke <device-id>");
    return call("/revoke", { admin: true, method: "POST",
      body: { device_id: rest[0] } });
  }
  if (sub === "pin") {
    if (!rest[0] || !rest[1])
      throw new Error("usage: casu scriptable pin <component> <version>");
    return call("/pin", { admin: true, method: "POST",
      body: { component: rest[0], version: rest[1] } });
  }
  throw new Error(SCRIPTABLE_USAGE);
}
