import type { JSX, KeyboardEvent, MouseEvent } from 'react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Engine, Project } from '../../../shared/types'
import { formatBytes } from '../../../shared/parsers'
import { useLocale, useT } from '../i18n'
import { relativeTime } from '../lib/format'
import { IconCheck, IconChevronRight, IconDots, IconFolder, IconStar, IconTerminal, IconTrash, IconX } from './icons'

interface Props {
  project: Project
  engine?: Engine
  /** 图标 data URL：由列表页按需从后端批量拉取后透传，不在 Project 里 */
  icon?: string
  /** 项目占用空间（字节，不含生成目录）；还没统计完时是 undefined */
  sizeBytes?: number
  /** 处于多选模式时才显示复选框，点击整行切换选中而不是打开项目 */
  selectable: boolean
  selected: boolean
  onToggleSelect: (project: Project) => void
  onOpen: (project: Project) => void
  onReveal: (project: Project) => void
  onEditArgs: (project: Project) => void
  onRemove: (project: Project) => void
  onDelete: (project: Project) => void
}

const MENU_WIDTH = 176
const MENU_HEIGHT = 190

/** 项目行：与引擎列表共用 .row 结构，行尾用「•••」收操作，和 Unity Hub 一致 */
export function ProjectRow({
  project,
  engine,
  icon,
  sizeBytes,
  selectable,
  selected,
  onToggleSelect,
  onOpen,
  onReveal,
  onEditArgs,
  onRemove,
  onDelete
}: Props): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const initials = project.name.slice(0, 2).toUpperCase()
  const versionLabel = engine
    ? `${engine.version} ${engine.flavor}`
    : project.detected.version
      ? t('{version} 未绑定', { version: project.detected.version })
      : t('未绑定引擎')

  const [menu, setMenu] = useState<{ left: number; top: number } | null>(null)
  const kebabRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  /** 菜单用 portal + fixed 定位：贴着按钮右边缘，下方放不开就翻到上面 */
  const toggleMenu = (event: MouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation()
    if (menu) {
      setMenu(null)
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    const left = Math.max(8, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8))
    const below = rect.bottom + MENU_HEIGHT
    const top = below > window.innerHeight ? Math.max(8, rect.top - MENU_HEIGHT - 6) : rect.bottom + 6
    setMenu({ left, top })
  }

  useEffect(() => {
    if (!menu) return

    const close = (): void => setMenu(null)
    const onDown = (event: globalThis.MouseEvent): void => {
      const target = event.target as Node
      // 点在菜单或「•••」上不算外部点击，否则刚点开就被关掉
      if (menuRef.current?.contains(target) || kebabRef.current?.contains(target)) return
      setMenu(null)
    }
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') setMenu(null)
    }

    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [menu])

  const open = (): void => {
    if (selectable) onToggleSelect(project)
    else onOpen(project)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      open()
    }
  }

  const pick = (action: () => void) => (event: MouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation()
    setMenu(null)
    action()
  }

  return (
    <div
      className={`row project-row ${selectable && selected ? 'selected' : ''}`}
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={onKeyDown}
      title={project.path}
    >
      <span className="project-thumb">
        {icon ? <img src={icon} alt="" /> : <span className="fallback">{initials}</span>}
        {selectable && (
          <span
            className={`thumb-check ${selected ? 'on' : ''}`}
            aria-label={t('选择 {name}', { name: project.name })}
          >
            {selected && <IconCheck />}
          </span>
        )}
      </span>

      <div className="row-main">
        <div className="row-title">
          {project.name}
          <span className={`badge ${project.detected.dotnet ? 'mono' : 'accent'}`}>{versionLabel}</span>
          {project.detected.renderer && <span className="badge">{project.detected.renderer}</span>}
          {project.favorite && (
            <span className="badge accent">
              <IconStar filled />
            </span>
          )}
          {project.missing && <span className="badge danger">{t('目录缺失')}</span>}
        </div>
        <div className="row-sub meta-line">
          <span className="path">{project.path}</span>
          {typeof sizeBytes === 'number' && (
            <span className="row-size" title={t('项目占用（不含 .godot / .git 等生成目录）')}>
              {formatBytes(sizeBytes)}
            </span>
          )}
        </div>
        {project.args && (
          <div className="row-sub args-line" title={t('启动参数：{args}', { args: project.args })}>
            <span className="args-tag">{t('参数')}</span>
            {project.args}
          </div>
        )}
      </div>

      <div className="row-actions">
        <span className="row-time">{relativeTime(project.lastOpenedAt, t, locale)}</span>
        {!selectable && (
          <>
            <button
              className="btn small ghost"
              onClick={(event) => {
                event.stopPropagation()
                open()
              }}
            >
              <IconFolder /> {t('打开项目')}
            </button>
            <button
              ref={kebabRef}
              className={`btn small ghost kebab ${menu ? 'active' : ''}`}
              title={t('更多操作')}
              aria-haspopup="menu"
              aria-expanded={Boolean(menu)}
              onClick={toggleMenu}
            >
              <IconDots />
            </button>
          </>
        )}
      </div>

      {menu &&
        createPortal(
          <div
            ref={menuRef}
            className="menu"
            role="menu"
            style={{ left: menu.left, top: menu.top, width: MENU_WIDTH }}
            onClick={(event) => event.stopPropagation()}
          >
            <button className="menu-item" role="menuitem" onClick={pick(open)}>
              <IconChevronRight /> {t('打开详情')}
            </button>
            <button className="menu-item" role="menuitem" onClick={pick(() => onReveal(project))}>
              <IconFolder /> {t('在资源管理器中显示')}
            </button>
            <button className="menu-item" role="menuitem" onClick={pick(() => onEditArgs(project))}>
              <IconTerminal /> {t('启动参数…')}
            </button>
            <div className="menu-sep" />
            <button className="menu-item" role="menuitem" onClick={pick(() => onRemove(project))}>
              <IconX /> {t('从列表移除')}
            </button>
            <button className="menu-item danger" role="menuitem" onClick={pick(() => onDelete(project))}>
              <IconTrash /> {t('删除项目')}
            </button>
          </div>,
          document.body
        )}
    </div>
  )
}
