import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import type { GodotHubApi } from '../../shared/api'
import type { Job, LaunchMode, LogLine, Project, Session, Engine } from '../../shared/types'

/**
 * Tauri 版 window.api：形状与 Electron preload 完全一致，
 * 渲染层组件一行都不用改。Rust 侧命令名用 snake_case，参数按 camelCase 传。
 */
async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args)
  } catch (error) {
    // Rust 侧返回的是字符串错误，包成 Error 让调用方的 error.message 照常工作
    const message =
      typeof error === 'string' ? error : ((error as Error)?.message ?? String(error))
    throw new Error(message)
  }
}

/** 事件订阅：listen 是异步的，这里同步返回取消函数，卸载时不会漏掉监听 */
function subscribe<T>(event: string, cb: (payload: T) => void): () => void {
  let unlisten: UnlistenFn | null = null
  let disposed = false

  void listen<T>(event, (payload) => cb(payload.payload)).then((fn) => {
    if (disposed) fn()
    else unlisten = fn
  })

  return () => {
    disposed = true
    unlisten?.()
    unlisten = null
  }
}

const api: GodotHubApi = {
  enginesList: () => call('engines_list'),
  engineScan: () => call('engine_scan'),
  engineAdd: () => call('engine_add'),
  engineRemove: (id, mode) => call('engine_remove', { payload: { id, mode } }),
  engineSetDefault: (id) => call('engine_set_default', { id }),
  engineReveal: (id) => call('engine_reveal', { id }),

  projectsList: () => call('projects_list'),
  projectAdd: (path) => call('project_add', { path }),
  projectCreate: (input) => call('project_create', { input }),
  projectScan: (root) => call('project_scan', { root: root ?? null }),
  projectScanCancel: () => call('project_scan_cancel'),
  projectUpdate: (id, patch) => call('project_update', { payload: { id, patch } }),
  projectRemove: (id) => call('project_remove', { id }),
  projectDelete: (id) => call('project_delete', { id }),
  projectRefresh: () => call('project_refresh'),
  projectReveal: (id) => call('project_reveal', { id }),
  projectGit: (id) => call('project_git', { id }),
  projectIcons: (ids) => call('project_icons', { ids }),
  projectSizes: (ids) => call('project_sizes', { ids }),

  catalog: (force) => call('catalog_query', { payload: { force: Boolean(force) } }),
  install: (item) => call('install_start', { item }),
  jobCancel: (jobId) => call('job_cancel', { jobId }),
  jobPause: (jobId) => call('job_pause', { jobId }),
  jobResume: (jobId) => call('job_resume', { jobId }),
  jobsList: () => call('jobs_list'),
  jobsClear: () => call('jobs_clear'),
  componentRemove: (kind, version) => call('component_remove', { payload: { kind, version } }),
  componentsRootChange: (root, moveExisting) =>
    call('components_root_change', { payload: { root, moveExisting } }),

  launchStart: (payload: { projectId: string; engineId?: string; mode: LaunchMode }) =>
    call('launch_start', { payload }),
  launchStop: (sessionId) => call('launch_stop', { sessionId }),
  sessions: () => call('sessions_list'),
  logs: (sessionId) => call('launch_logs', { sessionId }),

  envCheck: (force) => call('env_check', { force: Boolean(force) }),
  envWriteAndroid: (payload) => call('env_write_android', { payload }),
  androidPackages: () => call('android_packages'),

  settingsGet: () => call('settings_get'),
  settingsSet: (patch) => call('settings_set', { patch }),

  pickFolder: () => call('pick_folder'),
  pickFile: () => call('pick_file'),
  openPath: (path) => call('open_path', { path }),
  openUrl: (url) => call('open_url', { url }),
  updateCheck: () => call('update_check'),
  dataRootChange: (root) => call('data_root_change', { root }),
  enginesRootChange: (root, moveExisting) => call('engines_root_change', { root, moveExisting }),
  godotConfigRootChange: (root) => call('godot_config_root_change', { root }),

  onJob: (cb: (job: Job) => void) => subscribe('evt:job', cb),
  onLog: (cb: (line: LogLine) => void) => subscribe('evt:log', cb),
  onSessionExit: (cb: (session: Session) => void) => subscribe('evt:sessionExit', cb),
  onChanged: (cb: (payload: { engines: Engine[]; projects: Project[] }) => void) =>
    subscribe('evt:changed', cb),
  onOpenProject: (cb: (projectId: string) => void) => subscribe('evt:openProject', cb)
}

declare global {
  interface Window {
    api: GodotHubApi
  }
}

window.api = api

export { api }