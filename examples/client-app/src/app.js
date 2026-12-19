/** client/app logic: version + update-channel check. install/update transport is platform work, not this fixture. */
import app from "../app.json" with { type: "json" };
/** compare dotted versions: -1/0/1. */
export function compareVersion(a, b) {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0) ? -1 : 1;
  return 0;
}
/** is an update available on the declared channel? */
export function updateAvailable(channel) {
  return channel.channel === app.update_channel && compareVersion(channel.latest, app.version) > 0;
}
export const APP = app;
