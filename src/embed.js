/**
 * casu embed metadata gate (oz 2026-12-19 18:37 cst): og image /
 * embed information is part of deployment. public web surfaces
 * declare og/twitter/favicon/theme/manifest metadata and the
 * assets behind it; doctor flags missing/invalid, dev nags,
 * preview flags with deadline, prod blocks. non-web types are
 * exempt only explicitly or by type, never by silence where a
 * web surface exists.
 *
 * applicability:
 * - static, ssr-module, content: web by default.
 * - service, system, agent, delegate-backed, client/app:
 *   conditional — web only when declared (casu.json embed.web
 *   or package.json casu.embed.web), because an api/daemon/
 *   installed artifact is not an embed surface by itself.
 * - library/cli, corpus: exempt by type unless declared web.
 * - embed.exempt: "<reason>" in casu.json / package casu.embed
 *   is an explicit exemption for any type. archived tier exempt.
 * - shared source trees (one repo, several registry properties
 *   with different identities/exemptions — docs+wiki, blog web
 *   + blog api): embed.declarations is an array of declaration
 *   objects, each scoped by applies_to [property names]; the
 *   declaration naming the evaluated property wins, an unscoped
 *   declaration is the default for unnamed properties, and a
 *   property no declaration names falls back to type rules.
 *   a single declaration object keeps working unchanged.
 * - embed.identity declares title/description/canonical_url/
 *   image/image_alt/twitter_card/theme_color/favicon/manifest;
 *   template/scaffold generates rendered metadata from it and
 *   doctor/deploy validates rendered output against it.
 *   embed.rendered_entry, when present on disk, is validated
 *   instead of the source entry (rendered truth over template).
 *
 * required for applicable web: <title>, meta description,
 * canonical link, og:title/description/type/url/image +
 * og:image:alt/width/height, twitter:card/title/description/
 * image, favicon link, theme-color. manifest link required
 * when embed.pwa or type client/app declared web; when a
 * manifest link exists it is always validated. og image must
 * resolve to a declared local asset (embed.image_asset or a
 * path under the source tree) with real dimensions >=600x315;
 * an external url with no local asset is unverified, not proof.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, dirname, resolve, relative, sep } from "node:path";
import { homedir } from "node:os";

export const EMBED_WEB_TYPES = ["static", "ssr-module", "content"];
export const EMBED_CONDITIONAL_TYPES = ["service", "system", "agent", "delegate-backed", "client/app"];
export const EMBED_EXEMPT_TYPES = ["library/cli", "corpus"];
export const EMBED_FLAG_KINDS = ["embed-missing", "embed-invalid"];
const ENTRY_CANDIDATES = [
  "index.html", "public/index.html", "dist/index.html",
  "preview-dist/index.html", "templates/page.html",
  "templates/index.html", "src/render.js", "src/panel.js",
  "module.js",
];
const MAX_ENTRY_BYTES = 2 * 1024 * 1024; // panel snapshot entry ~800k (2026-12-22)

/** expand a leading ~/ in a path. */
function expandHome(p) { return p?.startsWith("~/") ? join(homedir(), p.slice(2)) : p; }

/** read json file, null on absence/parse failure. */
function readJson(path) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}

/** raw embed block from source: registry entry (fixtures),
 * then casu.json embed, then package.json casu.embed. */
function rawEmbedBlock(sourceDir, entry = {}) {
  if (entry?.embed && typeof entry.embed === "object") return entry.embed;
  const dir = expandHome(sourceDir || "");
  if (!dir || !existsSync(dir)) return null;
  const casuJson = readJson(join(dir, "casu.json"));
  if (casuJson?.embed && typeof casuJson.embed === "object") return casuJson.embed;
  const pkg = readJson(join(dir, "package.json"));
  if (pkg?.casu?.embed && typeof pkg.casu.embed === "object") return pkg.casu.embed;
  return null;
}

/**
 * select the declaration for one property from a raw embed
 * block. embed.declarations[] (shared source trees): first
 * declaration whose applies_to names the property wins, else
 * an unscoped declaration acts as default, else none applies
 * (scopedOut names every property the block does declare).
 * a single declaration object is returned as-is; its own
 * applies_to scoping is the caller's existing check.
 * returns {declaration, scopedOut}.
 */
export function selectEmbedDeclaration(raw, name) {
  if (!raw || typeof raw !== "object") return { declaration: null, scopedOut: null };
  if (!Array.isArray(raw.declarations)) return { declaration: raw, scopedOut: null };
  const decls = raw.declarations.filter((d) => d && typeof d === "object");
  const named = name && decls.find((d) =>
    Array.isArray(d.applies_to) && d.applies_to.includes(name));
  if (named) return { declaration: named, scopedOut: null };
  const fallback = decls.find((d) => !Array.isArray(d.applies_to));
  if (fallback) return { declaration: fallback, scopedOut: null };
  const scopedOut = [...new Set(decls.flatMap((d) =>
    Array.isArray(d.applies_to) ? d.applies_to : []))];
  return { declaration: null, scopedOut };
}

/**
 * embed declaration for one property from source: casu.json
 * embed wins, then package.json casu.embed; declarations[]
 * selects by property name. registry entry embed is accepted
 * for fixtures/future schema, never required.
 */
export function embedDeclaration(sourceDir, entry = {}, name = null) {
  return selectEmbedDeclaration(rawEmbedBlock(sourceDir, entry), name).declaration;
}

/**
 * applicability decision with reason. pure given type/tier/
 * declaration. returns {applicable, exempt, reason}.
 */
export function embedApplicability({ type, tier, declaration } = {}) {
  if (tier === "archived") return { applicable: false, exempt: true, reason: "archived tier" };
  if (declaration?.exempt) {
    return { applicable: false, exempt: true, reason: `declared exempt: ${declaration.exempt}` };
  }
  if (declaration?.web === true) {
    return { applicable: true, exempt: false, reason: "declared web surface (embed.web)" };
  }
  if (declaration?.web === false) {
    return { applicable: false, exempt: true, reason: "declared non-web (embed.web=false)" };
  }
  if (EMBED_WEB_TYPES.includes(type)) {
    return { applicable: true, exempt: false, reason: `${type} is a web type by default` };
  }
  if (EMBED_EXEMPT_TYPES.includes(type)) {
    return { applicable: false, exempt: true, reason: `${type} exempt by type unless declared web` };
  }
  if (EMBED_CONDITIONAL_TYPES.includes(type)) {
    return { applicable: false, exempt: true, reason: `${type} conditional: no embed.web declaration, not an embed surface by itself` };
  }
  return { applicable: false, exempt: true, reason: `unknown type ${type || "none"}: declare embed.web to gate` };
}

/** decode the small entity set metadata values actually carry,
 * including numeric references (python html.escape emits
 * &#x27; for apostrophes in rendered og values). */
function decodeEntities(s) {
  return String(s || "")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) =>
      String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&").trim();
}

/** parse attributes of one tag string into a lowercase map. */
function parseAttrs(tag) {
  const attrs = {};
  const re = /([a-zA-Z][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+))/g;
  let m;
  while ((m = re.exec(tag))) attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  return attrs;
}

/**
 * parse embed metadata out of html (or html-in-js template
 * source): title, meta name/property map, link rel map.
 * first occurrence wins, matching crawler behavior closely
 * enough for a gate.
 */
export function parseEmbedMetadata(html) {
  const text = String(html || "");
  const meta = {}, links = {};
  let m;
  const metaRe = /<meta\b[^>]*>/gi;
  while ((m = metaRe.exec(text))) {
    const a = parseAttrs(m[0]);
    const key = (a.property || a.name || "").toLowerCase();
    if (key && !(key in meta)) meta[key] = a.content ?? "";
  }
  const linkRe = /<link\b[^>]*>/gi;
  while ((m = linkRe.exec(text))) {
    const a = parseAttrs(m[0]);
    for (const rel of (a.rel || "").toLowerCase().split(/\s+/).filter(Boolean)) {
      if (!(rel in links)) links[rel] = a.href ?? "";
    }
  }
  const title = decodeEntities(/<title[^>]*>([^<]*)<\/title>/i.exec(text)?.[1] || "");
  return { title, meta, links };
}

/**
 * image dimensions from file bytes: png, jpeg, gif, webp
 * (vp8x/vp8l/vp8), svg width/height or viewBox. null when
 * unparseable — unparseable is invalid for the gate, not a pass.
 */
export function imageDimensions(path) {
  let buf;
  try { buf = readFileSync(path); } catch { return null; }
  if (buf.length >= 24 && buf.toString("ascii", 1, 4) === "PNG") {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), format: "png" };
  }
  if (buf.length >= 10 && buf.toString("ascii", 0, 3) === "GIF") {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8), format: "gif" };
  }
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) break;
      const marker = buf[i + 1], len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xc3) {
        return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5), format: "jpeg" };
      }
      i += 2 + len;
    }
    return null;
  }
  if (buf.length >= 30 && buf.toString("ascii", 0, 4) === "RIFF" &&
      buf.toString("ascii", 8, 12) === "WEBP") {
    const kind = buf.toString("ascii", 12, 16);
    if (kind === "VP8X") {
      return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3), format: "webp" };
    }
    if (kind === "VP8L") {
      const b = buf.readUInt32LE(21);
      return { width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff), format: "webp" };
    }
    if (kind === "VP8 ") {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff, format: "webp" };
    }
    return null;
  }
  const head = buf.subarray(0, 4096).toString("utf8");
  if (/<svg\b/i.test(head)) {
    const tag = /<svg\b[^>]*>/i.exec(head)?.[0] || "";
    const a = parseAttrs(tag);
    const w = parseFloat(a.width), h = parseFloat(a.height);
    if (w > 0 && h > 0) return { width: Math.round(w), height: Math.round(h), format: "svg" };
    const vb = /viewBox\s*=\s*"([\d.\s-]+)"/i.exec(tag)?.[1]?.trim().split(/\s+/).map(Number);
    if (vb?.length === 4 && vb[2] > 0 && vb[3] > 0) {
      return { width: Math.round(vb[2]), height: Math.round(vb[3]), format: "svg" };
    }
  }
  return null;
}

/** resolve a metadata asset reference to a source-tree path.
 * absolute https urls map by pathname under the source tree
 * (and common asset roots); root-relative and relative paths
 * resolve against source root / entry dir. declared local
 * asset (embed.image_asset) wins. null = no local proof. */
function resolveAsset(sourceDir, entryRel, ref, declaredAsset) {
  const dir = expandHome(sourceDir || "");
  const candidates = [];
  if (declaredAsset) candidates.push(join(dir, declaredAsset));
  if (ref) {
    let pathname = null;
    try { pathname = new URL(ref).pathname; } catch { /* relative */ }
    const rel = decodeURIComponent((pathname || ref).split(/[?#]/)[0]).replace(/^\/+/, "");
    if (rel && !rel.includes("..")) {
      candidates.push(join(dir, rel));
      candidates.push(join(dir, "public", rel));
      candidates.push(join(dir, "preview-dist", rel));
      candidates.push(join(dir, "dist", rel));
      if (entryRel) candidates.push(join(dir, dirname(entryRel), rel));
    }
  }
  for (const c of candidates) {
    const abs = resolve(c);
    if (!abs.startsWith(resolve(dir) + sep) && abs !== resolve(dir)) continue;
    if (existsSync(abs) && statSync(abs).isFile()) {
      return { path: abs, rel: relative(dir, abs) };
    }
  }
  return null;
}

/** find the html entry: declared embed.entry, else candidates. */
function findEntry(sourceDir, declaration) {
  const dir = expandHome(sourceDir || "");
  const rels = declaration?.rendered_entry &&
      existsSync(join(dir, declaration.rendered_entry))
    ? [declaration.rendered_entry]
    : declaration?.entry ? [declaration.entry] : ENTRY_CANDIDATES;
  for (const rel of rels) {
    const path = join(dir, rel);
    if (existsSync(path) && statSync(path).isFile() &&
        statSync(path).size <= MAX_ENTRY_BYTES) {
      return { rel, path, text: readFileSync(path, "utf8") };
    }
  }
  return null;
}

/**
 * evaluate embed metadata for one project. pure over the
 * source tree. returns applicability, entry, parsed metadata,
 * problems[] (missing/invalid facts), flags[] in doctor shape
 * (at most one embed-missing or embed-invalid per project).
 */
export function evaluateEmbed({ name, type, tier, sourceDir, entry = {}, canonicalHost } = {}) {
  const raw = rawEmbedBlock(sourceDir, entry);
  // shared source tree, several registry properties:
  // declarations[] selects the declaration naming this
  // property (unscoped = default); a single scoped
  // declaration (applies_to) gates only its named property.
  // properties no declaration names fall back to type rules.
  const selected = selectEmbedDeclaration(raw, name);
  const singleScopedOut = Array.isArray(selected.declaration?.applies_to) &&
    name && !selected.declaration.applies_to.includes(name);
  const declaration = singleScopedOut ? null : selected.declaration;
  const scopedNames = selected.scopedOut ||
    (singleScopedOut ? selected.declaration.applies_to : null);
  const applicability = embedApplicability({ type, tier, declaration });
  if (scopedNames?.length && !applicability.applicable) {
    applicability.reason += `; embed declaration scoped to ${scopedNames.join(",")}`;
  }
  const base = {
    project: name || null, type: type || null, tier: tier || null,
    declaration, ...applicability, entry: null, metadata: null,
    image: null, problems: [], flags: [],
  };
  if (!applicability.applicable) return base;
  const dir = expandHome(sourceDir || "");
  if (!dir || !existsSync(dir)) {
    base.problems.push("source dir missing; embed metadata unverifiable");
    base.flags.push({ kind: "embed-missing", detail: base.problems.join("; ") });
    return base;
  }
  const found = findEntry(dir, declaration);
  if (!found) {
    base.problems.push(`no html entry found (declare embed.entry; tried ${ENTRY_CANDIDATES.join(", ")})`);
    base.flags.push({ kind: "embed-missing", detail: base.problems.join("; ") });
    return base;
  }
  base.entry = found.rel;
  base.rendered = !!declaration?.rendered_entry &&
    found.rel === declaration.rendered_entry;
  const md = parseEmbedMetadata(found.text);
  base.metadata = md;
  const p = base.problems;
  const need = (value, label) => { if (!value) p.push(`missing ${label}`); return value; };
  need(md.title, "<title>");
  need(md.meta.description, "meta description");
  need(md.links.canonical, "link rel=canonical");
  for (const k of ["og:title", "og:description", "og:type", "og:url", "og:image",
                   "og:image:alt", "og:image:width", "og:image:height"]) {
    need(md.meta[k], k);
  }
  for (const k of ["twitter:card", "twitter:title", "twitter:description", "twitter:image"]) {
    need(md.meta[k], k);
  }
  need(md.links.icon, "link rel=icon (favicon)");
  need(md.meta["theme-color"], "meta theme-color");
  const identity = declaration?.identity;
  if (!identity || typeof identity !== "object") {
    p.push("missing embed.identity declaration (title/description/canonical_url/image/image_alt/twitter_card/theme_color/favicon/manifest)");
  } else {
    const pairs = [
      ["title", md.meta["og:title"]], ["description", md.meta["og:description"]],
      ["canonical_url", md.links.canonical], ["image", md.meta["og:image"]],
      ["image_alt", md.meta["og:image:alt"]],
      ["twitter_card", md.meta["twitter:card"]],
      ["theme_color", md.meta["theme-color"]],
      ["favicon", md.links.icon], ["manifest", md.links.manifest],
    ];
    for (const [field, rendered] of pairs) {
      if (!identity[field]) p.push(`missing embed.identity.${field}`);
      else if (rendered && identity[field] !== rendered) {
        p.push(`embed.identity.${field} != rendered ${field}: ${identity[field]} vs ${rendered}`);
      }
    }
  }
  const manifestRequired = declaration?.pwa === true || type === "client/app";
  if (manifestRequired) need(md.links.manifest, "link rel=manifest (pwa/client-app)");

  if (md.meta["theme-color"] && !/^#[0-9a-f]{3,8}$/i.test(md.meta["theme-color"])) {
    p.push(`theme-color not a hex color: ${md.meta["theme-color"]}`);
  }
  if (md.meta["twitter:card"] &&
      !["summary", "summary_large_image", "app", "player"].includes(md.meta["twitter:card"])) {
    p.push(`twitter:card invalid: ${md.meta["twitter:card"]}`);
  }
  for (const k of ["og:url", "og:image", "twitter:image"]) {
    const v = md.meta[k];
    if (v && !/^https:\/\//.test(v)) p.push(`${k} must be absolute https url: ${v}`);
  }
  if (md.links.canonical && !/^https:\/\//.test(md.links.canonical)) {
    p.push(`canonical must be absolute https url: ${md.links.canonical}`);
  }
  const host = canonicalHost || null; // caller passes prod env host (registry v2)
  if (host && md.meta["og:url"]) {
    try {
      if (new URL(md.meta["og:url"]).hostname !== host) {
        p.push(`og:url host ${new URL(md.meta["og:url"]).hostname} != canonical ${host}`);
      }
    } catch { /* https check already flagged */ }
  }

  // og image: local asset proof + real dimensions.
  if (md.meta["og:image"]) {
    const asset = resolveAsset(dir, found.rel, md.meta["og:image"], declaration?.image_asset);
    if (!asset) {
      p.push(`og:image has no declared local asset (declare embed.image_asset or ship the file in source): ${md.meta["og:image"]}`);
    } else {
      const dims = imageDimensions(asset.path);
      base.image = { asset: asset.rel, ...(dims || {}) };
      if (!dims) p.push(`og:image asset dimensions unparseable: ${asset.rel}`);
      else {
        if (dims.width < 600 || dims.height < 315) {
          p.push(`og:image too small ${dims.width}x${dims.height} (min 600x315, target 1200x630)`);
        }
        const dw = Number(md.meta["og:image:width"]), dh = Number(md.meta["og:image:height"]);
        if (dw && dw !== dims.width) p.push(`og:image:width ${dw} != actual ${dims.width}`);
        if (dh && dh !== dims.height) p.push(`og:image:height ${dh} != actual ${dims.height}`);
      }
    }
  }
  // favicon asset proof when local-looking.
  if (md.links.icon && !/^https?:\/\//.test(md.links.icon) &&
      !md.links.icon.startsWith("data:")) {
    if (!resolveAsset(dir, found.rel, md.links.icon, declaration?.favicon_asset)) {
      p.push(`favicon asset not in source: ${md.links.icon}`);
    }
  }
  // manifest validation whenever linked.
  if (md.links.manifest) {
    const asset = resolveAsset(dir, found.rel, md.links.manifest, declaration?.manifest_asset);
    if (!asset) p.push(`manifest asset not in source: ${md.links.manifest}`);
    else {
      const manifest = readJson(asset.path);
      if (!manifest) p.push(`manifest unparseable json: ${asset.rel}`);
      else {
        if (!manifest.name && !manifest.short_name) p.push("manifest missing name/short_name");
        if (!Array.isArray(manifest.icons) || !manifest.icons.length) {
          p.push("manifest missing icons[]");
        } else {
          for (const icon of manifest.icons) {
            if (icon?.src && !/^https?:\/\//.test(icon.src) &&
                !resolveAsset(dir, asset.rel, icon.src)) {
              p.push(`manifest icon not in source: ${icon.src}`);
            }
          }
        }
        if (manifest.theme_color && !/^#[0-9a-f]{3,8}$/i.test(manifest.theme_color)) {
          p.push(`manifest theme_color not hex: ${manifest.theme_color}`);
        }
      }
    }
  }
  if (p.length) {
    const anyMeta = md.title || md.meta["og:title"] || md.meta["og:image"];
    base.flags.push({
      kind: anyMeta ? "embed-invalid" : "embed-missing",
      detail: `${found.rel}: ${p.join("; ")} (casu explain embed)`,
    });
  }
  return base;
}
