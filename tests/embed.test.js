import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  embedApplicability, embedDeclaration, evaluateEmbed, imageDimensions,
  parseEmbedMetadata, selectEmbedDeclaration,
} from "../src/embed.js";
import { gateEvaluation, verifyRenderedEmbed } from "../src/deploy.js";
import { ROOT, deadlineFor, explain, flagProject, workpath } from "../src/casu.js";
import { env, proj } from "./registry-fixture.js";

const ogPng = join(ROOT, "assets/og.png");
function fixture(html, declaration) {
  const dir = mkdtempSync(join(tmpdir(), "casu-embed-"));
  mkdirSync(join(dir, "assets"), { recursive: true });
  writeFileSync(join(dir, "index.html"), html);
  writeFileSync(join(dir, "index.md"), "x");
  copyFileSync(ogPng, join(dir, "assets/og.png"));
  copyFileSync(join(ROOT, "assets/favicon.svg"), join(dir, "assets/favicon.svg"));
  copyFileSync(join(ROOT, "assets/icon-192.png"), join(dir, "assets/icon-192.png"));
  copyFileSync(join(ROOT, "assets/icon-512.png"), join(dir, "assets/icon-512.png"));
  writeFileSync(join(dir, "assets/manifest.webmanifest"), JSON.stringify({
    name: "x", short_name: "x", theme_color: "#0d1014",
    icons: [{ src: "/assets/icon-192.png", sizes: "192x192", type: "image/png" }],
  }));
  const identity = { title: "x", description: "x site",
    canonical_url: "https://x.casuconsulto.click/",
    image: "https://x.casuconsulto.click/assets/og.png",
    image_alt: "x card", twitter_card: "summary_large_image",
    theme_color: "#0d1014", favicon: "/assets/favicon.svg",
    manifest: "/assets/manifest.webmanifest" };
  writeFileSync(join(dir, "casu.json"), JSON.stringify({
    embed: { web: true, identity, ...(declaration || {}) } }));
  return dir;
}
const goodHtml = `<!doctype html><html><head><title>x</title>
<meta name="description" content="x site">
<link rel="canonical" href="https://x.casuconsulto.click/">
<meta property="og:title" content="x">
<meta property="og:description" content="x site">
<meta property="og:type" content="website">
<meta property="og:url" content="https://x.casuconsulto.click/">
<meta property="og:image" content="https://x.casuconsulto.click/assets/og.png">
<meta property="og:image:alt" content="x card">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="x">
<meta name="twitter:description" content="x site">
<meta name="twitter:image" content="https://x.casuconsulto.click/assets/og.png">
<link rel="icon" href="/assets/favicon.svg">
<meta name="theme-color" content="#0d1014">
<link rel="manifest" href="/assets/manifest.webmanifest">
</head><body>x</body></html>`;

test("applicability by type/tier/declaration", () => {
  expect(embedApplicability({ type: "static" }).applicable).toBe(true);
  expect(embedApplicability({ type: "ssr-module" }).applicable).toBe(true);
  expect(embedApplicability({ type: "content" }).applicable).toBe(true);
  expect(embedApplicability({ type: "library/cli" }).exempt).toBe(true);
  expect(embedApplicability({ type: "corpus" }).exempt).toBe(true);
  expect(embedApplicability({ type: "service" }).exempt).toBe(true);
  expect(embedApplicability({ type: "service", declaration: { web: true } }).applicable).toBe(true);
  expect(embedApplicability({ type: "static", declaration: { exempt: "internal" } }).exempt).toBe(true);
  expect(embedApplicability({ type: "static", tier: "archived" }).exempt).toBe(true);
});

test("parse metadata + image dimensions", () => {
  const md = parseEmbedMetadata(goodHtml);
  expect(md.title).toBe("x");
  expect(md.meta["og:image"]).toContain("/assets/og.png");
  expect(md.links.manifest).toContain("manifest");
  expect(imageDimensions(ogPng)).toEqual({ width: 1200, height: 630, format: "png" });
  expect(imageDimensions(join(ROOT, "assets/favicon.svg")).format).toBe("svg");
});

test("complete web fixture passes, missing/invalid flag", () => {
  const good = evaluateEmbed({ name: "x", type: "static", tier: "personal-canonical",
    sourceDir: fixture(goodHtml), canonicalHost: "x.casuconsulto.click" });
  expect(good.problems).toEqual([]);
  expect(good.flags).toEqual([]);
  expect(good.image.width).toBe(1200);

  const missing = evaluateEmbed({ name: "x", type: "static",
    sourceDir: fixture("<html><head><title>x</title></head></html>") });
  expect(missing.flags[0].kind).toBe("embed-invalid");
  expect(missing.problems.join(" ")).toContain("og:image");

  const noEntry = evaluateEmbed({ name: "x", type: "content",
    sourceDir: mkdtempSync(join(tmpdir(), "casu-embed-none-")) });
  expect(noEntry.flags[0].kind).toBe("embed-missing");

  const wrongDims = evaluateEmbed({ name: "x", type: "static",
    sourceDir: fixture(goodHtml.replace('content="1200"', 'content="800"')) });
  expect(wrongDims.problems.join(" ")).toContain("og:image:width 800 != actual 1200");

  const external = evaluateEmbed({ name: "x", type: "static",
    sourceDir: fixture(goodHtml.replaceAll(
      "https://x.casuconsulto.click/assets/og.png", "https://cdn.example/og.png")) });
  expect(external.problems.join(" ")).toContain("no declared local asset");
});

test("declarations[] selects per-property identity/exemption", () => {
  // shared source tree: two web faces with different
  // identities + one api exemption (docs/wiki, blog shape).
  const dir = fixture(goodHtml);
  const identity = JSON.parse(
    readFileSync(join(dir, "casu.json"), "utf8")).embed.identity;
  writeFileSync(join(dir, "wiki.html"),
    goodHtml.replaceAll("x.casuconsulto.click", "wiki.casuconsulto.click")
      .replaceAll('content="x"', 'content="wiki"')
      .replace("<title>x</title>", "<title>wiki</title>"));
  writeFileSync(join(dir, "casu.json"), JSON.stringify({ embed: {
    declarations: [
      { applies_to: ["x"], web: true, entry: "index.html", identity },
      { applies_to: ["wiki"], web: true, entry: "wiki.html",
        identity: { ...identity, title: "wiki",
          canonical_url: "https://wiki.casuconsulto.click/",
          image: "https://wiki.casuconsulto.click/assets/og.png" } },
      { applies_to: ["x-api"], exempt: "api surface only" },
    ] } }));
  const x = evaluateEmbed({ name: "x", type: "content", sourceDir: dir,
    canonicalHost: "x.casuconsulto.click" });
  expect(x.problems).toEqual([]);
  expect(x.entry).toBe("index.html");
  const wiki = evaluateEmbed({ name: "wiki", type: "content",
    sourceDir: dir, canonicalHost: "wiki.casuconsulto.click" });
  expect(wiki.problems).toEqual([]);
  expect(wiki.entry).toBe("wiki.html");
  expect(wiki.metadata.title).toBe("wiki");
  const api = evaluateEmbed({ name: "x-api", type: "content",
    sourceDir: dir });
  expect(api.applicable).toBe(false);
  expect(api.reason).toContain("api surface only");
  expect(api.flags).toEqual([]);
  // unnamed property: no declaration names it, type rules
  // apply and the reason names the scoped declarations.
  const other = evaluateEmbed({ name: "other", type: "service",
    sourceDir: dir });
  expect(other.applicable).toBe(false);
  expect(other.reason).toContain("scoped to x,wiki,x-api");
  expect(embedDeclaration(dir, {}, "wiki").identity.title).toBe("wiki");
  // unscoped declaration is the default for unnamed properties;
  // a named declaration still beats it.
  const sel = selectEmbedDeclaration({ declarations: [
    { exempt: "default" },
    { applies_to: ["a"], web: true },
  ] }, "b");
  expect(sel.declaration.exempt).toBe("default");
  expect(selectEmbedDeclaration({ declarations: [
    { exempt: "default" }, { applies_to: ["a"], web: true },
  ] }, "a").declaration.web).toBe(true);
});

test("numeric entities in rendered metadata decode", () => {
  const md = parseEmbedMetadata(
    `<meta property="og:description" content="oz&#x27;s blog &#8212; tacitus&#39;s corner">`);
  expect(md.meta["og:description"]).toBe("oz's blog — tacitus's corner");
});

test("infra panel itself passes declared-web gate", () => {
  const r = evaluateEmbed({ name: "infra", type: "service",
    tier: "personal-canonical", sourceDir: ROOT,
    canonicalHost: "infra.casuconsulto.click" });
  expect(r.applicable).toBe(true);
  expect(r.problems).toEqual([]);
});

test("doctor flag + deploy gates dev nag preview flag prod block", () => {
  const dir = fixture("<html><head><title>x</title></head></html>");
  const flags = flagProject("x", proj("x",
    { prod: env("x.casuconsulto.click") }, { source_dir: dir }),
    { git: false, slug: "ozmos343/casu",
      discordFeeds: { registry: new Set(), misc: new Set(["ozmos343/casu"]) } });
  expect(flags.map((f) => f.kind)).toContain("embed-invalid");
  const embed = evaluateEmbed({ name: "x", type: "static", sourceDir: dir });
  const green = { ran: true, pass: 1, fail: 0 };
  const docs = { index: true, readme: true, docs: true, stale: false };
  const dev = gateEvaluation({ env: "dev", entry: proj("x", { dev: env("x.dev.example", { tenancy: "on-demand" }) }),
    flags: [], tests: green, docs, embed });
  expect(dev.blockers).toEqual([]);
  expect(dev.nags.map((n) => n.kind)).toContain("embed-invalid");
  const preview = gateEvaluation({ env: "preview", entry: {}, flags: [],
    tests: green, docs, embed, approved: "oz" });
  expect(preview.blockers).toEqual([]);
  expect(preview.flags[0].deadline).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  const prod = gateEvaluation({ env: "prod", entry: {}, flags: [],
    tests: green, docs, embed });
  expect(prod.blockers.map((b) => b.kind)).toContain("embed-invalid");
  expect(deadlineFor("embed-invalid")).toContain("prod: immediate block");
});

test("rendered embed verification fetches home + assets", async () => {
  const fetchImpl = async (url) => ({ status: 200,
    text: async () => url.endsWith("/") ? goodHtml : "asset" });
  const r = await verifyRenderedEmbed("https://x.preview.casuconsulto.click/", fetchImpl);
  expect(r.ok).toBe(true);
  expect(r.assets["og:image"].url).toContain("x.preview.casuconsulto.click/assets/og.png");
  const bad = await verifyRenderedEmbed("https://x.preview.casuconsulto.click/",
    async () => ({ status: 404, text: async () => "no" }));
  expect(bad.ok).toBe(false);
});

test("kb/workpath embed pointers", () => {
  expect(explain("process").text).toContain("already/partial/missing/conflict");
  expect(explain("embed").text).toContain("og:image");
  expect(workpath("embed-metadata").steps.join(" ")).toContain("casu explain embed");
});
