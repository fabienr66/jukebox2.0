@echo off
echo.
echo  Jukezer — Titres complets via YouTube
echo.
start "" python server.py
timeout /t 2 /nobreak >nul
start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" --autoplay-policy=no-user-gesture-required --kiosk http://localhost:3000/animation.html

