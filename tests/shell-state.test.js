import { test } from "node:test";
import assert from "node:assert";
import { shellState } from "../src/shell-state.js";
test("shell-state red on unacknowledged error kind, tx open", () => {
  const st = shellState({ errors: [{ surface: "x", kind: "boom-test", severity: "error" }], txs: [{ id: "tx-1" }] });
  assert.equal(st.doctor, "red");
  assert.equal(st.tx, "open");
  const ok = shellState({ errors: [], txs: [] });
  assert.equal(ok.doctor, "ok");
  assert.equal(ok.tx, "none");
});
