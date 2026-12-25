#!/usr/bin/env bash
set -euo pipefail
shopt -s inherit_errexit

cd "$(git rev-parse --show-toplevel)"
base="$(git merge-base "${1:-origin/main}" HEAD)"

any_changed() {
  local files
  files="$(git diff --name-only --no-renames "$base" "$@")"
  if [ -n "$files" ]; then echo true; else echo false; fi
}

more_than_docs_changed="$(any_changed -- . ':!*.md' ':!docs' ':!LICENSE')"
release_changed="$(any_changed -- ':(glob)packages/*/src/**' ':(glob)packages/*/package.json')"
changeset_added="$(any_changed --diff-filter=AM -- ':(glob).changeset/*.md' ':!.changeset/README.md')"

verify=false
if [ "$more_than_docs_changed" = true ] || [ "$release_changed" = true ]; then verify=true; fi

git diff --name-status --no-renames "$base" >&2

echo "verify=$verify"
echo "release_changed=$release_changed"
echo "changeset_added=$changeset_added"
