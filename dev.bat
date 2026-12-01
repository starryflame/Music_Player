@echo off
chcp 65001 >nul
cd /d "%~dp0"
set ELECTRON_RUN_AS_NODE=

echo ============================================
echo   本地音乐 - 开发模式
echo   改代码保存后界面会自动刷新
echo   关掉这个窗口就退出程序
echo ============================================
echo.

if not exist node_modules (
  echo 首次运行，正在安装依赖（可能要几分钟）...
  call npm install --registry=https://registry.npmmirror.com
)

call npm run dev

echo.
echo 程序已退出。
pause
