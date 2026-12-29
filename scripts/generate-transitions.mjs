// transitions.json is a generated view of exec.pre lifecycle
// bindings; regenerate after binding changes, never hand-edit.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { transitionTableView } from "../src/tx-lifecycle.js";
const out = join(import.meta.dirname, "..", "transitions.json");
writeFileSync(out, JSON.stringify(transitionTableView()) + "\n");
console.log("wrote", out);
