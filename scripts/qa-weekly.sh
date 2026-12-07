#!/bin/sh
set -eu
umask 077

if [ "$(git symbolic-ref --quiet HEAD)" != refs/heads/main ]; then
  echo 'Weekly local QA did not run: the checkout is not on main.' >&2
  exit 2
fi

output=$(mktemp "${TMPDIR:-/tmp}/ask-llm-weekly.XXXXXXXX")
trap 'rm -f -- "$output"' EXIT
trap 'exit 2' HUP INT TERM

status=0
yarn qa:live --core --yes >"$output" || status=$?
cat "$output"

# Yarn can fail before the QA runner produces a result. Only the runner's completed FAIL alerts.
if [ "$status" -eq 1 ] && grep -Fqx -- '- Local QA (core) — FAIL' "$output"; then
  osascript -e 'display notification "The local core smoke tests reported FAIL. See the weekly QA log for details." with title "Ask LLM QA failed"' >/dev/null ||
    echo 'Weekly local QA could not post the macOS notification.' >&2
fi
exit "$status"
