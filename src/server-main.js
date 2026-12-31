#!/usr/bin/env bun
// casu server standalone unit entry (slice 5): the only place
// process env is read; it hands vars to the js core module
// (src/server.js), which is also the bun-estate tenant handler.
// --audit-run-due: one scheduler pass, timer-owned
// (casu-audit.timer). otherwise serve 127.0.0.1:CASU_PORT with
// the in-process scheduler unless CASU_AUDIT_SCHEDULER=0
// (rollback shape; timer is canonical).
import { createCasuServer } from './server.js';

const vars = { ...process.env };
const server = createCasuServer(vars);

if (process.argv.includes('--audit-run-due')) {
  const ran = await server.runDueOnce();
  console.log(JSON.stringify({ ok: true, ran }));
  process.exit(0);
}

if (vars.CASU_AUDIT_SCHEDULER !== '0') {
  const tick = async () => {
    try { await server.runDueOnce(); } catch { /* next minute */ }
  };
  setInterval(tick, 60000).unref();
}

const port = parseInt(vars.CASU_PORT || '8034', 10);
Bun.serve({
  hostname: '127.0.0.1', port, idleTimeout: 0,
  fetch: (req, bunServer) => server.handle(req, { server: bunServer }),
  websocket: server.egressWebsocket,
});
console.log(`casu-server :${port} base=${vars.CASU_BASE ?? '/casu'}`);
