#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

echo "============================================================"
echo "  SISMI DEVELOPER - UPLOAD / UPDATE VERSI KE GITHUB"
echo "============================================================"

if ! command -v git >/dev/null 2>&1; then
  echo "[ERROR] Git belum terpasang. Install git terlebih dahulu."
  exit 1
fi

if [ ! -f ".gitignore" ]; then
  echo "[ERROR] File .gitignore tidak ditemukan! Dibatalkan demi keamanan folder data/."
  exit 1
fi

BRANCH="main"
CONF_FILE="GITHUB GET UPDATE/github_repo.conf"

if [ ! -d ".git" ]; then
  echo "[INFO] Menginisialisasi repository Git..."
  git init
  git branch -M "$BRANCH"
fi

ORIGIN_URL=$(git remote get-url origin 2>/dev/null || true)
if [ -z "$ORIGIN_URL" ]; then
  echo ""
  echo "Masukkan URL Repository GitHub Anda"
  echo "Contoh: https://github.com/username/SISMI-BMKG.git"
  read -r -p "URL Repo GitHub: " ORIGIN_URL
  if [ -z "$ORIGIN_URL" ]; then
    echo "[BATAL] URL tidak boleh kosong."
    exit 1
  fi
  git remote add origin "$ORIGIN_URL"
  cat > "$CONF_FILE" <<EOF
# Konfigurasi Repository GitHub SISMI
REPO_URL=${ORIGIN_URL}
BRANCH=${BRANCH}
EOF
  echo "[OK] Remote origin & github_repo.conf berhasil disimpan."
fi

# Pastikan data/, venv/, .env tidak pernah ikut ke GitHub
git rm -r --cached data >/dev/null 2>&1 || true
git rm -r --cached venv >/dev/null 2>&1 || true
git rm --cached config.local >/dev/null 2>&1 || true
git rm --cached .env >/dev/null 2>&1 || true

echo ""
echo "Daftar perubahan yang akan di-push:"
echo "------------------------------------------------------------"
git status -s
echo "------------------------------------------------------------"
read -r -p "Masukkan catatan versi/update (Enter = otomatis): " COMMIT_MSG
if [ -z "$COMMIT_MSG" ]; then
  COMMIT_MSG="Update SISMI ($(date '+%Y-%m-%d %H:%M'))"
fi

echo "[1/3] Menambahkan perubahan..."
git add -A

echo "[2/3] Membuat commit: $COMMIT_MSG"
git commit -m "$COMMIT_MSG" || echo "[INFO] Tidak ada perubahan baru untuk di-commit."

echo "[3/3] Mengunggah ke GitHub (branch $BRANCH)..."
git push -u origin "$BRANCH"

echo ""
echo "============================================================"
echo "  [BERHASIL] Update sudah terunggah ke GitHub!"
echo "  Repository: $ORIGIN_URL"
echo "============================================================"
