/** vendored casu plug-in signature for casu-example-static: declares local facts only; casu declares policy/gates. */
export default {
  project: "casu-example-static",
  type: "static",
  traits: [],
  workpaths: ["new-project", "example-templates"],
  kb: ["taxonomy", "examples"],
  doctorChecks: ["index", "docs", "tests", "plugin", "type-signature"],
  locations: { index: "index.md", docs: "docs/", tests: "tests/", docgen: "scripts/docgen.js" },
  rollback: "fixture in casu repo; git revert. scaffolded copies: delete before registry/hosts",
};
