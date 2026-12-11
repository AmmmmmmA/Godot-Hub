import type { JSX } from 'react'
import { useEffect, useMemo, useState } from 'react'
import type { CatalogItem, Engine, EngineFlavor, ExportTemplate, ReleaseChannel } from '../../../shared/types'
import { formatBytes } from '../../../shared/parsers'
import { errText } from '../lib/format'
import { IconDownload, IconRefresh, IconSearch, IconX } from './icons'

interface Props {
  templates: ExportTemplate[]
  engines: Engine[]
  onClose: () => void
  onInstall: (items: CatalogItem[]) => void
}

const channels: { id: ReleaseChannel | 'all'; label: string }[] = [
  { id: 'stable', label: '稳定版' },
  { id: 'beta', label: 'Beta' },
  { id: 'rc', label: 'RC' }
]

const flavors: { id: EngineFlavor | 'all'; label: string }[] = [
  { id: 'mono', label: '.NET / C#' },
  { id: 'standard', label: '标准版' },
  { id: 'all', label: '全部' }
]

export function InstallDialog({ templates, engines, onClose, onInstall }: Props): JSX.Element {
  const [items, setItems] = useState<CatalogItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [channel, setChannel] = useState<ReleaseChannel | 'all'>('stable')
  const [flavor, setFlavor] = useState<EngineFlavor | 'all'>('mono')
  const [withTemplates, setWithTemplates] = useState(true)
  const [query, setQuery] = useState('')

  const load = (force = false): void => {
    setLoading(true)
    setError(null)
    window.api
      .catalog(force)
      .then((result) => setItems(result))
      .catch((err) => setError(errText(err)))
      .finally(() => setLoading(false))
  }

  useEffect(() => load(false), [])

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = items
      .filter((item) => item.kind === 'engine')
      .filter((item) => item.platform === 'windows' && item.arch === 'x64')
      .filter((item) => (channel === 'all' ? true : item.channel === channel))
      .filter((item) => (flavor === 'all' ? true : item.flavor === flavor))
      .filter((item) => !q || item.version.toLowerCase().includes(q) || item.label.toLowerCase().includes(q))
      .sort(
        (a, b) =>
          b.version.localeCompare(a.version, undefined, { numeric: true }) ||
          (a.flavor === 'mono' ? -1 : 1)
      )
    return { list: filtered.slice(0, 200), total: filtered.length }
  }, [items, channel, flavor, query])

  const installedFor = (item: CatalogItem): Engine | undefined =>
    engines.find(
      (engine) =>
        engine.version === item.version &&
        engine.flavor === item.flavor &&
        engine.channel === item.channel
    )

  const hasTemplates = (item: CatalogItem): boolean =>
    templates.some(
      (tpl) =>
        tpl.version.startsWith(item.version) &&
        (item.flavor === 'mono' ? tpl.version.includes('mono') : !tpl.version.includes('mono'))
    )

  // 归档清单没有文件大小（0），据此判断是否已用 releases 资产补全体积/校验
  const engineItems = items.filter((item) => item.kind === 'engine')
  const archived = engineItems.length > 0 && engineItems.every((item) => item.sizeBytes === 0)

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-card" onClick={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h2 className="modal-title">
              安装引擎
            </h2>
            <span className="badge">
              {archived ? '来源：官方归档页 · 全量' : '来源：官方归档 + 体积/校验'}
            </span>
            <div className="spacer" />
            <button className="btn small ghost" onClick={() => load(true)}>
              <IconRefresh /> 刷新清单
            </button>
            <button className="btn small ghost" onClick={onClose}>
              <IconX />
            </button>
          </div>

          <div style={{ display: 'flex', gap: 14, marginTop: 14, flexWrap: 'wrap', alignItems: 'center' }}>
            <div className="search" style={{ width: 210 }}>
              <IconSearch />
              <input
                placeholder="搜索版本，如 4.5 或 4.7.2"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            <div className="chips">
              {channels.map((item) => (
                <button
                  key={item.id}
                  className={`chip ${channel === item.id ? 'active' : ''}`}
                  onClick={() => setChannel(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="chips">
              {flavors.map((item) => (
                <button
                  key={item.id}
                  className={`chip ${flavor === item.id ? 'active' : ''}`}
                  onClick={() => setFlavor(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <span className="badge">Windows x64</span>
            <span className="row-sub" style={{ whiteSpace: 'normal' }}>
              {loading
                ? '读取中…'
                : `${query.trim() ? '匹配' : '共'} ${rows.total} 个版本${
                    rows.total > rows.list.length ? `，显示前 ${rows.list.length} 个` : ''
                  }`}
            </span>
            {archived && !loading && (
              <span className="row-sub" style={{ whiteSpace: 'normal', maxWidth: 320 }}>
                归档清单覆盖全部历史版本；不含文件体积与 SHA-256，下载时按实际字节数显示。
              </span>
            )}
          </div>
        </div>

        <div className="modal-body">
          {loading && <div className="empty">正在读取官方版本清单…</div>}
          {error && !loading && (
            <div className="empty">
              <h3>清单加载失败</h3>
              <p>{error}</p>
              <button className="btn" onClick={() => load(true)}>
                重试
              </button>
            </div>
          )}
          {!loading && !error && rows.total === 0 && (
            <div className="empty">
              <h3>{items.some((item) => item.kind === 'engine') ? '没有符合条件的版本' : '官方版本清单暂时拉不到'}</h3>
              <p>
                {items.some((item) => item.kind === 'engine')
                  ? '换一个通道或变体再试试。'
                  : '归档页与 GitHub 接口都没拉到数据。可以稍后点「刷新清单」，或检查网络代理。'}
              </p>
              <button className="btn" onClick={() => load(true)}>
                重新拉取
              </button>
            </div>
          )}

          {!loading &&
            !error &&
            rows.list.map((item) => {
              const tpl = hasTemplates(item)
              const installed = installedFor(item)
              const templateItem = items.find(
                (candidate) =>
                  candidate.kind === 'templates' &&
                  candidate.version === item.version &&
                  candidate.channel === item.channel &&
                  candidate.flavor === item.flavor
              )
              return (
                <div className="version-row" key={item.id}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="row-title">
                      {item.version}
                      <span className={`badge ${item.flavor === 'mono' ? 'mono' : 'accent'}`}>
                        {item.flavor === 'mono' ? '.NET' : '标准版'}
                      </span>
                      {item.channel !== 'stable' && <span className="badge warn">{item.channel}</span>}
                      {item.channel === 'stable' && <span className="badge">stable</span>}
                    </div>
                    <div className="row-sub">
                      {item.sizeBytes ? formatBytes(item.sizeBytes) : '体积待下载确认'}
                      {item.publishedAt ? ` · ${item.publishedAt.slice(0, 10)}` : ''}
                    </div>
                  </div>
                  <span className={`badge ${tpl ? 'ok' : ''}`}>{tpl ? '模板已装' : '无模板'}</span>
                  {installed ? (
                    <>
                      <span className={`badge ${installed.isMissing ? 'warn' : 'ok'}`}>
                        {installed.isMissing ? '已登记 · 文件缺失' : '已安装'}
                      </span>
                      {installed.isMissing && (
                        <button
                          className="btn primary small"
                          onClick={() => {
                            const bundle: CatalogItem[] = [item]
                            if (withTemplates && !tpl && templateItem) bundle.push(templateItem)
                            onInstall(bundle)
                          }}
                        >
                          重新安装
                        </button>
                      )}
                      {!installed.isMissing && !tpl && templateItem && (
                        <button className="btn small" onClick={() => onInstall([templateItem])}>
                          补装模板
                        </button>
                      )}
                    </>
                  ) : (
                    <button
                      className="btn primary small"
                      onClick={() => {
                        const bundle: CatalogItem[] = [item]
                        if (withTemplates && !tpl && templateItem) bundle.push(templateItem)
                        onInstall(bundle)
                      }}
                    >
                      <IconDownload /> 安装
                    </button>
                  )}
                </div>
              )
            })}

          <label className="toggle" style={{ marginTop: 14 }}>
            <input
              type="checkbox"
              checked={withTemplates}
              onChange={(event) => setWithTemplates(event.target.checked)}
            />
            同时安装对应导出模板（约 1.1 GB，导出平台必需）
          </label>

          <p style={{ color: 'var(--muted-2)', fontSize: 11.5, marginTop: 12, lineHeight: 1.6 }}>
            引擎装到 <span className="mono-value">%LOCALAPPDATA%\GodotHub\engines</span>，导出模板直接写入
            Godot 编辑器自己的 <span className="mono-value">export_templates</span> 目录——那一层路径是引擎硬编码的，不可改。
          </p>
        </div>

        <div className="modal-foot">
          <span style={{ color: 'var(--muted-2)', fontSize: 11.5 }}>
            版本清单以官方归档页为准，缓存 6 小时；断点续传，有 SHA-256 时自动校验。
          </span>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  )
}
