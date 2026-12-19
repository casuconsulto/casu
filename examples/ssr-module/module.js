/** ssr module entry: render(request) -> html string. host mounts it; property name public, backend name hidden. */
import { renderPage } from "./lib/render.js";
import data from "./data/data.json" with { type: "json" };
/** render the example page from template + data. */
export function render() { return renderPage(data); }
export default { name: "casu-example-ssr-module", render };
