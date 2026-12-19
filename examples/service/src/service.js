/** service handler: /healthz and / only in the bare minimum. health green is not worker-alive proof in real services. */
/** pure request handler: (method, path) -> {status, body}. */
export function handle(method, path) {
  if (method !== "GET" && method !== "HEAD") return { status: 405, body: { ok: false, error: "read-only example" } };
  if (path === "/healthz") return { status: 200, body: { ok: true, service: "casu-example-service" } };
  if (path === "/") return { status: 200, body: { ok: true, service: "casu-example-service", routes: ["/", "/healthz"] } };
  return { status: 404, body: { ok: false, error: "not found" } };
}
if (import.meta.main) {
  const port = Number(process.argv[process.argv.indexOf("--port") + 1] || process.env.PORT || 8099);
  Bun.serve({ port, fetch: (req) => { const r = handle(req.method, new URL(req.url).pathname); return Response.json(r.body, { status: r.status }); } });
  console.log(`casu-example-service listening ${port}`);
}
