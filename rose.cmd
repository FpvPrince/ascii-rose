@echo off
rem Opens the show full screen in Windows Terminal. Needs Node.js (https://nodejs.org).
rem For a sharper picture press Ctrl and minus a few times. Only this window changes.
where node >nul 2>nul || (echo Node.js is needed: https://nodejs.org & pause & exit /b 1)
where wt >nul 2>nul && (start "" wt -w new -F --title "Rose" node "%~dp0rose.js" %* & exit /b)
node "%~dp0rose.js" %*
