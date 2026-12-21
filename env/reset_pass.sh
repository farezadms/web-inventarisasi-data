#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

echo "============================================================"
echo "  SISMI - RESET PASSWORD ADMIN DARURAT"
echo "============================================================"
if [ -x "venv/bin/python" ]; then
  venv/bin/python app.py --reset-admin
else
  python3 app.py --reset-admin
fi
