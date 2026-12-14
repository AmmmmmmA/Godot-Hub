import type { JSX } from 'react'
import iconUrl from '../assets/icon.png'
import { useT } from '../i18n'
import { IconCube, IconGear, IconGrid, IconWrench } from './icons'

export type Page = 'projects' | 'engines' | 'toolchains' | 'settings'

interface Props {
  page: Page
  onNavigate: (page: Page) => void
  projectCount: number
  engineCount: number
  engineSummary: string
}

export function Sidebar({ page, onNavigate, projectCount, engineCount, engineSummary }: Props): JSX.Element {
  const t = useT()
  const items: { id: Page; label: string; icon: JSX.Element }[] = [
    { id: 'projects', label: t('项目'), icon: <IconGrid /> },
    { id: 'engines', label: t('引擎'), icon: <IconCube /> },
    { id: 'toolchains', label: t('工具链'), icon: <IconWrench /> },
    { id: 'settings', label: t('设置'), icon: <IconGear /> }
  ]

  return (
    <aside className="sidebar">
      <div className="brand">
        <img className="brand-mark" src={iconUrl} alt="Godot Hub" />
        <div>
          <div className="brand-name">Godot Hub</div>
          <div className="brand-sub">ENGINE &amp; PROJECT HUB</div>
        </div>
      </div>

      {items.map((item) => (
        <button
          key={item.id}
          className={`nav-item ${page === item.id ? 'active' : ''}`}
          onClick={() => onNavigate(item.id)}
        >
          <span className="icon">{item.icon}</span>
          {item.label}
          {item.id === 'projects' && <span className="nav-count">{projectCount}</span>}
          {item.id === 'engines' && <span className="nav-count">{engineCount}</span>}
        </button>
      ))}

      <div className="sidebar-foot">
        <div>{engineSummary}</div>
        <div>{t('v0.1.0 · 本地方案')}</div>
      </div>
    </aside>
  )
}
