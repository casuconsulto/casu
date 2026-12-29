// casu-shell dogfood friction log reader (oz 2026-12-29).
// log lives in casu-shell repo DOGFOOD.md, written by the shell
// `friction` builtin with last-command context; casu reads counts
// for doctor/dashboard and surfaces weekly review. kb/casu-shell-dogfood.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const DOGFOOD_PATH = process.env.CASU_DOGFOOD_PATH
  || join(homedir() === "/root" ? "/home/hatch" : homedir(),
    "workspace/casu-shell/DOGFOOD.md");

const HEAD = /^## (\S+) \[(\w+)(?: [^\]]*)?\] (.*)$/;
export const REVIEW_AFTER_DAYS = 7;

export function parseFriction(text) {
  const out = [];
  for (const line of String(text ?? "").split("\n")) {
    const m = line.match(HEAD);
    if (m) { out.push({ ts: m[1], status: m[2], note: m[3], last: null }); continue; }
    if (out.length && line.startsWith("- last: "))
      out[out.length - 1].last = line.slice("- last: ".length);
  }
  return out;
}

export function frictionEntries({ path = DOGFOOD_PATH } = {}) {
  if (!existsSync(path)) return [];
  return parseFriction(readFileSync(path, "utf8"));
}

export function frictionSummary({ path = DOGFOOD_PATH, now = new Date() } = {}) {
  const entries = frictionEntries({ path });
  const open = entries.filter((e) => e.status === "open");
  const due = open.filter((e) => {
    const t = Date.parse(e.ts);
    return Number.isFinite(t) && now - t > REVIEW_AFTER_DAYS * 86400e3;
  });
  return { total: entries.length, open: open.length,
    fixed: entries.filter((e) => e.status === "fixed").length,
    reviewDue: due.length,
    oldestOpen: open.length ? open[0].ts : null, path };
}

/** doctor surface: informational, never debt (like central errors).
 * flag only when weekly review is due. */
export function frictionDebt(opts = {}) {
  const s = frictionSummary(opts);
  return { ...s, flags: s.reviewDue ? [{
    kind: "friction-review-due", flagClass: "informational", count: s.reviewDue,
    detail: `${s.reviewDue} open casu-shell friction entries older than ${REVIEW_AFTER_DAYS}d; weekly review due (casu friction review)`,
  }] : [] };
}

export function frictionCmd(sub = "list", args = [], opts = {}) {
  const entries = frictionEntries(opts);
  if (sub === "count") return { ok: true, ...frictionSummary(opts) };
  if (sub === "review") {
    const open = entries.filter((e) => e.status === "open");
    return { ok: true, reviewDue: frictionSummary(opts).reviewDue,
      entries: open, text: open.length
        ? open.map((e) => `${e.ts} [open] ${e.note}`).join("\n")
        : "no open friction entries" };
  }
  if (sub === "list") {
    const i = args.indexOf("--limit");
    const limit = i >= 0 ? Number(args[i + 1]) || 20 : 20;
    const rows = entries.slice(-limit);
    return { ok: true, total: entries.length, entries: rows,
      text: rows.length
        ? rows.map((e) => `${e.ts} [${e.status}] ${e.note}`).join("\n")
        : "no friction entries" };
  }
  return { ok: false, error: "usage: casu friction list [--limit n]|count|review" };
}
