import { test, expect } from "bun:test";
import { INTAKE_QUESTIONS, recommend, intakeElicitPayload, intakeCli } from "../src/intake.js";

test("questions cover the nine intake axes", () => {
  expect(INTAKE_QUESTIONS.map((q) => q.id)).toEqual(
    ["what", "who", "belongs_to", "data", "surface", "backend", "auth", "mcp", "lifecycle"]);
});

test("trackist-projects shape: feature, backend process is not a boundary", () => {
  const rec = recommend({
    what: { value: "server projects for trackist", confidence: "known" },
    who: "oz-only", belongs_to: "trackist", data: "parent-property",
    surface: "api-only", backend: "new-process", auth: "oz-passcode",
    mcp: "tools-on-existing-module", lifecycle: "durable-tool",
  });
  expect(rec.placement).toBe("feature");
  expect(rec.parent).toBe("trackist");
  expect(rec.provisional).toBe(false);
});

test("tenant surface + toy + new property placements", () => {
  expect(recommend({ belongs_to: "infra", data: "parent-property",
    lifecycle: "durable-tool", surface: "page-under-existing-host" }).placement)
    .toBe("tenant-module");
  expect(recommend({ belongs_to: "none", data: "none",
    lifecycle: "toy-experiment", surface: "page-under-existing-host" }).placement)
    .toBe("toy");
  expect(recommend({ belongs_to: "none", data: "owns-new",
    lifecycle: "product", surface: "own-host" }).placement)
    .toBe("new-property");
});

test("unknowns are the oz queue; flipping unknowns make it provisional", () => {
  const rec = recommend({ what: "a thing" });
  expect(rec.unknowns).toContain("belongs_to");
  expect(rec.provisional).toBe(true);
  expect(rec.placement).toBe("feature"); // bias, not new property
  const payload = intakeElicitPayload(rec, "thing");
  expect(payload.items.length).toBe(rec.unknowns.length);
  expect(payload.items[0].payload.source_id).toStartWith("intake:thing:");
});

test("intake cli recommend + elicit payload via fake fetch path", async () => {
  const out = await intakeCli(["recommend"], { answers: {
    belongs_to: "none", data: "owns-new", lifecycle: "product",
    surface: "own-host", what: "x", who: "public",
    backend: "new-process", auth: "public-accounts", mcp: "own-module" } });
  expect(out.ok).toBe(true);
  expect(out.placement).toBe("new-property");
  const q = await intakeCli(["questions"]);
  expect(q.questions.length).toBe(9);
});
