# hooks

- post-commit / post-merge: casu rag incremental reindex after casu/living-wiki commits (background, log ~/.cache/casu/rag-hook.log). install: scripts/install-rag-hooks.sh (non-vm; hatch-git blocks repo hooks on vm). vm mechanism: muse hook casu-rag-rebuild-on-commit polls HEAD 60s. hourly maintenance cron = scheduled fallback.
