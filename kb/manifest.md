# manifest

provenance twin: kb/provenance/manifest.md.

existing manifest format used, not reinvented. deploy-budget registry.json manifest_version 1; no per-project deployment scripts, just manifests. manifest declares type/tier/plug-in hook/docs/index/tests/stores/logs/resource class/workpaths as extensions.

declared interfaces: registry entry or casu.json may carry `interfaces: [{kind, base?, auth?}]` + `mcp: {status: none|stub|live, endpoint}`; casu mcp scan reads them before inferring from shape (kb mcp).
