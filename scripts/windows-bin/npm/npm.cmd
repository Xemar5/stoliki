@echo off
rem Runs the portable npm (%LOCALAPPDATA%\stoliki-tools\package) with the node on PATH (see scripts\windows-tools.bat).
node "%LOCALAPPDATA%\stoliki-tools\package\bin\npm-cli.js" %*
