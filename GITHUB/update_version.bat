@echo off
setlocal EnableDelayedExpansion
title SISMI Developer - Push Update ke GitHub
cd /d "%~dp0.."

echo ============================================================
echo   SISMI DEVELOPER - UPLOAD / UPDATE VERSI KE GITHUB
echo ============================================================
echo.

where git >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Git belum terpasang di PC ini!
    echo Silakan unduh Git di https://git-scm.com/downloads lalu coba lagi.
    echo.
    pause
    exit /b 1
)

if not exist ".gitignore" (
    echo [ERROR] File .gitignore tidak ditemukan! Dibatalkan demi keamanan folder data/.
    pause
    exit /b 1
)

set "BRANCH=main"
set "CONF_FILE=GITHUB GET UPDATE\github_repo.conf"

if not exist ".git" (
    echo [INFO] Folder ini belum terhubung dengan Git. Menginisialisasi...
    git init
    git branch -M %BRANCH%
)

set "ORIGIN_URL="
for /f "delims=" %%u in ('git remote get-url origin 2^>nul') do set "ORIGIN_URL=%%u"

if not defined ORIGIN_URL (
    echo.
    echo Masukkan URL Repository GitHub Anda
    echo Contoh: https://github.com/username/SISMI-BMKG.git
    set /p "ORIGIN_URL=URL Repo GitHub: "
    if "!ORIGIN_URL!"=="" (
        echo [BATAL] URL tidak boleh kosong.
        pause
        exit /b 1
    )
    git remote add origin "!ORIGIN_URL!"
    (
        echo # Konfigurasi Repository GitHub SISMI
        echo REPO_URL=!ORIGIN_URL!
        echo BRANCH=%BRANCH%
    ) > "%CONF_FILE%"
    echo [OK] Remote origin & github_repo.conf berhasil disimpan.
)

REM Pastikan folder sensitif tidak pernah masuk staging
git rm -r --cached data >nul 2>&1
git rm -r --cached venv >nul 2>&1
git rm --cached config.local >nul 2>&1
git rm --cached .env >nul 2>&1

echo.
echo Daftar perubahan yang akan di-push ke GitHub:
echo ------------------------------------------------------------
git status -s
echo ------------------------------------------------------------
echo.

set "COMMIT_MSG="
set /p "COMMIT_MSG=Masukkan catatan versi/update (Kosongkan = otomatis): "
if "!COMMIT_MSG!"=="" (
    for /f "usebackq delims=" %%t in (`powershell -NoProfile -Command "Get-Date -Format 'yyyy-MM-dd HH:mm'"`) do set "NOW_TS=%%t"
    set "COMMIT_MSG=Update SISMI (!NOW_TS!)"
)

echo.
echo [1/3] Menambahkan perubahan...
git add -A

echo [2/3] Membuat commit: !COMMIT_MSG!
git commit -m "!COMMIT_MSG!"
if %errorlevel% neq 0 (
    echo [INFO] Tidak ada perubahan baru untuk di-commit.
)

echo [3/3] Mengunggah ke GitHub (branch %BRANCH%)...
git push -u origin %BRANCH%
if %errorlevel% neq 0 (
    echo.
    echo [GAGAL] Push ke GitHub gagal. Pastikan login GitHub/Personal Access Token sudah benar
    echo atau jalankan "git pull --rebase origin %BRANCH%" jika repo di GitHub lebih baru.
    echo.
    pause
    exit /b 1
)

echo.
echo ============================================================
echo   [BERHASIL] Update sudah terunggah ke GitHub!
echo   Repository: !ORIGIN_URL!
echo ============================================================
echo.
pause
exit /b 0
