import { contextBridge, ipcRenderer } from 'electron'
import { EVT, IPC } from '../shared/ipc'
import type { GodotHubApi } from '../shared/api'
import type { Job, LaunchMode, LogLine, Project, Session } from '../shared/types'

const api: GodotHubApi = {
  enginesList: () => ipcRenderer.invoke(IPC.enginesList),
  engineScan: () => ipcRenderer.invoke(IPC.engineScan),
  engineAdd: () => ipcRenderer.invoke(IPC.engineAdd),
  engineRemove: (id, mode) => ipcRenderer.invoke(IPC.engineRemove, { id, mode }),
  engineSetDefault: (id) => ipcRenderer.invoke(IPC.engineDefault, id),
  engineReveal: (id) => ipcRenderer.invoke(IPC.engineReveal, id),

  projectsList: () => ipcRenderer.invoke(IPC.projectsList),
  projectAdd: (path) => ipcRenderer.invoke(IPC.projectAdd, path),
  projectCreate: (input) => ipcRenderer.invoke(IPC.projectCreate, input),
  projectScan: (root) => ipcRenderer.invoke(IPC.projectScan, root),
  projectScanCancel: () => ipcRenderer.invoke(IPC.projectScanCancel),
  projectUpdate: (id, patch) => ipcRenderer.invoke(IPC.projectUpdate, { id, patch }),
  projectRemove: (id) => ipcRenderer.invoke(IPC.projectRemove, id),
  projectDelete: (id) => ipcRenderer.invoke(IPC.projectDelete, id),
  projectRefresh: () => ipcRenderer.invoke(IPC.projectRefresh),
  projectReveal: (id) => ipcRenderer.invoke(IPC.projectReveal, id),
  projectGit: (id) => ipcRenderer.invoke(IPC.projectGit, id),

  catalog: (force) => ipcRenderer.invoke(IPC.catalogQuery, { force }),
  install: (item) => ipcRenderer.invoke(IPC.installStart, item),
  jobCancel: (jobId) => ipcRenderer.invoke(IPC.jobCancel, jobId),
  jobPause: (jobId) => ipcRenderer.invoke(IPC.jobPause, jobId),
  jobResume: (jobId) => ipcRenderer.invoke(IPC.jobResume, jobId),
  jobsList: () => ipcRenderer.invoke(IPC.jobsList),
  jobsClear: () => ipcRenderer.invoke(IPC.jobsClear),
  componentRemove: (kind, version) => ipcRenderer.invoke(IPC.componentRemove, { kind, version }),
  componentsRootChange: (root, moveExisting) =>
    ipcRenderer.invoke(IPC.componentsRootChange, { root, moveExisting }),

  launchStart: (payload: { projectId: string; engineId?: string; mode: LaunchMode }) =>
    ipcRenderer.invoke(IPC.launchStart, payload),
  launchStop: (sessionId) => ipcRenderer.invoke(IPC.launchStop, sessionId),
  sessions: () => ipcRenderer.invoke(IPC.sessionsList),
  logs: (sessionId) => ipcRenderer.invoke(IPC.launchLogs, sessionId),

  envCheck: (force) => ipcRenderer.invoke(IPC.envCheck, { force }),
  envWriteAndroid: (payload) => ipcRenderer.invoke(IPC.envWriteAndroid, payload),
  androidPackages: () => ipcRenderer.invoke(IPC.androidPackages),

  settingsGet: () => ipcRenderer.invoke(IPC.settingsGet),
  settingsSet: (patch) => ipcRenderer.invoke(IPC.settingsSet, patch),

  pickFolder: () => ipcRenderer.invoke(IPC.pickFolder),
  pickFile: () => ipcRenderer.invoke(IPC.pickFile),
  openPath: (path) => ipcRenderer.invoke(IPC.openPath, path),

  onJob: (cb) => subscribe(EVT.job, cb),
  onLog: (cb) => subscribe(EVT.log, cb),
  onSessionExit: (cb) => subscribe(EVT.sessionExit, cb),
  onChanged: (cb) => subscribe(EVT.changed, cb),
  onOpenProject: (cb) => subscribe(EVT.openProject, cb)
}

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: unknown, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener as never)
  return () => ipcRenderer.removeListener(channel, listener as never)
}

contextBridge.exposeInMainWorld('api', api)

export type { GodotHubApi }
export type { Job, LogLine, Project, Session }
