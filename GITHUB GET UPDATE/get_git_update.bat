@echo off
setlocal EnableDelayedExpansion
title SISMI - Ambil Update Terbaru dari GitHub
cd /d "%~dp0.."

set "APP_DIR=%cd%"
set "CONF_FILE=%APP_DIR%\GITHUB GET UPDATE\github_repo.conf"
set "REPO_URL="
set "BRANCH=main"

echo ============================================================
echo   SISMI - AMBIL UPDATE TERBARU DARI GITHUB
echo   (Folder data/, venv/, dan config.local 100%% AMAN tidak tertimpa)
echo ============================================================
echo.

if exist "%CONF_FILE%" (
    for /f "usebackq tokens=1,* delims==" %%a in ("%CONF_FILE%") do (
        set "K=%%a"
        set "V=%%b"
        if /i "!K!"=="REPO_URL" set "REPO_URL=!V!"
        if /i "!K!"=="BRANCH" if not "!V!"=="" set "BRANCH=!V!"
    )
)

REM Jika punya .git dan git terpasang, coba pakai git pull
if exist ".git" (
    where git >nul 2>&1
    if !errorlevel! equ 0 (
        echo [MODE GIT] Menarik update terbaru lewat git pull...
        git fetch origin !BRANCH!
        git pull --ff-only origin !BRANCH!
        if !errorlevel! equ 0 (
            goto :POST_UPDATE
        )
        echo [INFO] git pull terhambat, beralih ke mode unduh ZIP otomatis...
    )
)

REM MODE ZIP (Bebas tanpa perlu Git terpasang!)
if "!REPO_URL!"=="" (
    echo Masukkan URL Repository GitHub SISMI
    echo Contoh: https://github.com/username/SISMI-BMKG
    set /p "REPO_URL=URL Repo GitHub: "
    if "!REPO_URL!"=="" (
        echo [BATAL] URL repository tidak boleh kosong.
        pause
        exit /b 1
    )
    (
        echo # Konfigurasi Repository GitHub SISMI
        echo REPO_URL=!REPO_URL!
        echo BRANCH=!BRANCH!
    ) > "%CONF_FILE%"
)

REM Bersihkan trailing .git atau / pada URL
set "CLEAN_URL=!REPO_URL!"
if "!CLEAN_URL:~-4!"==".git" set "CLEAN_URL=!CLEAN_URL:~0,-4!"
if "!CLEAN_URL:~-1!"=="/" set "CLEAN_URL=!CLEAN_URL:~0,-1!"

set "ZIP_URL=!CLEAN_URL!/archive/refs/heads/!BRANCH!.zip"
set "TMP_DIR=%APP_DIR%\_tmp_git_update"
set "ZIP_FILE=%TMP_DIR%\update.zip"

echo [MODE ZIP] Mengunduh versi terbaru dari:
echo   !ZIP_URL!
echo.

if exist "%TMP_DIR%" rmdir /s /q "%TMP_DIR%"
mkdir "%TMP_DIR%"

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference='Stop'; " ^
  "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; " ^
  "Invoke-WebRequest -Uri '!ZIP_URL!' -OutFile '!ZIP_FILE!' -UseBasicParsing; " ^
  "Expand-Archive -Path '!ZIP_FILE!' -DestinationPath '!TMP_DIR!\extracted' -Force"

if %errorlevel% neq 0 (
    echo.
    echo [GAGAL] Gagal mengunduh atau mengekstrak update dari GitHub.
    echo Pastikan koneksi internet aktif dan URL repo bersifat publik.
    if exist "%TMP_DIR%" rmdir /s /q "%TMP_DIR%"
    pause
    exit /b 1
)

set "SRC_ROOT="
for /d %%d in ("%TMP_DIR%\extracted\*") do set "SRC_ROOT=%%~fd"
if not defined SRC_ROOT (
    echo [GAGAL] Struktur arsip ZIP tidak valid.
    rmdir /s /q "%TMP_DIR%"
    pause
    exit /b 1
)

echo [INFO] Menyalin file pembaruan (data/, venv/, .env tetap dipertahankan)...
robocopy "!SRC_ROOT!" "%APP_DIR%" /E /XD "data" "venv" ".git" "_tmp_git_update" /XF "config.local" ".env" "github_repo.conf" >nul
set "RC=%errorlevel%"
rmdir /s /q "%TMP_DIR%"

if %RC% geq 8 (
    echo [GAGAL] Terjadi kesalahan saat menyalin file (kode %RC%).
    pause
    exit /b 1
)

:POST_UPDATE
echo.
echo [INFO] Memperbarui dependensi Python jika ada tambahan...
if exist "venv\Scripts\pip.exe" (
    "venv\Scripts\pip.exe" install -q -r requirements.txt
)

echo.
echo ============================================================
echo   [BERHASIL] SISMI telah diperbarui ke versi terbaru!
echo   Database & berkas di folder data/ tetap aman.
echo ============================================================
echo.

set "PORT=5055"
set "SERVER_ACTIVE="
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":%PORT% " ^| findstr "LISTENING"') do set "SERVER_ACTIVE=1"
if defined SERVER_ACTIVE (
    echo [INFO] Server SISMI sedang aktif. Agar update langsung bekerja,
    echo silakan restart server lewat run.bat ^(pilih [2] lalu jalankan lagi^).
    echo.
)

pause
exit /b 0
