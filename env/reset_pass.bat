@echo off
title SISMI - Reset Password Admin Darurat
cd /d "%~dp0.."

echo ============================================================
echo   SISMI - RESET PASSWORD ADMIN DARURAT
echo ============================================================
echo.
if exist "venv\Scripts\python.exe" (
    "venv\Scripts\python.exe" app.py --reset-admin
) else (
    python app.py --reset-admin
)
echo.
pause
