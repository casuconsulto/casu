import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.CASU_RAG_CONFIG = "/nonexistent/casu-rag-test-config.json";
import { collectMemoryUnits, scan, proposeFromScan, validateHypotheses,
  parseHypotheses, scanConfig, geminiScanLlm, mergeHypotheses,
  canonScore } from "../src/rag-scan.js";
import { ragCli, propose } from "../src/rag.js";

function fixture() {
  const base = mkdtempSync(join(tmpdir(), "casu-rag-scan-"));
  const memory = join(base, "memory");
  mkdirSync(memory, { recursive: true });
  writeFileSync(join(memory, "2026-12-29.md"), [
    "## Verified extraction — 06:12 UTC (run x)",
    "",
    "- [preference|high] oz prefers discussion before building when uncertain.",
    "  - claim: claim-aaa",
    "  - sources: message:m1",
    "- [event|high] a one-off event that should be filtered out by type.",
    "  - claim: claim-event",
    "- [fact|low] low salience fact, filtered by default.",
    "  - claim: claim-low",
    "",
  ].join("\n"));
  writeFileSync(join(memory, "2026-12-30.md"), [
    "## Verified extraction — 07:00 UTC (run y)",
    "",
    "- [correction|medium] discussion-first applies even while builds run.",
    "  - claim: claim-bbb",
    "  - quote: \"discuss first\"",
    "- [boundary|high] other people's business stays out of candidates.",
    "  - claim: claim-ccc",
    "",
  ].join("\n"));
  const opts = { memoryDir: memory, casuRoot: base,
    watermarkFile: join(base, "watermarks.json"),
    exclusions: [{ proposed_id: "wiki:topic/rejected-thing", by: "oz",
      date: "2026-12-29", reason: "already rejected" }],
    nodes: [
      { id: "wiki:method/discussion-first", title: "discussion first",
        summary: "discuss before building", aliases: [] },
      { id: "casu:kb/deploy", title: "deploy", summary: "driver routes", aliases: [] },
    ] };
  return { base, memory, opts };
}

const fakeLlm = (counter) => async (prompt) => {
  if (counter) { counter.calls++; counter.prompt = prompt; }
  return { model: "fake-scan-model", text: JSON.stringify({ hypotheses: [
    { proposed_id: "wiki:method/discuss-before-building", title: "discuss before building",
      corpus: "living-wiki", kind: "method", visibility: "private",
      recommendation: "promote",
      recommendation_reason: "recurrence across two days with a correction",
      relation: "new", update_target: null,
      claim: "uncertainty means discuss first",
      why_durable: "stated then corrected/extended across two days",
      unit_ids: ["claim-aaa", "claim-bbb"] },
    { proposed_id: "wiki:topic/rejected-thing", title: "rejected thing",
      corpus: "living-wiki", kind: "topic", recommendation: "defer",
      recommendation_reason: "single unit, thin",
      relation: "new", update_target: null,
      claim: "x", why_durable: "y", unit_ids: ["claim-ccc"] },
    { proposed_id: "wiki:topic/invented", title: "invented citation",
      corpus: "living-wiki", kind: "topic", recommendation: "defer",
      recommendation_reason: "single unit, thin",
      relation: "new", update_target: null,
      claim: "x", why_durable: "y", unit_ids: ["claim-does-not-exist"] },
  ] }) };
};

describe("casu rag scan/propose slice 1", () => {
  test("memory adapter: durable types + salience filter, claim ids, window", () => {
    const { opts } = fixture();
    const { units, sources } = collectMemoryUnits({ ...opts,
      since: "2026-12-29", until: "2026-12-30" });
    expect(sources).toEqual(["2026-12-29.md", "2026-12-30.md"]);
    expect(units.map((u) => u.id)).toEqual(["claim-aaa", "claim-bbb", "claim-ccc"]);
    expect(units[1].quote).toContain("discuss first");
    const oneDay = collectMemoryUnits({ ...opts, since: "2026-12-30", until: "2026-12-30" });
    expect(oneDay.units.map((u) => u.id)).toEqual(["claim-bbb", "claim-ccc"]);
  });

  test("dry-run sends nothing, no watermark, no artifact", async () => {
    const { base, opts } = fixture();
    const counter = { calls: 0 };
    const out = await scan("memory", { ...opts, dryRun: true, llm: fakeLlm(counter),
      since: "2026-12-29", until: "2026-12-30", out: join(base, "scan.json") });
    expect(out.dry_run).toBe(true);
    expect(out.sent).toBe(false);
    expect(out.unit_count).toBe(3);
    expect(out.token_estimate).toBeGreaterThan(0);
    expect(counter.calls).toBe(0);
    expect(existsSync(join(base, "scan.json"))).toBe(false);
    expect(existsSync(opts.watermarkFile)).toBe(false);
  });

  test("scan with fake llm: validator drops invented citation, artifact + watermark", async () => {
    const { base, opts } = fixture();
    const counter = { calls: 0, prompt: "" };
    const out = await scan("memory", { ...opts, llm: fakeLlm(counter),
      since: "2026-12-29", until: "2026-12-30", out: join(base, "scan.json") });
    expect(counter.calls).toBe(1);
    expect(counter.prompt).toContain("claim-aaa");
    expect(counter.prompt).toContain("wiki:topic/rejected-thing"); // exclusion ledger fed to scan
    expect(counter.prompt).toContain("wiki:method/discussion-first — discussion first"); // canon index fed to scan (v2)
    expect(out.hypotheses.map((h) => h.proposed_id)).toEqual([
      "wiki:method/discuss-before-building", "wiki:topic/rejected-thing"]);
    expect(out.dropped).toHaveLength(1);
    expect(out.dropped[0].reason).toContain("invented citation");
    expect(out.model).toBe("fake-scan-model");
    expect(out.prompt.version).toBe(2);
    expect(out.recommendation_counts).toEqual({ promote: 1, defer: 1, "oz-explicit": 0 });
    expect(out.corpora_written).toBe(false);
    const artifact = JSON.parse(readFileSync(join(base, "scan.json"), "utf8"));
    expect(artifact.units).toHaveLength(3);
    expect(JSON.parse(readFileSync(opts.watermarkFile, "utf8")).memory).toBe("2026-12-30");
  });

  test("propose --scan pack: dedupe, exclusion status, recurrence, nearest, md out", async () => {
    const { base, opts } = fixture();
    const scanned = await scan("memory", { ...opts, llm: fakeLlm(),
      since: "2026-12-29", until: "2026-12-30", out: join(base, "scan.json"),
      noWatermark: true });
    const pack = proposeFromScan(join(base, "scan.json"), opts);
    // discuss-before-building is a near-duplicate of canon
    // discussion-first: canon score flags likely-update, not new
    expect(pack.counts).toEqual({ new: 0, "likely-update": 1, "already-node": 0, excluded: 1 });
    const top = pack.candidates.find((c) => c.status === "likely-update");
    expect(top.canon_match.target).toBe("wiki:method/discussion-first");
    expect(top.canon_match.score).toBeGreaterThanOrEqual(pack.canon_threshold);
    expect(top.recurrence.units).toBe(2);
    expect(top.recurrence.dates).toEqual(["2026-12-29", "2026-12-30"]);
    expect(top.cited_units.map((u) => u.id)).toEqual(["claim-aaa", "claim-bbb"]);
    expect(top.nearest_existing.map((n) => n.id)).toContain("wiki:method/discussion-first");
    expect(pack.corpora_written).toBe(false);
    const md = readFileSync(pack.pack_file, "utf8");
    expect(md).toContain("evidence pack");
    expect(md).toContain("claim-aaa");
    expect(scanned.hypotheses).toHaveLength(2);
  });

  test("propose pack marks already-node and re-drops invented citations", () => {
    const { opts } = fixture();
    const pack = proposeFromScan({
      body: "memory", window: { since: "2026-12-29", until: "2026-12-30" },
      model: "fake", prompt: { version: 1, sha256: "x" },
      units: [{ id: "claim-aaa", date: "2026-12-29", type: "preference",
        salience: "high", text: "discussion first", source: "/x/2026-12-29.md" }],
      hypotheses: [
        { proposed_id: "wiki:method/discussion-first", title: "discussion first",
          corpus: "living-wiki", kind: "method", recommendation: "promote",
          claim: "discuss first", why_durable: "recurs", unit_ids: ["claim-aaa"] },
        { proposed_id: "wiki:topic/ghost", title: "ghost", corpus: "living-wiki",
          kind: "topic", recommendation: "promote", claim: "x",
          why_durable: "y", unit_ids: ["nope"] },
      ] }, { ...opts, write: false });
    expect(pack.counts["already-node"]).toBe(1);
    expect(pack.dropped_count).toBe(1);
  });

  test("unknown body/provider fail loud; parse + config precedence", async () => {
    const { opts } = fixture();
    expect((await scan("nope", opts)).error).toContain("unknown scan body");
    expect((await scan("memory", { ...opts, provider: "harness" })).error)
      .toContain("not built");
    expect(parseHypotheses("```json\n{\"hypotheses\":[]}\n```")).toEqual([]);
    expect(scanConfig({ model: "m1", provider: "p1" })).toEqual(
      { model: "m1", provider: "p1", promptVersion: 2, canonThreshold: 0.25 });
    expect(scanConfig({ promptVersion: 1 }).promptVersion).toBe(1);
    const { hypotheses, dropped } = validateHypotheses(
      [{ title: "t", unit_ids: [] }], []);
    expect(hypotheses).toHaveLength(0);
    expect(dropped[0].reason).toContain("missing");
  });

  test("gemini llm rotates keys on 404/503 and returns usage", async () => {
    const statuses = [404, 503, 200];
    let calls = 0;
    const fetchStub = async () => {
      const status = statuses[calls++];
      return { ok: status === 200, status,
        json: async () => ({ candidates: [{ content: { parts: [{ text: "{\"hypotheses\":[]}" }] } }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 3, totalTokenCount: 13 } }) };
    };
    const out = await geminiScanLlm("prompt", { keys: ["k1", "k2", "k3"],
      fetch: fetchStub, sleep: async () => {} });
    expect(calls).toBe(3);
    expect(out.usage.totalTokenCount).toBe(13);
  });

  test("cli: scan --dry-run and propose --scan route; old cadence propose intact", async () => {
    const { base, memory, opts } = fixture();
    const dry = await ragCli(["scan", "memory", "--dry-run",
      "--since", "2026-12-29", "--until", "2026-12-30"], opts);
    expect(dry.dry_run).toBe(true);
    expect(dry.unit_count).toBe(3);
    await scan("memory", { ...opts, llm: fakeLlm(), since: "2026-12-29",
      until: "2026-12-30", out: join(base, "scan.json"), noWatermark: true });
    const pack = await ragCli(["propose", "--scan", join(base, "scan.json")], opts);
    expect(pack.pack).toBe(true);
    expect(pack.counts["likely-update"]).toBe(1);
    const strict = await ragCli(["propose", "--scan", join(base, "scan.json"),
      "--canon-threshold", "0.99"], opts);
    expect(strict.counts.new).toBe(1); // threshold tunable via flag
    // legacy heading propose still works (cron jobs depend on it)
    writeFileSync(join(memory, "2026-12-31.md"),
      "## brand new pattern\n\nsomething recurring.\n");
    writeFileSync(join(base, "MEMORY.md"), "# MEMORY.md\n");
    const legacy = propose({ ...opts, cadence: "daily", memoryDir: memory,
      memoryFile: join(base, "MEMORY.md"), now: "2026-12-31T12:00:00Z" });
    expect(legacy.candidates.map((c) => c.proposed_id))
      .toContain("wiki:topic/brand-new-pattern");
  });

  test("calibration: v2 fields required; sensitive + single-unit guards", () => {
    const units = ["u1", "u2", "u3"].map((id) => ({ id }));
    const base = { corpus: "living-wiki", kind: "topic", relation: "new",
      update_target: null, why_durable: "y" };
    const { hypotheses, dropped } = validateHypotheses([
      // missing recommendation_reason/relation -> dropped under v2
      { ...base, proposed_id: "wiki:topic/no-calibration", title: "no calibration",
        recommendation: "promote", claim: "x", unit_ids: ["u1", "u2"],
        recommendation_reason: undefined, relation: undefined },
      // sensitive class: promote forced to oz-explicit
      { ...base, proposed_id: "wiki:topic/pentesting-direction",
        title: "pentesting north star", recommendation: "promote",
        recommendation_reason: "recurs", claim: "earn from pentesting",
        unit_ids: ["u1", "u2"] },
      // single-unit promote without justification -> defer
      { ...base, proposed_id: "wiki:topic/thin-single", title: "thin single",
        recommendation: "promote", recommendation_reason: "sounds durable",
        claim: "a thin claim", unit_ids: ["u3"] },
      // single-unit promote with exceptional justification stays
      { ...base, kind: "method", proposed_id: "wiki:method/stated-rule", title: "stated rule",
        recommendation: "promote", recommendation_reason: "explicit rule",
        exceptional_durability: "unit states it as a standing rule",
        claim: "always do the thing", unit_ids: ["u3"] },
    ], units, { requireCalibration: true });
    expect(dropped).toHaveLength(1);
    expect(dropped[0].reason).toContain("calibration");
    const byId = Object.fromEntries(hypotheses.map((h) => [h.proposed_id, h]));
    expect(byId["wiki:topic/pentesting-direction"].recommendation).toBe("oz-explicit");
    expect(byId["wiki:topic/thin-single"].recommendation).toBe("defer");
    expect(byId["wiki:method/stated-rule"].recommendation).toBe("promote");
    // without requireCalibration (v1 artifacts) fields are optional
    const v1 = validateHypotheses([{ title: "old shape", claim: "x",
      unit_ids: ["u1"] }], units);
    expect(v1.hypotheses).toHaveLength(1);
    expect(v1.hypotheses[0].relation).toBe("new");
  });

  test("cross-chunk merge collapses duplicate clusters, unions citations", () => {
    const mk = (id, title, claim, unit_ids, recommendation = "promote") =>
      ({ proposed_id: id, title, claim, unit_ids, recommendation,
        relation: "new", update_target: null });
    const { hypotheses, merges_collapsed } = mergeHypotheses([
      mk("wiki:position/dispatch-tables-over-switches", "dispatch tables over switches",
        "open sets route through dispatch tables, never hardcoded switches", ["u1", "u2"]),
      mk("wiki:position/dispatch-everywhere", "dispatch tables everywhere",
        "dispatch tables replace hardcoded switches for open sets", ["u2", "u3"], "defer"),
      mk("casu:kb/logging-infrastructure", "logging infrastructure first class",
        "logging is first-class infrastructure in every component", ["u4", "u5"]),
      mk("casu:kb/system-logging-architecture", "system logging architecture",
        "every component treats logging as first-class infrastructure", ["u5", "u6"]),
      mk("wiki:topic/unrelated-thing", "unrelated thing",
        "a wholly separate claim about gardening", ["u7", "u8"]),
    ]);
    expect(merges_collapsed).toBe(2);
    expect(hypotheses).toHaveLength(3);
    const dispatch = hypotheses.find((h) => h.title.includes("dispatch"));
    expect(dispatch.unit_ids.sort()).toEqual(["u1", "u2", "u3"]);
    expect(dispatch.recommendation).toBe("defer"); // most conservative wins
    expect(dispatch.merged_from).toHaveLength(1);
    const logging = hypotheses.find((h) => h.title.includes("logging"));
    expect(logging.unit_ids.sort()).toEqual(["u4", "u5", "u6"]);
  });

  test("likely-update via scan relation; canonScore separates canon from new", () => {
    const { opts } = fixture();
    const pack = proposeFromScan({
      body: "memory", window: { since: "2026-12-29", until: "2026-12-30" },
      model: "fake", prompt: { version: 2, sha256: "x" },
      units: [{ id: "claim-aaa", date: "2026-12-29", type: "preference",
        salience: "high", text: "discussion first", source: "/x/2026-12-29.md" },
        { id: "claim-bbb", date: "2026-12-30", type: "correction",
        salience: "medium", text: "still discuss", source: "/x/2026-12-30.md" }],
      hypotheses: [
        { proposed_id: "wiki:method/talk-it-through-first", title: "talk it through first",
          corpus: "living-wiki", kind: "method", recommendation: "promote",
          recommendation_reason: "recurs", relation: "update",
          update_target: "wiki:method/discussion-first",
          claim: "refine before building", why_durable: "recurs",
          unit_ids: ["claim-aaa", "claim-bbb"] },
        { proposed_id: "wiki:topic/brand-new-idea", title: "brand new idea",
          corpus: "living-wiki", kind: "topic", recommendation: "defer",
          recommendation_reason: "thin", relation: "new", update_target: null,
          claim: "gardening with glitch aesthetics", why_durable: "y",
          unit_ids: ["claim-aaa"] },
      ] }, { ...opts, write: false });
    const upd = pack.candidates.find((c) => c.proposed_id.endsWith("talk-it-through-first"));
    expect(upd.status).toBe("likely-update");
    expect(upd.canon_match).toMatchObject(
      { target: "wiki:method/discussion-first", via: "scan relation" });
    expect(pack.candidates.find((c) => c.proposed_id.endsWith("brand-new-idea")).status)
      .toBe("new");
    const near = canonScore(
      { title: "discuss before building", proposed_id: "wiki:method/discuss-before-building",
        claim: "uncertainty means discuss first" },
      opts.nodes[0]);
    expect(near.score).toBeGreaterThanOrEqual(0.25);
  });

  test("prompt v1 still selectable; no canon index, calibration optional", async () => {
    const { base, opts } = fixture();
    const counter = { calls: 0, prompt: "" };
    const v1Llm = async (prompt) => {
      counter.calls++; counter.prompt = prompt;
      return { model: "fake", text: JSON.stringify({ hypotheses: [
        { proposed_id: "wiki:method/discuss-before-building",
          title: "discuss before building", corpus: "living-wiki",
          kind: "method", recommendation: "promote",
          claim: "uncertainty means discuss first", why_durable: "recurs",
          unit_ids: ["claim-aaa", "claim-bbb"] }] }) };
    };
    const out = await scan("memory", { ...opts, llm: v1Llm, promptVersion: 1,
      since: "2026-12-29", until: "2026-12-30",
      out: join(base, "scan-v1.json"), noWatermark: true });
    expect(out.prompt.version).toBe(1);
    expect(out.hypotheses).toHaveLength(1);
    expect(counter.prompt).not.toContain("existing canon nodes");
    expect((await scan("memory", { ...opts, promptVersion: 99 })).error)
      .toContain("unknown");
  });
});
