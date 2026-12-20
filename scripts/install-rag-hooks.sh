#!/bin/sh
# install casu rag rebuild-on-commit hooks into casu + living-wiki.
# global core.hooksPath=/dev/null disables hooks vm-wide; this sets
# repo-local core.hooksPath for these two repos only (post-commit +
# post-merge reindex, nothing else). usage: [repo...] default both.
set -eu
CASU_ROOT="${CASU_ROOT:-$HOME/workspace/casu}"
if [ "$#" -eq 0 ]; then set -- "$CASU_ROOT" "$HOME/workspace/living-wiki"; fi
for repo in "$@"; do
  repo="$(cd "$repo" && pwd)"
  if [ "$repo" = "$(cd "$CASU_ROOT" && pwd)" ]; then
    git -C "$repo" config core.hooksPath "$CASU_ROOT/hooks"
    echo "rag hooks installed: $repo -> $CASU_ROOT/hooks (tracked)"
  else
    hooks_dir="$repo/.git/hooks"
    mkdir -p "$hooks_dir"
    for hook in post-commit post-merge; do
      cp "$CASU_ROOT/hooks/$hook" "$hooks_dir/$hook"
      chmod +x "$hooks_dir/$hook"
    done
    git -C "$repo" config core.hooksPath "$hooks_dir"
    echo "rag hooks installed: $repo -> $hooks_dir"
  fi
done
