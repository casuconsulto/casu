import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.CASU_RAG_CONFIG = "/nonexistent/casu-rag-test-config.json";
import { collectMemoryUnits, scan, proposeFromScan, validateHypotheses,
  parseHypotheses, scanConfig, geminiScanLlm } from "../src/rag-scan.js";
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
      recommendation: "promote", claim: "uncertainty means discuss first",
      why_durable: "stated then corrected/extended across two days",
      unit_ids: ["claim-aaa", "claim-bbb"] },
    { proposed_id: "wiki:topic/rejected-thing", title: "rejected thing",
      corpus: "living-wiki", kind: "topic", recommendation: "promote",
      claim: "x", why_durable: "y", unit_ids: ["claim-ccc"] },
    { proposed_id: "wiki:topic/invented", title: "invented citation",
      corpus: "living-wiki", kind: "topic", recommendation: "promote",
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
    expect(out.hypotheses.map((h) => h.proposed_id)).toEqual([
      "wiki:method/discuss-before-building", "wiki:topic/rejected-thing"]);
    expect(out.dropped).toHaveLength(1);
    expect(out.dropped[0].reason).toContain("invented citation");
    expect(out.model).toBe("fake-scan-model");
    expect(out.prompt.version).toBe(1);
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
    expect(pack.counts).toEqual({ proposed: 1, "already-node": 0, excluded: 1 });
    const top = pack.candidates.find((c) => c.status === "proposed");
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
    expect(scanConfig({ model: "m1", provider: "p1" })).toEqual({ model: "m1", provider: "p1" });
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
    expect(pack.counts.proposed).toBe(1);
    // legacy heading propose still works (cron jobs depend on it)
    writeFileSync(join(memory, "2026-12-31.md"),
      "## brand new pattern\n\nsomething recurring.\n");
    writeFileSync(join(base, "MEMORY.md"), "# MEMORY.md\n");
    const legacy = propose({ ...opts, cadence: "daily", memoryDir: memory,
      memoryFile: join(base, "MEMORY.md"), now: "2026-12-31T12:00:00Z" });
    expect(legacy.candidates.map((c) => c.proposed_id))
      .toContain("wiki:topic/brand-new-pattern");
  });
});
