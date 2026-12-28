/**
 * fetch operations declaration (oz 2026-12-28, tri-surface).
 *
 * the declaration lives in code and is the single source for the
 * three surfaces of an artifact service: service api, casu verb,
 * casu-mcp module. manifests/fetch-operations.json is a generated
 * artifact of this file (scripts/gen-fetch-manifest.js), never
 * hand-edited; a test pins manifest == declaration.
 *
 * vendored extension seam: a specialized service declares its own
 * operations as an extension object and casu reads the declaration
 * instead of knowing the service up front. an extension is
 *   { service, declaration_version, operations: [op, ...] }
 * an operation is
 *   { name: "fetch.submit",            // dotted, unique fleet-wide
 *     description: "...",              // one line, all surfaces
 *     cli: { verb: ["fetch", "submit"] },
 *     api: { method: "POST", path: "/jobs" } | null,  // null =
 *                                      // casu-side op, no service route
 *     surfaces: ["cli", "api", "mcp"], // subset actually generated
 *     input_schema: { type: "object", properties: {...},
 *                     required: [...] },   // json-schema shaped;
 *                                      // mcp inputSchema verbatim
 *     result_schema: { type: "object", properties: {...} } }
 * a property may carry x-cli, stripped before mcp generation:
 *   { "x-cli": { positional: 0 } }        // argv position
 *   { "x-cli": { flag: "--format" } }     // --format value
 *   { "x-cli": { flag: "--wait" } }       // boolean flag
 *   { "x-cli": { flag: "--no-probe", negate: true } }
 * casu modules carry extensions (this file is delegate-fetch's);
 * registerFetchExtension() merges another service's declaration
 * in, duplicate operation names fail loud. handlers stay with the
 * owning module, keyed by operation name in a dispatch table —
 * the declaration carries shape, never behavior.
 *
 * mcp lane: import { fetchOperations, mcpTools, generateManifest }
 * from here (re-exported by src/fetch.js). mcpTools() yields
 * [{ name: "fetch_submit", description, inputSchema }] ready to
 * register; prefix with the module name if the host requires it.
 * language: go/javascript primary (oz 2026-12-28); delegate-fetch
 * service is python and stands, this declaration is its shim-side
 * contract, no rewrite implied.
 */

export const FETCH_KINDS = ["youtube-transcript", "article-text", "media"];

const instanceParam = {
  type: "string",
  description: "fetch instance base url (default http://127.0.0.1:47835, env CASU_FETCH_URL)",
  "x-cli": { flag: "--instance" },
};

export const FETCH_EXTENSION = {
  service: "delegate-fetch",
  declaration_version: 1,
  operations: [
    {
      name: "fetch.submit",
      description: "submit a fetch job (kind adapter is the scope; origin oz) and return its job_id; --wait subscribes to completion over sse, no polling",
      cli: { verb: ["fetch", "submit"] },
      api: { method: "POST", path: "/jobs" },
      surfaces: ["cli", "api", "mcp"],
      input_schema: {
        type: "object",
        properties: {
          kind: { type: "string", enum: FETCH_KINDS,
            description: "kind adapter: youtube-transcript | article-text | media",
            "x-cli": { positional: 0 } },
          url: { type: "string", description: "public url to fetch",
            "x-cli": { positional: 1 } },
          format: { type: "string",
            description: "kind format: transcript md|txt|srt|vtt|json, media auto|video|audio|image|text",
            "x-cli": { flag: "--format" } },
          lang: { type: "string", description: "transcript language (default en)",
            "x-cli": { flag: "--lang" } },
          wait: { type: "boolean", default: false,
            description: "subscribe until the job reaches a terminal status",
            "x-cli": { flag: "--wait" } },
          instance: instanceParam,
        },
        required: ["kind", "url"],
      },
      result_schema: { type: "object", properties: {
        job_id: { type: "string" }, kind: { type: "string" },
        status: { type: "string" }, fetched_by: { type: ["string", "null"] },
        result: { type: ["object", "null"] }, error: { type: ["string", "null"] },
      } },
    },
    {
      name: "fetch.status",
      description: "job view by job_id: status, attempts, visited chain, result or named failure",
      cli: { verb: ["fetch", "status"] },
      api: { method: "GET", path: "/jobs/{job_id}" },
      surfaces: ["cli", "api", "mcp"],
      input_schema: {
        type: "object",
        properties: {
          job_id: { type: "string", description: "job id from fetch.submit",
            "x-cli": { positional: 0 } },
          instance: instanceParam,
        },
        required: ["job_id"],
      },
      result_schema: { type: "object", properties: {
        job_id: { type: "string" }, status: { type: "string" },
        attempts: { type: "integer" }, visited: { type: "array" },
        result: { type: ["object", "null"] }, error: { type: ["string", "null"] },
      } },
    },
    {
      name: "fetch.result",
      description: "download a completed job's artifact, verify sha256 against the job record, write it to --out (default ./<artifact name>) and report path + hash",
      cli: { verb: ["fetch", "result"] },
      api: { method: "GET", path: "/jobs/{job_id}/artifacts/{name}" },
      surfaces: ["cli", "api", "mcp"],
      input_schema: {
        type: "object",
        properties: {
          job_id: { type: "string", description: "job id from fetch.submit",
            "x-cli": { positional: 0 } },
          out: { type: "string", description: "output path for the artifact bytes",
            "x-cli": { flag: "--out" } },
          name: { type: "string", description: "artifact name (default primary)",
            "x-cli": { flag: "--name" } },
          instance: instanceParam,
        },
        required: ["job_id"],
      },
      result_schema: { type: "object", properties: {
        job_id: { type: "string" }, path: { type: "string" },
        sha256: { type: "string" }, bytes: { type: "integer" },
        verified: { type: "boolean" },
      } },
    },
    {
      name: "fetch.list",
      description: "registry view of delegate-fetch plus a live capability probe of the local instance (unreachable named, never hidden)",
      cli: { verb: ["fetch", "list"] },
      api: { method: "GET", path: "/capabilities" },
      surfaces: ["cli", "api", "mcp"],
      input_schema: {
        type: "object",
        properties: {
          probe: { type: "boolean", default: true,
            description: "probe the instance capabilities endpoint",
            "x-cli": { flag: "--no-probe", negate: true } },
          instance: instanceParam,
        },
        required: [],
      },
      result_schema: { type: "object", properties: {
        registered: { type: "boolean" }, kinds: { type: "array" },
        instances: { type: "array" }, live: { type: ["object", "null"] },
        flags: { type: "array" },
      } },
    },
    {
      name: "fetch.doctor",
      description: "registry debt by name: registration, always-on reason, installed instances",
      cli: { verb: ["fetch", "doctor"] },
      api: null,
      surfaces: ["cli", "mcp"],
      input_schema: { type: "object", properties: {}, required: [] },
      result_schema: { type: "object", properties: {
        registered: { type: "boolean" }, instances: { type: "array" },
        flags: { type: "array" },
      } },
    },
    {
      name: "delegate.list",
      description: "enumerate delegates and capabilities: fetch instances (planned, registry, live-probed: presence, version, kinds, breaker/wall state) and host-report delegates. knowledge surface, not a delegation trigger",
      cli: { verb: ["delegate", "list"] },
      api: null,
      surfaces: ["cli", "mcp"],
      input_schema: {
        type: "object",
        properties: {
          probe: { type: "boolean", default: true,
            description: "probe reachable fetch instances (short timeout)",
            "x-cli": { flag: "--no-probe", negate: true } },
          timeout_ms: { type: "integer", default: 1500,
            description: "per-instance probe timeout",
            "x-cli": { flag: "--timeout-ms" } },
        },
        required: [],
      },
      result_schema: { type: "object", properties: {
        delegates: { type: "array" }, tailnet: { type: "object" },
        reachable_count: { type: "integer" },
      } },
    },
  ],
};

/** extension shape check. returns error strings, empty = valid. */
export function validateExtension(ext) {
  const errors = [];
  if (!ext?.service) errors.push("extension.service required");
  if (!Number.isInteger(ext?.declaration_version))
    errors.push("extension.declaration_version must be an integer");
  if (!Array.isArray(ext?.operations) || ext.operations.length === 0)
    errors.push("extension.operations must be a non-empty array");
  for (const op of ext?.operations || []) {
    if (!/^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/.test(op?.name || ""))
      errors.push(`operation name must be dotted lowercase: ${op?.name}`);
    if (!op?.description) errors.push(`${op?.name}: description required`);
    if (!Array.isArray(op?.cli?.verb) || op.cli.verb.length === 0)
      errors.push(`${op?.name}: cli.verb required`);
    if (op?.input_schema?.type !== "object")
      errors.push(`${op?.name}: input_schema must be an object schema`);
    for (const req of op?.input_schema?.required || [])
      if (!op.input_schema.properties?.[req])
        errors.push(`${op?.name}: required param ${req} not in properties`);
  }
  return errors;
}

/** merge extensions into one operation list; duplicates fail loud. */
export function mergeExtensions(extensions) {
  const ops = [], seen = new Set();
  for (const ext of extensions) {
    const errors = validateExtension(ext);
    if (errors.length) throw new Error(`invalid extension ${ext?.service}: ${errors.join("; ")}`);
    for (const op of ext.operations) {
      if (seen.has(op.name))
        throw new Error(`duplicate operation declaration: ${op.name}`);
      seen.add(op.name);
      ops.push({ ...op, service: ext.service });
    }
  }
  return ops;
}

const registeredExtensions = [FETCH_EXTENSION];
/** vendored seam: another service/module registers its declaration. */
export function registerFetchExtension(ext) {
  mergeExtensions([...registeredExtensions, ext]); // validates + dup check
  registeredExtensions.push(ext);
  return ext;
}
export function fetchExtensions() { return [...registeredExtensions]; }
export function fetchOperations() { return mergeExtensions(registeredExtensions); }
export function operationByCli(verb, ops = fetchOperations()) {
  return ops.find((op) => op.cli.verb.join(" ") === verb.join(" ")) || null;
}

/** validate params against an operation's input_schema. pure. */
export function validateOperationParams(op, params = {}) {
  const errors = [];
  const props = op.input_schema.properties || {};
  for (const req of op.input_schema.required || [])
    if (params[req] == null || params[req] === "")
      errors.push(`${op.name}: ${req} required`);
  for (const [key, value] of Object.entries(params)) {
    const spec = props[key];
    if (!spec) { errors.push(`${op.name}: unknown param ${key}`); continue; }
    if (value == null) continue;
    const types = Array.isArray(spec.type) ? spec.type : [spec.type];
    const actual = Number.isInteger(value) ? "integer" : typeof value;
    if (!types.includes(actual) && !(types.includes("number") && actual === "integer"))
      errors.push(`${op.name}: ${key} must be ${types.join("|")}, got ${actual}`);
    if (spec.enum && !spec.enum.includes(value))
      errors.push(`${op.name}: ${key} must be one of ${spec.enum.join("|")}`);
  }
  return errors;
}

/** parse argv (after the verb words) per the declaration's x-cli. */
export function parseCliParams(op, argv = []) {
  const params = {}, errors = [], positional = [];
  const props = op.input_schema.properties || {};
  const byFlag = new Map(), byPosition = new Map();
  for (const [key, spec] of Object.entries(props)) {
    const cli = spec["x-cli"];
    if (cli?.flag) byFlag.set(cli.flag, [key, spec]);
    if (cli?.positional != null) byPosition.set(cli.positional, key);
    if (spec.default !== undefined) params[key] = spec.default;
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const hit = byFlag.get(arg);
      if (!hit) { errors.push(`${op.name}: unknown flag ${arg}`); continue; }
      const [key, spec] = hit;
      if (spec.type === "boolean") params[key] = !spec["x-cli"].negate;
      else if (argv[i + 1] == null) errors.push(`${op.name}: ${arg} needs a value`);
      else {
        const raw = argv[++i];
        params[key] = spec.type === "integer" ? Number(raw) : raw;
        if (spec.type === "integer" && !Number.isInteger(params[key]))
          errors.push(`${op.name}: ${arg} must be an integer`);
      }
    } else positional.push(arg);
  }
  positional.forEach((value, i) => {
    const key = byPosition.get(i);
    if (!key) errors.push(`${op.name}: unexpected argument ${value}`);
    else params[key] = value;
  });
  return { params, errors: [...errors, ...validateOperationParams(op, params)] };
}

/** one usage line per operation, generated from the declaration. */
export function cliUsageFor(op) {
  const parts = ["casu", ...op.cli.verb];
  const props = Object.entries(op.input_schema.properties || {});
  const required = new Set(op.input_schema.required || []);
  for (const [key, spec] of props
    .filter(([, s]) => s["x-cli"]?.positional != null)
    .sort((a, b) => a[1]["x-cli"].positional - b[1]["x-cli"].positional))
    parts.push(required.has(key) ? `<${key}>` : `[${key}]`);
  for (const [key, spec] of props.filter(([, s]) => s["x-cli"]?.flag))
    parts.push(spec.type === "boolean"
      ? `[${spec["x-cli"].flag}]` : `[${spec["x-cli"].flag} <${key}>]`);
  return parts.join(" ");
}
export const FETCH_USAGE = FETCH_EXTENSION.operations
  .filter((op) => op.cli.verb[0] === "fetch").map(cliUsageFor).join("; ")
  + " (kb fetch)";

/** mcp tool declarations generated from the same source. */
export function mcpTools(ops = fetchOperations()) {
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

/** generated manifest artifact content. deterministic: no timestamps,
 * so the committed manifest can be pinned equal by test. */
export function generateManifest(ops = fetchOperations()) {
  return {
    generated_from: "src/fetch-operations.js",
    regenerate: "bun run gen:fetch-manifest",
    service: FETCH_EXTENSION.service,
    declaration_version: FETCH_EXTENSION.declaration_version,
    operations: ops,
    cli_usage: ops.map(cliUsageFor),
    mcp_tools: mcpTools(ops),
  };
}
