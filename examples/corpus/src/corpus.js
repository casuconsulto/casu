/** corpus access: parse records.jsonl, validate against the declared shape. */
import { readFileSync } from "node:fs";
/** load all records. */
export function loadRecords(path = new URL("../data/records.jsonl", import.meta.url)) {
  return readFileSync(path, "utf8").trim().split("\n").map((l) => JSON.parse(l));
}
/** validate one record; returns problems list. */
export function validateRecord(r) {
  const p = [];
  if (typeof r?.id !== "string") p.push("id must be string");
  if (typeof r?.text !== "string") p.push("text must be string");
  return p;
}
