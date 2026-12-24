import type {
  CatalogItem,
  CreateProjectInput,
  Engine,
  EnvReport,
  GitInfo,
  GodotSettingFile,
  Job,
  LaunchMode,
  LogLine,
  Project,
  Session,
  Settings
} from './types'
import type { UpdateInfo, RootChangeResult } from './types'

export interface GodotHubApi {
  enginesList: () => Promise<Engine[]>
  engineScan: () => Promise<Engine[]>
  engineAdd: () => Promise<Engine | null>
  engineRemove: (id: string, mode?: 'unregister' | 'delete') => Promise<boolean>
  engineSetDefault: (id: string) => Promise<Engine[]>
  engineReveal: (id: string) => Promise<void>

  projectsList: () => Promise<Project[]>
  projectAdd: (path: string) => Promise<Project>
  projectCreate: (input: CreateProjectInput) => Promise<Project>
  projectScan: (root?: string) => Promise<{ added: number; projects: Project[] }>
  projectScanCancel: () => Promise<boolean>
  projectUpdate: (id: string, patch: Partial<Project>) => Promise<Project | null>
  projectRemove: (id: string) => Promise<boolean>
  projectDelete: (id: string) => Promise<boolean>
  projectRefresh: () => Promise<Project[]>
  projectReveal: (id: string) => Promise<void>
  projectGit: (id: string) => Promise<GitInfo | null>
  /** 按项目 id 批量取图标 data URL，只返回有图标且登记在册的项目 */
  projectIcons: (ids: string[]) => Promise<Record<string, string>>
  /** 按项目 id 批量统计占用空间（字节，不含 .godot / .git 等生成目录） */
  projectSizes: (ids: string[]) => Promise<Record<string, number>>

  catalog: (force?: boolean) => Promise<CatalogItem[]>
  install: (item: CatalogItem) => Promise<Job>
  jobCancel: (jobId: string) => Promise<boolean>
  jobPause: (jobId: string) => Promise<boolean>
  jobResume: (jobId: string) => Promise<boolean>
  jobsList: () => Promise<Job[]>
  jobsClear: () => Promise<Job[]>
  componentRemove: (kind: 'jdk' | 'gradle' | 'android', version?: string) => Promise<boolean>
  componentsRootChange: (
    root: string,
    moveExisting: boolean
  ) => Promise<{ from: string; to: string; movedBytes: number }>

  launchStart: (payload: { projectId: string; engineId?: string; mode: LaunchMode }) => Promise<Session>
  launchStop: (sessionId: string) => Promise<boolean>
  sessions: () => Promise<Session[]>
  logs: (sessionId: string) => Promise<LogLine[]>

  /** force=true 绕过 30 秒缓存（手动重新检查、装完组件时用） */
  envCheck: (force?: boolean) => Promise<EnvReport>
  /** 写入 Godot 编辑器设置里的 Android SDK / JDK 路径，返回写后的设置文件快照 */
  envWriteAndroid: (payload: { androidSdkPath?: string; javaSdkPath?: string; versions?: string[] }) => Promise<{
    results: { version: string; file: string; created: boolean; written: string[] }[]
    files: GodotSettingFile[]
  }>
  /** Android SDK 索引里的全部包（可任意选版本） */
  androidPackages: () => Promise<CatalogItem[]>

  settingsGet: () => Promise<Settings>
  settingsSet: (patch: Partial<Settings>) => Promise<Settings>

  pickFolder: () => Promise<string | null>
  pickFile: () => Promise<string | null>
  openPath: (path: string) => Promise<boolean>
  openUrl: (url: string) => Promise<boolean>
  updateCheck: () => Promise<UpdateInfo>
  dataRootChange: (root: string) => Promise<RootChangeResult>
  enginesRootChange: (root: string, moveExisting: boolean) => Promise<RootChangeResult>
  godotConfigRootChange: (root: string) => Promise<RootChangeResult>

  onJob: (cb: (job: Job) => void) => () => void
  onLog: (cb: (line: LogLine) => void) => () => void
  onSessionExit: (cb: (session: Session) => void) => () => void
  onChanged: (cb: (payload: { engines: Engine[]; projects: Project[] }) => void) => () => void
  onOpenProject: (cb: (projectId: string) => void) => () => void
}
