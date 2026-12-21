#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

PORT="${SISMI_PORT:-5055}"
PY_BIN=""
if command -v python3 >/dev/null 2>&1; then
  PY_BIN="python3"
elif command -v python >/dev/null 2>&1; then
  PY_BIN="python"
else
  echo "[ERROR] Python 3 belum terpasang. Install Python 3 terlebih dahulu."
  exit 1
fi

if [ ! -x "venv/bin/python" ]; then
  echo "[1/3] Menyiapkan environment Python (venv)..."
  "$PY_BIN" -m venv venv
fi

echo "[2/3] Mengecek dependensi..."
venv/bin/pip install -q -r requirements.txt

LAN_IP=$(hostname -I 2>/dev/null | awk '{print $1}' || ipconfig getifaddr en0 2>/dev/null || echo "127.0.0.1")
[ -z "$LAN_IP" ] && LAN_IP="127.0.0.1"

echo "============================================================"
echo "  SISMI SERVER JARINGAN AKTIF (Linux / macOS)"
echo "============================================================"
echo "  Akses Lokal   : http://127.0.0.1:${PORT}"
echo "  Akses LAN/HP  : http://${LAN_IP}:${PORT}"
echo "  Tekan Ctrl+C untuk menghentikan server."
echo "============================================================"

if command -v xdg-open >/dev/null 2>&1; then
  (sleep 2 && xdg-open "http://127.0.0.1:${PORT}" >/dev/null 2>&1) &
elif command -v open >/dev/null 2>&1; then
  (sleep 2 && open "http://127.0.0.1:${PORT}" >/dev/null 2>&1) &
fi

exec venv/bin/python app.py --lan
