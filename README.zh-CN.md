# Godot Hub

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Platform: Windows x64](https://img.shields.io/badge/platform-Windows%20x64-lightgrey.svg)](#系统要求)
[![Electron](https://img.shields.io/badge/Electron-33-47848F.svg)](https://www.electronjs.org/)
[![Version](https://img.shields.io/badge/version-0.1.0-orange.svg)](../../releases)

[English](README.md) · **简体中文**

Godot 的引擎库 / 项目库 / 启动器，对齐 Unity Hub 的那套工作流，解决「多版本引擎乱放、项目不知道属于哪个版本」的问题。

Godot 官方没有 hub。引擎最后都散在 `Downloads`、`D:\Godot`、`Program Files` 里，项目打开时还得猜当初用的是哪个版本。Godot Hub 就是干这件事：扫描、安装、标记、启动，让每个项目清楚知道自己属于哪个引擎。

![项目页](docs/screenshots/projects.png)

## 功能

| 模块 | 说明 |
| --- | --- |
| **引擎库** | 扫描引擎安装库、`Downloads`、`Desktop`、`Documents`、`Program Files` 以及各磁盘根下的 `Godot` 目录；用 `_console.exe --version` 探测真实版本 / 通道 / 是否 mono；支持手动添加 exe、设为默认、打开目录、移出列表 |
| **项目库** | 垂直行列表，和 Unity Hub 同一套心智：点整行打开详情抽屉，行尾 `•••` 菜单收纳其余动作（打开详情 / 在资源管理器中显示 / 启动参数 / 从列表移除 / 删除到回收站）。支持拖入或选择 `project.godot`、按根目录递归扫描（跳过 `.godot` / `.git` / `node_modules`）、按名称 / 路径 / 版本 / 标签搜索、标签、Git 分支与脏标记、目录缺失检测、`icon.svg` 渲染成封面 |
| **启动器** | 编辑器 / 运行 / 调试三种模式，版本不匹配二次确认，实时日志面板（stdout / stderr），进程树终止，同项目禁止双开 |
| **启动参数** | 每个项目可单独配置命令行参数，三种启动方式都会追加在模式开关之后；按 shell 规则拆分且保留 Windows 路径反斜杠，引号未闭合会拒绝保存，保存前可预览完整 argv |
| **工具链（分平台）** | Windows / Android / iOS / Web 四个页签，只报本平台专属缺失；Godot 编辑器设置按引擎版本逐条列出，支持行级写回 Android SDK 与 JDK 路径；工具栏一个按钮补齐当前页签缺的组件 |
| **模块管理** | 引擎行显示已装模块 chips（Windows / 导出模板 / Android / Gradle / .NET），「管理模块」弹窗按平台 / 工具链分组，逐项列出下载大小与磁盘占用，底部一键把缺的组件入队 |
| **组件下载** | JDK 17（Adoptium）、Android SDK（`cmdline-tools` / `platform-tools` / `build-tools` / `platform`，走 `repository2-3.xml` 直下并预写 license）、Gradle，默认落到 `%LOCALAPPDATA%\GodotHub\components`，可改到任意盘 |
| **下载队列** | 并发上限 2，排队 / 下载中 / 校验 / 解压 / 完成 / 失败全阶段可见，支持暂停（字节冻结）、继续（`Range` 续传）、取消、失败重试 |
| **环境体检** | .NET SDK、JDK、Android SDK（只认一个生效根，其它根标为「Godot 不会用」）、导出模板、Gradle wrapper 缓存、Git、磁盘空间；结果缓存 30 秒，切页签不会反复扫盘 |
| **新建项目** | 选引擎版本 + 模板（空白 / 2D / 3D）+ 渲染方式（Forward+ / Mobile / Compatibility，3.x 为 GLES3 / GLES2）+ 是否 C#；生成 `project.godot`、`.gitignore`、可选 `scenes/main.tscn`，自动入库并打开详情 |
| **桌面集成** | 托盘（含最近项目）、单实例、关窗留在托盘、深色主题 |
| **界面语言** | 简体中文 / English，设置页切换后整页立即生效（含弹窗、错误提示与主进程文案）；首次启动按系统语言自动选择 |

### 截图

| 行尾操作菜单 | 启动参数 |
| --- | --- |
| ![行尾菜单](docs/screenshots/project-menu.png) | ![启动参数](docs/screenshots/launch-args.png) |

分平台工具链页签，每个页签只报自己的缺失：

![工具链](docs/screenshots/toolchains.png)

### 启动参数怎么用

参数按项目保存，三种启动方式都会带上：

```text
godot --path D:\GodotProjects\MyGame -e --verbose --fixed-fps 60
godot --path D:\GodotProjects\MyGame     --headless --main-pack "D:\build\game.pck"
```

带空格的参数用双引号包住；拆分时只把双引号内的 `\"` 当转义，其它反斜杠原样保留，所以 Windows 路径不会被吃掉。引号没闭合时保存会被拦下，不会静默拼出一条错命令。

## 系统要求

- Windows 10 / 11，x64
- 从源码运行需要 Node.js 20+ 与 npm

## 下载

安装包（NSIS + 便携版）发布在 [Releases](../../releases) 页面。构建产物未签名，首次运行 Windows SmartScreen 会提示，「更多信息 → 仍要运行」即可。

## 从源码运行

```bash
git clone https://github.com/AmmmmmmA/Godot-Hub.git
cd Godot-Hub
npm install
npm run dev        # 开发模式
npm run typecheck  # 类型检查（三份 tsconfig）
npm run build      # 打包到 out/
npm run dist       # 生成 NSIS 安装包 + 便携版（release/）
```

可选：运行前设置 `GITHUB_TOKEN` 可以抬高 GitHub API 的限流阈值。不设置也能用，清单会走官方归档页（这本来就是默认主源），文件大小显示为「下载后确认」。

## Windows 打包注意

账户没有符号链接权限时，electron-builder 解压 `winCodeSign` 会因里面的 macOS dylib 符号链接失败。用三步绕开：

```bash
npx electron-builder --win dir --config.win.signAndEditExecutable=false --publish never
# 手工写入图标 / 版本信息（rcedit 在 electron-builder 缓存里）
"$LOCALAPPDATA\electron-builder\Cache\winCodeSign\*\rcedit-x64.exe" `
  release\win-unpacked\"Godot Hub.exe" --set-icon build\icon.ico `
  --set-file-version 0.1.0.0 --set-product-version 0.1.0.0 `
  --set-version-string ProductName "Godot Hub"
npx electron-builder --win nsis portable --prepackaged release\win-unpacked `
  --config.win.signAndEditExecutable=false --publish never
```

`build/icon.ico` 由 `scripts/make-icon-ico.ps1` 从 `build/icon-{16..256}.png` 合成。

## 数据位置

| 内容 | 路径 |
| --- | --- |
| 配置与索引 | `%APPDATA%\GodotHub\godothub.json` |
| 清单与下载缓存 | `%APPDATA%\GodotHub\store\` |
| 引擎安装库 | `%LOCALAPPDATA%\GodotHub\engines\<slug>\` |
| 组件库 | 默认 `%LOCALAPPDATA%\GodotHub\components\`，可在设置页改盘（`settings.componentsRoot`） |
| 导出模板 | `%APPDATA%\Godot\export_templates\<version>\`（Godot 自身硬编码） |

不会往你的项目目录里写任何东西。

## 已知限制

- 目前只处理 Windows x64 的启动与路径；Linux / macOS 的引擎条目可登记，但启动参数未适配。
- 构建产物未签名，SmartScreen 与部分杀软会拦截。
- 还没有应用内自动更新，新版本需要到 Releases 下载覆盖安装。
- 编辑器设置多套备份 / 切换、自定义模板、项目分组排序尚未实现。
- 清单依赖 Godot 的公开接口，取不到时用 6 小时缓存兜底。

## 参与开发

欢迎提 Issue 和 PR，开发环境与代码约定见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可证与商标

MIT，见 [LICENSE](LICENSE)。

Godot Hub 是独立项目，**与 Godot Foundation 无隶属、认可或赞助关系**。*Godot* 与 Godot 徽标是 Godot Foundation 的商标；仓库内 `build/godot-*.png`、`build/godot-icon.svg` 为按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 使用的官方素材。Electron、React 等依赖各自保留其许可证。
