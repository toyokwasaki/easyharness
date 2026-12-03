@echo off
setlocal
set EASYHARNESS_PORTABLE=1
if exist "%~dp0node\node.exe" (
  "%~dp0node\node.exe" "%~dp0launcher.mjs" %*
) else (
  node "%~dp0launcher.mjs" %*
)
