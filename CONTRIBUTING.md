# 参与开发

感谢你愿意花时间。这个项目只有一个人在做，任何 Issue、复现信息、PR 都有用。

## 环境

- Windows 10 / 11 x64，或 macOS 10.15+（Apple Silicon / Intel 通用）
- Node.js 20+，npm 10+
- Rust stable：Windows 用 MSVC 工具链 + Visual Studio Build Tools 的「使用 C++ 的桌面开发」；macOS 用 Xcode Command Line Tools（`xcode-select --install`）
- Windows 首次还需要 WebView2 Runtime（Win11 自带，Win10 一般也有）
- 可选：本机装一个 Godot 4.x（Windows 含 `_console.exe`，macOS 为 `Godot.app`），方便验证引擎探测与启动

```bash
npm install
npm run dev        # Tauri 开发窗口 + Vite HMR，改 Rust 会自动重编重启
npm run typecheck  # tsc --noEmit，PR 前必跑
npm run build      # release 编译：Windows 出 NSIS 安装包，macOS 出 .app + .dmg（src-tauri/target/release）
```

## 代码结构

```
src/
  renderer/        React 18 + 手写 CSS，页面在 src/renderer/src/pages
    src/api.ts     把 Tauri 的 invoke / listen 包装成 window.api，形状与旧 preload 一致
  shared/          渲染层与 Rust 共用的类型、语言词典、纯函数解析器
src-tauri/
  src/
    lib.rs         插件、全局状态、托盘、窗口事件、命令注册
    commands/      #[tauri::command] 入口，按域拆分：engines / projects / install / launch / env / settings，mod.rs 统一 re-export
    jobs.rs        下载任务队列（并发 2、暂停 / 续传 / 取消）
    download.rs    断点续传、sha256 校验、解压
    install.rs     引擎与组件安装流水线
    catalog.rs     清单来源（godot / adoptium / android / gradle）
    engines.rs     引擎定位与 --version 探测
    projects.rs    项目扫描、新建、Git 信息
    launch.rs      启动器与进程树管理
    envcheck.rs    工具链体检
    godot_settings.rs  Godot 编辑器设置（Android SDK / JDK 路径）
    db.rs / paths.rs / model.rs / sys.rs / i18n*.rs  存储、目录、类型、系统调用、文案
  tauri.conf.json        窗口、打包（Windows NSIS）、图标、CSP
  tauri.macos.conf.json  macOS 专属打包配置（app + dmg、icon.icns），Tauri 按平台自动合并
  capabilities/          给前端的最小权限声明
```

约定：

- **渲染层不直接调 Tauri 命令**。需要新能力时，先在 `src-tauri/src/commands/` 对应域的子模块里加 `#[tauri::command]`（在 `mod.rs` re-export）并在 `lib.rs` 的 `invoke_handler` 里注册，再到 `src/renderer/src/api.ts` 补一层 `call(...)`，最后补 `src/shared/types.ts` 的类型。
- **渲染层数据与视图分离**：后端状态、事件订阅与业务动作放 `src/renderer/src/state/useGodotHub.ts`，`App.tsx` 只保留页面骨架与纯视图状态（路由、弹窗开关）。
- 文件系统写操作一律走 `src-tauri/src/paths.rs` 里的目录常量，不要拼绝对路径（那里按 `cfg(windows)` / `cfg(target_os = "macos")` 给出 APPDATA 与 `~/Library/Application Support` 两套目录）；组件子目录用 `jdk_dir()` / `gradle_dir()` / `android_sdk_dir()`，不要手拼 `join("jdk")`。
- **跨平台代码别写死平台细节**：PATH 拼接用 `std::env::join_paths` / `split_paths`，路径用 `Path::join`；`.exe`、`adb`、`gradle.bat` 这类文件名、托盘 / Dock 行为、对话框过滤器都用 `#[cfg(...)]` 分开；前端用 `env.platform` 决定路径分隔符与页签，不要直接拼 `\\`。
- 删除用户数据（项目目录、引擎目录）必须走回收站（`trash::delete`），并且先做路径校验，拒绝磁盘根和库外路径。
- 解析类逻辑（`project.godot`、资产名、`--version` 输出）纯函数优先：前端共用的放 `src/shared/parsers.ts`，后端要用的放 `src-tauri/src/parsers.rs`。
- 注释和界面文案用中文；标识符、日志 key 用英文。后端文案统一走 `i18n::t(...)`，中文原文即 key，英文表由 `scripts/gen-i18n-table.cjs` 从 `src/shared/i18n.ts` 生成。

## 代码风格

没有 ESLint / Prettier，靠约定：

- 2 空格缩进，单引号，**不写分号**
- TypeScript `strict: true`，不要用 `any` 绕过类型；确实需要时写明原因
- 组件一个文件一个，文件名 PascalCase；工具函数 camelCase
- 提交信息用 `feat: / fix: / docs: / refactor: / chore:` 前缀，正文写清「改了什么、为什么」

## 提交 PR 前

1. `npm run typecheck` 通过，`cargo check --manifest-path src-tauri/Cargo.toml` 无错误
2. `npm run dev` 起来点一遍改动的入口，确认没有回归
3. 涉及下载 / 安装的改动，说明你验证到哪一步（能贴任务面板截图最好）
4. 不要把 `src-tauri/target/`、`dist/`、截图临时文件塞进 PR

## 报告问题

请带上：系统版本（Windows 或 macOS）、Godot Hub 版本、复现步骤、期望行为、实际行为，以及配置文件里相关的那一段（Windows 为 `%APPDATA%\GodotHub\godothub.json`，macOS 为 `~/Library/Application Support/GodotHub/godothub.json`；**贴之前删掉里面的个人路径**）。
