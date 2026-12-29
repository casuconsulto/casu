#!/usr/bin/env bun
// export site-docs corpus snapshot for casu-mcp docs_search/docs_read
// (oz 2026-12-28). stdout json; deploy installs into state/ mode 600.
import { collectDocs } from "../src/rag.js";
const { nodes, head } = collectDocs();
const doc = {
  generated: new Date().toISOString(),
  source: "docs-site/content/prose",
  source_commit: head,
  nodes: nodes.map((n) => ({
    id: n.id, title: n.title, summary: n.summary,
    visibility: n.visibility, status: n.status,
    path: n.source_path, body: n.body,
  })),
};
process.stdout.write(JSON.stringify(doc) + "\n");
console.error(`docs corpus: ${doc.nodes.length} nodes (${doc.nodes.filter((n) => n.visibility === "public").length} public, ${doc.nodes.filter((n) => n.visibility === "internal").length} internal)`);
