// casu-shell bypass detection: recorded state-changing commands invoked
// by absolute path (/usr/bin/git push) bypass PATH shims. informational
// flag, never debt. recordings: ~/.local/share/casu-shell/history.jsonl
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const ABS_STATE_CHANGING = /^\/(?:usr\/)?(?:local\/)?bin\/(git\s+(?:-\S+\s+)*push|ssh|scp|rsync|rm)\b/;

export function shellBypassDebt({ path, limit = 5 } = {}) {
  const file = path || process.env.CASU_SHELL_LOG ||
    join(homedir(), ".local/share/casu-shell/history.jsonl");
  if (!existsSync(file)) return { count: 0, recent: [], flags: [] };
  const hits = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (e.cmd && ABS_STATE_CHANGING.test(e.cmd) && e.via !== "shim")
      hits.push({ ts: e.ts, cmd: e.cmd, class: e.class });
  }
  return {
    count: hits.length,
    recent: hits.slice(-limit),
    flags: hits.length ? [{ kind: "shell-bypass-absolute-path", flagClass: "informational",
      count: hits.length,
      detail: `${hits.length} recorded absolute-path state-changing commands bypassed PATH shims (latest: ${hits[hits.length - 1].cmd})` }] : [],
  };
}
