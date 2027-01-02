// casu dialect verb: phoneme accent classifier (spec dialect-detector).
// imports the same classifier module the page ships — parity by construction.
// env: DIALECT_DIR (default ~/workspace/dialect-detector).
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = () => process.env.DIALECT_DIR || join(homedir(), "workspace/dialect-detector");

export async function dialectCli(args = []) {
  const cmd = args[0] || "phrases";
  let mod, profiles;
  try {
    mod = await import(pathToFileURL(join(dir(), "src/classifier.mjs")).href);
    profiles = JSON.parse(readFileSync(join(dir(), "data/profiles.json"), "utf8"));
  } catch (e) {
    return { cmd, ok: false, state: "unavailable",
      error: `dialect-detector not found at ${dir()}: ${e.message}` };
  }
  if (cmd === "phrases") return { cmd, ok: true, state: "ok", data: mod.PHRASES };
  if (cmd === "coverage") return { cmd, ok: true, state: "ok",
    data: { coverage: profiles.coverage, methodology: profiles.methodology } };
  if (cmd === "classify") {
    const ipa = args.slice(1).join(" ");
    if (!ipa) return { cmd, ok: false, state: "error",
      error: "usage: casu dialect classify <ipa...>" };
    const r = mod.classify(ipa, profiles);
    return { cmd, ok: !r.error, state: r.error ? "error" : "ok", data: r };
  }
  return { cmd, ok: false, state: "error",
    error: "usage: casu dialect classify <ipa...>|phrases|coverage" };
}
export function formatDialect(out) {
  if (!out.ok) return `dialect ${out.cmd}: ${out.state} — ${out.error}`;
  if (out.cmd === "phrases")
    return out.data.map(p => `${p.label}\n  ${p.text}\n  (${p.why})`).join("\n");
  if (out.cmd === "coverage")
    return out.data.coverage.map(c => `${c.region}\t${c.speakers}`).join("\n") +
      `\nheld-out accuracy ${out.data.methodology.heldOut.accuracy}`;
  const r = out.data;
  return [`verdict: ${r.verdict} (confidence ${r.confidence}, ${r.tokens} phonemes)`,
    "regions: " + r.regions.map(x => `${x.name}(${x.count})`).join(" "),
    "places: " + r.places.slice(0, 5).map(x => x.name).join("; "),
    ...r.evidence.map(e => "- " + e), r.note].join("\n");
}
