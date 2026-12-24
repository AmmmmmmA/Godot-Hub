import { useEffect, useMemo, useRef, useState, type JSX } from 'react'
import type { Engine, Project } from '../../../shared/types'
import { sortByRecent } from '../lib/format'
import { ProjectRow } from '../components/ProjectRow'
import { IconFolder, IconGrid, IconRefresh, IconTrash, IconX } from '../components/icons'
import { useLocale, useT } from '../i18n'

interface Props {
  projects: Project[]
  engines: Engine[]
  /** 项目 id → 图标 data URL（按需加载） */
  icons: Record<string, string>
  /** 项目 id → 占用空间（字节，不含生成目录） */
  sizes: Record<string, number>
  query: string
  scanning: boolean
  onOpenProject: (project: Project) => void
  onRevealProject: (project: Project) => void
  onEditArgs: (project: Project) => void
  onRemoveProject: (project: Project) => void
  onDeleteProject: (project: Project) => void
  onRemoveProjects: (projects: Project[]) => void
  onDeleteProjects: (projects: Project[]) => void
  onCreateNew: () => void
  onAdd: () => void
  onScan: () => void
  onCancelScan: () => void
  onRefresh: () => void
}

type SortKey = 'default' | 'recent' | 'name' | 'version' | 'size'

const SORT_LABELS: Record<SortKey, string> = {
  default: '默认排序',
  recent: '最近打开',
  name: '名称',
  version: '引擎版本',
  size: '占用空间'
}

/** 按语义版本逐段比较：4.10 > 4.9，非数字后缀不参与数字比较 */
const compareVersionText = (a: string, b: string): number => {
  const pa = a.split(/[.\-\s]/).filter(Boolean)
  const pb = b.split(/[.\-\s]/).filter(Boolean)
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const x = Number.parseInt(pa[i] ?? '0', 10)
    const y = Number.parseInt(pb[i] ?? '0', 10)
    if (Number.isFinite(x) && Number.isFinite(y) && x !== y) return y - x
  }
  return 0
}

export function ProjectsPage(props: Props): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const query = props.query.trim().toLowerCase()
  const [sort, setSort] = useState<SortKey>('default')
  /** 多选模式：默认隐藏复选框，点「多选」后才显示并允许勾选 / 批量操作 */
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const selectAllRef = useRef<HTMLInputElement | null>(null)

  // 项目被移除 / 删除后，清掉选择集合里已经不存在的 id
  useEffect(() => {
    setSelected((prev) => {
      const alive = new Set(props.projects.map((project) => project.id))
      let changed = false
      const next = new Set<string>()
      for (const id of prev) {
        if (alive.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
    if (props.projects.length === 0) setSelecting(false)
  }, [props.projects])

  const engineById = useMemo(() => new Map(props.engines.map((engine) => [engine.id, engine])), [props.engines])

  const filtered = useMemo(() => {
    const matched = props.projects.filter((project) => {
      if (!query) return true
      const engine = engineById.get(project.engineId ?? '')
      if (project.name.toLowerCase().includes(query)) return true
      if (project.path.toLowerCase().includes(query)) return true
      if (project.detected.version?.toLowerCase().includes(query)) return true
      if (engine?.version.toLowerCase().includes(query)) return true
      return project.tags.some((tag) => tag.toLowerCase().includes(query))
    })

    const byName = (a: Project, b: Project): number =>
      a.name.localeCompare(b.name, locale, { numeric: true, sensitivity: 'base' })

    if (sort === 'default') return sortByRecent(matched)
    if (sort === 'recent') {
      return [...matched].sort(
        (a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0) || byName(a, b)
      )
    }
    if (sort === 'name') return [...matched].sort(byName)
    if (sort === 'version') {
      const versionOf = (project: Project): string =>
        engineById.get(project.engineId ?? '')?.version ?? project.detected.version ?? ''
      return [...matched].sort(
        (a, b) => compareVersionText(versionOf(a), versionOf(b)) || byName(a, b)
      )
    }
    return [...matched].sort((a, b) => {
      const sa = props.sizes[a.id]
      const sb = props.sizes[b.id]
      // 还没统计出体积的项目排在最后，避免数字是 0 时乱序抖动
      if (sa === undefined && sb === undefined) return byName(a, b)
      if (sa === undefined) return 1
      if (sb === undefined) return -1
      return sb - sa || byName(a, b)
    })
  }, [props.projects, props.sizes, props.engines, engineById, query, sort, locale])

  const filteredIds = useMemo(() => filtered.map((project) => project.id), [filtered])
  const selectedProjects = useMemo(
    () => props.projects.filter((project) => selected.has(project.id)),
    [props.projects, selected]
  )
  const allSelected = filteredIds.length > 0 && filteredIds.every((id) => selected.has(id))
  const someSelected = filteredIds.some((id) => selected.has(id))

  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someSelected && !allSelected
  }, [someSelected, allSelected, filteredIds])

  const toggleSelect = (project: Project): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(project.id)) next.delete(project.id)
      else next.add(project.id)
      return next
    })
  }

  const toggleAll = (): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      for (const id of filteredIds) {
        if (allSelected) next.delete(id)
        else next.add(id)
      }
      return next
    })
  }

  const clearSelection = (): void => setSelected(new Set())
  const exitSelecting = (): void => {
    setSelecting(false)
    setSelected(new Set())
  }

  return (
    <>
      <div className={`toolbar ${selecting ? 'selecting-toolbar' : ''}`}>
        {selecting ? (
          <>
            <label className="select-all" title={t('全选当前列表')}>
              <input
                ref={selectAllRef}
                type="checkbox"
                checked={allSelected}
                onChange={toggleAll}
                disabled={filteredIds.length === 0}
              />
              {t('全选')}
            </label>
            <span className="select-count">
              {t('已选 {count} 项', { count: selected.size })}
            </span>
            <div className="spacer" />
            {selected.size > 0 && (
              <>
                <button
                  className="btn small"
                  onClick={() => props.onRemoveProjects(selectedProjects)}
                >
                  <IconX /> {t('移除所选')}
                </button>
                <button
                  className="btn small danger"
                  onClick={() => props.onDeleteProjects(selectedProjects)}
                >
                  <IconTrash /> {t('删除所选')}
                </button>
                <span className="toolbar-divider" />
                <button className="btn small ghost" onClick={clearSelection}>
                  {t('取消选择')}
                </button>
              </>
            )}
            <button className="btn small primary" onClick={exitSelecting}>
              {t('完成多选')}
            </button>
          </>
        ) : (
          <>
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
            {props.projects.length > 0 && (
              <>
                <select
                  className="select-input sort-select"
                  value={sort}
                  onChange={(event) => setSort(event.target.value as SortKey)}
                  title={t('排序方式')}
                  aria-label={t('排序方式')}
                >
                  {(Object.keys(SORT_LABELS) as SortKey[]).map((key) => (
                    <option key={key} value={key}>
                      {t(SORT_LABELS[key])}
                    </option>
                  ))}
                </select>
                <button className="btn small ghost" onClick={() => setSelecting(true)}>
                  {t('多选')}
                </button>
              </>
            )}
            <span className="badge">
              {t('{count} 个项目 · {missing} 个缺失', {
                count: props.projects.length,
                missing: props.projects.filter((p) => p.missing).length
              })}
            </span>
          </>
        )}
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
              engine={engineById.get(project.engineId ?? '')}
              icon={props.icons[project.id]}
              sizeBytes={props.sizes[project.id]}
              selectable={selecting}
              selected={selected.has(project.id)}
              onToggleSelect={toggleSelect}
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