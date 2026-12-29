import { test } from "node:test";
import assert from "node:assert";
import { writeFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { shellBypassDebt } from "../src/shell-bypass.js";

test("absolute-path state-changing recorded = bypass, shim/read not", () => {
  const p = join(mkdtempSync(join(tmpdir(), "sb-")), "h.jsonl");
  writeFileSync(p, [
    JSON.stringify({ cmd: "/usr/bin/git push", class: "git-push" }),
    JSON.stringify({ cmd: "git push", class: "git-push", via: "shim" }),
    JSON.stringify({ cmd: "/usr/bin/git status", class: "read" }),
    JSON.stringify({ cmd: "/bin/rm -rf x", class: "rm" }),
  ].join("\n"));
  const r = shellBypassDebt({ path: p });
  assert.equal(r.count, 2);
  assert.equal(r.flags[0].kind, "shell-bypass-absolute-path");
});
