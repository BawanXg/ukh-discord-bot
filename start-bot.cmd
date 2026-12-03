@echo off
title UKH Reminder Bot
cd /d "%~dp0"
:loop
node reminder-bot.js
echo Bot stopped. Restarting in 10 seconds... (close this window to stop)
timeout /t 10 /nobreak >nul
goto loop
