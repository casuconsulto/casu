import { test, expect } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createComponentServiceHandler, mintCapability }
  from "../src/component-service.js";
import { createCasuServer } from "../src/server.js";

const vars = { CASU_BASE: "/casu", CASU_COMPONENTS_TOKEN: "tok-test",
  CASU_COMPONENTS_SIGNING_SECRET: "sign-test",
  CASU_COMPONENTS_ACT_STORE: path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "comp-act-")), "acts.jsonl") };
const handle = createComponentServiceHandler(vars);
const req = (rel, body, token = "tok-test") => new Request(
  `http://x/casu${rel}`, body === undefined
    ? { headers: { authorization: `Bearer ${token}` } }
    : { method: "POST", headers: { authorization: `Bearer ${token}`,
        "content-type": "application/json" },
        body: JSON.stringify(body) });
const facts = { id: "r1", kind: "task-failure",
  what: "casu-maintenance rejected", streak: 5, owner: "tacitus",
  needsOz: false, verbatim: "exit=1 delegate-ec2",
  steps: ["publish-doctor=ok", "✗ delegate-ec2 — hard"] };

test("discover advertises from declarations, scope named", async () => {
  const r = await handle(req("/components/discover"),
    "/components/discover", new URL("http://x/casu/components/discover"));
  expect(r.status).toBe(200);
  const d = await r.json();
  expect(d.advertisementScope).toContain("authenticated");
  const e = d.components.find((c) => c.id === "error-report");
  expect(e.role.job).toBeTruthy();
  expect(e.renderings).toContain("widget");
  expect(e.actions.map((a) => a.id)).toContain("ack");
  expect(e.version).toStartWith("sha256:");
  const dc = d.components.find((c) => c.id === "day-count");
  expect(dc.facts.type).toBe("countable");
  expect(dc.facts.schema).toBeTruthy();
});

test("unauth refused, unconfigured fails closed", async () => {
  const r = await handle(req("/components/discover", undefined, "nope"),
    "/components/discover", new URL("http://x/"));
  expect(r.status).toBe(401);
  const closed = createComponentServiceHandler({});
  const r2 = await closed(req("/components/discover"),
    "/components/discover", new URL("http://x/"));
  expect(r2.status).toBe(503);
});

test("negotiate names degradation", async () => {
  const r = await handle(req("/components/negotiate",
    { component: "error-report",
      surface: { capabilities: ["text", "client"], prefer: "widget" } }),
    "/components/negotiate", new URL("http://x/"));
  const d = await r.json();
  expect(d.negotiation.rendering).toBe("text");
  expect(d.negotiation.degradation.join(" ")).toContain("widget unavailable");
  expect(d.negotiation.degradation.join(" ")).toContain("client does not cross");
});

test("render widget+text, capability refs for runnable actions", async () => {
  const r = await handle(req("/components/render",
    { component: "error-report", facts,
      surface: { capabilities: ["widget", "text"], prefer: "widget",
        permissions: ["error:ack"] } }),
    "/components/render", new URL("http://x/"));
  expect(r.status).toBe(200);
  const d = await r.json();
  expect(d.face.html).toContain("casu-maintenance rejected");
  expect(d.face.html).toContain("✗ delegate-ec2 — hard");
  expect(d.text).toContain("streak 5");
  const ack = d.actions.find((a) => a.id === "ack");
  expect(ack.capability).toStartWith("cap1.");
  expect(d.deniedActions.map((a) => a.id)).toContain("assign");

  const act = await handle(req("/components/act",
    { capability: ack.capability, intent: { note: "seen" } }),
    "/components/act", new URL("http://x/"));
  const ad = await act.json();
  expect(act.status).toBe(200);
  expect(ad.executed).toBe(false);
  expect(ad.label).toContain("not fake-executed");
  expect(fs.readFileSync(vars.CASU_COMPONENTS_ACT_STORE, "utf8"))
    .toContain('"action":"ack"');
});

test("forged and expired capability refused", async () => {
  const forged = mintCapability("wrong-secret",
    { component: "error-report", action: "ack", scope: "error:ack" });
  const r = await handle(req("/components/act", { capability: forged }),
    "/components/act", new URL("http://x/"));
  expect(r.status).toBe(403);
  expect((await r.json()).error).toContain("signature invalid");
  const expired = mintCapability("sign-test",
    { component: "error-report", action: "ack", scope: "error:ack",
      ttlSecs: -10 });
  const r2 = await handle(req("/components/act", { capability: expired }),
    "/components/act", new URL("http://x/"));
  expect(r2.status).toBe(403);
  expect((await r2.json()).error).toContain("expired");
});

test("cross-seam through casu server routing, real http shapes", async () => {
  const server = createCasuServer(vars);
  const r = await server.handle(new Request(
    "http://x/casu/components/render", { method: "POST",
      headers: { authorization: "Bearer tok-test",
        "content-type": "application/json" },
      body: JSON.stringify({ component: "error-report", facts,
        surface: { capabilities: ["text"] } }) }));
  expect(r.status).toBe(200);
  const d = await r.json();
  expect(d.negotiation.rendering).toBe("text");
  expect(d.face).toContain("casu-maintenance rejected");
  const unauth = await server.handle(new Request(
    "http://x/casu/components/discover"));
  expect(unauth.status).toBe(401);
});
