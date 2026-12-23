// trackist verb stub (oz 2026-12-23): born-visible for the
// p-<id> project backend. read-only: projects|doctor.
// accept/reject stays oz-session in the service; no casu accept.
// oz ruling dec 23: projects are part of trackist, no own
// canonical subdomain — api under the trackist host
// (/api/projects/*). default base is the preview host until
// oz flips canonical routing; env override wins.
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const BASE = process.env.TRACKIST_PROJECTS_API_BASE
  || "https://trackist.preview.casuconsulto.click";

function token() {
  const p = join(homedir(), ".config/trackist-projects/agent-token");
  return existsSync(p) ? readFileSync(p, "utf8").trim() : "";
}

export async function trackistCli(args) {
  const cmd = args[0] || "doctor";
  if (cmd === "doctor") {
    const flags = [];
    if (!token()) flags.push({ kind: "trackist-projects-unconfigured",
      detail: "missing ~/.config/trackist-projects/agent-token" });
    let health = null;
    try {
      const r = await fetch(BASE + "/api/projects",
        { headers: { authorization: "Bearer " + token() } });
      const data = await r.json().catch(() => ({}));
      health = { status: r.status,
                 projects: (data.projects || []).length };
      if (r.status === 503) flags.push({
        kind: "trackist-projects-auth-unconfigured",
        detail: "service fails closed (auth unconfigured)" });
      else if (!r.ok) flags.push({
        kind: "trackist-projects-unreachable",
        detail: `GET /api/projects -> ${r.status}` });
    } catch (e) {
      flags.push({ kind: "trackist-projects-unreachable",
        detail: String(e.message || e) });
    }
    return { cmd, ok: flags.length === 0, base: BASE, health, flags };
  }
  if (cmd === "projects") {
    const r = await fetch(BASE + "/api/projects",
      { headers: { authorization: "Bearer " + token() } });
    const data = await r.json().catch(() => ({}));
    return { cmd, ok: r.ok, status: r.status, base: BASE,
             projects: data.projects || [], error: data.error || null };
  }
  return { cmd, ok: false,
    error: "usage: casu trackist projects|doctor" };
}

export function formatTrackist(out) {
  if (out.cmd === "projects")
    return (out.projects || []).map(p =>
      `${p.id} v${p.version} ${p.title} ${p.editor_url}`).join("\n")
      || "no projects";
  return `trackist-projects ${out.base} ok=${out.ok}` +
    (out.flags?.length
      ? "\n" + out.flags.map(f => `  ${f.kind}: ${f.detail}`).join("\n")
      : "");
}
