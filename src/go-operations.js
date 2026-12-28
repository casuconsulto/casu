/**
 * go operations declaration (oz 2026-12-28, tri-surface).
 *
 * Same declaration shape as src/fetch-operations.js (the
 * delegate-fetch reference, still in flight): one declaration
 * is the source for the three surfaces of the go minifier —
 * service api, casu verb, casu-mcp module. manifests/
 * go-operations.json is a generated artifact of this file
 * (scripts/gen-go-manifest.js), never hand-edited; a test pins
 * manifest == declaration, and the vendored copy in casu-mcp
 * (casu_mcp/modules/go.manifest.json) pins the mcp module's
 * tool descriptions/schemas to this declaration. The general
 * generator/adapter library is not landed yet — this follows
 * its shape by hand so the surfaces cannot drift silently.
 *
 * Trust shape in the declaration itself: there is no inspect/
 * disable/delete operation. Agent scope is create +
 * list-redacted; targets never serialize to agent/mcp callers.
 */

export const GO_EXTENSION = {
  service: "go",
  declaration_version: 1,
  operations: [
    {
      name: "go.create",
      description: "Create a short link on go.casuconsulto.click for a long http/https url (query + fragment payload preserved byte-exact in the redirect). Returns BOTH sendable forms: id_url (generated 8-char base62 id, case-sensitive) and, when slug is given, slug_url (lowercase [a-z0-9-], 2-64 chars, not reserved: api/login/logout/healthz/admin/manage/links/static/assets; one shared namespace, taken slug = 409). expires_at is unix seconds, future, optional (omit = no expiry). Refused targets: non-http(s), embedded credentials, localhost/private hosts, go's own hosts. The result never echoes the target back. Codes are never reused, even after delete. Write — a public redirect under oz's domain; create only on oz's ask or for a link he asked to shorten.",
      cli: { verb: ["go", "create"] },
      api: { method: "POST", path: "/links" },
      surfaces: ["cli", "api", "mcp"],
      input_schema: {
        type: "object",
        properties: {
          url: { type: "string",
            description: "target url, http/https only, stored byte-exact including query + fragment",
            "x-cli": { positional: 0 } },
          slug: { type: "string",
            description: "optional custom slug, lowercase [a-z0-9][a-z0-9-]{1,63}; omit for id form only",
            "x-cli": { flag: "--slug" } },
          expires_at: { type: "integer",
            description: "optional expiry, unix seconds in the future; omit = never expires",
            "x-cli": { flag: "--expires-at" } },
        },
        required: ["url"],
      },
      result_schema: { type: "object", properties: {
        code: { type: "string" }, slug: { type: "string" },
        id_url: { type: "string" }, slug_url: { type: "string" },
        state: { type: "string" }, redacted: { type: "boolean" },
      } },
    },
    {
      name: "go.list",
      description: "List go short links, REDACTED: code, slug, id_url, slug_url, state (active|disabled|expired|deleted tombstone), hits, last_hit_at, created_at/by, expires_at — never the target, not even its host. Optional q matches code/slug only (never targets, so it cannot be used to probe where a link points). Newest first, up to 200. To see where a link points, oz looks in his session ui; there is no inspect tool. Read-only.",
      cli: { verb: ["go", "list"] },
      api: { method: "GET", path: "/links" },
      surfaces: ["cli", "api", "mcp"],
      input_schema: {
        type: "object",
        properties: {
          q: { type: "string",
            description: "optional filter matching code or slug substring; never matches targets",
            "x-cli": { positional: 0 } },
        },
        required: [],
      },
      result_schema: { type: "object", properties: {
        links: { type: "array" }, count: { type: "integer" },
        redacted: { type: "boolean" },
      } },
    },
    {
      name: "go.doctor",
      description: "Go service doctor: healthz + auth status from the api surface, agent-token presence (never the value), and named flags — go-unreachable, go-auth-unconfigured, go-auth-unenrolled (no passkey enrolled on any rp; oz enrolls from an authenticated session), go-token-missing. Read-only.",
      cli: { verb: ["go", "doctor"] },
      api: { method: "GET", path: "/healthz" },
      surfaces: ["cli", "api", "mcp"],
      input_schema: { type: "object", properties: {}, required: [] },
      result_schema: { type: "object", properties: {
        ok: { type: "boolean" }, flags: { type: "array" },
        token_present: { type: "boolean" },
      } },
    },
  ],
};

export function goOperations() {
  return GO_EXTENSION.operations;
}

export function mcpTools(ops = goOperations()) {
  const strip = (schema) => ({
    ...schema,
    properties: Object.fromEntries(Object.entries(schema.properties || {})
      .map(([key, spec]) => {
        const { "x-cli": _cli, ...rest } = spec;
        return [key, rest];
      })),
  });
  return ops.filter((op) => op.surfaces.includes("mcp")).map((op) => ({
    name: op.name.replace(".", "_"),
    description: op.description,
    inputSchema: strip(op.input_schema),
  }));
}

/** generated manifest artifact content. deterministic: no
 * timestamps, so committed manifests pin equal by test. */
export function generateManifest(ops = goOperations()) {
  return {
    generated_from: "src/go-operations.js",
    regenerate: "bun scripts/gen-go-manifest.js",
    service: GO_EXTENSION.service,
    declaration_version: GO_EXTENSION.declaration_version,
    operations: ops,
    mcp_tools: mcpTools(ops),
  };
}
