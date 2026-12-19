/** content render: markdown-lite source -> presented html view. */
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
/** render # heading + paragraphs to html. */
export function render(md) {
  const blocks = md.trim().split(/\n\n+/).map((b) =>
    b.startsWith("# ") ? `<h1>${esc(b.slice(2))}</h1>` : `<p>${esc(b)}</p>`);
  return `<!doctype html>\n<html lang="en"><body><main>${blocks.join("")}</main></body></html>`;
}
