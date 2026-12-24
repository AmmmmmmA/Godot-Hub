import type { JSX, MouseEvent } from 'react'
import { useState } from 'react'
import type { Engine, EnvReport } from '../../../shared/types'
import { formatBytes } from '../../../shared/parsers'
import godotLogo from '../assets/godot-logo.png'
import { useT } from '../i18n'
import { IconDownload, IconGear, IconRefresh, IconStar, IconTrash } from '../components/icons'

interface Props {
  engines: Engine[]
  env: EnvReport | null
  scanning: boolean
  onScan: () => void
  onAdd: () => void
  onRemove: (engine: Engine, mode: 'unregister' | 'delete') => void
  onSetDefault: (id: string) => void
  onReveal: (id: string) => void
  onOpenInstall: () => void
  onOpenModules: (engine: Engine) => void
}

export function EnginesPage(props: Props): JSX.Element {
  const t = useT()
  const [menu, setMenu] = useState<{ engine: Engine; x: number; y: number } | null>(null)

  const sorted = [...props.engines].sort(
    (a, b) =>
      Number(b.isDefault ?? false) - Number(a.isDefault ?? false) ||
      b.version.localeCompare(a.version, undefined, { numeric: true })
  )

  const chipsFor = (engine: Engine): string[] => {
    // 已装引擎对应的平台（导出模板按本机平台匹配）
    const chips = [props.env?.platform === 'macos' ? 'macOS' : t('Windows')]
    const templates = props.env?.exportTemplates ?? []
    if (
      templates.some(
        (tpl) =>
          tpl.version.startsWith(engine.version) &&
          (engine.flavor === 'mono' ? tpl.version.includes('mono') : !tpl.version.includes('mono'))
      )
    ) {
      chips.push(t('导出模板'))
    }
    if ((props.env?.managed.jdk.length ?? 0) > 0 && props.env?.managed.android.platformTools) chips.push(t('Android'))
    if ((props.env?.managed.gradle.length ?? 0) > 0) chips.push(t('Gradle'))
    if (engine.flavor === 'mono' && (props.env?.dotnet.sdkCount ?? 0) > 0) chips.push(t('.NET'))
    return chips
  }

  const openMenu = (engine: Engine, event: MouseEvent<HTMLButtonElement>): void => {
    if (menu?.engine.id === engine.id) {
      setMenu(null)
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    setMenu({ engine, x: Math.max(12, rect.right - 196), y: rect.bottom + 6 })
  }

  return (
    <>
      <div className="toolbar">
        <button className="btn primary" onClick={props.onOpenInstall}>
          <IconDownload /> {t('下载引擎')}
        </button>
        <button className="btn" onClick={props.onScan} disabled={props.scanning} title={t('扫描 Hub 引擎库与设置里的引擎搜索目录')}>
          <IconRefresh /> {props.scanning ? t('扫描中…') : t('扫描本机')}
        </button>
        <button className="btn ghost" onClick={props.onAdd}>
          {props.env?.platform === 'macos' ? t('添加本地 Godot.app') : t('添加本地 exe')}
        </button>
        <div className="spacer" />
        <span className="badge">{t('{count} 个引擎', { count: props.engines.length })}</span>
      </div>

      {sorted.length === 0 ? (
        <div className="empty">
          <h3>{t('引擎库是空的')}</h3>
          <p>{t('先从官方下载一个版本，或用「添加本地 exe / Godot.app」登记本机已有的引擎。')}</p>
        </div>
      ) : (
        <div className="panel">
          {sorted.map((engine) => (
            <div className="row" key={engine.id}>
              <img className="engine-logo" src={godotLogo} alt="Godot" />
              <div className="row-main">
                <div className="row-title">
                  {engine.version}
                  <span className={`badge ${engine.flavor === 'mono' ? 'mono' : 'accent'}`}>
                    {engine.flavor === 'mono' ? '.NET' : t('标准版')}
                  </span>
                  <span className="badge">{engine.channel}</span>
                  {engine.isDefault && (
                    <span className="badge accent">
                      <IconStar filled /> {t('默认')}
                    </span>
                  )}
                  {engine.isMissing && <span className="badge danger">{t('文件缺失')}</span>}
                  {!engine.verified && <span className="badge warn">{t('未验证')}</span>}
                </div>
                <div className="row-sub" title={engine.exePath}>
                  {engine.exePath} · {formatBytes(engine.sizeBytes)}
                </div>
                <div className="module-chips">
                  {chipsFor(engine).map((chip) => (
                    <span className="badge ok" key={chip}>
                      {chip}
                    </span>
                  ))}
                </div>
              </div>
              <div className="row-actions">
                <button className="btn small" onClick={(event) => openMenu(engine, event)}>
                  <IconGear /> {t('管理')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {menu && (
        <div className="menu-overlay" onClick={() => setMenu(null)}>
          <div
            className="menu-panel"
            style={{ left: menu.x, top: menu.y }}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="menu-item"
              onClick={() => {
                props.onOpenModules(menu.engine)
                setMenu(null)
              }}
            >
              {t('管理模块')}
            </button>
            <button
              className="menu-item"
              onClick={() => {
                props.onReveal(menu.engine.id)
                setMenu(null)
              }}
            >
              {t('在资源管理器中显示')}
            </button>
            {!menu.engine.isDefault && (
              <button
                className="menu-item"
                onClick={() => {
                  props.onSetDefault(menu.engine.id)
                  setMenu(null)
                }}
              >
                {t('设为默认编辑器')}
              </button>
            )}
            <button
              className="menu-item"
              onClick={() => {
                props.onRemove(menu.engine, 'unregister')
                setMenu(null)
              }}
            >
              {t('从列表移除（保留文件）')}
            </button>
            {menu.engine.source === 'downloaded' && !menu.engine.isMissing && (
              <button
                className="menu-item danger"
                onClick={() => {
                  props.onRemove(menu.engine, 'delete')
                  setMenu(null)
                }}
              >
                <IconTrash /> {t('删除引擎文件')}
              </button>
            )}
          </div>
        </div>
      )}
    </>
  )
}
