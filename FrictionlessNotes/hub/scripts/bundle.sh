#!/bin/sh
# Reproducible single-file Edge Functions. Stop on the first real bundling error.
set -eu
cd "$(dirname "$0")/.."
mkdir -p dist
for fn in feed replan mcp sync; do
  if command -v esbuild >/dev/null 2>&1; then
    esbuild "supabase/functions/$fn/index.ts" --bundle --format=esm --platform=neutral --target=es2022 --minify --outfile="dist/$fn.js"
  else
    deno bundle --platform=deno --packages=external --format=esm --minify -o "dist/$fn.js" "supabase/functions/$fn/index.ts"
  fi
  test -s "dist/$fn.js"
  printf '%s: %s bytes\n' "$fn" "$(wc -c < "dist/$fn.js" | tr -d ' ')"
done
