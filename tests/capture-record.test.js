// capture-record acceptance (spec casu-progress spec 2).
// bypass warning presentation excluded/open — not tested here.
import { describe, test, expect, beforeAll } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, existsSync }
  from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const store = mkdtempSync(join(tmpdir(), "capture-record-"));
process.env.CASU_TX_STORE = store;
process.env.CASU_PROGRESS_STORE =
  mkdtempSync(join(tmpdir(), "capture-progress-"));

const cap = await import("../src/capture-record.js");
const txm = await import("../src/transactions.js");

const SECRET = "sk-live-1234567890abcdef1234567890abcdef";

describe("gloss taxonomy + enforcement", () => {
  test("tiers: casu/known/read/unknown, git add+commit not read", () => {
    expect(cap.classifyCommand(["casu", "tx", "status"]).tier)
      .toBe("casu");
    expect(cap.classifyCommand(["git", "add", "a.js"]).class)
      .toBe("git-write");
    expect(cap.classifyCommand(["git", "commit", "-m", "x"]).class)
      .toBe("git-write");
    expect(cap.classifyCommand(["git", "status"]).class)
      .toBe("git-read");
    expect(cap.classifyCommand(["ls", "-la"]).class).toBe("read");
    const unk = cap.classifyCommand(["frobnicate", "--all"]);
    expect(unk.tier).toBe("unknown");
    expect(unk.enforcement).not.toBe("free");
  });
  test("enforcement layered", () => {
    expect(cap.enforcementDecision({ argv: ["ls"], hasTx: false })
      .decision).toBe("allow");
    const w = cap.enforcementDecision(
      { argv: ["cp", "a", "b"], hasTx: false });
    expect(w.decision).toBe("allow"); expect(w.bypass).toBe(true);
    const d = cap.enforcementDecision(
      { argv: ["rm", "-rf", "x"], hasTx: false });
    expect(d.decision).toBe("refuse"); expect(d.remedy)
      .toContain("casu tx open");
    expect(cap.enforcementDecision(
      { argv: ["git", "push"], hasTx: false }).decision)
      .toBe("refuse");
    const o = cap.enforcementDecision({ argv: ["rm", "x"],
      hasTx: false, overrideReason: "cleanup approved" });
    expect(o.decision).toBe("allow-override");
    expect(o.overrideReason).toBe("cleanup approved");
  });
});

describe("scrubbing fail-closed", () => {
  test("typed placeholders, no fixture secret survives", () => {
    const cases = [
      ["curl", "--token", SECRET, "https://x.test/"],
      ["curl", `https://user:${SECRET}@x.test/?api_key=${SECRET}`],
      ["curl", "-H", `Authorization: Bearer ${SECRET}`],
      [`API_TOKEN=${SECRET}`, "deploy"],
      ["tool", `--password=${SECRET}`],
      ["tool", SECRET],
    ];
    for (const argv of cases) {
      const scrubbed = cap.scrubArgv(argv).join(" ");
      expect(scrubbed).not.toContain(SECRET);
      expect(scrubbed).toContain("<secret:len=");
    }
  });
});

describe("streaming output + retention", () => {
  test("yes-style unbounded stream stays bounded", () => {
    const c = new cap.OutputCapture({});
    const chunk = Buffer.from("yes\n".repeat(16384));
    for (let i = 0; i < 200; i++) c.write(chunk); // ~13mb
    expect(c.bytes).toBeGreaterThan(10 * 1024 * 1024);
    expect(c.blobBytes).toBeLessThanOrEqual(cap.RETENTION.failureBlobCap);
    expect(c.inline.length).toBeLessThanOrEqual(cap.RETENTION.inlineBytes);
    expect(c.tail.length).toBeLessThanOrEqual(cap.RETENTION.tailBytes);
    const f = c.finish({ exit: null, signal: "SIGKILL" });
    expect(f.signal).toBe("SIGKILL");
    expect(f.outputBytes).toBe(c.bytes);
    expect(f.outputTail.length).toBeLessThanOrEqual(2100);
    expect(f.blobTruncated).toBe(true);
  });
  test("short inline, large metadata+tail only", () => {
    const small = new cap.OutputCapture({});
    small.write("hello\n");
    expect(small.finish({ exit: 0 }).outputInline).toBe("hello\n");
    const big = new cap.OutputCapture({});
    big.write("x".repeat(100000));
    const f = big.finish({ exit: 0 });
    expect(f.outputInline).toBeUndefined();
    expect(f.tailExcerptOfBytes).toBe(100000);
  });
  test("blob caps/expiry/renew/prune", () => {
    const c = new cap.OutputCapture({ retain: true });
    c.write("evidence");
    const f = c.finish({ exit: 1 });
    const meta = cap.writeBlob(store,
      { blobBuffer: f.blobBuffer, outputHash: f.outputHash,
        outputBytes: f.outputBytes }, { trigger: "failure" });
    expect(meta.truncated).toBe(false);
    const ttl = Date.parse(meta.expiresAt) - Date.parse(meta.createdAt);
    expect(Math.round(ttl / 86400e3)).toBe(7);
    const renewed = cap.renewBlob(store, meta.hash);
    expect(Date.parse(renewed.expiresAt))
      .toBeGreaterThan(Date.parse(meta.expiresAt));
    const pruned = cap.pruneExpiredBlobs(store,
      { nowMs: Date.now() + 31 * 86400e3 });
    expect(pruned.pruned).toContain(meta.hash);
    expect(existsSync(join(store, "blobs", meta.hash))).toBe(false);
  });
});

describe("tx action capture", () => {
  let tx;
  beforeAll(() => {
    tx = txm.open({ kind: "task", title: "capture test",
      path: store, owner: { type: "delegate", id: "job-1" } });
  });
  test("scripted tiers land, actions nonzero, secrets absent", async () => {
    await txm.doActionAsync(tx.id,
      { command: "echo hello", provenance: "test", cwd: store });
    txm.recordCapturedAction(tx.id, cap.buildAction({
      argv: ["git", "add", "a.js"], cwd: store, exit: 0,
      source: "cash" }));
    txm.recordCapturedAction(tx.id, cap.buildAction({
      argv: ["frobnicate", "--token", SECRET], cwd: store,
      exit: 0, source: "delegate" }));
    const loaded = txm.load(tx.id);
    expect(loaded.actions.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(loaded)).not.toContain(SECRET);
    expect(loaded.actions.map((a) => a.class))
      .toContain("git-write");
    expect(loaded.actions.map((a) => a.class)).toContain("unknown");
  });
  test("read-only repeats collapse within 10m", () => {
    const before = txm.load(tx.id).actions.length;
    for (let i = 0; i < 3; i++)
      txm.recordCapturedAction(tx.id, cap.buildAction({
        argv: ["ls", "-la"], cwd: store, exit: 0 }));
    const loaded = txm.load(tx.id);
    expect(loaded.actions.length).toBe(before + 1);
    expect(loaded.actions.at(-1).count).toBe(3);
  });
  test("delegate bound lookup + bypass recording", () => {
    expect(txm.boundTx({ job: "job-1", env: {} })?.id).toBe(tx.id);
    const rec = txm.recordTxBypass({ command: `cp --token ${SECRET} a b`,
      class: "file-mutation", cwd: store, exit: 0 });
    expect(rec.command).not.toContain(SECRET);
    const listed = cap.listBypasses(store);
    expect(listed.count).toBeGreaterThanOrEqual(1);
    expect(readFileSync(join(store, "bypass.jsonl"), "utf8"))
      .not.toContain(SECRET);
  });
  test("auto status intent vs fact + conflict anomaly", () => {
    txm.progress(tx.id, { phase: "done", state: "done",
      note: "finished", next: "ship" });
    txm.recordCapturedAction(tx.id, cap.buildAction({
      argv: ["go", "test", "./..."], cwd: store, exit: 1 }));
    const st = txm.status(tx.id);
    expect(st.auto.intent.next).toBe("ship");
    expect(st.auto.fact.lastConcrete).toContain("go test");
    expect(st.auto.anomalies.map((a) => a.kind))
      .toContain("intent-fact-conflict");
  });
  test("failure blob written on failed do, no full output inline", async () => {
    const rec = await txm.doActionAsync(tx.id, {
      command: "yes | head -c 200000; exit 3",
      provenance: "test", cwd: store });
    expect(rec.exit).toBe(3);
    expect(rec.outputBytes).toBeGreaterThan(100000);
    expect(rec.outputInline).toBeUndefined();
    expect(rec.blob?.trigger).toBe("failure");
    expect(readdirSync(join(store, "blobs")).length)
      .toBeGreaterThan(0);
  });
});

describe("extract table + status answers + capture gap", () => {
  test("per-class extract fields", () => {
    expect(cap.extractGloss(["git", "commit", "-m", "x"],
      { outputText: "[main abc1234] x" }).commitHash).toBe("abc1234");
    const t = cap.extractGloss(["go", "test", "./..."],
      { outputText: "12 passed, 1 failed" });
    expect(t.passCount).toBe(12); expect(t.failCount).toBe(1);
    expect(cap.extractGloss(["curl", "-X", "POST",
      "https://api.example.test/x?token=zzz"]).host)
      .toBe("api.example.test");
    expect(cap.extractGloss(["cp", "a.txt", "b.txt"]).paths)
      .toEqual(["a.txt", "b.txt"]);
    const d = cap.extractGloss(["deploy", "casu", "preview"],
      { outputText: "live https://x.example.test/" });
    expect(d.channel).toBe("preview"); expect(d.url).toContain("https://");
  });
  test("status answers from captured actions alone", () => {
    const t2 = txm.open({ kind: "task", title: "status capture",
      path: store, owner: { type: "delegate", id: "job-2" } });
    txm.recordCapturedAction(t2.id, cap.buildAction({
      argv: ["cp", "a.txt", "b.txt"], cwd: store, exit: 0 }));
    const st = txm.status(t2.id);
    expect(st.lastConcrete).toContain("cp");
    expect(st.filesTouched).toContain("b.txt");
    expect(st.freshnessMs).not.toBeNull();
    expect(st.lastExit).toBe(0);
  });
  test("delegate progress with zero actions = capture-gap anomaly", () => {
    const t3 = txm.open({ kind: "task", title: "gap",
      path: store, owner: { type: "delegate", id: "job-3" } });
    txm.progress(t3.id, { phase: "working", state: "running" });
    const st = txm.status(t3.id);
    expect(st.auto.anomalies.map((a) => a.kind))
      .toContain("capture-gap");
  });
});
