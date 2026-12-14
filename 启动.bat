@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动 QQ 群多群查重工具（纯只读模式）...
start "" "http://127.0.0.1:3088"
node server.js
if errorlevel 1 pause
