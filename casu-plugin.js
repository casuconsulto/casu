/** vendored casu plug-in for casu itself (infra panel property): declares local facts only; casu declares policy/gates. stage5: clears casu's own missing-plugin doctor flag. */
export default {
  project: "casu",
  type: "system",
  traits: ["agent", "library/cli"],
  workpaths: ["doctor-core", "deploy-routes", "example-templates", "problems-advisory", "decision-model", "cloudzy-to-ec2", "canonical-flip", "git-enrollment"],
  kb: ["deploy", "environments", "admin-panel", "auth", "server", "problems", "decision-model", "cloudzy-migration", "rollback", "secrets"],
  doctorChecks: ["index", "docs", "tests", "plugin", "git-enrollment", "discord-git-logging"],
  locations: { index: "index.md", docs: "docs/", tests: "tests/", docgen: "scripts/docgen.js", kb: "kb/", audit: "audit/audit.jsonl" },
  hosts: { dev: "infra.dev.casuconsulto.click", preview: "infra.preview.casuconsulto.click", canonical: "infra.casuconsulto.click" },
  rollback: "casu deploy rollback infra preview (redeploy previous known-good, token changed); canonical rollback = service redeploy previous bundle or caddy snippet removal + dns revert, oz informed",
};
