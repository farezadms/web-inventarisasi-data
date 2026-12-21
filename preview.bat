@echo off
chcp 65001 >nul
title SISMI BMKG - Preview Online
cd /d "%~dp0"

echo ============================================================
echo   SISMI BMKG - MODE PREVIEW ONLINE
echo ============================================================
echo.

where python >nul 2>&1
if errorlevel 1 goto :no_python

echo [1/3] Mengecek server SISMI di port 5055...
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:5055/health' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }"
if errorlevel 1 goto :start_server
echo       Server SISMI sudah aktif.
goto :check_cf

:start_server
echo       Menjalankan server SISMI di latar belakang...
start "SISMI Server - Jangan Tutup" /min cmd /c "cd /d ""%~dp0"" && python app.py"
timeout /t 3 /nobreak >nul

:check_cf
set "CF_EXE=%~dp0cloudflared.exe"
if exist "%CF_EXE%" goto :run_tunnel

where cloudflared >nul 2>&1
if not errorlevel 1 (
    set "CF_EXE=cloudflared"
    goto :run_tunnel
)

echo [2/3] Mengunduh Cloudflare Tunnel - hanya sekali saat pertama kali...
curl -L -o "%CF_EXE%" "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
if exist "%CF_EXE%" goto :run_tunnel

echo       Mencoba unduh via PowerShell...
powershell -NoProfile -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -Uri 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile '%CF_EXE%'"
if not exist "%CF_EXE%" goto :cf_fail

:run_tunnel
set "CF_EMPTY_CFG=%TEMP%\sismi_cf_quick_empty.yml"
echo # quick tunnel > "%CF_EMPTY_CFG%"

echo.
echo [3/3] Membuka domain publik sementara HTTPS...
echo ------------------------------------------------------------
echo   TUNGGU BEBERAPA DETIK, LALU SALIN LINK HTTPS YANG MUNCUL
echo   Format: https://xxxx-xxxx.trycloudflare.com
echo   JANGAN TUTUP JENDELA INI SELAMA PRESENTASI BERLANGSUNG.
echo ------------------------------------------------------------
echo.

"%CF_EXE%" tunnel --config "%CF_EMPTY_CFG%" --no-autoupdate --http-host-header 127.0.0.1:5055 --url http://127.0.0.1:5055

echo.
echo Preview dihentikan.
pause
exit /b 0

:no_python
echo [ERROR] Python tidak ditemukan. Pastikan Python sudah terpasang.
pause
exit /b 1

:cf_fail
echo [ERROR] Gagal mengunduh cloudflared.exe. Periksa koneksi internet Anda.
pause
exit /b 1
