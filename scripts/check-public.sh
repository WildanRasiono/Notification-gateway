#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel)"
cd "$REPO_ROOT"

# 1. Check for forbidden tracked files
forbidden_files="$(
  git ls-files \
    | grep -E '(^internal/|^\.agents/|^graphify-out/|^anti-slop/|^\.env$|^\.env\.|\.sql$|\.sql\.gz$)' \
    | grep -vE '(^\.env\.example$|^prisma/migrations/.*\.sql$)' \
    || true
)"

if [[ -n "$forbidden_files" ]]; then
  echo "ERROR: Forbidden files are tracked by git:" >&2
  echo "$forbidden_files" >&2
  exit 1
fi

# 2. Scan tracked files against internal/denylist.txt if present
DENYLIST_FILE="internal/denylist.txt"
if [[ -r "$DENYLIST_FILE" ]]; then
  found_denylist=0
  while IFS= read -r raw_line || [[ -n "$raw_line" ]]; do
    line="${raw_line%$'\r'}"
    # Skip empty/whitespace-only lines and comments
    if [[ -z "${line//[[:space:]]/}" ]] || [[ "$line" =~ ^# ]]; then
      continue
    fi

    set +e
    matches="$(git grep -n -I -E -- "$line" -- ':!scripts/check-public.sh')"
    rc=$?
    set -e

    if [[ $rc -eq 0 && -n "$matches" ]]; then
      echo "ERROR: Denylist pattern matched: $line" >&2
      echo "$matches" >&2
      found_denylist=1
    elif [[ $rc -gt 1 ]]; then
      echo "ERROR: git grep failed for denylist pattern: $line" >&2
      exit 1
    fi
  done < "$DENYLIST_FILE"

  if [[ $found_denylist -ne 0 ]]; then
    exit 1
  fi
fi

echo "OK: Public repository check passed (no forbidden tracked files or denylist matches)."
