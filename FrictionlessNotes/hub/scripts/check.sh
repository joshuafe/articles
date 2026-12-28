#!/bin/sh
# Local tests only. No project credentials, network service or live ledger.
set -eu
cd "$(dirname "$0")/.."
if [ ! -d tests/node_modules/@electric-sql/pglite ]; then
  npm ci --prefix tests --ignore-scripts --no-fund --no-audit
fi
deno task check
deno task test
deno task bundle
python3 -B -m unittest -v clients.test_bridge
python3 -B -m unittest discover -s tests -p 'test_*.py'
npm test --prefix tests
node --test clients/claude-desktop/test.cjs
python3 -B -m unittest -v clients.configs.test_configs
