# 参与开发

感谢你愿意花时间。这个项目只有一个人在做，任何 Issue、复现信息、PR 都有用。

## 环境

- Windows 10 / 11 x64（这是唯一被支持的平台）
- Node.js 20+，npm 10+
- 可选：本机装一个 Godot 4.x（含 `_console.exe`），方便验证引擎探测与启动

```bash
npm install
npm run dev        # electron-vite 开发模式，改主进程会自动重启
npm run typecheck  # tsc 三份配置，PR 前必跑
npm run build      # 只打包不生成安装包
```

## 代码结构

```
src/
  main/       主进程：窗口、托盘、IPC、下载、安装、启动、扫描
    catalog/  清单来源（godot / adoptium / android / gradle）
    download/ 任务队列与断点续传
    engines/  引擎定位与 --version 探测
    env/      工具链体检
    install/  安装流水线与组件定义
    launch/   启动器与进程树管理
    projects/ 项目扫描与新建
  preload/    contextBridge 白名单，渲染进程只能看到这里暴露的 api
  renderer/   React 18 + 手写 CSS，页面在 src/pages
  shared/     主进程与渲染进程共用的类型、解析器
```

约定：

- **渲染进程不直接 `require('electron')`**。需要新能力时，先加 `src/main/ipc.ts` 的 handler，再在 `src/preload/index.ts` 加进 `api`，最后补 `src/shared/types.ts` 的类型。
- 文件系统写操作一律走 `src/main/paths.ts` 里的目录常量，不要拼绝对路径。
- 删除用户数据（项目目录、引擎目录）必须走回收站（`shell.trashItem`），并且先做路径校验，拒绝磁盘根和库外路径。
- 解析类逻辑（`project.godot`、资产名、`--version` 输出）放在 `src/shared/parsers.ts`，保持纯函数，方便直接跑用例。
- 注释和界面文案用中文；标识符、日志 key 用英文。

## 代码风格

没有 ESLint / Prettier，靠约定：

- 2 空格缩进，单引号，**不写分号**
- TypeScript `strict: true`，不要用 `any` 绕过类型；确实需要时写明原因
- 组件一个文件一个，文件名 PascalCase；工具函数 camelCase
- 提交信息用 `feat: / fix: / docs: / refactor: / chore:` 前缀，正文写清「改了什么、为什么」

## 提交 PR 前

1. `npm run typecheck` 通过
2. `npm run dev` 起来点一遍改动的入口，确认没有回归
3. 涉及下载 / 安装的改动，说明你验证到哪一步（能贴任务面板截图最好）
4. 不要把 `release/`、`out/`、截图临时文件塞进 PR

## 报告问题

请带上：Windows 版本、Godot Hub 版本、复现步骤、期望行为、实际行为，以及 `%APPDATA%\GodotHub\godothub.json` 里相关的那一段（**贴之前删掉里面的个人路径**）。
