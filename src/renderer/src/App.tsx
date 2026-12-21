import { useEffect, useRef, useState, type JSX } from 'react'
import type { Engine, Project } from '../../shared/types'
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
import { useGodotHub, type GodotHub } from './state/useGodotHub'

/**
 * 页面骨架：只负责路由（page）、搜索框、弹窗开关这类纯视图状态；
 * 后端数据、事件订阅与业务动作统一在 useGodotHub 里。
 */
export default function App(): JSX.Element {
  const [page, setPage] = useState<Page>('projects')
  const [search, setSearch] = useState('')
  const [installOpen, setInstallOpen] = useState(false)
  const [newProjectOpen, setNewProjectOpen] = useState(false)
  const [argsProject, setArgsProject] = useState<Project | null>(null)
  const [moduleEngine, setModuleEngine] = useState<Engine | null>(null)

  // 事件回调里需要用到 hub 上的 setter；hook 返回后再回填 ref，避免闭包引用未初始化的 hub
  const hubRef = useRef<GodotHub | null>(null)
  const hub = useGodotHub({
    onOpenProject: (projectId) => {
      setPage('projects')
      hubRef.current?.setOpenProjectId(projectId)
    }
  })
  hubRef.current = hub

  const {
    locale,
    t,
    engines,
    projects,
    icons,
    settings,
    env,
    envChecking,
    jobs,
    sessions,
    logs,
    activeSessionId,
    toast,
    openProject,
    gitMap,
    gitLoading,
    scanning,
    setActiveSessionId,
    setOpenProjectId,
    notify,
    refreshEnv,
    handleCreateProject,
    handleAddProject,
    handleDropProject,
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
    updateProject,
    refreshGit,
    cancelJob,
    uninstallComponent
  } = hub

  const pageMeta: Record<Page, { title: string; sub: string }> = {
    projects: { title: t('项目'), sub: t('版本归属、标签与一键启动') },
    engines: { title: t('引擎'), sub: t('本机扫描 · 官方下载 · 导出模板') },
    toolchains: { title: t('工具链'), sub: t('导出平台 · 组件 · Godot 编辑器设置') },
    settings: { title: t('设置'), sub: t('项目根、扫描与启动行为') }
  }

  useEffect(() => {
    if (page === 'toolchains') void refreshEnv()
  }, [page])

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
                icons={icons}
                query={search}
                scanning={scanning}
                onScan={() => void handleScan(() => setPage('settings'))}
                onCancelScan={() => void handleCancelScan()}
                onOpenProject={(project) => setOpenProjectId(project.id)}
                onRevealProject={(project) => hub.revealProject(project.id)}
                onEditArgs={setArgsProject}
                onRemoveProject={(project) => void handleDropProject(project, 'remove')}
                onDeleteProject={(project) => void handleDropProject(project, 'delete')}
                onCreateNew={() => setNewProjectOpen(true)}
                onAdd={handleAddProject}
                onRefresh={hub.refreshProjects}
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
                onSetDefault={hub.setDefaultEngine}
                onReveal={hub.revealEngine}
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
            onUpdate={(patch) => void updateProject(openProject.id, patch)}
            onRemove={() => void handleDropProject(openProject, 'remove')}
            onDelete={() => void handleDropProject(openProject, 'delete')}
            onReveal={() => hub.revealProject(openProject.id)}
            onRefreshGit={() => refreshGit(openProject.id)}
          />
        )}

        {moduleEngine && (
          <ModuleDialog
            engine={moduleEngine}
            env={env}
            onClose={() => setModuleEngine(null)}
            onInstall={(items) => void handleInstall(items)}
            onUninstall={uninstallComponent}
          />
        )}

        {newProjectOpen && (
          <NewProjectDialog
            engines={engines}
            defaultDir={
              settings?.projectRoots[0] ??
              (env ? `${env.homeDir}${env.platform === 'macos' ? '/' : '\\'}GodotProjects` : '')
            }
            onClose={() => setNewProjectOpen(false)}
            onCreate={handleCreateProject}
            onPickFolder={window.api.pickFolder}
          />
        )}

        {argsProject && (
          <LaunchArgsDialog
            project={argsProject}
            onClose={() => setArgsProject(null)}
            onSave={(args) => handleSaveArgs(argsProject.id, args)}
          />
        )}

        {installOpen && (
          <InstallDialog
            templates={env?.exportTemplates ?? []}
            engines={engines}
            hostPlatform={env?.platform}
            enginesDir={env ? `${env.disk.path}${env.platform === 'macos' ? '/' : '\\'}engines` : undefined}
            onClose={() => setInstallOpen(false)}
            onInstall={(items) => {
              void handleInstall(items)
              setInstallOpen(false)
            }}
          />
        )}

        <DownloadsPanel
          jobs={jobs}
          onCancel={cancelJob}
          onPause={hub.pauseJob}
          onResume={hub.resumeJob}
          onClear={hub.clearJobs}
        />

        {activeSession && (
          <LogPanel
            session={activeSession}
            projectName={activeProject?.name ?? t('未知项目')}
            logs={logs[activeSession.id] ?? []}
            onClose={() => setActiveSessionId(null)}
            onStop={() => hub.stopSession(activeSession.id)}
          />
        )}

        {toast && <div className={`toast ${toast.error ? 'error' : ''}`}>{toast.text}</div>}
      </div>
    </I18nProvider>
  )
}