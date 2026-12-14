#!/usr/bin/env bash
# The checks that prove this project works: typecheck, unit tests, and the end-to-end
# script that walks the demo path in a real browser against the deployed app and its real
# API (BASE_URL, default the dev deploy preview), recording a screen video.
# No check here spends AI Gateway credits; tests/setter-live is run by hand on deploys.
set -euo pipefail
cd "$(dirname "$0")"

npx tsc -b
npx vitest run tests
npx playwright test

# Evidence labels: once evidence/EVAL_PLAN.md exists, the public text (README, submission text,
# video script) must label every evidence claim for its kind.
if [ -f evidence/EVAL_PLAN.md ] && [ -f evidence_lint.py ]; then
  python3 -I evidence_lint.py
fi
echo "check.sh: all checks passed"
