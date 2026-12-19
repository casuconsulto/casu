/** static site facts: pages served as files, health payload. */
export const SITE = { name: "casu-example-static", pages: ["index.html"], health: { ok: true, type: "static" } };
/** health payload for deploy verification. */
export function health() { return { ...SITE.health }; }
