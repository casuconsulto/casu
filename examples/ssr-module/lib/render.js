/** fill {{title}}/{{body}} in the page template, escaping values. */
import { readFileSync } from "node:fs";
const tpl = readFileSync(new URL("../templates/page.html", import.meta.url), "utf8");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
/** render page html from data. */
export function renderPage(data) { return tpl.replaceAll("{{title}}", esc(data.title)).replaceAll("{{body}}", esc(data.body)); }
