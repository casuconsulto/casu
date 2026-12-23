/** mcp-connector descriptor: endpoint/auth/tools declared in mcp.json. */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
const root = join(dirname(new URL(import.meta.url).pathname), "..");
export const MCP = JSON.parse(readFileSync(join(root, "mcp.json"), "utf8"));
