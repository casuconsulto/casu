import { test, expect } from "bun:test";
import { buildDepartures, searchStops, overlayRealtime, departures, formatTransit } from "../src/transit.js";

const entries = {
  "calendar_dates.txt": Buffer.from("service_id,date,exception_type\nwk,20261228,1\n"),
  "routes.txt": Buffer.from("route_id,route_short_name\nR7,7\nR3,3\n"),
  "stops.txt": Buffer.from("stop_id,stop_name,stop_code\n100,Main St,100\n200,Other,200\n"),
  "trips.txt": Buffer.from("route_id,service_id,trip_id,trip_headsign,direction_id\nR7,wk,t1,Downtown,0\nR7,wk,t2,Uptown,1\nR3,wk,t3,Crosstown,0\n"),
  "stop_times.txt": Buffer.from("trip_id,arrival_time,departure_time,stop_id,stop_sequence\nt1,21:30:00,21:30:00,100,5\nt2,21:35:00,21:35:00,100,5\nt3,21:32:00,21:32:00,100,5\nt1,21:40:00,21:40:00,200,6\n"),
};

test("buildDepartures filters route and direction", () => {
  const out = buildDepartures(entries, { stop: "100", route: "7", direction: "0", date: "2026-12-28" });
  expect(out.departures.length).toBe(1);
  expect(out.departures[0].headsign).toBe("Downtown");
  expect(out.departures[0].source).toBe("scheduled");
});
test("searchStops by name, unknown stop fails loud with near", () => {
  expect(searchStops(entries, "main")[0].stop_id).toBe("100");
  expect(() => buildDepartures(entries, { stop: "999", date: "2026-12-28" })).toThrow("unknown stop");
});
test("overlay labels live with delay, departures carries feed timestamp", async () => {
  const epoch = Math.floor(new Date("2026-12-28T21:33:00-06:00").getTime() / 1000);
  const rt = { timestamp: epoch - 60, stale: false,
    predictions: new Map([["t1|100", { stopId: "100", arr: epoch, dep: epoch }]]) };
  const out = await departures({ stop: "100", route: "7", direction: "0", entries, rt,
    now: new Date("2026-12-28T21:15:00-06:00") });
  expect(out.departures[0].realtime).toBe(true);
  expect(out.departures[0].source).toBe("live");
  expect(out.departures[0].delay_min).toBe(3);
  expect(out.feed_timestamp).toBeTruthy();
  expect(formatTransit(out)).toContain("● live");
  expect(formatTransit(out)).toContain("feed ");
});
