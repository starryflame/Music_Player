@echo off
chcp 65001 >nul
cd /d "%~dp0"
set ELECTRON_RUN_AS_NODE=
set ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/
set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/

echo ============================================
echo   本地音乐 - 打包 exe
echo   产物在 dist 目录下
echo ============================================
echo.

call npm run dist

echo.
echo 打包结束。dist 目录里的「本地音乐-0.1.0.exe」就是免安装版。
pause
