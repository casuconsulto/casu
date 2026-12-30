import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  fetchDebt, fetchCli, formatFetch, probeFetchInstance,
} from "../src/fetch.js";
import {
  FETCH_EXTENSION, cliUsageFor, fetchOperations, generateManifest,
  mcpTools, mergeExtensions, operationByCli, parseCliParams,
  validateExtension, validateOperationParams,
} from "../src/fetch-operations.js";
import {
  delegateList, formatDelegateList, parseTailnetStatus,
} from "../src/delegate-list.js";

/** casu fetch: registry debt + trigger surface over the service
 * api + tri-surface operations declaration. all network faked. */
const ENTRY = { label: "delegate-fetch",
  lazy: { mode: "always-on", reason: "reachable for delegated jobs" } };
const reg = (entry) => ({ projects: entry ? { "delegate-fetch": entry } : {} });

const CAPS = { service: "delegate-fetch", version: "0.1.0",
  protocol_version: 1, instance: "vm",
  kinds: [{ kind: "youtube-transcript", version: "1", available: true },
    { kind: "article-text", version: "1", available: true },
    { kind: "media", version: "1", available: true }],
  capabilities: [{ name: "fetch", version: "0.1.0",
    attributes: { kinds: ["youtube-transcript"], instance: "vm" } }],
  peers: ["flyusa-32", "cloud"],
  breakers: [{ instance: "vm", source: "youtube.com",
    state: "healthy", streak: 0, pause_until: null }] };

const jsonRes = (data, status = 200, headers = {}) => new Response(
  JSON.stringify(data), { status,
    headers: { "content-type": "application/json", ...headers } });

describe("casu fetch registry debt", () => {
  test("unregistered named", () => {
    const d = fetchDebt(reg(null));
    expect(d.flags.map((f) => f.kind))
      .toEqual(["delegate-fetch-unregistered"]);
  });
  test("registered, no instances: debt names the owed installs", () => {
    const d = fetchDebt(reg(ENTRY));
    expect(d.flags.map((f) => f.kind))
      .toEqual(["delegate-fetch-no-instances"]);
    expect(d.flags[0].detail).toContain("flyusa-32");
  });
  test("always-on without reason flagged", () => {
    const d = fetchDebt(reg({ label: "delegate-fetch",
      lazy: { mode: "always-on" }, instances: ["vm"] }));
    expect(d.flags.map((f) => f.kind))
      .toEqual(["delegate-fetch-lazy-unjustified"]);
  });
  test("instances installed clears debt, object form normalized", () => {
    expect(fetchDebt(reg({ ...ENTRY, instances: ["vm"] })).flags).toEqual([]);
    const d = fetchDebt(reg({ ...ENTRY,
      instances: [{ name: "vm", url: "http://127.0.0.1:47835" }] }));
    expect(d.flags).toEqual([]);
    expect(d.instances).toEqual([{ name: "vm", url: "http://127.0.0.1:47835" }]);
  });
  test("cli list|doctor, unknown/incomplete verbs refuse with usage", async () => {
    const unreachable = async () => { throw new Error("connect refused"); };
    const list = await fetchCli(["list"],
      { registry: reg(ENTRY), fetchImpl: unreachable });
    expect(list.registered).toBe(true);
    expect(list.kinds).toContain("youtube-transcript");
    expect(list.live.reachable).toBe(false); // named, not hidden
    const doc = await fetchCli(["doctor"], { registry: reg(ENTRY) });
    expect(doc.ok).toBe(false);
    expect(formatFetch(doc)).toContain("delegate-fetch-no-instances");
    const bad = await fetchCli(["submit"], { registry: reg(ENTRY) });
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain("casu fetch");
    const unknown = await fetchCli(["frobnicate"], { registry: reg(ENTRY) });
    expect(unknown.ok).toBe(false);
    expect(unknown.error).toContain("casu fetch submit");
  });
});

describe("fetch operations declaration (tri-surface)", () => {
  test("declares submit/status/result/list/doctor/delegate-list once", () => {
    expect(fetchOperations().map((o) => o.name)).toEqual([
      "fetch.submit", "fetch.status", "fetch.result",
      "fetch.list", "fetch.doctor", "delegate.list"]);
    expect(validateExtension(FETCH_EXTENSION)).toEqual([]);
  });
  test("usage generated from declaration", () => {
    expect(cliUsageFor(operationByCli(["fetch", "submit"])))
      .toBe("casu fetch submit <kind> <url> [--format <format>] [--lang <lang>] [--wait] [--instance <instance>]");
    expect(cliUsageFor(operationByCli(["delegate", "list"])))
      .toBe("casu delegate list [--no-probe] [--timeout-ms <timeout_ms>]");
  });
  test("mcp tools generated, x-cli stripped", () => {
    const tools = mcpTools();
    expect(tools.map((t) => t.name)).toEqual([
      "fetch_submit", "fetch_status", "fetch_result",
      "fetch_list", "fetch_doctor", "delegate_list"]);
    const submit = tools[0];
    expect(submit.inputSchema.required).toEqual(["kind", "url"]);
    expect(submit.inputSchema.properties.kind.enum)
      .toContain("youtube-transcript");
    expect(JSON.stringify(tools)).not.toContain("x-cli");
  });
  test("committed manifest equals generated manifest", () => {
    const committed = JSON.parse(readFileSync(
      join(import.meta.dirname, "..", "manifests", "fetch-operations.json"),
      "utf8"));
    expect(committed).toEqual(generateManifest());
  });
  test("vendored extension merge: new service in, duplicates fail loud", () => {
    const ext = { service: "paste", declaration_version: 1, operations: [{
      name: "paste.create", description: "create a paste",
      cli: { verb: ["paste", "create"] }, api: null,
      surfaces: ["cli", "mcp"],
      input_schema: { type: "object", properties: {}, required: [] },
      result_schema: { type: "object", properties: {} } }] };
    expect(mergeExtensions([FETCH_EXTENSION, ext]).map((o) => o.name))
      .toContain("paste.create");
    expect(() => mergeExtensions([FETCH_EXTENSION, FETCH_EXTENSION]))
      .toThrow("duplicate operation declaration: fetch.submit");
    expect(validateExtension({ service: "x" }).length).toBeGreaterThan(0);
  });
  test("param validation binds: enum, required, unknown", () => {
    const op = operationByCli(["fetch", "submit"]);
    expect(validateOperationParams(op,
      { kind: "youtube-transcript", url: "https://youtu.be/x" })).toEqual([]);
    expect(validateOperationParams(op, { kind: "arbitrary-url" })
      .join(" ")).toContain("must be one of");
    expect(validateOperationParams(op, {}).join(" "))
      .toContain("kind required");
    const { params, errors } = parseCliParams(op,
      ["media", "https://example.com/v", "--format", "audio", "--wait"]);
    expect(errors).toEqual([]);
    expect(params).toMatchObject(
      { kind: "media", format: "audio", wait: true });
    expect(parseCliParams(op, ["media", "u", "--bogus"]).errors.join(" "))
      .toContain("unknown flag");
  });
});

describe("casu fetch trigger surface (fake service)", () => {
  const artifact = Buffer.from("# transcript\nhello\n");
  const sha = createHash("sha256").update(artifact).digest("hex");
  const doneView = { job_id: "fetch_abc", kind: "youtube-transcript",
    status: "done", attempts: 0, fetched_by: "vm", visited: ["vm"],
    origin: "oz", error: null, failure_class: null,
    result: { artifacts: [{ name: "transcript-x.md",
      bytes: artifact.length, sha256: sha, content_type: "text/markdown" }],
      metadata: { video_id: "x" }, fetched_by: "vm" } };

  test("submit posts origin oz, returns job id", async () => {
    const seen = [];
    const fetchImpl = async (url, init) => {
      seen.push([url, init]);
      return jsonRes({ ...doneView, status: "queued", result: null }, 202);
    };
    const out = await fetchCli(
      ["submit", "youtube-transcript", "https://youtu.be/x"],
      { registry: reg(ENTRY), fetchImpl });
    expect(out.ok).toBe(true);
    expect(out.job_id).toBe("fetch_abc");
    expect(seen[0][0]).toBe("http://127.0.0.1:47835/jobs");
    expect(JSON.parse(seen[0][1].body)).toEqual({
      kind: "youtube-transcript",
      payload: { url: "https://youtu.be/x" }, origin: "oz" });
  });

  test("submit --wait subscribes sse to terminal, stops before eof", async () => {
    const sse = new ReadableStream({ start(controller) {
      const enc = new TextEncoder();
      controller.enqueue(enc.encode(
        `data: ${JSON.stringify({ ...doneView, status: "running" })}\n\n`));
      controller.enqueue(enc.encode(`: heartbeat\n\n`));
      controller.enqueue(enc.encode(`data: ${JSON.stringify(doneView)}\n\n`));
      // stream deliberately never closes: terminal status ends wait
    } });
    const fetchImpl = async (url) => url.endsWith("/events")
      ? new Response(sse, { headers: { "content-type": "text/event-stream" } })
      : jsonRes({ ...doneView, status: "queued", result: null }, 202);
    const out = await fetchCli(
      ["submit", "youtube-transcript", "https://youtu.be/x", "--wait"],
      { registry: reg(ENTRY), fetchImpl });
    expect(out.ok).toBe(true);
    expect(out.status).toBe("done");
    expect(out.waited).toBe(true);
    expect(formatFetch(out)).toContain("fetched_by=vm");
  });

  test("status reads job view; failed job is ok=false with reason", async () => {
    const fetchImpl = async () => jsonRes({ ...doneView, status: "failed",
      result: null, error: "no captions", failure_class: "permanent" });
    const out = await fetchCli(["status", "fetch_abc"],
      { registry: reg(ENTRY), fetchImpl });
    expect(out.ok).toBe(false);
    expect(formatFetch(out)).toContain("permanent: no captions");
  });

  test("result streams, verifies sha256, writes --out, acks removal", async () => {
    const acks = [];
    const fetchImpl = async (url, init) => url.endsWith("/ack")
      ? (acks.push(JSON.parse(init.body)), jsonRes({ removed: true }))
      : url.includes("/artifacts/")
        ? new Response(artifact, { headers: { "x-artifact-sha256": sha } })
        : jsonRes(doneView);
    const out = await fetchCli(
      ["result", "fetch_abc", "--out", "sub/transcript.md"],
      { registry: reg(ENTRY), fetchImpl, outDir: "/tmp/casu-fetch-test" });
    expect(out.ok).toBe(true);
    expect(out.verified).toBe(true);
    expect(out.acked).toBe(true);
    expect(out.sha256).toBe(sha);
    expect(out.path).toBe("/tmp/casu-fetch-test/sub/transcript.md");
    expect(readFileSync(out.path).equals(artifact)).toBe(true);
    expect(acks).toEqual([{ sha256: sha, bytes: artifact.length }]);
    expect(formatFetch(out)).toContain("verified=true");
  });

  test("result stream resumes from offset after connection dies", async () => {
    const ranges = [];
    let calls = 0;
    const fetchImpl = async (url, init) => {
      if (url.endsWith("/ack")) return jsonRes({ removed: true });
      if (!url.includes("/artifacts/")) return jsonRes(doneView);
      calls++;
      ranges.push(init.headers?.range || null);
      if (calls === 1) {
        let sent = false;
        return new Response(new ReadableStream({ pull(c) {
          if (!sent) { sent = true; c.enqueue(artifact.subarray(0, 5)); }
          else c.error(new Error("connection reset"));
        } }), { headers: { "x-artifact-sha256": sha } });
      }
      return new Response(artifact.subarray(5), { status: 206,
        headers: { "x-artifact-sha256": sha } });
    };
    const out = await fetchCli(["result", "fetch_abc"],
      { registry: reg(ENTRY), fetchImpl, outDir: "/tmp/casu-fetch-test" });
    expect(out.ok).toBe(true);
    expect(ranges).toEqual([null, "bytes=5-"]);
    expect(readFileSync(out.path).equals(artifact)).toBe(true);
  });

  test("result sha mismatch deletes local file, never acks", async () => {
    let acks = 0;
    const fetchImpl = async (url) => url.endsWith("/ack")
      ? (acks++, jsonRes({ removed: true }))
      : url.includes("/artifacts/")
        ? new Response(Buffer.from("tampered--pad-pad!!"))
        : jsonRes(doneView);
    const out = await fetchCli(["result", "fetch_abc"],
      { registry: reg(ENTRY), fetchImpl, outDir: "/tmp/casu-fetch-test" });
    expect(out.ok).toBe(false);
    expect(out.verified).toBe(false);
    expect(out.error).toContain("sha256 mismatch");
    expect(acks).toBe(0);
    expect(existsSync("/tmp/casu-fetch-test/transcript-x.md")).toBe(false);
  });

  test("result of unfinished job named, unreachable instance named", async () => {
    const fetchImpl = async () => jsonRes(
      { ...doneView, status: "running", result: null });
    const out = await fetchCli(["result", "fetch_abc"],
      { registry: reg(ENTRY), fetchImpl });
    expect(out.ok).toBe(false);
    expect(out.error).toContain("running");
    const down = await fetchCli(["status", "fetch_abc"],
      { registry: reg(ENTRY),
        fetchImpl: async () => { throw new Error("connect refused"); } });
    expect(down.ok).toBe(false);
    expect(down.error).toContain("unreachable");
  });

  test("probe names unreachable instead of throwing", async () => {
    const p = await probeFetchInstance("cloud", "http://100.67.106.48:47835",
      { fetchImpl: async () => { throw new Error("timeout"); } });
    expect(p.reachable).toBe(false);
    expect(p.error).toContain("unreachable");
    const ok = await probeFetchInstance("vm", "http://127.0.0.1:47835",
      { fetchImpl: async () => jsonRes(CAPS) });
    expect(ok.reachable).toBe(true);
    expect(ok.version).toBe("0.1.0");
    expect(ok.kinds).toContain("media");
    expect(ok.breakers[0].state).toBe("healthy");
  });
});

describe("casu delegate list", () => {
  test("enumerates planned + probed + host-report, unreachable named", async () => {
    const fetchImpl = async (url) => {
      if (url.startsWith("http://127.0.0.1:47835"))
        return jsonRes(CAPS);
      throw new Error("connect timeout");
    };
    const out = await delegateList({
      registry: reg({ ...ENTRY,
        instances: [{ name: "vm", url: "http://127.0.0.1:47835" }] }),
      fetchImpl,
      tailnet: { readable: false, peers: [], detail: "no peer table" },
      reportFor: (host) => host === "cloudzy"
        ? { version: 1, generated_at: "2026-12-28T22:00:00Z",
            sections: [{ type: "disk.v1" }] } : null,
      now: new Date("2026-12-28T22:10:00Z"),
    });
    const byName = Object.fromEntries(out.delegates
      .filter((d) => d.kind === "fetch-instance").map((d) => [d.name, d]));
    expect(byName.vm.presence).toBe("reachable");
    expect(byName.vm.version).toBe("0.1.0");
    expect(byName.vm.kinds).toContain("youtube-transcript");
    expect(byName.vm.breakers[0].source).toBe("youtube.com");
    expect(byName["flyusa-32"].presence).toBe("unreachable");
    expect(byName.cloud.presence).toBe("unreachable");
    expect(byName.ec2.presence).toBe("planned");
    expect(out.reachable_count).toBe(1);
    const reports = out.delegates.filter((d) => d.kind === "host-report");
    expect(reports.map((d) => [d.name, d.presence])).toEqual(
      [["cloudzy", "reporting"], ["ec2", "no-report"]]);
    expect(reports[0].report_age_seconds).toBe(600);
    const text = formatDelegateList(out);
    expect(text).toContain("vm [fetch] presence=reachable v0.1.0");
    expect(text).toContain("flyusa-32 [fetch] presence=unreachable");
    expect(text).toContain("breaker youtube.com: state=healthy");
  });

  test("tailnet status parse: peer table or nothing", () => {
    expect(parseTailnetStatus(
      "100.83.193.83  flyusa-32  oz@  windows  active; relay \"ord\"\n"
      + "100.67.106.48  cloud  oz@  linux  idle\n"))
      .toEqual([
        { ip: "100.83.193.83", name: "flyusa-32", state: 'active; relay "ord"' },
        { ip: "100.67.106.48", name: "cloud", state: "idle" }]);
    expect(parseTailnetStatus("Connected\n")).toEqual([]);
  });
});
