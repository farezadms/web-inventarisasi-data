#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

APP_DIR="$(pwd)"
CONF_FILE="$APP_DIR/GITHUB GET UPDATE/github_repo.conf"
REPO_URL=""
BRANCH="main"

echo "============================================================"
echo "  SISMI - AMBIL UPDATE TERBARU DARI GITHUB (Linux / macOS)"
echo "  (Folder data/, venv/, dan config.local 100% AMAN tidak tertimpa)"
echo "============================================================"
echo ""

if [ -f "$CONF_FILE" ]; then
  while IFS='=' read -r k v; do
    k="$(echo "$k" | xargs || true)"
    v="$(echo "${v:-}" | xargs || true)"
    [ "$k" = "REPO_URL" ] && [ -n "$v" ] && REPO_URL="$v"
    [ "$k" = "BRANCH" ] && [ -n "$v" ] && BRANCH="$v"
  done < "$CONF_FILE"
fi

# Mode A: Jika hasil git clone dan git tersedia
if [ -d ".git" ] && command -v git >/dev/null 2>&1; then
  echo "[MODE GIT] Menarik update terbaru lewat git pull..."
  if git fetch origin "$BRANCH" && git pull --ff-only origin "$BRANCH"; then
    [ -x "venv/bin/pip" ] && venv/bin/pip install -q -r requirements.txt
    echo "[BERHASIL] SISMI berhasil diperbarui via Git!"
    exit 0
  fi
  echo "[INFO] git pull terhambat, beralih ke mode unduh ZIP otomatis..."
fi

# Mode B: Unduh ZIP langsung (tidak butuh Git!)
if [ -z "$REPO_URL" ]; then
  echo "Masukkan URL Repository GitHub SISMI"
  echo "Contoh: https://github.com/username/SISMI-BMKG"
  read -r -p "URL Repo GitHub: " REPO_URL
  if [ -z "$REPO_URL" ]; then
    echo "[BATAL] URL repository tidak boleh kosong."
    exit 1
  fi
  cat > "$CONF_FILE" <<EOF
# Konfigurasi Repository GitHub SISMI
REPO_URL=${REPO_URL}
BRANCH=${BRANCH}
EOF
fi

CLEAN_URL="${REPO_URL%.git}"
CLEAN_URL="${CLEAN_URL%/}"
ZIP_URL="${CLEAN_URL}/archive/refs/heads/${BRANCH}.zip"
TMP_DIR="$APP_DIR/_tmp_git_update"
ZIP_FILE="$TMP_DIR/update.zip"

echo "[MODE ZIP] Mengunduh versi terbaru dari:"
echo "  $ZIP_URL"
rm -rf "$TMP_DIR"
mkdir -p "$TMP_DIR/extracted"

if command -v curl >/dev/null 2>&1; then
  curl -fsSL "$ZIP_URL" -o "$ZIP_FILE"
elif command -v wget >/dev/null 2>&1; then
  wget -qO "$ZIP_FILE" "$ZIP_URL"
else
  echo "[ERROR] Butuh curl atau wget untuk mengunduh update."
  rm -rf "$TMP_DIR"
  exit 1
fi

python3 - "$ZIP_FILE" "$TMP_DIR/extracted" <<'PY'
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "r") as zf:
    zf.extractall(sys.argv[2])
PY

SRC_ROOT=$(find "$TMP_DIR/extracted" -mindepth 1 -maxdepth 1 -type d | head -n 1)
if [ -z "$SRC_ROOT" ]; then
  echo "[GAGAL] Struktur arsip ZIP tidak valid."
  rm -rf "$TMP_DIR"
  exit 1
fi

echo "[INFO] Menyalin file pembaruan (data/, venv/, .env tetap aman)..."
python3 - "$SRC_ROOT" "$APP_DIR" <<'PY'
import os, sys, shutil
src, dst = sys.argv[1], sys.argv[2]
SKIP_DIRS = {"data", "venv", ".git", "_tmp_git_update"}
SKIP_FILES = {"config.local" ".env", "github_repo.conf"}
for root, dirs, files in os.walk(src):
    rel = os.path.relpath(root, src)
    parts = [] if rel == "." else rel.split(os.sep)
    if parts and parts[0] in SKIP_DIRS:
        dirs[:] = []
        continue
    dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
    target_dir = dst if rel == "." else os.path.join(dst, rel)
    os.makedirs(target_dir, exist_ok=True)
    for fn in files:
        if fn in SKIP_FILES:
            continue
        shutil.copy2(os.path.join(root, fn), os.path.join(target_dir, fn))
PY

rm -rf "$TMP_DIR"
chmod +x "$APP_DIR/run.sh" "$APP_DIR/tools/reset_pass.sh" "$APP_DIR/GITHUB/update_version.sh" "$APP_DIR/GITHUB GET UPDATE/get_git_update.sh" 2>/dev/null || true

if [ -x "venv/bin/pip" ]; then
  echo "[INFO] Memperbarui dependensi Python..."
  venv/bin/pip install -q -r requirements.txt
fi

echo ""
echo "============================================================"
echo "  [BERHASIL] SISMI telah diperbarui ke versi terbaru!"
echo "  Database & berkas di folder data/ tetap aman."
echo "============================================================"
