import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { pasteCli, pasteCreate, pasteList, pasteDoctor, formatPaste }
  from "../src/paste.js";
import { generateManifest, mcpTools, pasteOperations }
  from "../src/paste-operations.js";

/** casu paste: create/list/disable/delete/doctor over the api,
 * fetch faked. content goes up, never comes back — even if the
 * service regressed and sent a body. */
function fakeFetch(calls) {
  return async (url, init = {}) => {
    calls.push({ url, method: init.method || "GET",
      headers: init.headers || {}, body: init.body });
    const reply = (status, obj) => ({ status,
      text: async () => typeof obj === "string" ? obj
        : JSON.stringify(obj) });
    if (url.endsWith("/healthz")) return reply(200, "ok\n");
    if (url.endsWith("/api/") && init.method === "POST")
      return reply(200, { id: "AbC12345", slug: "demo",
        url: "https://paste.casuconsulto.click/AbC12345",
        raw_url: "https://paste.casuconsulto.click/AbC12345/raw",
        lexer: "ruby", title: "t", expires_at: null,
        warnings: [], content: "never-print-this" });
    if (url.endsWith("/api/pastes"))
      return reply(200, { pastes: [
        { id: "AbC12345", slug: "demo", title: "t", language: "ruby",
          burn: 0, disabled_at: null, deleted_at: null,
          expires_at: null, view_count: 2, secret_flag: null,
          body: "never-print-this" },
        { id: "XyZ98765", slug: null, title: null, language: "text",
          burn: 1, disabled_at: null, deleted_at: null,
          expires_at: 1, view_count: 0,
          secret_flag: "private-key" }] });
    if (url.includes("/api/pastes/") && init.method === "PATCH")
      return reply(200, { id: "AbC12345", ok: true });
    if (url.includes("/api/pastes/") && init.method === "DELETE")
      return reply(200, { id: "AbC12345", deleted: true });
    return reply(404, { error: "not found" });
  };
}
const opts = (calls) => ({ token: "tok", base: "https://paste.test",
  fetch: fakeFetch(calls) });

describe("casu paste", () => {
  test("create sends dpaste form, returns url+metadata only", async () => {
    const calls = [];
    const out = await pasteCreate("secret body", { ...opts(calls),
      title: "t", lexer: "ruby", slug: "demo", expires: "604800",
      burn: true });
    expect(out.ok).toBe(true);
    expect(out.paste.url).toContain("/AbC12345");
    expect(JSON.stringify(out)).not.toContain("never-print-this");
    expect(formatPaste(out)).not.toContain("never-print-this");
    const form = calls[0].body;
    expect(form.get("content")).toBe("secret body");
    expect(form.get("format")).toBe("json");
    expect(form.get("lexer")).toBe("ruby");
    expect(form.get("expires")).toBe("604800");
    expect(form.get("burn")).toBe("1");
    expect(calls[0].headers.authorization).toBe("Bearer tok");
  });

  test("cli create reads stdin/file, list strips bodies", async () => {
    const calls = [];
    const created = await pasteCli(["create", "-"],
      { ...opts(calls), stdinText: "from stdin" });
    expect(created.ok).toBe(true);
    expect(calls[0].body.get("content")).toBe("from stdin");
    const listed = await pasteList(opts([]));
    expect(listed.count).toBe(2);
    expect(JSON.stringify(listed)).not.toContain("never-print-this");
  });

  test("disable/delete hit manage routes; missing token named", async () => {
    const calls = [];
    expect((await pasteCli(["disable", "AbC12345"], opts(calls)))
      .disabled).toBe(true);
    expect(calls[0].method).toBe("PATCH");
    expect(JSON.parse(calls[0].body)).toEqual({ disabled: true });
    expect((await pasteCli(["delete", "demo"], opts(calls)))
      .deleted).toBe(true);
    expect(calls[1].method).toBe("DELETE");
    const noTok = await pasteCreate("x",
      { token: null, fetch: fakeFetch([]) });
    expect(noTok.ok).toBe(false);
    expect(noTok.error).toContain("paste-token-missing");
  });

  test("doctor counts and names secret-flagged, token not printed", async () => {
    const out = await pasteDoctor(opts([]));
    expect(out.health.ok).toBe(true);
    expect(out.counts.total).toBe(2);
    expect(out.counts.burn).toBe(1);
    expect(out.counts.expired).toBe(1);
    expect(out.secret_flagged[0].id).toBe("XyZ98765");
    expect(out.flags.map((f) => f.kind))
      .toContain("paste-secret-flagged");
    expect(JSON.stringify(out)).not.toContain("tok\"");
  });

  test("manifest pins declaration; mcp tools are the four, tiered", () => {
    const manifest = JSON.parse(readFileSync(
      new URL("../manifests/paste-operations.json", import.meta.url),
      "utf8"));
    expect(manifest).toEqual(generateManifest());
    expect(mcpTools().map((t) => t.name)).toEqual(
      ["paste_create", "paste_list", "paste_disable", "paste_delete"]);
    expect(mcpTools().map((t) => t.tier)).toEqual(
      ["write", "operator", "operator", "operator"]);
    // doctor is cli+api only, never an mcp tool
    const doctor = pasteOperations()
      .find((op) => op.name === "paste.doctor");
    expect(doctor.surfaces).toEqual(["cli", "api"]);
    for (const op of pasteOperations()) {
      expect(op.description.length).toBeGreaterThan(80);
      expect(op.cli.verb[0]).toBe("paste");
    }
  });
});
