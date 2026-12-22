#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

PORT="${SISMI_PORT:-5055}"

find_python() {
  for cmd in python3 python; do
    if command -v "$cmd" >/dev/null 2>&1; then
      if "$cmd" -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)" >/dev/null 2>&1; then
        echo "$cmd"
        return 0
      fi
    fi
  done
  return 1
}

install_python_if_missing() {
  echo "[INFO] Python 3.10+ belum terdeteksi. Mencoba instalasi otomatis..."
  if command -v apt-get >/dev/null 2>&1; then
    sudo apt-get update && sudo apt-get install -y python3 python3-venv python3-pip
  elif command -v dnf >/dev/null 2>&1; then
    sudo dnf install -y python3 python3-pip
  elif command -v pacman >/dev/null 2>&1; then
    sudo pacman -Sy --noconfirm python python-pip
  elif command -v brew >/dev/null 2>&1; then
    brew install python
  else
    echo "[ERROR] Tidak dapat menginstal Python otomatis di OS ini. Instal Python 3.10+ secara manual."
    exit 1
  fi
}

PY_BIN="$(find_python || true)"
if [ -z "$PY_BIN" ]; then
  install_python_if_missing
  PY_BIN="$(find_python || true)"
  if [ -z "$PY_BIN" ]; then
    echo "[ERROR] Python 3.10+ masih belum terdeteksi setelah instalasi."
    exit 1
  fi
fi

if [ ! -x "venv/bin/python" ]; then
  echo "[1/3] Menyiapkan environment Python (venv)..."
  "$PY_BIN" -m venv venv
fi

echo "[2/3] Mengecek dan menginstal dependensi..."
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
