# Godot Hub

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/AmmmmmmA/Godot-Hub/actions/workflows/ci.yml/badge.svg)](https://github.com/AmmmmmmA/Godot-Hub/actions/workflows/ci.yml)
[![Platform: Windows x64 · macOS](https://img.shields.io/badge/platform-Windows%20x64%20%7C%20macOS-lightgrey.svg)](#系统要求)
[![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB.svg)](https://tauri.app/)
[![Version](https://img.shields.io/badge/version-0.1.0-orange.svg)](../../releases)

[English](README.md) · **简体中文**

Godot 的引擎库 / 项目库 / 启动器，对齐 Unity Hub 的那套工作流，解决「多版本引擎乱放、项目不知道属于哪个版本」的问题。

Godot 官方没有 hub。引擎最后都散在 `Downloads`、`D:\Godot`、`Program Files` 里，项目打开时还得猜当初用的是哪个版本。Godot Hub 就是干这件事：扫描、安装、标记、启动，让每个项目清楚知道自己属于哪个引擎。

![项目页](docs/screenshots/projects.png)

## 功能

| 模块 | 说明 |
| --- | --- |
| **引擎库** | 扫描 Hub 自己的引擎库以及设置里添加的「引擎搜索目录」（不再隐式扫描 `Downloads` / `Desktop` / `Documents` / `Program Files` / 各磁盘）；用 `_console.exe --version` 探测真实版本 / 通道 / 是否 mono（macOS 直接跑包内 `Godot` 二进制）；支持手动添加 exe / `Godot.app`、设为默认、打开目录、移出列表 |
| **项目库** | 垂直行列表，和 Unity Hub 同一套心智：点整行打开详情抽屉，行尾 `•••` 菜单收纳其余动作（打开详情 / 在资源管理器中显示 / 启动参数 / 从列表移除 / 删除到回收站）。支持拖入或选择 `project.godot`、按根目录递归扫描（固定深度上限、跳过 `.godot` / `.git` / `node_modules`）、按名称 / 路径 / 版本 / 标签搜索、多选批量移除/删除、按默认 / 最近打开 / 名称 / 引擎版本 / 占用空间排序、项目体积显示（不含生成目录）、标签、Git 分支与脏标记、目录缺失检测、`icon.svg` 渲染成封面 |
| **启动器** | 编辑器 / 运行 / 调试三种模式，版本不匹配二次确认，实时日志面板（stdout / stderr），进程树终止，同项目禁止双开 |
| **启动参数** | 每个项目可单独配置命令行参数，三种启动方式都会追加在模式开关之后；按 shell 规则拆分且保留 Windows 路径反斜杠，引号未闭合会拒绝保存，保存前可预览完整 argv |
| **工具链（分平台）** | Windows / macOS / Android / iOS / Web 页签（macOS 宿主才显示 macOS 导出页签，iOS 页签在 macOS 上如实显示 Xcode 是否就绪），只报本平台专属缺失；Godot 编辑器设置按引擎版本逐条列出，支持行级写回 Android SDK 与 JDK 路径；工具栏一个按钮补齐当前页签缺的组件 |
| **模块管理** | 引擎行显示已装模块 chips（Windows / 导出模板 / Android / Gradle / .NET），「管理模块」弹窗按平台 / 工具链分组，逐项列出下载大小与磁盘占用，底部一键把缺的组件入队 |
| **组件下载** | JDK 17（Adoptium）、Android SDK（`cmdline-tools` / `platform-tools` / `build-tools` / `platform`，走 `repository2-3.xml` 直下并预写 license）、Gradle，默认落到 `%LOCALAPPDATA%\GodotHub\components`（macOS 为 `~/Library/Application Support/GodotHub/components`），可改到任意目录 |
| **下载队列** | 并发上限 2，排队 / 下载中 / 校验 / 解压 / 完成 / 失败全阶段可见，支持暂停（字节冻结）、继续（`Range` 续传）、取消、失败重试 |
| **环境体检** | .NET SDK、JDK、Android SDK（只认一个生效根，其它根标为「Godot 不会用」）、导出模板、Gradle wrapper 缓存、Git、磁盘空间；结果缓存 30 秒，切页签不会反复扫盘 |
| **新建项目** | 选引擎版本 + 模板（空白 / 2D / 3D）+ 渲染方式（Forward+ / Mobile / Compatibility，3.x 为 GLES3 / GLES2）+ 是否 C#；生成 `project.godot`、`.gitignore`、可选 `scenes/main.tscn`，自动入库并打开详情 |
| **桌面集成** | 托盘（含最近项目）、单实例、关窗留在托盘、深色主题；启动时自动检查 GitHub Releases，有新版本在顶部提示并前往下载 |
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
- macOS 10.15+（Apple Silicon 与 Intel 通用）
- 从源码运行需要 Node.js 20+ 与 npm

## 下载

安装包（Windows NSIS + 便携版，macOS `.app` / `.dmg`）发布在 [Releases](../../releases) 页面。构建产物未签名，Windows 首次运行 SmartScreen 会提示「更多信息 → 仍要运行」；macOS 首次打开需右键「打开」或在「系统设置 → 隐私与安全性」里放行。

## 从源码运行

```bash
git clone https://github.com/AmmmmmmA/Godot-Hub.git
cd Godot-Hub
npm install
npm run dev        # Tauri 开发窗口 + Vite HMR（:5173）
npm run dev:web    # 只在浏览器里预览界面（没有原生 API）
npm run typecheck  # tsc --noEmit
npm run build      # 按当前系统打包：Windows 为 NSIS 安装包 + 便携 exe，macOS 为 .app + .dmg
```

可选：运行前设置 `GITHUB_TOKEN` 可以抬高 GitHub API 的限流阈值。不设置也能用，清单会走官方归档页（这本来就是默认主源），文件大小显示为「下载后确认」。

## Windows 打包注意

```bash
npm run build            # NSIS 安装包（当前用户安装）+ 便携 exe
npx tauri build --debug  # 同一条流水线，debug 配置，便于快速自测
```

产物在 `src-tauri/target/release/`（`Godot Hub.exe`、`bundle/nsis/*.exe`）。图标用 `npx tauri icon build/icon.png` 一次性生成；`build/icon.ico` 仍保留给便携版 / 快捷方式使用。

安装包默认按当前用户安装（`installMode: currentUser`），NSIS 文案带简体中文与英文两种。

Rust 走 MSVC 链接，所以需要 `rustup default stable-x86_64-pc-windows-msvc` 和可用的 `link.exe`。首次编译要几分钟，之后只重编 `src-tauri/src`。

## macOS 打包注意

macOS 的打包目标在 `src-tauri/tauri.macos.conf.json`（Tauri 会按平台自动合并）：`targets` 为 `app` + `dmg`，图标带 `icons/icon.icns`，最低系统版本 10.15。

```bash
xcode-select --install   # 需要 Command Line Tools 提供的 clang 与系统框架
npm run build            # .app + .dmg，产物在 src-tauri/target/release/bundle/
```

- 引擎统一是 `macos.universal.zip` / `mono_macos.universal.zip`，装好后是 `Godot.app`；Hub 自己管理 `Contents/MacOS/Godot` 的路径、权限位（解压丢了 `+x` 会自动补回）与进程树终止（`pkill -P` + `kill`）。
- JDK 17 取 Adoptium 的 `.tar.gz`（Apple Silicon 为 `aarch64`，Intel 为 `x64`），解压后自动定位到 `Contents/Home`，`JAVA_HOME` 指向它。
- Android SDK 按 `host-os=macosx` 过滤，组件库里的 `adb` / `sdkmanager` / `gradle` 均可直接执行。
- 数据目录遵循 macOS 惯例（见下表）；托盘左键弹菜单、点 Dock 图标可把隐藏的主窗口叫回来。
- `.dmg` 只能在 macOS 上打；在 Windows 上只能对 macOS 目标做语法层面的检查，不能交叉打包。
- 不想本地装 Mac 环境时，可以使用 GitHub Actions：CI 在 Windows 与 macOS 上跑类型检查、`cargo check` 与前端构建；推送 `v*` 标签会触发 `release.yml`，在 macOS runner 上构建通用二进制（Apple Silicon + Intel）`.dmg`，连同 Windows NSIS 安装包一起挂到 Release 草稿。

## 数据位置

| 内容 | Windows | macOS |
| --- | --- | --- |
| 配置与索引 | 默认 `%APPDATA%\GodotHub\godothub.json`，可在设置页更改（自定义位置记录在默认目录的 `data-root.txt`） | 默认 `~/Library/Application Support/GodotHub/godothub.json`，可在设置页更改 |
| 清单与下载缓存 | 跟随配置目录 `store\` | 跟随配置目录 `store/` |
| 引擎安装库 | 默认 `%LOCALAPPDATA%\GodotHub\engines\<slug>\`，可在设置页更改并迁移已有引擎 | 默认 `~/Library/Application Support/GodotHub/engines\<slug>/`，可在设置页更改 |
| 组件库 | 默认 `%LOCALAPPDATA%\GodotHub\components\`，可在设置页改（`settings.componentsRoot`） | 默认 `~/Library/Application Support/GodotHub/components/`，可在设置页改 |
| 导出模板 / 编辑器设置（Godot 配置目录） | 默认 `%APPDATA%\Godot\`，可在设置页更改；迁移时原路径保留目录链接（junction），Godot 无需改动 | 默认 `~/Library/Application Support/Godot/`，可在设置页更改；迁移时原路径保留 symlink |

不会往你的项目目录里写任何东西。

## 已知限制

- Windows x64 与 macOS 已适配；Linux 暂未适配（引擎条目可登记，启动参数与路径未做专门适配）。
- macOS 安装包需要在一台 Mac 或 CI 的 macOS runner 上构建（仓库已配置 `release.yml`），不能在 Windows 上交叉打 `.dmg`。
- 构建产物未签名，SmartScreen 与部分杀软会拦截。
- 还没有应用内一键自更新：启动时会检查 GitHub Releases 并在顶部提示，有新版后仍需打开 Release 页面下载安装包覆盖安装（仓库需先发布公开 Release 才会检测到版本）。
- 编辑器设置多套备份 / 切换、自定义模板、项目分组尚未实现。
- 清单依赖 Godot 的公开接口，取不到时用 6 小时缓存兜底。

## 参与开发

欢迎提 Issue 和 PR，开发环境与代码约定见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可证与商标

MIT，见 [LICENSE](LICENSE)。

Godot Hub 是独立项目，**与 Godot Foundation 无隶属、认可或赞助关系**。*Godot* 与 Godot 徽标是 Godot Foundation 的商标；仓库内 `build/godot-*.png`、`build/godot-icon.svg` 为按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 使用的官方素材。Tauri、React、Rust 依赖等各自保留其许可证。
