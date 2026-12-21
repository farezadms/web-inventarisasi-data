@echo off
title SISMI - Aplikasi & Server Jaringan
cd /d "%~dp0"

set "PORT=5055"
set "APP_DIR=%~dp0"
set "STARTUP_VBS=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\SISMI_Server_AutoStart.vbs"

REM ============================================================
REM CEK APAKAH SERVER SISMI SEDANG AKTIF DI PORT 5055
REM ============================================================
set "SERVER_ACTIVE="
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":%PORT% " ^| findstr "LISTENING"') do (
    set "SERVER_ACTIVE=1"
)

if defined SERVER_ACTIVE goto :ALREADY_RUNNING
goto :START_ALL

:ALREADY_RUNNING
for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "$ip=(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -ne 'WellKnown' } | Select-Object -First 1 -ExpandProperty IPAddress); if(-not $ip){ $ip='127.0.0.1' }; Write-Output $ip"`) do set "LAN_IP=%%i"
cls
echo ============================================================
echo   SERVER SISMI SEDANG AKTIF DI BACKGROUND
echo ============================================================
echo.
echo   Tautan Akses PC ini       : http://127.0.0.1:%PORT%
echo   Tautan Akses PC/HP Lain   : http://%LAN_IP%:%PORT%
echo.
echo   Pilih tindakan:
echo     [1] Buka Jendela Aplikasi SISMI
echo     [2] Matikan Server SISMI (+ Auto-Start)
echo     [3] Batal / Tutup
echo.
set /p "PILIH=Ketik angka (1/2/3) lalu Enter: "
if "%PILIH%"=="1" goto :OPEN_APP_ONLY
if "%PILIH%"=="2" goto :STOP_SERVER
exit /b 0

:OPEN_APP_ONLY
call :LAUNCH_DESKTOP_APP
exit /b 0

:STOP_SERVER
cls
echo ============================================================
echo   MENONAKTIFKAN SERVER SISMI...
echo ============================================================
echo.

if exist "%STARTUP_VBS%" del /f /q "%STARTUP_VBS%" >nul 2>&1

for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":%PORT% " ^| findstr "LISTENING"') do (
    taskkill /F /T /PID %%a >nul 2>&1
)

timeout /t 1 /nobreak >nul

set "STILL_ALIVE="
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":%PORT% " ^| findstr "LISTENING"') do (
    set "STILL_ALIVE=%%a"
)

if defined STILL_ALIVE (
    echo [INFO] Server berjalan dengan hak Administrator. Meminta izin untuk mematikan...
    powershell -NoProfile -Command "Start-Process cmd -Verb RunAs -Wait -ArgumentList '/c for /f \"tokens=5\" %%a in (''netstat -ano ^| findstr \":%PORT% \" ^| findstr \"LISTENING\"'') do taskkill /F /T /PID %%a'"
    timeout /t 1 /nobreak >nul
)

set "FINAL_CHECK="
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":%PORT% " ^| findstr "LISTENING"') do (
    set "FINAL_CHECK=%%a"
)

if defined FINAL_CHECK (
    echo [GAGAL] Server masih aktif pada PID %FINAL_CHECK%.
    echo Silakan klik kanan run.bat lalu pilih Run as administrator.
    echo.
    pause
    exit /b 1
)

echo [OK] Server SISMI telah BENAR-BENAR DINONAKTIFKAN.
echo [OK] Auto-start saat PC menyala juga telah dimatikan.
echo.
echo Klik dua kali run.bat lagi kapan saja untuk menyalakan server.
echo ============================================================
echo.
pause
exit /b 0

:START_ALL
echo ============================================================
echo   SISMI - MENYALAKAN SERVER & APLIKASI
echo ============================================================
echo.

where python >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Python belum terpasang di PC ini!
    echo Silakan pasang Python dari https://www.python.org/downloads/
    echo PENTING: Centang "Add Python to PATH" saat instalasi.
    echo.
    pause
    exit /b 1
)

if not exist "venv\Scripts\python.exe" (
    echo [1/4] Menyiapkan environment Python...
    python -m venv venv
)

echo [2/4] Mengecek library yang dibutuhkan...
if exist "venv\Scripts\python.exe" (
    "venv\Scripts\pip.exe" install -q -r requirements.txt
) else (
    pip install -q -r requirements.txt
)

echo [3/4] Mengecek izin Windows Firewall port %PORT%...
netsh advfirewall firewall show rule name="SISMI Server Port %PORT%" >nul 2>&1
if %errorlevel% neq 0 (
    netsh advfirewall firewall add rule name="SISMI Server Port %PORT%" dir=in action=allow protocol=TCP localport=%PORT% >nul 2>&1
)

set "PY_EXE=pythonw.exe"
if exist "%APP_DIR%venv\Scripts\pythonw.exe" (
    set "PY_EXE=%APP_DIR%venv\Scripts\pythonw.exe"
) else if exist "%APP_DIR%venv\Scripts\python.exe" (
    set "PY_EXE=%APP_DIR%venv\Scripts\python.exe"
) else (
    for /f "delims=" %%p in ('where pythonw.exe 2^>nul') do set "PY_EXE=%%p"
)

echo [4/4] Menyalakan server di background dan mengaktifkan auto-start...
(
    echo Set WshShell = CreateObject^("WScript.Shell"^)
    echo WshShell.CurrentDirectory = "%APP_DIR%"
    echo WshShell.Run """%PY_EXE%"" ""%APP_DIR%app.py"" --lan", 0, False
) > "%STARTUP_VBS%"

wscript.exe "%STARTUP_VBS%"

powershell -NoProfile -Command "$ok=$false; for($i=0;$i -lt 30;$i++){ try{ $r=Invoke-WebRequest -Uri 'http://127.0.0.1:%PORT%/health' -UseBasicParsing -TimeoutSec 2; if($r.StatusCode -eq 200){ $ok=$true; break } } catch {}; Start-Sleep -Milliseconds 500 }; if(-not $ok){ exit 1 }"
if %errorlevel% neq 0 (
    echo.
    echo [PERINGATAN] Server membutuhkan waktu lebih lama atau gagal menyala.
    echo Coba jalankan "python app.py --lan" lewat CMD untuk melihat detailnya.
    echo.
    pause
    exit /b 1
)

REM Buka jendela aplikasi desktop SISMI secara otomatis
call :LAUNCH_DESKTOP_APP

for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "$ip=(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -ne 'WellKnown' } | Select-Object -First 1 -ExpandProperty IPAddress); if(-not $ip){ $ip='127.0.0.1' }; Write-Output $ip"`) do set "LAN_IP=%%i"

cls
echo ============================================================
echo   SISMI AKTIF (APLIKASI + SERVER JARINGAN)
echo ============================================================
echo.
echo   Tautan Akses PC ini       : http://127.0.0.1:%PORT%
echo   Tautan Akses PC/HP Lain   : http://%LAN_IP%:%PORT%
echo.
echo   Status Auto-Start         : AKTIF otomatis walau PC direstart
echo   Cara Mematikan Server     : Klik dua kali run.bat lagi lalu pilih [2]
echo.
echo   Anda bebas menutup jendela CMD ini, server tetap berjalan.
echo ============================================================
echo.
pause
exit /b 0

:LAUNCH_DESKTOP_APP
set "PY_GUI=pythonw.exe"
if exist "%APP_DIR%venv\Scripts\pythonw.exe" (
    set "PY_GUI=%APP_DIR%venv\Scripts\pythonw.exe"
) else if exist "%APP_DIR%venv\Scripts\python.exe" (
    set "PY_GUI=%APP_DIR%venv\Scripts\python.exe"
)
start "" "%PY_GUI%" "%APP_DIR%desktop_app.py"
goto :eof
