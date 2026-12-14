# Godot Hub

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Platform: Windows x64](https://img.shields.io/badge/platform-Windows%20x64-lightgrey.svg)](#requirements)
[![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB.svg)](https://tauri.app/)
[![Version](https://img.shields.io/badge/version-0.1.0-orange.svg)](../../releases)

**English** · [简体中文](README.zh-CN.md)

A Unity Hub–style manager for Godot: one library for your engines, one library for your projects, one launcher that always opens a project with the right version.

Godot has no official hub. Engines end up scattered across `Downloads`, `D:\Godot`, `Program Files`, and half the time you cannot tell which engine version a project was built with. Godot Hub fixes exactly that — it scans, installs, tags and launches, so every project knows its engine.

![Projects](docs/screenshots/projects.png)

## Features

| Area | What it does |
| --- | --- |
| **Engine library** | Scans the engine library, `Downloads`, `Desktop`, `Documents`, `Program Files`, and any `<drive>:\Godot`; probes the real version / channel / monorepo build via `--version`; add any `.exe` manually, set default, reveal in Explorer, remove |
| **Project library** | Vertical rows in the Unity Hub idiom: one click opens the project drawer, a `•••` menu holds everything else (details, reveal in Explorer, launch arguments, remove from list, delete to recycle bin). Drop or pick a `project.godot` to add, recursive scan per root (skips `.godot`, `.git`, `node_modules`), search by name / path / version / tag, tags, Git branch + dirty flag, missing-folder detection, `icon.svg` rendered as cover |
| **Launcher** | Edit / Run / Debug modes, version-mismatch confirmation, live stdout/stderr panel, process-tree kill, one instance per project |
| **Per-project launch arguments** | Each project can carry its own CLI flags; they are appended after the mode flag on every launch. Shell-style splitting keeps Windows paths intact, quotes are validated before saving, and the dialog previews the exact argv |
| **Toolchains (per platform)** | Tabs for Windows / Android / iOS / Web, each reporting only its own gaps. Godot editor settings are listed per engine version with a row-level write-back of the Android SDK and JDK paths; One toolbar button fills whatever the current tab is missing |
| **Modules (Unity Hub parity)** | Installed modules as chips on the engine row; a module dialog grouped by platform / toolchain, per-package download size and disk footprint, and a single button to queue whatever is missing |
| **Toolchain components** | JDK 17 (Adoptium), Android SDK (`cmdline-tools`, `platform-tools`, `build-tools`, `platform`) resolved straight from `repository2-3.xml`, Gradle — installed into `%LOCALAPPDATA%\GodotHub\components` by default, movable to any drive |
| **Download queue** | Two concurrent jobs, every phase visible (queued / downloading / verifying / extracting / done / failed), pause with frozen bytes, resume with `Range`, cancel, retry |
| **Environment check** | .NET SDK, JDK, Android SDK (single active root, other roots listed as unused), export templates, Gradle wrapper caches, Git, disk space — cached for 30 s so switching tabs does not re-scan the disk |
| **New project** | Pick engine version + template (empty / 2D / 3D) + renderer (Forward+ / Mobile / Compatibility, GLES3 / GLES2 on 3.x) + C#; generates `project.godot`, `.gitignore`, optional `main.tscn`, registers it and opens its drawer |
| **Desktop integration** | Tray with recent projects, single instance, close-to-tray, dark theme |
| **Interface language** | Simplified Chinese and English; switching in Settings applies instantly to every page, dialog and error message (the main process follows too), and the first launch follows the system locale |

### Screenshots

| Project actions | Launch arguments |
| --- | --- |
| ![Project menu](docs/screenshots/project-menu.png) | ![Launch arguments](docs/screenshots/launch-args.png) |

Per-platform toolchain tabs, each reporting only its own gaps:

![Toolchains](docs/screenshots/toolchains.png)

### Per-project launch arguments

Flags are stored per project and appended to every launch mode:

```text
godot --path D:\GodotProjects\MyGame -e --verbose --fixed-fps 60
godot --path D:\GodotProjects\MyGame     --headless --main-pack "D:\build\game.pck"
```

Quoted values survive the split, so Windows paths keep their backslashes; an unclosed quote blocks saving instead of silently mangling the command line.

## Requirements

- Windows 10 / 11, x64 (WebView2 Runtime is preinstalled on 11 and on up-to-date 10)
- To run from source: Node.js 20+, npm, Rust stable (MSVC toolchain) and the Visual Studio Build Tools with "Desktop development with C++"

## Download

Prebuilt installers (NSIS + portable) are published on the [Releases](../../releases) page. Builds are unsigned, so SmartScreen will warn on first launch — "More info → Run anyway".

## Run from source

```bash
git clone https://github.com/AmmmmmmA/Godot-Hub.git
cd Godot-Hub
npm install
npm run dev        # Tauri dev window + Vite HMR on :5173
npm run dev:web    # browser-only preview of the renderer (no native API)
npm run typecheck  # tsc --noEmit
npm run build      # NSIS installer + portable exe into src-tauri/target/release
```

Optional: set `GITHUB_TOKEN` before `npm run dev` to raise the GitHub API rate limit. Without it the catalog falls back to the official archive page (which is the default source anyway) and file sizes are shown as "confirmed after download".

## Packaging on Windows

```bash
npm run build            # NSIS installer (currentUser) + portable exe
npx tauri build --debug  # same pipeline, debug profile, for quick checks
```

Output lands in `src-tauri/target/release/` (`Godot Hub.exe`, `bundle/nsis/*.exe`). Icons are generated once by `npx tauri icon build/icon.png`; `build/icon.ico` is still kept for the portable/shortcut artwork.

The installer is per-user by default (`installMode: currentUser`) and ships Simplified Chinese + English NSIS strings.

Rust links against the MSVC toolchain, so `rustup default stable-x86_64-pc-windows-msvc` and a working `link.exe` are required. First build takes a few minutes; later builds recompile only `src-tauri/src`.

## Where data lives

| Content | Path |
| --- | --- |
| Settings and index | `%APPDATA%\GodotHub\godothub.json` |
| Catalog and download cache | `%APPDATA%\GodotHub\store\` |
| Engine library | `%LOCALAPPDATA%\GodotHub\engines\<slug>\` |
| Toolchain components | default `%LOCALAPPDATA%\GodotHub\components\`, movable (`settings.componentsRoot`) |
| Export templates | `%APPDATA%\Godot\export_templates\<version>\` (hardcoded by Godot itself) |

Nothing is written into your project directories.

## Known limitations

- Windows x64 only. Linux / macOS engine entries can be registered, but launch arguments are not adapted yet.
- Unsigned builds — SmartScreen and some AVs will complain.
- No in-app auto-update yet; new versions are installed by downloading the next release.
- Editor settings backup / switching, custom templates and project groups are not implemented yet.
- The catalog depends on public Godot endpoints; when they are unreachable the list is served from the 6-hour cache.

## Contributing

Issues and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for the dev setup and coding conventions.

## License and trademarks

MIT — see [LICENSE](LICENSE).

Godot Hub is an independent project and is **not affiliated with, endorsed by, or sponsored by the Godot Foundation**. *Godot* and the Godot logo are trademarks of the Godot Foundation; the bundled logo artwork (`build/godot-*.png`, `build/godot-icon.svg`) is used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and belongs to its authors. Tauri, React, Rust crates and all other dependencies keep their own licenses.
