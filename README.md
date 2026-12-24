# 本地音乐

一款基于 Electron、React 和 TypeScript 的 Windows 本地音乐播放器，也提供音频剪辑与文件导入工具。

## 功能

- 扫描本地音乐文件夹，读取歌曲信息并管理曲库和歌单
- 播放、搜索、排序歌曲，支持拖动调整手动歌单顺序
- 播放顺序可循环切换为顺序播放、列表循环、单曲循环和随机播放
- 随机模式每轮先打乱队列，播放完一轮后重新洗牌
- 使用 FFmpeg 展示波形、裁剪和拼接音频，并支持淡入淡出
- 通过局域网从手机上传音乐
- 支持从 B 站解析和下载音频
- 支持 KGM 音频解密导入

## 开发环境

- Windows 10 或更新版本
- Node.js 和 npm

克隆项目后，在项目根目录安装依赖并启动开发版：

```powershell
npm install
npm run dev
```

项目内的 `vendor` 目录包含 FFmpeg、FFprobe 和 KGM 解密工具。音频剪辑、KGM 导入及完整打包需要这些工具文件。

## 常用命令

```powershell
npm run dev        # 启动开发版
npm run typecheck  # 检查 TypeScript 类型
npm run build      # 编译主进程、预加载脚本和界面
npm run dist       # 生成 Windows NSIS 安装包
npm run dist:dir   # 生成可直接运行的绿色版目录
```

绿色版入口为 `dist/win-unpacked/本地音乐.exe`。运行时请保留同目录下的其他文件和 `resources` 文件夹。

## 数据位置

绿色版检测到便携数据目录后，会将曲库索引、缓存和设置放在程序目录旁的 `music-data` 中。程序目录不可写或未启用便携模式时，数据会保存在 Windows 用户的应用数据目录。音乐文件本身保留在原位置。

## 主要目录

```text
src/main/       Electron 主进程、本地 API、曲库与音频处理
src/preload/    渲染进程与 Electron 系统能力之间的安全桥梁
src/renderer/   React 界面、播放器和客户端状态
vendor/         FFmpeg、FFprobe 和 KGM 解密工具
```

## 技术栈

Electron、React、TypeScript、Vite、Zustand、Fastify、FFmpeg、WaveSurfer.js。
