import { useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_LOCALE, makeT, type Locale } from '../../../shared/i18n'
import type {
  CatalogItem,
  CreateProjectInput,
  Engine,
  EnvReport,
  GitInfo,
  Job,
  LaunchMode,
  Project,
  Session,
  Settings,
  UpdateInfo
} from '../../../shared/types'
import { errText } from '../lib/format'
import { formatBytes } from '../../../shared/parsers'

export interface GodotHubOptions {
  /** 托盘 / 二次启动等来自后端的「打开项目」事件：页面跳转由视图层决定 */
  onOpenProject: (projectId: string) => void
}

/**
 * 数据层 hook：所有后端状态（引擎 / 项目 / 设置 / 体检 / 任务 / 会话 / 日志）、
 * 事件订阅与业务动作都收在这里；`App.tsx` 只保留路由、弹窗开关与页面骨架。
 */
export function useGodotHub({ onOpenProject }: GodotHubOptions) {
  const onOpenProjectRef = useRef(onOpenProject)
  onOpenProjectRef.current = onOpenProject

  const [engines, setEngines] = useState<Engine[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  /** 项目 id → 图标 data URL：从后端按需拉取后缓存在前端，避免每次列表变更都传整包 base64 */
  const [icons, setIcons] = useState<Record<string, string>>({})
  /** 项目 id → 占用空间（字节，不含 .godot / .git 等生成目录），按需后台统计 */
  const [projectSizes, setProjectSizes] = useState<Record<string, number>>({})
  const sizeRequested = useRef<Set<string>>(new Set())
  const [settings, setSettings] = useState<Settings | null>(null)
  const [env, setEnv] = useState<EnvReport | null>(null)
  const [envChecking, setEnvChecking] = useState(false)
  const [jobs, setJobs] = useState<Job[]>([])
  const [sessions, setSessions] = useState<Session[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(null)
  const [openProjectId, setOpenProjectId] = useState<string | null>(null)
  const [gitMap, setGitMap] = useState<Record<string, GitInfo | null>>({})
  const [gitLoading, setGitLoading] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null)
  const [updateChecking, setUpdateChecking] = useState(false)

  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const locale: Locale = settings?.language ?? DEFAULT_LOCALE
  const t = useMemo(() => makeT(locale), [locale])
  /** 订阅回调在挂载时就闭包了当时的 t，语言切换后用 ref 拿最新的 */
  const tRef = useRef(t)
  tRef.current = t

  const notify = (text: string, error = false): void => {
    setToast({ text, error })
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), error ? 5000 : 2800)
  }

  /** 检查 GitHub Releases 是否有新版本；manual=true 时把结果 / 失败原因用 toast 告诉用户 */
  const checkUpdate = async (manual = false): Promise<UpdateInfo | null> => {
    setUpdateChecking(true)
    try {
      const info = await window.api.updateCheck()
      setUpdateInfo(info)
      if (manual) {
        notify(
          info.hasUpdate && info.latestVersion
            ? t('发现新版本 v{version}', { version: info.latestVersion })
            : info.latestVersion
              ? t('已是最新版本')
              : t('GitHub 上暂时没有公开版本')
        )
      }
      return info
    } catch (error) {
      if (manual) notify(t('检查更新失败：{error}', { error: errText(error) }), true)
      return null
    } finally {
      setUpdateChecking(false)
    }
  }

  /** 体检会全盘扫 Android SDK / JDK，所以要「检查中」反馈；main 侧还有 30 秒缓存，force 才真扫 */
  const refreshEnv = async (force = false): Promise<void> => {
    setEnvChecking(true)
    try {
      setEnv(await window.api.envCheck(force))
    } catch {
      /* 体检失败保留上一次结果 */
    } finally {
      setEnvChecking(false)
    }
  }

  useEffect(() => {
    void (async () => {
      const [engineList, projectList, settingsValue, jobList, sessionList] = await Promise.all([
        window.api.enginesList(),
        window.api.projectsList(),
        window.api.settingsGet(),
        window.api.jobsList(),
        window.api.sessions()
      ])
      setEngines(engineList)
      setProjects(projectList)
      setSettings(settingsValue)
      setJobs(jobList)
      setSessions(sessionList)
      void refreshEnv()
      void checkUpdate()
    })()

    const offChanged = window.api.onChanged((payload) => {
      setEngines(payload.engines)
      setProjects(payload.projects)
    })

    const offJob = window.api.onJob((job) => {
      setJobs((prev) => {
        const index = prev.findIndex((item) => item.id === job.id)
        if (index < 0) return [...prev, job]
        const next = [...prev]
        next[index] = job
        return next
      })
      if (job.state === 'done') {
        void refreshEnv(true)
      }
    })

    const offExit = window.api.onSessionExit((session) => {
      setSessions((prev) => prev.map((item) => (item.id === session.id ? session : item)))
      const current = tRef.current
      notify(current('进程已退出（退出码 {code}）', { code: session.exitCode ?? 0 }), Boolean(session.exitCode))
    })

    const offOpenProject = window.api.onOpenProject((projectId) => {
      onOpenProjectRef.current(projectId)
    })

    return () => {
      offChanged()
      offJob()
      offExit()
      offOpenProject()
    }
  }, [])

  // 图标按需拉取：只为「有图标但前端还没缓存」的项目请求；项目被移除/删除后顺手清掉对应缓存
  useEffect(() => {
    const alive = new Set(projects.map((project) => project.id))
    setIcons((prev) => {
      const stale = Object.keys(prev).filter((id) => !alive.has(id))
      if (!stale.length) return prev
      const next = { ...prev }
      for (const id of stale) delete next[id]
      return next
    })

    const wanted = projects
      .filter((project) => project.hasIcon && !icons[project.id])
      .map((project) => project.id)
    if (!wanted.length) return
    let cancelled = false
    window.api
      .projectIcons(wanted)
      .then((loaded) => {
        if (cancelled || !Object.keys(loaded).length) return
        setIcons((prev) => ({ ...prev, ...loaded }))
      })
      .catch(() => {
        /* 图标加载失败就退回首字母占位，不打扰用户 */
      })
    return () => {
      cancelled = true
    }
  }, [projects, icons])

  // 项目体积按需统计：只请求还没算过的项目；项目被移除 / 删除后清掉缓存
  useEffect(() => {
    const alive = new Set(projects.map((project) => project.id))
    for (const id of [...sizeRequested.current]) {
      if (!alive.has(id)) sizeRequested.current.delete(id)
    }
    setProjectSizes((prev) => {
      const stale = Object.keys(prev).filter((id) => !alive.has(id))
      if (!stale.length) return prev
      const next = { ...prev }
      for (const id of stale) delete next[id]
      return next
    })

    const wanted = projects
      .filter((project) => !project.missing && !sizeRequested.current.has(project.id))
      .map((project) => project.id)
    if (!wanted.length) return
    for (const id of wanted) sizeRequested.current.add(id)
    window.api
      .projectSizes(wanted)
      .then((loaded) => {
        const fresh: Record<string, number> = {}
        for (const [id, bytes] of Object.entries(loaded)) {
          if (alive.has(id)) fresh[id] = bytes
        }
        if (Object.keys(fresh).length) setProjectSizes((prev) => ({ ...prev, ...fresh }))
      })
      .catch(() => {
        for (const id of wanted) sizeRequested.current.delete(id)
      })
  }, [projects])

  const openProject = projects.find((project) => project.id === openProjectId)

  useEffect(() => {
    if (!openProject) return
    setGitLoading(true)
    window.api
      .projectGit(openProject.id)
      .then((git) => setGitMap((prev) => ({ ...prev, [openProject.id]: git })))
      .catch(() => setGitMap((prev) => ({ ...prev, [openProject.id]: null })))
      .finally(() => setGitLoading(false))
  }, [openProject?.id])

  const handleCreateProject = async (input: CreateProjectInput): Promise<void> => {
    const project = await window.api.projectCreate(input)
    setProjects(await window.api.projectsList())
    setOpenProjectId(project.id)
    notify(t('已创建 {name}', { name: project.name }))
  }

  const handleAddProject = async (): Promise<void> => {
    const file = await window.api.pickFile()
    if (!file) return
    try {
      const project = await window.api.projectAdd(file)
      setProjects(await window.api.projectsList())
      notify(t('已添加 {name}', { name: project.name }))
    } catch (error) {
      notify(errText(error), true)
    }
  }

  /**
   * 移除 / 删除项目：确认提示统一放这里，列表行和详情抽屉共用同一套逻辑，
   * 免得两处文案和副作用各写一遍还不一致
   */
  const handleDropProject = async (project: Project, mode: 'remove' | 'delete'): Promise<boolean> => {
    const message =
      mode === 'delete'
        ? t(
            '删除项目「{name}」及整个目录？\n\n{path}\n\n目录会移入回收站，可用「还原」找回；在 Hub 内无法撤销。',
            { name: project.name, path: project.path }
          )
        : t('从列表中移除「{name}」？\n\n只取消 Godot Hub 的登记，磁盘上的项目文件不会被删除。', {
            name: project.name
          })
    if (!window.confirm(message)) return false

    try {
      if (mode === 'delete') await window.api.projectDelete(project.id)
      else await window.api.projectRemove(project.id)
      if (openProjectId === project.id) setOpenProjectId(null)
      setProjects(await window.api.projectsList())
      notify(
        mode === 'delete'
          ? t('已删除 {name}，目录已移入回收站', { name: project.name })
          : t('已从列表移除 {name}，磁盘文件保留', { name: project.name })
      )
      return true
    } catch (error) {
      notify(errText(error), true)
      return false
    }
  }

  /** 批量移除 / 删除：确认提示只弹一次，逐个处理并汇总失败数量 */
  const handleDropProjects = async (targets: Project[], mode: 'remove' | 'delete'): Promise<void> => {
    if (!targets.length) return
    if (targets.length === 1) {
      await handleDropProject(targets[0], mode)
      return
    }
    const count = targets.length
    const names = targets.map((project) => project.name).join(t('、'))
    const message =
      mode === 'delete'
        ? t(
            '删除所选 {count} 个项目及整个目录？\n\n{names}\n\n目录会移入回收站，可用「还原」找回；在 Hub 内无法撤销。',
            { count, names }
          )
        : t('从列表中移除所选 {count} 个项目？\n\n只取消 Godot Hub 的登记，磁盘上的项目文件不会被删除。', {
            count
          })
    if (!window.confirm(message)) return

    const failed: string[] = []
    for (const project of targets) {
      try {
        if (mode === 'delete') await window.api.projectDelete(project.id)
        else await window.api.projectRemove(project.id)
        if (openProjectId === project.id) setOpenProjectId(null)
      } catch {
        failed.push(project.name)
      }
    }
    setProjects(await window.api.projectsList())
    const done = count - failed.length
    if (failed.length === 0) {
      notify(
        mode === 'delete'
          ? t('已删除 {count} 个项目，目录已移入回收站', { count })
          : t('已移除 {count} 个项目，磁盘文件保留', { count })
      )
    } else {
      notify(
        t('完成 {done} 个，{failed} 个失败：{names}', {
          done,
          failed: failed.length,
          names: failed.join(t('、'))
        }),
        true
      )
    }
  }

  const handleScan = async (onNeedRoots: () => void): Promise<void> => {
    if (!settings || settings.projectRoots.length === 0) {
      notify(t('请先在「设置」里添加项目根目录'), true)
      onNeedRoots()
      return
    }
    setScanning(true)
    try {
      const result = await window.api.projectScan()
      setProjects(result.projects)
      notify(
        result.added > 0
          ? t('扫描完成，新增 {added} 个项目，共 {total} 个', {
              added: result.added,
              total: result.projects.length
            })
          : t('扫描完成，没有新项目（共 {total} 个）', { total: result.projects.length })
      )
    } catch (error) {
      const text = errText(error)
      const cancelled = text.includes(t('扫描已取消'))
      notify(cancelled ? t('扫描已停止') : text, !cancelled)
    } finally {
      setScanning(false)
    }
  }

  const handleCancelScan = async (): Promise<void> => {
    await window.api.projectScanCancel()
  }

  const handleEnginesScan = async (): Promise<void> => {
    setScanning(true)
    try {
      const list = await window.api.engineScan()
      setEngines(list)
      notify(t('扫描完成，共 {count} 个引擎', { count: list.length }))
    } catch (error) {
      notify(errText(error), true)
    } finally {
      setScanning(false)
    }
  }

  const handleAddEngine = async (): Promise<void> => {
    try {
      const engine = await window.api.engineAdd()
      if (engine) {
        setEngines(await window.api.enginesList())
        notify(t('已添加 {version} {flavor}', { version: engine.version, flavor: engine.flavor }))
      }
    } catch (error) {
      notify(errText(error), true)
    }
  }

  const handleLaunch = async (projectId: string, mode: LaunchMode, engineId?: string): Promise<void> => {
    const project = projects.find((item) => item.id === projectId)
    if (!project || !settings) return

    const engine = engines.find((item) => item.id === (engineId ?? project.engineId))
    if (
      settings.confirmVersionMismatch &&
      engine &&
      project.detected.version &&
      !engine.version.startsWith(`${project.detected.version}.`)
    ) {
      const ok = window.confirm(
        t(
          '项目声明 Godot {declared}，但将用 {actual} 打开。\n可能触发全量资源重新导入，确定继续？',
          { declared: project.detected.version, actual: engine.version }
        )
      )
      if (!ok) return
    }

    try {
      const session = await window.api.launchStart({ projectId, mode, engineId })
      setSessions((prev) => [...prev.filter((item) => item.id !== session.id), session])
      setActiveSessionId(session.id)
      setProjects(await window.api.projectsList())
      notify(t('已启动 {name}', { name: project.name }))
    } catch (error) {
      notify(errText(error), true)
    }
  }

  const handleSaveArgs = async (projectId: string, args: string): Promise<void> => {
    await window.api.projectUpdate(projectId, { args })
    setProjects((prev) => prev.map((project) => (project.id === projectId ? { ...project, args } : project)))
    notify(args ? t('已保存启动参数，下次启动生效') : t('已清空启动参数'))
  }

  const handleInstall = async (items: CatalogItem[]): Promise<void> => {
    for (const item of items) {
      try {
        const job = await window.api.install(item)
        setJobs((prev) => [...prev, job])
      } catch (error) {
        notify(errText(error), true)
      }
    }
    notify(t('已加入下载队列：{items}', { items: items.map((item) => item.label).join(t('、')) }))
  }

  const handleRemoveEngine = async (engine: Engine, mode: 'unregister' | 'delete'): Promise<void> => {
    const label = `${engine.version} ${engine.flavor}`
    const message =
      mode === 'delete'
        ? t('删除 {label} 的整个安装目录？\n\n{path}\n\n目录会移入回收站，可还原。', {
            label,
            path: engine.exePath
          })
        : t('从列表中移除 {label}？\n\n磁盘上的引擎文件不会被删除。', { label })
    if (!window.confirm(message)) return

    try {
      await window.api.engineRemove(engine.id, mode)
      setEngines(await window.api.enginesList())
      notify(mode === 'delete' ? t('已删除 {label} 的安装目录', { label }) : t('已从列表移除 {label}', { label }))
    } catch (error) {
      notify(errText(error), true)
    }
  }

  const saveSettings = async (patch: Partial<Settings>): Promise<void> => {
    const next = await window.api.settingsSet(patch)
    setSettings(next)
  }

  const changeComponentsRoot = async (root: string, moveExisting: boolean): Promise<void> => {
    try {
      const result = await window.api.componentsRootChange(root, moveExisting)
      setSettings(await window.api.settingsGet())
      void refreshEnv()
      if (result.from === result.to) {
        notify(t('组件库位置没有变化'))
      } else if (moveExisting) {
        notify(t('已迁移 {size} MB 到 {to}', { size: (result.movedBytes / 1024 / 1024).toFixed(1), to: result.to }))
      } else {
        notify(t('组件库已切换到 {to}，旧目录保留', { to: result.to }))
      }
    } catch (error) {
      notify((error as Error).message, true)
    }
  }

  const changeDataRoot = async (root: string): Promise<void> => {
    try {
      const result = await window.api.dataRootChange(root)
      void refreshEnv()
      if (result.from === result.to) notify(t('数据目录没有变化'))
      else notify(t('已迁移 {size} 到 {to}', { size: formatBytes(result.movedBytes), to: result.to }))
    } catch (error) {
      notify(errText(error), true)
    }
  }

  const changeEnginesRoot = async (root: string, moveExisting: boolean): Promise<void> => {
    try {
      const result = await window.api.enginesRootChange(root, moveExisting)
      setSettings(await window.api.settingsGet())
      setEngines(await window.api.enginesList())
      void refreshEnv()
      if (result.from === result.to) notify(t('引擎安装库位置没有变化'))
      else if (moveExisting) notify(t('已迁移 {size} 到 {to}', { size: formatBytes(result.movedBytes), to: result.to }))
      else notify(t('引擎安装库已切换到 {to}，旧引擎留在原处', { to: result.to }))
    } catch (error) {
      notify(errText(error), true)
    }
  }

  const changeGodotConfigRoot = async (root: string): Promise<void> => {
    try {
      const result = await window.api.godotConfigRootChange(root)
      setSettings(await window.api.settingsGet())
      void refreshEnv()
      if (result.from === result.to) notify(t('Godot 配置目录没有变化'))
      else if (root.trim() === '') notify(t('Godot 配置目录已恢复默认（{to}）', { to: result.to }))
      else notify(t('Godot 配置目录已切换到 {to}', { to: result.to }))
    } catch (error) {
      notify(errText(error), true)
    }
  }

  /** 项目抽屉里改属性（标签 / 收藏 / 引擎绑定等）：保存后刷新列表与 Git 状态 */
  const updateProject = async (projectId: string, patch: Partial<Project>): Promise<void> => {
    await window.api.projectUpdate(projectId, patch)
    setProjects(await window.api.projectsList())
    try {
      const git = await window.api.projectGit(projectId)
      setGitMap((prev) => ({ ...prev, [projectId]: git }))
    } catch {
      setGitMap((prev) => ({ ...prev, [projectId]: null }))
    }
  }

  const refreshGit = (projectId: string): void => {
    setGitLoading(true)
    window.api
      .projectGit(projectId)
      .then((git) => setGitMap((prev) => ({ ...prev, [projectId]: git })))
      .catch(() => setGitMap((prev) => ({ ...prev, [projectId]: null })))
      .finally(() => setGitLoading(false))
  }

  const cancelJob = (jobId: string): void => {
    void window.api.jobCancel(jobId)
    setJobs((prev) =>
      prev.map((job) => (job.id === jobId ? { ...job, state: 'failed', error: t('已取消') } : job))
    )
  }

  const uninstallComponent = async (kind: 'jdk' | 'gradle' | 'android', version?: string): Promise<void> => {
    await window.api.componentRemove(kind, version)
    setEnv(await window.api.envCheck(true))
  }

  return {
    // 状态
    locale,
    t,
    engines,
    projects,
    icons,
    projectSizes,
    settings,
    env,
    envChecking,
    jobs,
    sessions,
    activeSessionId,
    toast,
    openProjectId,
    openProject,
    gitMap,
    gitLoading,
    scanning,
    updateInfo,
    updateChecking,
    // 简单动作
    setActiveSessionId,
    setOpenProjectId,
    notify,
    refreshEnv,
    checkUpdate,
    handleCreateProject,
    handleAddProject,
    handleDropProject,
    handleDropProjects,
    handleScan,
    handleCancelScan,
    handleEnginesScan,
    handleAddEngine,
    handleRemoveEngine,
    handleLaunch,
    handleSaveArgs,
    handleInstall,
    saveSettings,
    changeComponentsRoot,
    changeDataRoot,
    changeEnginesRoot,
    changeGodotConfigRoot,
    updateProject,
    refreshGit,
    cancelJob,
    uninstallComponent,
    setDefaultEngine: (id: string): void => void window.api.engineSetDefault(id).then(setEngines),
    revealEngine: (id: string): void => void window.api.engineReveal(id),
    revealProject: (id: string): void => void window.api.projectReveal(id),
    refreshProjects: (): void => void window.api.projectRefresh().then(setProjects),
    stopSession: (sessionId: string): void => void window.api.launchStop(sessionId),
    pauseJob: (jobId: string): void => void window.api.jobPause(jobId),
    resumeJob: (jobId: string): void => void window.api.jobResume(jobId),
    clearJobs: (): void => void window.api.jobsClear().then(setJobs)
  }
}

export type GodotHub = ReturnType<typeof useGodotHub>