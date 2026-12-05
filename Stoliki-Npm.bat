@echo off
rem Runs any npm command with the Stoliki tools on PATH, for example:
rem   Stoliki-Npm.bat run db:generate
rem   Stoliki-Npm.bat run cli -- --help
setlocal
cd /d "%~dp0"
call scripts\windows-tools.bat || (pause & exit /b 1)
call npm %*
set "CODE=%errorlevel%"
if defined STOLIKI_PAUSE pause
exit /b %CODE%
