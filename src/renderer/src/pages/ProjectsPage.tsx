import type { JSX } from 'react'
import type { Engine, Project } from '../../../shared/types'
import { useT } from '../i18n'
import { sortByRecent } from '../lib/format'
import { ProjectRow } from '../components/ProjectRow'
import { IconFolder, IconGrid, IconRefresh } from '../components/icons'

interface Props {
  projects: Project[]
  engines: Engine[]
  /** 项目 id → 图标 data URL（按需加载） */
  icons: Record<string, string>
  query: string
  scanning: boolean
  onOpenProject: (project: Project) => void
  onRevealProject: (project: Project) => void
  onEditArgs: (project: Project) => void
  onRemoveProject: (project: Project) => void
  onDeleteProject: (project: Project) => void
  onCreateNew: () => void
  onAdd: () => void
  onScan: () => void
  onCancelScan: () => void
  onRefresh: () => void
}

export function ProjectsPage(props: Props): JSX.Element {
  const t = useT()
  const query = props.query.trim().toLowerCase()

  const filtered = sortByRecent(props.projects).filter((project) => {
    if (!query) return true
    const engine = props.engines.find((e) => e.id === project.engineId)
    return [project.name, project.path, project.detected.version, engine?.version, ...project.tags]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(query))
  })

  return (
    <>
      <div className="toolbar">
        <button className="btn primary" onClick={props.onCreateNew}>
          {t('新建项目')}
        </button>
        <button className="btn" onClick={props.onAdd}>
          <IconFolder /> {t('添加项目')}
        </button>
        <button className="btn" onClick={props.scanning ? props.onCancelScan : props.onScan}>
          <IconRefresh /> {props.scanning ? t('停止扫描') : t('扫描目录')}
        </button>
        <button className="btn ghost" onClick={props.onRefresh}>
          {t('刷新状态')}
        </button>
        <div className="spacer" />
        <span className="badge">
          {t('{count} 个项目 · {missing} 个缺失', {
            count: props.projects.length,
            missing: props.projects.filter((p) => p.missing).length
          })}
        </span>
      </div>

      {props.projects.length === 0 ? (
        <div className="empty">
          <h3>{t('还没有项目')}</h3>
          <p>{t('用已登记的引擎新建一个，或添加已有的 project.godot。')}</p>
          <div className="toolbar" style={{ justifyContent: 'center' }}>
            <button className="btn primary" onClick={props.onCreateNew}>
              {t('新建项目')}
            </button>
            <button className="btn" onClick={props.onAdd}>
              <IconFolder /> {t('添加项目文件')}
            </button>
            <button className="btn" onClick={props.scanning ? props.onCancelScan : props.onScan}>
              <IconGrid /> {props.scanning ? t('停止扫描') : t('扫描项目根目录')}
            </button>
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div className="empty">
          <h3>{t('没有匹配「{query}」的项目', { query: props.query })}</h3>
          <p>{t('试试项目名、路径、版本号或标签。')}</p>
        </div>
      ) : (
        <div className="panel">
          {filtered.map((project) => (
            <ProjectRow
              key={project.id}
              project={project}
              engine={props.engines.find((engine) => engine.id === project.engineId)}
              icon={props.icons[project.id]}
              onOpen={props.onOpenProject}
              onReveal={props.onRevealProject}
              onEditArgs={props.onEditArgs}
              onRemove={props.onRemoveProject}
              onDelete={props.onDeleteProject}
            />
          ))}
        </div>
      )}
    </>
  )
}
