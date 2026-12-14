import type { Locale } from './i18n'

export type ReleaseChannel = 'stable' | 'beta' | 'rc' | 'dev'
export type EngineFlavor = 'mono' | 'standard'
export type Platform = 'windows' | 'linux' | 'macos'
export type Arch = 'x64' | 'arm64' | 'x86'

export interface Engine {
  id: string
  version: string
  channel: ReleaseChannel
  flavor: EngineFlavor
  platform: Platform
  arch: Arch
  exePath: string
  consolePath?: string
  source: 'manual' | 'downloaded'
  verified: boolean
  isDefault?: boolean
  installedAt: number
  sizeBytes: number
  isMissing?: boolean
}

export interface DetectedProjectInfo {
  version?: string
  renderer?: string
  dotnet: boolean
}

export interface Project {
  id: string
  path: string
  name: string
  engineId?: string
  /** true = 用户手动指定，版本变化也不自动换；false/undefined = 按 project.godot 自动匹配 */
  engineLocked?: boolean
  detected: DetectedProjectInfo
  tags: string[]
  favorite: boolean
  /** 每次启动都附带的命令行参数（一行文本，按 shell 规则拆分，引号内空格不切分） */
  args?: string
  iconDataUrl?: string
  lastOpenedAt?: number
  openCount: number
  missing: boolean
  addedAt: number
}

export interface GitInfo {
  branch?: string
  dirty?: boolean
  remote?: string
}

export interface Settings {
  projectRoots: string[]
  extraEngineRoots: string[]
  scanDepth: number
  theme: 'dark' | 'light'
  /** 界面语言；首次启动按系统语言定，之后以用户选择为准 */
  language: Locale
  confirmVersionMismatch: boolean
  /** 关闭主窗口时隐藏到托盘而不是退出（默认开） */
  closeToTray: boolean
  /** 组件库（JDK / Android SDK / Gradle）位置，空字符串表示默认 %LOCALAPPDATA%\GodotHub\components */
  componentsRoot: string
}

export interface ExportTemplate {
  version: string
  path: string
}

/** Godot 编辑器设置文件里与本页相关的两项（按 major.minor 各存一份） */
export interface GodotSettingFile {
  /** 4.6 / 4.7 */
  version: string
  file: string
  androidSdkPath?: string
  javaSdkPath?: string
  /** 写的路径在磁盘上是否真的存在（Godot 那边配了不存在的目录等于没配） */
  androidSdkExists?: boolean
  javaSdkExists?: boolean
}

export interface EnvReport {
  dotnet: { sdkCount: number; versions: string[]; path?: string }
  exportTemplates: ExportTemplate[]
  jdk: {
    installed: boolean
    version?: string
    home?: string
    /** 环境变量 JAVA_HOME 的值，Godot 在没有编辑器设置时优先用它 */
    javaHomeEnv?: string
    /** PATH 上那个 java（Godot 的最后一档回退） */
    pathJava?: { home: string; version?: string }
  }
  androidSdk: {
    installed: boolean
    path?: string
    platformTools: boolean
    cmdlineTools: boolean
    buildTools: string[]
    platforms: string[]
    /** 本机所有 SDK 根；Godot 只认 active 那个，其余仅作参考 */
    roots: {
      path: string
      platformTools: boolean
      cmdlineTools: boolean
      buildTools: string[]
      platforms: string[]
      active: boolean
    }[]
  }
  gradle: {
    /** ~/.gradle/wrapper/dists 里已缓存的发行版：项目自带 wrapper 会下到这里 */
    cached: { version: string; path: string }[]
    /** GRADLE_HOME 环境变量 */
    homeEnv?: string
    /** PATH 上的 gradle 可执行文件 */
    onPath?: string
  }
  git: { installed: boolean; version?: string }
  disk: { path: string; freeBytes: number }
  godotConfigDir: string
  /** Godot 各版本编辑器设置里的 Android SDK / JDK 路径（读不到就是没写过） */
  editorSettings: GodotSettingFile[]
  /** 组件库当前位置（随设置变化） */
  componentsDir: string
  componentsBytes: number
  /** GodotHub 自己组件库里的东西（用于引擎页模块状态） */
  managed: {
    jdk: string[]
    gradle: string[]
    android: { present: boolean; platformTools: boolean; cmdlineTools: boolean; buildTools: string[]; platforms: string[] }
  }
}

export type ComponentKind = 'engine' | 'templates' | 'jdk' | 'android-sdk' | 'android-pkg' | 'gradle' | 'dotnet'

/** 新建项目时的模板：空白 / 2D 示例场景 / 3D 示例场景 */
export type ProjectTemplate = 'empty' | '2d' | '3d'

export interface CreateProjectInput {
  name: string
  parentDir: string
  engineId: string
  template: ProjectTemplate
  /** Forward Plus / Mobile / Compatibility / GLES3 / GLES2 */
  renderer: string
  dotnet: boolean
}

export interface CatalogItem {
  id: string
  kind: ComponentKind
  label: string
  version: string
  channel?: ReleaseChannel
  flavor?: EngineFlavor
  platform?: Platform
  arch?: Arch
  url: string
  mirrors?: string[]
  sizeBytes: number
  checksum?: { algo: 'sha256' | 'sha1'; value: string }
  strategy: 'unzip' | 'tpz-to-godot' | 'dotnet-script'
  requires?: string[]
  publishedAt?: string
}

export type JobState = 'queued' | 'downloading' | 'paused' | 'verifying' | 'installing' | 'done' | 'failed'

export interface Job {
  id: string
  itemId: string
  title: string
  state: JobState
  receivedBytes: number
  totalBytes: number
  speedBps: number
  message?: string
  error?: string
}

export const isReleaseChannel = (value: string): value is ReleaseChannel =>
  value === 'stable' || value === 'beta' || value === 'rc' || value === 'dev'

export type LaunchMode = 'editor' | 'run' | 'debug'

export interface LaunchRequest {
  projectId: string
  engineId?: string
  mode: LaunchMode
  extraArgs?: string[]
}

export interface Session {
  id: string
  projectId: string
  engineId: string
  mode: LaunchMode
  pid: number
  startedAt: number
  running: boolean
  exitCode?: number | null
}

export interface LogLine {
  sessionId: string
  stream: 'stdout' | 'stderr' | 'system'
  text: string
  at: number
}
