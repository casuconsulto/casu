/**
 * component-service: registry as central service (oz ruling
 * 2027-01-01 20:29 cst; spec component-registry-generalization
 * "registry as central service"). consumers negotiate over
 * http instead of importing registry code. advertisement is
 * pulled from module declarations in src/components.js —
 * no hand-maintained index. hybrid wire (oz 2027-01-02):
 * json descriptors for data/faces, signed opaque capability
 * references for actions (json + signed ids: tacitus call
 * bound by mu, not an oz ruling).
 *
 * endpoints (under casu base):
 *   GET  /components/discover   advertisement, scope named
 *   POST /components/negotiate  {component, surface}
 *   POST /components/render     {component, facts, surface}
 *   POST /components/act        {capability, intent?}
 * auth: bearer CASU_COMPONENTS_TOKEN on every endpoint;
 * unconfigured fails closed 503, bad bearer 401. capability
 * refs hmac-signed with CASU_COMPONENTS_SIGNING_SECRET
 * (scope + expiry inside); forged/expired refused at act.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { COMPONENTS, FACTS_TYPES, RENDERINGS,
  negotiateComponent, renderComponentAs } from "./components.js";

const WIRE_RENDERINGS = ["widget", "ssr", "deck", "scriptable", "text"];
const b64url = (buf) => Buffer.from(buf).toString("base64url");
const safeEq = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

/** descriptor pulled from the module declaration itself. */
export function componentDescriptor(id) {
  const c = COMPONENTS[id];
  if (!c) return null;
  const d = {
    id,
    role: c.role,
    purpose: c.purpose,
    facts: { type: c.factsType || null,
      schema: c.factsType ? FACTS_TYPES[c.factsType] : null,
      data: c.data },
    renderings: Object.keys(c.renderings),
    wireRenderings: WIRE_RENDERINGS.filter((r) => c.renderings[r]),
    preference: [...c.preference],
    actions: (c.actions || []).map((a) => ({ ...a })),
    ...(c.kind ? { kind: c.kind } : {}),
    ...(c.composition ? { composition: c.composition } : {}),
  };
  d.version = "sha256:" + createHash("sha256")
    .update(JSON.stringify(d)).digest("hex").slice(0, 12);
  return d;
}

export function discoverComponents() {
  return Object.keys(COMPONENTS).map(componentDescriptor);
}

/** negotiation over the wire: client/enhance cannot cross
 * (live dom/functions), degradation named, never silent. */
export function negotiateWire(id, surface = {}) {
  const caps = (surface.capabilities || ["text"])
    .filter((c) => RENDERINGS.includes(c));
  const unknown = (surface.capabilities || [])
    .filter((c) => !RENDERINGS.includes(c));
  if (unknown.length)
    throw new Error(`unknown surface capability: ${unknown[0]} ` +
      `(renderings: ${RENDERINGS.join(", ")})`);
  const wireCaps = caps.filter((c) => WIRE_RENDERINGS.includes(c));
  const n = negotiateComponent(id,
    { capabilities: wireCaps.length ? wireCaps : ["text"],
      prefer: WIRE_RENDERINGS.includes(surface.prefer)
        ? surface.prefer : undefined });
  const degradation = [];
  for (const r of n.preference)
    if (!n.available.includes(r))
      degradation.push(`${r} unavailable on this surface`);
  for (const c of caps)
    if (!WIRE_RENDERINGS.includes(c))
      degradation.push(`${c} does not cross the wire (live dom/functions)`);
  if (surface.prefer && surface.prefer !== n.rendering)
    degradation.push(`surface preference ${surface.prefer} not honored: ${n.reason}`);
  return { ...n, degradation };
}

export function mintCapability(secret, claims, now = Date.now()) {
  const payload = b64url(JSON.stringify({ ...claims,
    iat: Math.floor(now / 1000),
    exp: Math.floor(now / 1000) + (claims.ttlSecs || 3600) }));
  const sig = b64url(createHmac("sha256", secret)
    .update(`cap1.${payload}`).digest());
  return `cap1.${payload}.${sig}`;
}

export function verifyCapability(secret, ref, now = Date.now()) {
  if (!secret || !ref) return { ok: false, error: "capability missing" };
  const parts = String(ref).split(".");
  if (parts.length !== 3 || parts[0] !== "cap1")
    return { ok: false, error: "capability malformed" };
  const sig = b64url(createHmac("sha256", secret)
    .update(`cap1.${parts[1]}`).digest());
  if (!safeEq(sig, parts[2]))
    return { ok: false, error: "capability signature invalid (forged or wrong secret)" };
  let claims;
  try { claims = JSON.parse(Buffer.from(parts[1], "base64url").toString()); }
  catch { return { ok: false, error: "capability payload unreadable" }; }
  if (!claims.component || !claims.action || !claims.scope)
    return { ok: false, error: "capability scope incomplete" };
  if (claims.exp <= Math.floor(now / 1000))
    return { ok: false, error: "capability expired", claims };
  return { ok: true, claims };
}

export function createComponentServiceHandler(vars = {}, opts = {}) {
  const now = opts.now || (() => Date.now());
  const json = (status, obj) => new Response(
    JSON.stringify(obj, null, 1) + "\n",
    { status, headers: { "content-type": "application/json",
      "cache-control": "no-store" } });
  const actStore = () => vars.CASU_COMPONENTS_ACT_STORE ||
    path.join(import.meta.dirname, "..", "component-actions.jsonl");

  return async function handleComponents(req, rel, url) {
    void url;
    const token = vars.CASU_COMPONENTS_TOKEN;
    const signing = vars.CASU_COMPONENTS_SIGNING_SECRET;
    if (!token || !signing) return json(503, { ok: false,
      error: "component service closed: CASU_COMPONENTS_TOKEN/" +
        "CASU_COMPONENTS_SIGNING_SECRET unconfigured" });
    const bearer = (req.headers.get("authorization") || "")
      .replace(/^Bearer /, "");
    if (!safeEq(bearer, token))
      return json(401, { ok: false, error: "unauthorized" });

    if (rel === "/components/discover" && req.method === "GET")
      return json(200, { ok: true,
        advertisementScope: "authenticated consumers only; " +
          "descriptors pulled from module declarations",
        components: discoverComponents(),
        generated_at: new Date(now()).toISOString() });

    if (req.method !== "POST")
      return json(404, { ok: false, error: `unknown component route ${rel}` });
    let body;
    try { body = await req.json(); }
    catch { return json(400, { ok: false, error: "json body required" }); }

    try {
      if (rel === "/components/negotiate") {
        if (!body.component) return json(400,
          { ok: false, error: "component required" });
        return json(200, { ok: true,
          descriptor: componentDescriptor(body.component),
          negotiation: negotiateWire(body.component, body.surface || {}) });
      }
      if (rel === "/components/render") {
        if (!body.component) return json(400,
          { ok: false, error: "component required" });
        const surface = body.surface || {};
        const negotiation = negotiateWire(body.component, surface);
        const rendered = renderComponentAs(body.component,
          body.facts || body.props || {},
          { capabilities: [negotiation.rendering],
            prefer: negotiation.rendering,
            permissions: surface.permissions || [] });
        const actions = rendered.actions.map((a) => ({ ...a,
          capability: mintCapability(signing, {
            component: body.component, action: a.id,
            scope: a.permission,
            subject: body.facts?.id || body.props?.id || null }) }));
        return json(200, { ok: true, component: body.component,
          version: componentDescriptor(body.component).version,
          negotiation, face: rendered.body,
          contentType: rendered.contentType,
          text: COMPONENTS[body.component]
            .text(body.facts || body.props || {}),
          actions, deniedActions: rendered.deniedActions });
      }
      if (rel === "/components/act") {
        const v = verifyCapability(signing, body.capability, now());
        if (!v.ok) return json(403, { ok: false, error: v.error });
        const record = { at: new Date(now()).toISOString(),
          component: v.claims.component, action: v.claims.action,
          scope: v.claims.scope, subject: v.claims.subject ?? null,
          intent: body.intent ?? null,
          executed: false,
          label: "intent recorded; no host execution backend yet " +
            "(broker stub, not fake-executed)" };
        try {
          fs.mkdirSync(path.dirname(actStore()), { recursive: true });
          fs.appendFileSync(actStore(), JSON.stringify(record) + "\n",
            { mode: 0o600 });
        } catch (e) {
          return json(500, { ok: false,
            error: `intent record failed: ${e.message}` });
        }
        return json(200, { ok: true, ...record });
      }
    } catch (e) {
      return json(400, { ok: false, error: e.message });
    }
    return json(404, { ok: false, error: `unknown component route ${rel}` });
  };
}
