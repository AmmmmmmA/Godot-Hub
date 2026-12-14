import { useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { DEFAULT_LOCALE, makeT, type Locale } from '../../shared/i18n'
import type {
  CatalogItem,
  CreateProjectInput,
  Engine,
  EnvReport,
  GitInfo,
  Job,
  LaunchMode,
  LogLine,
  Project,
  Session,
  Settings
} from '../../shared/types'
import { DownloadsPanel, LogPanel } from './components/Panels'
import { InstallDialog } from './components/InstallDialog'
import { ModuleDialog } from './components/ModuleDialog'
import { LaunchArgsDialog } from './components/LaunchArgsDialog'
import { NewProjectDialog } from './components/NewProjectDialog'
import { ProjectDrawer } from './components/ProjectDrawer'
import { Sidebar, type Page } from './components/Sidebar'
import { IconSearch } from './components/icons'
import { I18nProvider } from './i18n'
import { EnginesPage } from './pages/EnginesPage'
import { ProjectsPage } from './pages/ProjectsPage'
import { SettingsPage } from './pages/SettingsPage'
import { ToolchainsPage } from './pages/ToolchainsPage'
import { errText } from './lib/format'

export default function App(): JSX.Element {
  const [page, setPage] = useState<Page>('projects')
  const [engines, setEngines] = useState<Engine[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [settings, setSettings] = useState<Settings | null>(null)
  const [env, setEnv] = useState<EnvReport | null>(null)
  const [envChecking, setEnvChecking] = useState(false)
  const [jobs, setJobs] = useState<Job[]>([])
  const [sessions, setSessions] = useState<Session[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [logs, setLogs] = useState<Record<string, LogLine[]>>({})
  const [search, setSearch] = useState('')
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(null)
  const [openProjectId, setOpenProjectId] = useState<string | null>(null)
  const [installOpen, setInstallOpen] = useState(false)
  const [newProjectOpen, setNewProjectOpen] = useState(false)
  const [argsProject, setArgsProject] = useState<Project | null>(null)
  const [moduleEngine, setModuleEngine] = useState<Engine | null>(null)
  const [gitMap, setGitMap] = useState<Record<string, GitInfo | null>>({})
  const [gitLoading, setGitLoading] = useState(false)
  const [scanning, setScanning] = useState(false)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const locale: Locale = settings?.language ?? DEFAULT_LOCALE
  const t = useMemo(() => makeT(locale), [locale])
  /** 订阅回调在挂载时就闭包了当时的 t，语言切换后用 ref 拿最新的 */
  const tRef = useRef(t)
  tRef.current = t

  const pageMeta: Record<Page, { title: string; sub: string }> = {
    projects: { title: t('项目'), sub: t('版本归属、标签与一键启动') },
    engines: { title: t('引擎'), sub: t('本机扫描 · 官方下载 · 导出模板') },
    toolchains: { title: t('工具链'), sub: t('导出平台 · 组件 · Godot 编辑器设置') },
    settings: { title: t('设置'), sub: t('项目根、扫描与启动行为') }
  }

  const notify = (text: string, error = false): void => {
    setToast({ text, error })
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), error ? 5000 : 2800)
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

    const offLog = window.api.onLog((line) => {
      setLogs((prev) => {
        const current = prev[line.sessionId] ?? []
        const next = [...current, line]
        return { ...prev, [line.sessionId]: next.slice(-2000) }
      })
    })

    const offExit = window.api.onSessionExit((session) => {
      setSessions((prev) => prev.map((item) => (item.id === session.id ? session : item)))
      const current = tRef.current
      notify(current('进程已退出（退出码 {code}）', { code: session.exitCode ?? 0 }), Boolean(session.exitCode))
    })

    const offOpenProject = window.api.onOpenProject((projectId) => {
      setPage('projects')
      setOpenProjectId(projectId)
    })

    return () => {
      offChanged()
      offJob()
      offLog()
      offExit()
      offOpenProject()
    }
  }, [])

  useEffect(() => {
    if (page === 'toolchains') void refreshEnv()
  }, [page])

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
  const handleDropProject = async (project: Project, mode: 'remove' | 'delete'): Promise<void> => {
    const message =
      mode === 'delete'
        ? t(
            '删除项目「{name}」及整个目录？\n\n{path}\n\n目录会移入回收站，可用「还原」找回；在 Hub 内无法撤销。',
            { name: project.name, path: project.path }
          )
        : t('从列表中移除「{name}」？\n\n只取消 Godot Hub 的登记，磁盘上的项目文件不会被删除。', {
            name: project.name
          })
    if (!window.confirm(message)) return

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
    } catch (error) {
      notify(errText(error), true)
    }
  }

  const handleScan = async (): Promise<void> => {
    if (!settings || settings.projectRoots.length === 0) {
      notify(t('请先在「设置」里添加项目根目录'), true)
      setPage('settings')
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
      setLogs((prev) => ({ ...prev, [session.id]: [] }))
      setProjects(await window.api.projectsList())
      notify(t('已启动 {name}', { name: project.name }))
    } catch (error) {
      notify(errText(error), true)
    }
  }

  const handleSaveArgs = async (args: string): Promise<void> => {
    if (!argsProject) return
    const id = argsProject.id
    await window.api.projectUpdate(id, { args })
    setProjects((prev) => prev.map((project) => (project.id === id ? { ...project, args } : project)))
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

  const activeSession = sessions.find((session) => session.id === activeSessionId)
  const activeProject = projects.find((project) => project.id === activeSession?.projectId)

  const engineSummary = engines.length
    ? t('{version} · 共 {count} 个', {
        version: engines.filter((e) => e.isDefault)[0]?.version ?? engines[0].version,
        count: engines.length
      })
    : t('尚未登记引擎')

  return (
    <I18nProvider locale={locale}>
      <div className="app">
        <Sidebar
          page={page}
          onNavigate={setPage}
          projectCount={projects.length}
          engineCount={engines.length}
          engineSummary={engineSummary}
        />

        <main className="main">
          <header className="topbar">
            <div>
              <h1 className="page-title">{pageMeta[page].title}</h1>
              <div className="page-sub">{pageMeta[page].sub}</div>
            </div>
            <div className="spacer" />
            {page === 'projects' && (
              <div className="search">
                <IconSearch />
                <input
                  placeholder={t('搜索项目 / 路径 / 版本 / 标签')}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </div>
            )}
          </header>

          <section className="content">
            {page === 'projects' && (
              <ProjectsPage
                projects={projects}
                engines={engines}
                query={search}
                scanning={scanning}
                onScan={handleScan}
                onCancelScan={() => void handleCancelScan()}
                onOpenProject={(project) => setOpenProjectId(project.id)}
                onRevealProject={(project) => void window.api.projectReveal(project.id)}
                onEditArgs={setArgsProject}
                onRemoveProject={(project) => void handleDropProject(project, 'remove')}
                onDeleteProject={(project) => void handleDropProject(project, 'delete')}
                onCreateNew={() => setNewProjectOpen(true)}
                onAdd={handleAddProject}
                onRefresh={() => void window.api.projectRefresh().then(setProjects)}
              />
            )}

            {page === 'engines' && (
              <EnginesPage
                engines={engines}
                env={env}
                scanning={scanning}
                onScan={handleEnginesScan}
                onAdd={handleAddEngine}
                onRemove={(engine, mode) => void handleRemoveEngine(engine, mode)}
                onSetDefault={(id) => void window.api.engineSetDefault(id).then(setEngines)}
                onReveal={(id) => void window.api.engineReveal(id)}
                onOpenInstall={() => setInstallOpen(true)}
                onOpenModules={(engine) => setModuleEngine(engine)}
              />
            )}

            {page === 'toolchains' && (
              <ToolchainsPage
                env={env}
                engines={engines}
                checking={envChecking}
                onRecheck={() => void refreshEnv(true)}
                onOpenGodotConfig={() => env && void window.api.openPath(env.godotConfigDir)}
                onInstall={(items) => void handleInstall(items)}
                onRefreshEnv={() => void refreshEnv(true)}
                onNotify={(text, error) => notify(text, Boolean(error))}
              />
            )}

            {page === 'settings' && settings && (
              <SettingsPage
                settings={settings}
                env={env}
                onSave={saveSettings}
                onPickFolder={window.api.pickFolder}
                onComponentsRootChange={changeComponentsRoot}
                onOpenPath={window.api.openPath}
              />
            )}
          </section>
        </main>

        {openProject && (
          <ProjectDrawer
            project={openProject}
            engines={engines}
            git={gitMap[openProject.id] ?? null}
            gitLoading={gitLoading}
            running={sessions.find((session) => session.projectId === openProject.id && session.running)}
            onClose={() => setOpenProjectId(null)}
            onLaunch={(mode, engineId) => void handleLaunch(openProject.id, mode, engineId)}
            onUpdate={(patch) =>
              void window.api.projectUpdate(openProject.id, patch).then(() => {
                void window.api.projectsList().then(setProjects)
                void window.api
                  .projectGit(openProject.id)
                  .then((git) => setGitMap((prev) => ({ ...prev, [openProject.id]: git })))
              })
            }
            onRemove={() => void handleDropProject(openProject, 'remove')}
            onDelete={() => void handleDropProject(openProject, 'delete')}
            onReveal={() => void window.api.projectReveal(openProject.id)}
            onRefreshGit={() => {
              setGitLoading(true)
              void window.api
                .projectGit(openProject.id)
                .then((git) => setGitMap((prev) => ({ ...prev, [openProject.id]: git })))
                .finally(() => setGitLoading(false))
            }}
          />
        )}

        {moduleEngine && (
          <ModuleDialog
            engine={moduleEngine}
            env={env}
            onClose={() => setModuleEngine(null)}
            onInstall={(items) => void handleInstall(items)}
            onUninstall={async (kind, version) => {
              await window.api.componentRemove(kind, version)
              setEnv(await window.api.envCheck(true))
            }}
          />
        )}

        {newProjectOpen && (
          <NewProjectDialog
            engines={engines}
            defaultDir={settings?.projectRoots[0] ?? 'D:\\GodotProjects'}
            onClose={() => setNewProjectOpen(false)}
            onCreate={handleCreateProject}
            onPickFolder={window.api.pickFolder}
          />
        )}

        {argsProject && (
          <LaunchArgsDialog project={argsProject} onClose={() => setArgsProject(null)} onSave={handleSaveArgs} />
        )}

        {installOpen && (
          <InstallDialog
            templates={env?.exportTemplates ?? []}
            engines={engines}
            onClose={() => setInstallOpen(false)}
            onInstall={(items) => {
              void handleInstall(items)
              setInstallOpen(false)
            }}
          />
        )}

        <DownloadsPanel
          jobs={jobs}
          onCancel={(jobId) => {
            void window.api.jobCancel(jobId)
            setJobs((prev) =>
              prev.map((job) => (job.id === jobId ? { ...job, state: 'failed', error: t('已取消') } : job))
            )
          }}
          onPause={(jobId) => void window.api.jobPause(jobId)}
          onResume={(jobId) => void window.api.jobResume(jobId)}
          onClear={() => void window.api.jobsClear().then(setJobs)}
        />

        {activeSession && (
          <LogPanel
            session={activeSession}
            projectName={activeProject?.name ?? t('未知项目')}
            logs={logs[activeSession.id] ?? []}
            onClose={() => setActiveSessionId(null)}
            onStop={() => void window.api.launchStop(activeSession.id)}
          />
        )}

        {toast && <div className={`toast ${toast.error ? 'error' : ''}`}>{toast.text}</div>}
      </div>
    </I18nProvider>
  )
}
