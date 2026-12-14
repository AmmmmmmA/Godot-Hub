import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { promises as fsp } from 'node:fs'
import { isAbsolute, join, parse, relative, resolve } from 'node:path'
import { IPC, EVT } from '../shared/ipc'
import { splitArgs } from '../shared/args'
import { pickEngineForProject } from '../shared/parsers'
import type { CatalogItem, CreateProjectInput, EnvReport, LaunchMode, Project, Settings } from '../shared/types'
import { fetchGodotCatalog } from './catalog/godot'
import { fetchAllCatalog } from './catalog'
import { fetchAndroidAllPackages } from './catalog/android'
import { componentsDir, downloadsDir, enginesDir, setComponentsRoot } from './paths'
import { checkEnv } from './env/check'
import { setMainLocale, t } from './i18n'
import { listGodotSettings, writeAndroidPaths } from './env/godotSettings'
import { locateEngines, registerEngineAt } from './engines/locator'
import { runCapture } from './engines/probe'
import { readProjectAt, refreshProject, scanRoots } from './projects/scanner'
import { createProject } from './projects/create'
import type { JobCenter } from './download/jobs'
import type { Launcher } from './launch/launcher'
import type { Installer } from './install/installer'
import type { Db } from './store/db'

interface IpcContext {
  db: Db
  launcher: Launcher
  jobs: JobCenter
  installer: Installer
  broadcast: (channel: string, payload: unknown) => void
  refreshTray?: () => void
}

export function registerIpc(ctx: IpcContext): void {
  const { db, launcher, jobs, installer, broadcast, refreshTray } = ctx
  /** 体检要全盘找 Android SDK，缓存 30 秒；手动「重新检查」和装完组件时传 force 绕过 */
  let envCache: { at: number; value: EnvReport } | null = null

  /** 当前项目扫描的取消开关：重新扫描或用户点「停止」都会 abort 上一次 */
  let scanController: AbortController | null = null

  const notifyChange = (): void => {
    // 引擎/项目一变，体检结果里的模板与版本绑定就旧了，顺手作废缓存
    envCache = null
    broadcast(EVT.changed, { engines: db.engines, projects: db.projects })
    // 项目改名/新增/最近打开变化后，托盘的「最近项目」跟着更新
    refreshTray?.()
  }

  // ── 引擎 ────────────────────────────────────────────────
  ipcMain.handle(IPC.enginesList, () => db.engines)

  ipcMain.handle(IPC.engineScan, async () => {
    const found = await locateEngines(db.settings.extraEngineRoots)
    for (const engine of found) {
      const existing = db.engines.find((e) => e.id === engine.id)
      if (existing) {
        Object.assign(existing, { ...engine, isDefault: existing.isDefault })
      } else {
        db.upsertEngine({ ...engine, isDefault: db.engines.length === 0 })
      }
    }
    for (const engine of db.engines) engine.isMissing = !existsSync(engine.exePath)
    db.save()
    notifyChange()
    return db.engines
  })

  ipcMain.handle(IPC.engineAdd, async () => {
    const result = await dialog.showOpenDialog({
      title: t('选择 Godot 可执行文件'),
      properties: ['openFile'],
      filters: [{ name: t('Godot 可执行文件'), extensions: ['exe'] }]
    })
    if (result.canceled || result.filePaths.length === 0) return null
    const engine = await registerEngineAt(result.filePaths[0])
    db.upsertEngine({ ...engine, isDefault: db.engines.length === 0 })
    notifyChange()
    return engine
  })

  // 「移出列表」只删登记；「删除」只在引擎确实位于 Hub 安装库时允许，且走回收站
  ipcMain.handle(
    IPC.engineRemove,
    async (_e, payload: { id: string; mode?: 'unregister' | 'delete' }) => {
      const engine = db.engines.find((e) => e.id === payload.id)
      if (!engine) return false
      if (launcher.list().some((session) => session.engineId === engine.id && session.running)) {
        throw new Error(t('该引擎正在被运行中的项目使用，请先关闭'))
      }

      if (payload.mode === 'delete') {
        const installRoot = resolve(engine.exePath, '..')
        if (!isInsideDir(installRoot, enginesDir)) {
          throw new Error(t('该引擎不在 Godot Hub 安装库内，只能从列表移除'))
        }
        try {
          await shell.trashItem(installRoot)
        } catch (error) {
          throw new Error(t('删除引擎目录失败：{error}', { error: (error as Error).message }))
        }
      }

      db.removeEngine(payload.id)
      notifyChange()
      return true
    }
  )

  ipcMain.handle(IPC.engineDefault, (_e, id: string) => {
    db.setDefaultEngine(id)
    notifyChange()
    return db.engines
  })

  ipcMain.handle(IPC.engineReveal, (_e, id: string) => {
    const engine = db.engines.find((e) => e.id === id)
    if (engine) shell.showItemInFolder(engine.exePath)
  })

  // ── 项目 ────────────────────────────────────────────────
  ipcMain.handle(IPC.projectsList, () => {
    for (const project of db.projects) {
      project.missing = !existsSync(join(project.path, 'project.godot'))
    }
    return db.projects
  })

  ipcMain.handle(IPC.projectAdd, (_e, rawPath: string) => {
    let target = rawPath
    try {
      if (statSync(target).isFile()) target = join(target, '..')
    } catch {
      throw new Error(t('路径不存在'))
    }
    const project = readProjectAt(target, db.engines)
    if (!project) throw new Error(t('该目录不是 Godot 项目（缺少 project.godot）'))

    const existing = db.projects.find((p) => p.id === project.id)
    if (existing) {
      db.upsertProject({ ...existing, missing: false })
      return existing
    }
    db.upsertProject(project)
    notifyChange()
    return project
  })

  ipcMain.handle(IPC.projectCreate, (_e, input: CreateProjectInput) => {
    const project = createProject(input, db.engines)
    const existing = db.projects.find((p) => p.id === project.id)
    if (existing) {
      db.upsertProject({ ...project, tags: existing.tags, favorite: existing.favorite, args: existing.args })
    } else {
      db.upsertProject(project)
    }
    notifyChange()
    return project
  })

  ipcMain.handle(IPC.projectScan, async (_e, root?: string) => {
    const roots = root ? [root] : db.settings.projectRoots
    if (roots.length === 0) throw new Error(t('请先在设置里添加项目根目录'))

    // 同一时间只保留一个扫描；重新扫描会自动中止上一次
    scanController?.abort()
    const controller = new AbortController()
    scanController = controller

    let added = 0
    try {
      const found = await scanRoots(roots, db.settings.scanDepth, db.engines, controller.signal)

      for (const project of found) {
        const existing = db.projects.find((p) => p.id === project.id)
        if (existing) {
          db.upsertProject({
            ...project,
            tags: existing.tags,
            favorite: existing.favorite,
            // 启动参数只存在 Hub 里，重扫一遍不该把它冲掉
            args: existing.args,
            engineId: existing.engineLocked ? existing.engineId : project.engineId,
            engineLocked: Boolean(existing.engineLocked),
            openCount: existing.openCount,
            lastOpenedAt: existing.lastOpenedAt,
            addedAt: existing.addedAt
          })
        } else {
          db.upsertProject(project)
          added++
        }
      }
      notifyChange()
      return { added, projects: db.projects }
    } finally {
      if (scanController === controller) scanController = null
    }
  })

  ipcMain.handle(IPC.projectScanCancel, () => {
    scanController?.abort()
    return true
  })

  ipcMain.handle(IPC.projectUpdate, (_e, payload: { id: string; patch: Partial<Project> }) => {
    const project = db.projects.find((p) => p.id === payload.id)
    if (!project) return null

    // 引擎绑定：显式传 engineId 视为手动指定；传 undefined 回到按项目声明自动匹配
    if ('engineId' in payload.patch) {
      const locked = Boolean(payload.patch.engineId)
      const engineId = locked
        ? payload.patch.engineId
        : pickEngineForProject(db.engines, project.detected)?.id
      Object.assign(project, payload.patch, { engineId, engineLocked: locked })
    } else {
      Object.assign(project, payload.patch)
    }
    db.save()
    notifyChange()
    return project
  })

  ipcMain.handle(IPC.projectRemove, (_e, id: string) => {
    const project = db.projects.find((p) => p.id === id)
    if (!project) return false
    if (launcher.isProjectRunning(id)) throw new Error(t('项目正在运行，请先关闭编辑器或终止进程'))
    // 只取消登记：磁盘上的项目文件保持不动
    db.removeProject(id)
    notifyChange()
    return true
  })

  ipcMain.handle(IPC.projectDelete, async (_e, id: string) => {
    const project = db.projects.find((p) => p.id === id)
    if (!project) throw new Error(t('项目已不在列表中'))
    if (launcher.isProjectRunning(id)) throw new Error(t('项目正在运行，请先关闭编辑器或终止进程'))

    const target = resolve(project.path)
    const parsed = parse(target)
    // 安全检查：必须是绝对路径、不是磁盘根、且目录顶层的 project.godot 还在
    if (!isAbsolute(project.path) || parsed.root === target) throw new Error(t('拒绝删除磁盘根目录'))
    if (!existsSync(join(target, 'project.godot'))) {
      // 目录已经丢了，等于删无可删，直接把登记清掉
      db.removeProject(id)
      notifyChange()
      return true
    }

    try {
      // 走回收站：误删可以还原，不做不可逆的 rm -rf
      await shell.trashItem(target)
    } catch (error) {
      throw new Error(t('删除失败（文件可能被编辑器占用）：{error}', { error: (error as Error).message }))
    }
    db.removeProject(id)
    notifyChange()
    return true
  })

  ipcMain.handle(IPC.projectRefresh, () => {
    for (const project of db.projects) {
      Object.assign(project, refreshProject(project, db.engines))
    }
    db.save()
    notifyChange()
    return db.projects
  })

  ipcMain.handle(IPC.projectReveal, (_e, id: string) => {
    const project = db.projects.find((p) => p.id === id)
    if (project) void shell.openPath(project.path)
  })

  ipcMain.handle(IPC.projectGit, async (_e, id: string) => {
    const project = db.projects.find((p) => p.id === id)
    if (!project) return null
    const branch = await runCapture('git', ['-C', project.path, 'rev-parse', '--abbrev-ref', 'HEAD'], 6000)
    if (branch.code !== 0) return null
    const status = await runCapture('git', ['-C', project.path, 'status', '--porcelain'], 8000)
    const remote = await runCapture('git', ['-C', project.path, 'remote', 'get-url', 'origin'], 6000)
    return {
      branch: branch.stdout.trim(),
      dirty: status.stdout.trim().length > 0,
      remote: remote.code === 0 ? remote.stdout.trim() : undefined
    }
  })

  // ── 目录 / 组件 ─────────────────────────────────────────
  ipcMain.handle(IPC.catalogQuery, async (_e, payload: { force?: boolean; kind?: string } = {}) => {
    if (payload.kind === 'engine') return fetchGodotCatalog(payload.force)
    const items = await fetchAllCatalog(payload.force)
    return payload.kind ? items.filter((item) => item.kind === payload.kind) : items
  })

  ipcMain.handle(IPC.installStart, (_e, item: CatalogItem) => {
    if (!item.url.startsWith('https://')) throw new Error(t('非法的下载地址'))
    return installer.start(item)
  })

  ipcMain.handle(IPC.jobCancel, (_e, jobId: string) => {
    jobs.cancel(jobId)
    // 取消后清掉这个任务的残包，避免半截 zip 一直占磁盘
    try {
      if (existsSync(downloadsDir)) {
        for (const name of readdirSync(downloadsDir)) {
          if (name.startsWith(jobId)) rmSync(join(downloadsDir, name), { force: true })
        }
      }
    } catch {
      /* 残包删除失败不影响取消 */
    }
    return true
  })

  ipcMain.handle(IPC.jobPause, (_e, jobId: string) => {
    jobs.pause(jobId)
    return true
  })

  ipcMain.handle(IPC.jobResume, (_e, jobId: string) => {
    jobs.resume(jobId)
    return true
  })

  ipcMain.handle(IPC.componentRemove, (_e, payload: { kind: string; version?: string }) => {
    const { kind, version = '' } = payload
    if (!['jdk', 'gradle', 'android'].includes(kind)) throw new Error(t('未知组件类型'))
    if (kind !== 'android' && !version) throw new Error(t('缺少组件版本'))
    if (/[\\/]/.test(version)) throw new Error(t('非法的版本号'))
    const target = kind === 'android' ? join(componentsDir, 'android-sdk') : join(componentsDir, kind, version)
    if (!existsSync(target)) return false
    rmSync(target, { recursive: true, force: true })
    broadcast(EVT.changed, { engines: db.engines, projects: db.projects })
    return true
  })

  ipcMain.handle(IPC.jobsList, () => jobs.list())

  ipcMain.handle(IPC.jobsClear, () => {
    jobs.clearFinished()
    return jobs.list()
  })

  // ── 启动 ────────────────────────────────────────────────
  ipcMain.handle(
    IPC.launchStart,
    (_e, payload: { projectId: string; engineId?: string; mode: LaunchMode }) => {
      const project = db.projects.find((p) => p.id === payload.projectId)
      if (!project) throw new Error(t('项目不存在'))
      if (!existsSync(join(project.path, 'project.godot'))) throw new Error(t('项目目录已丢失'))

      // 手动指定优先；自动匹配的项目每次启动都按 project.godot 重新选，
      // 免得项目升级版本后还拿旧引擎打开
      let engine = payload.engineId
        ? db.engines.find((item) => item.id === payload.engineId)
        : undefined
      if (!engine && project.engineLocked && project.engineId) {
        engine = db.engines.find((item) => item.id === project.engineId)
      }
      if (!engine) engine = pickEngineForProject(db.engines, project.detected)
      if (!engine && project.engineId) engine = db.engines.find((item) => item.id === project.engineId)

      if (!engine) throw new Error(t('没有可用引擎，请先在「引擎」页安装或添加'))
      if (!existsSync(engine.exePath)) throw new Error(t('引擎文件缺失，请重新安装'))

      // 项目自带的启动参数每次追加在最后，编辑器 / 调试 / 运行三种模式都生效
      const extraArgs = splitArgs(project.args ?? '')
      const session = launcher.start(project, engine, payload.mode, extraArgs)
      project.lastOpenedAt = Date.now()
      project.openCount += 1
      project.engineId = engine.id
      db.save()
      return session
    }
  )

  ipcMain.handle(IPC.launchStop, (_e, sessionId: string) => {
    launcher.stop(sessionId)
    return true
  })

  ipcMain.handle(IPC.sessionsList, () => launcher.list())

  ipcMain.handle(IPC.launchLogs, (_e, sessionId: string) => launcher.logsFor(sessionId))

  // ── 环境 ────────────────────────────────────────────────
  ipcMain.handle(IPC.envCheck, async (_e, payload: { force?: boolean } = {}) => {
    if (!payload.force && envCache && Date.now() - envCache.at < 30000) return envCache.value
    const value = await checkEnv()
    envCache = { at: Date.now(), value }
    return value
  })

  // 把 Android SDK / JDK 路径写进每个引擎次版本的 editor_settings-<major.minor>.tres，
  // 这是 Hub 唯一的「写」操作：不写进去，Godot 编辑器根本不知道这些路径
  ipcMain.handle(
    IPC.envWriteAndroid,
    (_e, payload: { androidSdkPath?: string; javaSdkPath?: string; versions?: string[] } = {}) => {
      const versions =
        payload.versions && payload.versions.length > 0
          ? payload.versions
          : [...new Set(db.engines.map((engine) => engine.version.split('.').slice(0, 2).join('.')))]
      const results = writeAndroidPaths({ ...payload, versions })
      envCache = null
      return { results, files: listGodotSettings() }
    }
  )

  ipcMain.handle(IPC.androidPackages, () => fetchAndroidAllPackages())

  // ── 设置 / 对话框 ───────────────────────────────────────
  ipcMain.handle(IPC.settingsGet, () => db.settings)

  ipcMain.handle(IPC.settingsSet, (_e, patch: Partial<Settings>) => {
    let next = patch
    if (typeof patch.componentsRoot === 'string') {
      const applied = applyComponentsRoot(patch.componentsRoot)
      next = { ...patch, componentsRoot: applied }
    }
    const settings = db.updateSettings(next)
    // 语言切了要让主进程自己的提示、托盘菜单也换过来；refreshTray 由 notifyChange 兜底调用
    if ('language' in patch) setMainLocale(settings.language)
    notifyChange()
    return settings
  })

  ipcMain.handle(
    IPC.componentsRootChange,
    async (_e, payload: { root: string; moveExisting: boolean }) => {
      const from = componentsDir
      const to = normalizeComponentsRoot(payload.root)
      if (to === from) return { from, to, movedBytes: 0 }

      let movedBytes = 0
      if (payload.moveExisting && existsSync(from)) {
        for (const entry of readdirSync(from)) {
          const src = join(from, entry)
          const dst = join(to, entry)
          try {
            await fsp.cp(src, dst, { recursive: true, force: true })
          } catch (error) {
            throw new Error(t('迁移 {name} 失败：{error}', { name: entry, error: (error as Error).message }))
          }
          movedBytes += dirSize(dst)
        }
        rmSync(from, { recursive: true, force: true })
      }

      setComponentsRoot(to)
      db.updateSettings({ componentsRoot: to })
      notifyChange()
      return { from, to, movedBytes }
    }
  )

  ipcMain.handle(IPC.pickFolder, async () => {
    const result = await dialog.showOpenDialog({
      title: t('选择文件夹'),
      properties: ['openDirectory']
    })
    return result.canceled ? null : result.filePaths[0]
  })

  ipcMain.handle(IPC.pickFile, async () => {
    const result = await dialog.showOpenDialog({
      title: t('选择 project.godot'),
      properties: ['openFile'],
      filters: [{ name: t('Godot 项目文件'), extensions: ['godot'] }]
    })
    return result.canceled ? null : result.filePaths[0]
  })

  ipcMain.handle(IPC.openPath, async (_e, path: string) => {
    await shell.openPath(path)
    return true
  })
}

/** 校验组件库位置：绝对路径 + 可创建 + 可写探针，返回规范化路径 */
function normalizeComponentsRoot(root: string): string {
  const target = (root ?? '').trim()
  if (!target) throw new Error(t('请选择组件库位置'))
  if (!isAbsolute(target)) throw new Error(t('组件库位置必须是绝对路径'))
  const resolved = resolve(target)
  try {
    mkdirSync(resolved, { recursive: true })
    const probe = join(resolved, '.godothub-write-test')
    writeFileSync(probe, 'ok', 'utf-8')
    rmSync(probe, { force: true })
  } catch (error) {
    throw new Error(t('该位置不可写：{error}', { error: (error as Error).message }))
  }
  return resolved
}

function applyComponentsRoot(root: string): string {
  const resolved = normalizeComponentsRoot(root)
  setComponentsRoot(resolved)
  return resolved
}

/** path 是否位于 parent 目录之内（用于阻止删掉安装库之外的引擎目录） */
function isInsideDir(child: string, parent: string): boolean {
  const rel = relative(resolve(parent).toLowerCase(), resolve(child).toLowerCase())
  return rel.length > 0 && !rel.startsWith('..') && !isAbsolute(rel)
}

function dirSize(target: string): number {
  try {
    const stat = statSync(target)
    if (!stat.isDirectory()) return stat.size
    return readdirSync(target).reduce((sum, entry) => sum + dirSize(join(target, entry)), 0)
  } catch {
    return 0
  }
}

export function focusWindow(): void {
  const win = BrowserWindow.getAllWindows()[0]
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}
