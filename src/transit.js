// transit departures: CapMetro GTFS static + GTFS-RT trip updates.
// reuses dashboard travel backend approach (api/dashboard/_travel-live.js):
// public/no-key Texas Open Data Portal feeds, zip entries via http range
// requests (never whole 33mb zip), hand-parsed protobuf, static schedule
// fallback when realtime stale/down. attribution: Capital Metropolitan
// Transportation Authority (CMTA open data license).
import zlib from "node:zlib";
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export const GTFS_STATIC_URL = process.env.CASU_GTFS_STATIC_URL ||
  "https://data.texas.gov/download/r4v4-vz24/application%2Fx-zip-compressed";
export const GTFS_RT_URL = process.env.CASU_GTFS_RT_URL ||
  "https://data.texas.gov/download/rmk2-acnw/application%2Foctet-stream";
const NEEDED = ["calendar_dates.txt", "routes.txt", "stops.txt", "stop_times.txt", "trips.txt"];
const TZ = "America/Chicago";
const CACHE_DIR = process.env.CASU_TRANSIT_CACHE || join(homedir(), ".cache", "casu", "transit");
const STATIC_TTL_MS = 12 * 3600 * 1000;
const RT_MAX_AGE_MS = 10 * 60 * 1000;

export function parseCsv(text) {
  const rows = []; let row = [], field = "", quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c !== "\r") field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const header = rows.shift() || [];
  return rows.filter((r) => r.length > 1).map((r) => {
    const o = {}; header.forEach((h, i) => { o[h] = r[i]; }); return o;
  });
}
export const gtfsMinutes = (t) => { const [h, m] = String(t).split(":").map(Number); return h * 60 + m; };
export const fmtMin = (min) => {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
export function chicagoParts(now = new Date()) {
  const p = {};
  for (const part of new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(now)) p[part.type] = part.value;
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}
function chicagoMinutes(epochSec, dateStr) {
  const p = chicagoParts(new Date(epochSec * 1000));
  return p.date === dateStr ? p.minutes : null;
}

export function searchStops(entries, query, limit = 20) {
  const q = String(query || "").toLowerCase();
  if (!q) throw new Error("transit stops requires --search <text>");
  return parseCsv(entries["stops.txt"].toString("utf8"))
    .filter((r) => r.stop_id === query || (r.stop_name || "").toLowerCase().includes(q))
    .slice(0, limit)
    .map((r) => ({ stop_id: r.stop_id, stop_name: r.stop_name, stop_code: r.stop_code || null }));
}

export function buildDepartures(entries, { stop, route = null, direction = null, date }) {
  const ymd = date.replace(/-/g, "");
  const services = new Set();
  for (const r of parseCsv(entries["calendar_dates.txt"].toString("utf8"))) {
    if (r.date === ymd && r.exception_type === "1") services.add(r.service_id);
    if (r.date === ymd && r.exception_type === "2") services.delete(r.service_id);
  }
  if (!services.size) throw new Error(`no GTFS service on ${date} (feed expired?)`);
  const routeShort = {};
  for (const r of parseCsv(entries["routes.txt"].toString("utf8"))) routeShort[r.route_id] = r.route_short_name || r.route_id;
  const stops = parseCsv(entries["stops.txt"].toString("utf8"));
  const stopRow = stops.find((r) => r.stop_id === String(stop)) ||
    stops.find((r) => (r.stop_name || "").toLowerCase() === String(stop).toLowerCase());
  if (!stopRow) {
    const near = searchStops(entries, stop, 5);
    throw new Error(`unknown stop ${stop}${near.length ? `; near: ${near.map((s) => `${s.stop_id} ${s.stop_name}`).join(", ")}` : ""}`);
  }
  const stopId = stopRow.stop_id;
  // scan stop_times buffer in place, matching lines only (dashboard lesson)
  const byTrip = new Map();
  const buf = entries["stop_times.txt"];
  let start = buf.indexOf(0x0a) + 1;
  while (start > 0 && start < buf.length) {
    let end = buf.indexOf(0x0a, start); if (end === -1) end = buf.length;
    const lineStart = start; start = end + 1;
    if (end === lineStart) continue;
    const c1 = buf.indexOf(0x2c, lineStart); if (c1 === -1 || c1 >= end) continue;
    const c2 = buf.indexOf(0x2c, c1 + 1);
    const c3 = c2 === -1 ? -1 : buf.indexOf(0x2c, c2 + 1);
    const c4 = c3 === -1 ? -1 : buf.indexOf(0x2c, c3 + 1);
    if (c4 === -1 || c4 >= end) continue;
    if (buf.toString("utf8", c3 + 1, c4) !== stopId) continue;
    const f = buf.toString("utf8", lineStart, end).split(",");
    byTrip.set(f[0], { arr: gtfsMinutes(f[1]), dep: gtfsMinutes(f[2]), seq: Number(f[4]) });
  }
  const out = [];
  for (const r of parseCsv(entries["trips.txt"].toString("utf8"))) {
    const st = byTrip.get(r.trip_id);
    if (!st || !services.has(r.service_id)) continue;
    const short = routeShort[r.route_id] || r.route_id;
    if (route && short !== String(route) && r.route_id !== String(route)) continue;
    if (direction !== null && direction !== undefined && String(r.direction_id) !== String(direction)) continue;
    out.push({ trip_id: r.trip_id, route: short, direction: r.direction_id ?? null,
      headsign: r.trip_headsign || "", stop_id: stopId, stop_name: stopRow.stop_name,
      scheduled_min: st.dep, scheduled: fmtMin(st.dep), realtime: false, source: "scheduled" });
  }
  out.sort((a, b) => a.scheduled_min - b.scheduled_min);
  return { stop_id: stopId, stop_name: stopRow.stop_name, date, departures: out };
}

// GTFS-RT protobuf (adapted dashboard parser)
function readVarint(buf, i) {
  let result = 0n, shift = 0n;
  for (;;) { const byte = buf[i++]; result |= BigInt(byte & 0x7f) << shift; if (!(byte & 0x80)) break; shift += 7n; }
  return [result, i];
}
function* protoFields(buf) {
  let i = 0;
  while (i < buf.length) {
    let tag; [tag, i] = readVarint(buf, i);
    const field = Number(tag >> 3n), wire = Number(tag & 7n);
    if (wire === 0) { let v; [v, i] = readVarint(buf, i); yield [field, v]; }
    else if (wire === 2) { let n; [n, i] = readVarint(buf, i); yield [field, buf.subarray(i, i + Number(n))]; i += Number(n); }
    else if (wire === 5) { yield [field, buf.subarray(i, i + 4)]; i += 4; }
    else if (wire === 1) { yield [field, buf.subarray(i, i + 8)]; i += 8; }
    else throw new Error(`bad protobuf wire type ${wire}`);
  }
}
export function parseTripUpdates(buf, stopIds) {
  let timestamp = 0; const predictions = new Map();
  for (const [f, v] of protoFields(buf)) {
    if (f === 1) { for (const [hf, hv] of protoFields(v)) if (hf === 3) timestamp = Number(hv); }
    else if (f === 2) {
      for (const [ef, ev] of protoFields(v)) {
        if (ef !== 3) continue;
        let tripId = null; const updates = [];
        for (const [tf, tv] of protoFields(ev)) {
          if (tf === 1) { for (const [df, dv] of protoFields(tv)) if (df === 1) tripId = dv.toString("utf8"); }
          else if (tf === 2) {
            let stopId = null, arr = null, dep = null;
            for (const [sf, sv] of protoFields(tv)) {
              if (sf === 4) stopId = sv.toString("utf8");
              else if (sf === 2 || sf === 3) for (const [xf, xv] of protoFields(sv)) if (xf === 2) { if (sf === 2) arr = Number(xv); else dep = Number(xv); }
            }
            if (stopId && stopIds.has(stopId) && (arr || dep)) updates.push({ stopId, arr, dep });
          }
        }
        if (tripId) for (const u of updates) predictions.set(`${tripId}|${u.stopId}`, u);
      }
    }
  }
  return { timestamp, predictions };
}
export function overlayRealtime(departures, rt, date) {
  if (!rt) return departures;
  return departures.map((d) => {
    const p = rt.predictions.get(`${d.trip_id}|${d.stop_id}`);
    const epoch = p && (p.dep || p.arr);
    if (!epoch) return d;
    const m = chicagoMinutes(epoch, date);
    if (m === null) return d;
    const liveMin = m + (d.scheduled_min >= 1440 && m < 720 ? 1440 : 0);
    return { ...d, realtime: true, source: "live", live_min: liveMin, live: fmtMin(liveMin),
      delay_min: liveMin - d.scheduled_min };
  }).sort((a, b) => (a.live_min ?? a.scheduled_min) - (b.live_min ?? b.scheduled_min));
}

// zip range fetch (adapted dashboard)
async function fetchRange(fetchImpl, url, range, timeoutMs = 20000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetchImpl(url, { signal: ctl.signal, headers: { "User-Agent": "casu-transit", Range: range } });
    if (!r.ok && r.status !== 206) throw new Error(`upstream ${r.status}`);
    return { buf: Buffer.from(await r.arrayBuffer()), status: r.status,
      contentRange: r.headers?.get ? r.headers.get("content-range") : null };
  } finally { clearTimeout(t); }
}
function findEocd(buf) { for (let i = buf.length - 22; i >= 0; i--) if (buf.readUInt32LE(i) === 0x06054b50) return i; throw new Error("zip EOCD not found"); }
function parseCentralDirectory(buf) {
  const out = []; let i = 0;
  while (i + 46 <= buf.length && buf.readUInt32LE(i) === 0x02014b50) {
    const method = buf.readUInt16LE(i + 10), compSize = buf.readUInt32LE(i + 20);
    const nameLen = buf.readUInt16LE(i + 28), extraLen = buf.readUInt16LE(i + 30);
    const commentLen = buf.readUInt16LE(i + 32), offset = buf.readUInt32LE(i + 42);
    out.push({ name: buf.subarray(i + 46, i + 46 + nameLen).toString("utf8"), method, compSize, nameLen, offset });
    i += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
function extractEntry(buf, localStart, entry) {
  if (buf.readUInt32LE(localStart) !== 0x04034b50) throw new Error(`bad local header ${entry.name}`);
  const nameLen = buf.readUInt16LE(localStart + 26), extraLen = buf.readUInt16LE(localStart + 28);
  const dataStart = localStart + 30 + nameLen + extraLen;
  const comp = buf.subarray(dataStart, dataStart + entry.compSize);
  if (comp.length !== entry.compSize) throw new Error(`short entry ${entry.name}`);
  return entry.method === 0 ? Buffer.from(comp) : zlib.inflateRawSync(comp);
}
export async function fetchGtfsEntries(fetchImpl = fetch) {
  // disk cache, 12h, outside repo
  try {
    const meta = JSON.parse(readFileSync(join(CACHE_DIR, "meta.json"), "utf8"));
    if (Date.now() - meta.at < STATIC_TTL_MS) {
      const entries = {};
      for (const n of NEEDED) entries[n] = zlib.gunzipSync(readFileSync(join(CACHE_DIR, n + ".gz")));
      return entries;
    }
  } catch { /* cold */ }
  const tail = await fetchRange(fetchImpl, GTFS_STATIC_URL, "bytes=-65557");
  let entries;
  if (tail.status === 200 && tail.buf.length > 65557) {
    const cdOffset = tail.buf.readUInt32LE(findEocd(tail.buf) + 16);
    entries = {};
    for (const e of parseCentralDirectory(tail.buf.subarray(cdOffset)))
      if (NEEDED.includes(e.name)) entries[e.name] = extractEntry(tail.buf, e.offset, e);
  } else {
    const total = tail.contentRange ? Number(tail.contentRange.split("/")[1]) : null;
    if (!total) throw new Error("no content-range on GTFS zip");
    const eocd = findEocd(tail.buf);
    const cdSize = tail.buf.readUInt32LE(eocd + 12), cdOffset = tail.buf.readUInt32LE(eocd + 16);
    const cd = await fetchRange(fetchImpl, GTFS_STATIC_URL, `bytes=${cdOffset}-${cdOffset + cdSize - 1}`);
    const wanted = parseCentralDirectory(cd.buf).filter((e) => NEEDED.includes(e.name));
    if (wanted.length !== NEEDED.length) throw new Error("GTFS zip missing entries");
    wanted.sort((a, b) => a.offset - b.offset);
    const spans = [];
    for (const e of wanted) {
      const end = e.offset + 30 + e.nameLen + e.compSize + 1024;
      const last = spans[spans.length - 1];
      if (last && e.offset - last.end < 65536) { last.end = Math.max(last.end, end); last.entries.push(e); }
      else spans.push({ start: e.offset, end: Math.min(end, total), entries: [e] });
    }
    entries = {};
    for (const span of spans) {
      const { buf } = await fetchRange(fetchImpl, GTFS_STATIC_URL, `bytes=${span.start}-${span.end - 1}`);
      for (const e of span.entries) entries[e.name] = extractEntry(buf, e.offset - span.start, e);
    }
  }
  try {
    mkdirSync(CACHE_DIR, { recursive: true });
    for (const n of NEEDED) writeFileSync(join(CACHE_DIR, n + ".gz"), zlib.gzipSync(entries[n]));
    writeFileSync(join(CACHE_DIR, "meta.json"), JSON.stringify({ at: Date.now() }));
  } catch { /* cache best-effort */ }
  return entries;
}
export async function fetchRealtime(stopIds, fetchImpl = fetch, nowMs = Date.now()) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetchImpl(GTFS_RT_URL, { signal: ctl.signal, headers: { "User-Agent": "casu-transit" } });
    if (!r.ok) throw new Error(`upstream ${r.status}`);
    const rt = parseTripUpdates(Buffer.from(await r.arrayBuffer()), stopIds);
    if (!rt.timestamp || nowMs - rt.timestamp * 1000 > RT_MAX_AGE_MS) return { ...rt, stale: true };
    return { ...rt, stale: false };
  } finally { clearTimeout(t); }
}

export async function departures({ stop, route = null, direction = null, limit = 10, now = new Date(), fetchImpl = fetch, entries = null, rt = undefined } = {}) {
  if (!stop) throw new Error("usage: casu transit departures --stop <id|name> [--route R] [--direction 0|1] [--limit n]");
  const { date, minutes } = chicagoParts(now);
  entries = entries || await fetchGtfsEntries(fetchImpl);
  const built = buildDepartures(entries, { stop, route, direction, date });
  let feedTimestamp = null, realtimeStale = null;
  if (rt === undefined) {
    try { rt = await fetchRealtime(new Set([built.stop_id]), fetchImpl, now.getTime()); }
    catch { rt = null; }
  }
  if (rt) {
    feedTimestamp = rt.timestamp ? new Date(rt.timestamp * 1000).toISOString() : null;
    realtimeStale = !!rt.stale;
    if (!rt.stale) built.departures = overlayRealtime(built.departures, rt, date);
  }
  const upcoming = built.departures
    .filter((d) => (d.live_min ?? d.scheduled_min) >= minutes - 1)
    .slice(0, limit)
    .map((d) => ({ ...d, in_min: (d.live_min ?? d.scheduled_min) - minutes }));
  return { stop_id: built.stop_id, stop_name: built.stop_name, date, now_min: minutes,
    feed_timestamp: feedTimestamp, realtime_stale: realtimeStale,
    source: "capmetro-gtfs+gtfs-rt", departures: upcoming };
}
export async function stops({ search, limit = 20, fetchImpl = fetch, entries = null } = {}) {
  entries = entries || await fetchGtfsEntries(fetchImpl);
  return { query: search, stops: searchStops(entries, search, limit) };
}
export function formatTransit(out) {
  if (out.stops) return out.stops.map((s) => `${s.stop_id}  ${s.stop_name}`).join("\n") || "no stops match";
  const lines = [`${out.stop_name} (${out.stop_id}) ${out.date} feed ${out.feed_timestamp || "unavailable"}${out.realtime_stale ? " (stale, scheduled shown)" : ""}`];
  for (const d of out.departures)
    lines.push(`  ${d.realtime ? "● live" : "▸ sched"} ${d.live || d.scheduled} in ${d.in_min}m route ${d.route} dir ${d.direction} ${d.headsign}${d.realtime && d.delay_min ? ` (${d.delay_min > 0 ? "+" : ""}${d.delay_min}m)` : ""}`);
  if (!out.departures.length) lines.push("  no upcoming departures");
  return lines.join("\n");
}
