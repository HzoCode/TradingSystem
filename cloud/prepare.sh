#!/usr/bin/env bash
# Setup and unit tests only. Never access or update the private ledger here.
set -euo pipefail
cd "$(dirname "$0")/.."
python3 -B -c 'from cloud_run import versions; versions()'
python3 -B -m unittest
node test_lab.cjs
node test_annual.cjs
node test_ledger.cjs
