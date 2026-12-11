import type { JSX } from 'react'
import { useEffect, useMemo, useState } from 'react'
import type { CatalogItem, Engine, EnvReport } from '../../../shared/types'
import { formatBytes } from '../../../shared/parsers'
import { errText } from '../lib/format'
import { IconX } from './icons'

interface Props {
  engine: Engine
  env: EnvReport | null
  onClose: () => void
  onInstall: (items: CatalogItem[]) => void
  onUninstall: (kind: 'jdk' | 'gradle' | 'android', version?: string) => Promise<void>
}

export function ModuleDialog({ engine, env, onClose, onInstall, onUninstall }: Props): JSX.Element {
  const [items, setItems] = useState<CatalogItem[]>([])
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())

  useEffect(() => {
    window.api
      .catalog(false)
      .then(setItems)
      .catch((err) => setError(errText(err)))
  }, [])

  const jdk = items.find((item) => item.kind === 'jdk')
  const gradle = items.find((item) => item.kind === 'gradle')
  const android = items.filter((item) => item.kind === 'android-sdk' || item.kind === 'android-pkg')
  const template = items.find(
    (item) => item.kind === 'templates' && item.version === engine.version && item.flavor === engine.flavor
  )

  const jdkInstalled = (env?.managed.jdk.length ?? 0) > 0
  const androidInstalled =
    Boolean(env?.managed.android.platformTools) &&
    (env?.managed.android.buildTools.length ?? 0) > 0 &&
    (env?.managed.android.platforms.length ?? 0) > 0
  const gradleInstalled = (env?.managed.gradle.length ?? 0) > 0
  const templateInstalled = (env?.exportTemplates ?? []).some(
    (tpl) =>
      tpl.version.startsWith(engine.version) &&
      (engine.flavor === 'mono' ? tpl.version.includes('mono') : !tpl.version.includes('mono'))
  )

  const androidPkgStatus = (item: CatalogItem): 'managed' | 'system' | 'missing' => {
    const path = item.id.replace('android:', '')
    const [group, version] = path.split(';')
    const managed = env?.managed.android
    const system = env?.androidSdk
    if (group === 'cmdline-tools') return managed?.cmdlineTools ? 'managed' : 'missing'
    if (group === 'platform-tools') {
      if (managed?.platformTools) return 'managed'
      return system?.platformTools ? 'system' : 'missing'
    }
    if (group === 'build-tools') {
      const ver = version ?? ''
      if (managed?.buildTools.includes(ver)) return 'managed'
      return system?.buildTools.includes(ver) ? 'system' : 'missing'
    }
    if (group === 'platforms') {
      const ver = version ?? ''
      if (managed?.platforms.includes(ver)) return 'managed'
      return system?.platforms.includes(ver) ? 'system' : 'missing'
    }
    return 'missing'
  }

  const androidPending = android.filter((item) => androidPkgStatus(item) === 'missing')

  const androidChildren = useMemo(
    () => [jdk, ...android, gradle].filter((item): item is CatalogItem => Boolean(item)),
    [jdk, android, gradle]
  )

  // 父复选框只勾「真正还缺」的条目：已装或系统已有的包不重复下载
  const pendingChildren = [
    ...(jdk && !jdkInstalled ? [jdk] : []),
    ...androidPending,
    ...(gradle && !gradleInstalled ? [gradle] : [])
  ]
  const parentChecked =
    androidChildren.length > 0 &&
    (pendingChildren.length === 0 || pendingChildren.every((item) => selected.has(item.id)))

  const toggle = (ids: string[]): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      const allSelected = ids.every((id) => next.has(id))
      for (const id of ids) {
        if (allSelected) next.delete(id)
        else next.add(id)
      }
      return next
    })
  }

  const selectedItems = useMemo(
    () =>
      [...selected]
        .map((id) => items.find((item) => item.id === id))
        .filter((item): item is CatalogItem => Boolean(item)),
    [selected, items]
  )

  const downloadBytes = selectedItems.reduce((sum, item) => sum + item.sizeBytes, 0)
  const diskBytes = selectedItems.reduce(
    (sum, item) => sum + Math.round(item.sizeBytes * (item.kind === 'templates' ? 1.05 : 2)),
    0
  )
  const freeBytes = env?.disk.freeBytes ?? 0
  const enough = freeBytes === 0 || diskBytes < freeBytes

  const submit = (): void => {
    const order: CatalogItem['kind'][] = ['jdk', 'android-sdk', 'android-pkg', 'gradle', 'templates']
    const sorted = [...selectedItems].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
    onInstall(sorted)
    onClose()
  }

  const removeComponent = (kind: 'jdk' | 'gradle' | 'android', version?: string): void => {
    const label = kind === 'jdk' ? 'OpenJDK' : kind === 'gradle' ? 'Gradle' : 'Android SDK'
    if (!window.confirm(`从组件库中删除 ${label}？该目录下的文件会被移除。`)) return
    void onUninstall(kind, version)
  }

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-card" style={{ width: 780 }} onClick={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h2 className="modal-title">
              管理模块以用于 {engine.version} {engine.flavor === 'mono' ? '.NET' : '标准版'}
            </h2>
            <span className="badge">{engine.channel}</span>
            <div className="spacer" />
            <button className="btn small ghost" onClick={onClose}>
              <IconX />
            </button>
          </div>
          <div style={{ display: 'flex', gap: 18, marginTop: 12, fontSize: 12, color: 'var(--muted)' }}>
            <span>
              已选 <b style={{ color: 'var(--text)' }}>{downloadBytes ? formatBytes(downloadBytes) : '0 B'}</b> · 下载
            </span>
            <span>
              磁盘占用约{' '}
              <b style={{ color: enough ? 'var(--text)' : 'var(--danger)' }}>
                {diskBytes ? formatBytes(diskBytes) : '—'}
              </b>
            </span>
            <span>可用 {freeBytes ? formatBytes(freeBytes) : '—'}</span>
            {!enough && <span style={{ color: 'var(--danger)' }}>空间不足</span>}
          </div>
        </div>

        <div className="modal-body">
          {error && (
            <div className="empty">
              <h3>模块清单加载失败</h3>
              <p>{error}</p>
            </div>
          )}
          {!error && items.length === 0 && <div className="empty">正在读取组件清单…</div>}

          {items.length > 0 && (
            <>
              <div className="module-group">
                <span>平台</span>
                <span className="module-col">下载大小</span>
                <span className="module-col">磁盘占用</span>
              </div>

              <div className={`module-row ${androidInstalled ? 'installed' : ''}`}>
                <label className="module-check">
                  <input
                    type="checkbox"
                    disabled={androidChildren.length === 0}
                    checked={parentChecked}
                    onChange={() => pendingChildren.length > 0 && toggle(pendingChildren.map((item) => item.id))}
                  />
                  Android 导出支持
                </label>
                <span className="module-col">
                  {formatBytes(androidChildren.reduce((sum, item) => sum + item.sizeBytes, 0))}
                </span>
                <span className="module-col">
                  {formatBytes(androidChildren.reduce((sum, item) => sum + item.sizeBytes * 2, 0))}
                </span>
              </div>

              <ModuleRow
                indent
                title={jdk ? jdk.label : 'Eclipse Temurin JDK 17'}
                item={jdk}
                installed={jdkInstalled}
                selected={selected}
                onToggle={toggle}
                onUninstall={jdkInstalled ? () => removeComponent('jdk', env?.managed.jdk[0]) : undefined}
              />
              {android.map((item) => (
                <ModulePackageRow
                  key={item.id}
                  item={item}
                  status={androidPkgStatus(item)}
                  selected={selected}
                  onToggle={toggle}
                />
              ))}
              <ModuleRow
                indent
                title={gradle ? gradle.label : 'Gradle'}
                item={gradle}
                installed={gradleInstalled}
                selected={selected}
                onToggle={toggle}
                onUninstall={gradleInstalled ? () => removeComponent('gradle', env?.managed.gradle[0]) : undefined}
              />
              {androidInstalled && (
                <div className="module-row indent installed android-location">
                  <span className="module-check static">
                    <span className="indent-mark">↳</span>
                    <span className="module-text">
                      <span className="module-name">Android SDK 安装目录</span>
                      <span className="module-sub mono">{env?.componentsDir}\android-sdk</span>
                    </span>
                  </span>
                  <span className="module-col">—</span>
                  <span className="module-col">—</span>
                  <button className="btn small ghost" onClick={() => removeComponent('android')}>
                    卸载
                  </button>
                </div>
              )}

              <div className="module-row">
                <label className="module-check">
                  <input
                    type="checkbox"
                    disabled={!template || templateInstalled}
                    checked={Boolean(template && (templateInstalled || selected.has(template.id)))}
                    onChange={() => template && toggle([template.id])}
                  />
                  导出模板（Windows / Linux / macOS / Android / Web 全平台）
                </label>
                <span className="module-col">{formatBytes(template?.sizeBytes ?? 0)}</span>
                <span className="module-col">
                  {templateInstalled ? '已安装' : formatBytes((template?.sizeBytes ?? 0) * 1.05)}
                </span>
              </div>
              {!template && (
                <div className="module-note">
                  官方清单里没有 {engine.version} 的模板包（旧版本需手动放置到 export_templates）
                </div>
              )}

              <div className="module-row disabled">
                <label className="module-check">
                  <input type="checkbox" disabled />
                  iOS 导出支持
                </label>
                <span className="module-col">—</span>
                <span className="module-col">需 macOS + Xcode</span>
              </div>

              <div className="module-group">
                <span>工具链</span>
                <span className="module-col">状态</span>
                <span className="module-col">位置</span>
              </div>

              <div className="module-row">
                <label className="module-check">
                  {engine.flavor === 'mono' ? '.NET SDK（C# 编译必需）' : '.NET SDK（当前引擎不需要）'}
                </label>
                <span className="module-col">
                  <span className={`badge ${(env?.dotnet.sdkCount ?? 0) > 0 ? 'ok' : 'warn'}`}>
                    {env?.dotnet.versions[0] ?? '缺失'}
                  </span>
                </span>
                <span className="module-col mono-col">系统安装</span>
              </div>

              <div className="module-row">
                <label className="module-check">Git</label>
                <span className="module-col">
                  <span className={`badge ${env?.git.installed ? 'ok' : 'warn'}`}>
                    {env?.git.version ?? '缺失'}
                  </span>
                </span>
                <span className="module-col mono-col">系统安装</span>
              </div>

              <div className="module-note" style={{ marginTop: 14 }}>
                组件装进 Godot Hub 的统一组件库（纯 ASCII 路径），启动时以环境变量注入，不改系统环境变量；
                Android SDK 的 license 会预写哈希文件，免得 Gradle 卡在交互式授权。
              </div>
            </>
          )}
        </div>

        <div className="modal-foot">
          <span style={{ color: 'var(--muted-2)', fontSize: 11.5 }}>
            {selectedItems.length > 0 ? `将安装 ${selectedItems.length} 个组件` : '未选择任何模块'}
          </span>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" disabled={selectedItems.length === 0 || !enough} onClick={submit}>
            继续
          </button>
        </div>
      </div>
    </div>
  )
}

function ModulePackageRow(props: {
  item: CatalogItem
  status: 'managed' | 'system' | 'missing'
  selected: Set<string>
  onToggle: (ids: string[]) => void
}): JSX.Element {
  const installed = props.status !== 'missing'
  const path = props.item.id.replace('android:', '')
  const [group, version] = path.split(';')
  const desc =
    group === 'cmdline-tools'
      ? 'sdkmanager / avdmanager，安装 SDK 包并接受许可'
      : group === 'platform-tools'
        ? 'adb / fastboot，设备调试、安装与日志'
        : group === 'build-tools'
          ? 'aapt2 / zipalign / apksigner，打包与签名'
          : group === 'platforms'
            ? 'android.jar，Android 编译目标 API'
            : ''

  return (
    <div className={`module-row indent pkg-row ${installed ? 'installed' : ''}`}>
      <label className="module-check">
        <span className="indent-mark">↳</span>
        <input
          type="checkbox"
          disabled={installed}
          checked={installed || props.selected.has(props.item.id)}
          onChange={() => props.onToggle([props.item.id])}
        />
        <span className="module-text">
          <span className="module-name">{props.item.label}</span>
          <span className="module-sub mono">{version ? `${group} · ${version}` : group}</span>
          {desc && <span className="module-desc">{desc}</span>}
        </span>
      </label>
      <span className="module-col">{formatBytes(props.item.sizeBytes)}</span>
      <span className="module-col">{formatBytes(props.item.sizeBytes * 2)}</span>
      <span className={`badge pkg-badge ${props.status === 'managed' ? 'ok' : props.status === 'system' ? 'accent' : 'warn'}`}>
        {props.status === 'managed' ? '已安装' : props.status === 'system' ? '复用系统' : '待安装'}
      </span>
    </div>
  )
}


function ModuleRow(props: {
  indent?: boolean
  title: string
  item?: CatalogItem
  items?: CatalogItem[]
  installed?: boolean
  selected: Set<string>
  onToggle: (ids: string[]) => void
  onUninstall?: () => void
}): JSX.Element {
  const list = props.items ?? (props.item ? [props.item] : [])
  const available = list.length > 0
  const isInstalled = Boolean(props.installed)
  const picked = available && list.every((item) => props.selected.has(item.id))
  const size = list.reduce((sum, item) => sum + item.sizeBytes, 0)

  return (
    <div className={`module-row ${props.indent ? 'indent' : ''} ${isInstalled ? 'installed' : ''}`}>
      <label className="module-check">
        {props.indent && <span className="indent-mark">↳</span>}
        <input
          type="checkbox"
          disabled={!available || isInstalled}
          checked={isInstalled || picked}
          onChange={() => available && props.onToggle(list.map((item) => item.id))}
        />
        {props.title}
      </label>
      <span className="module-col">{size ? formatBytes(size) : '—'}</span>
      <span className="module-col">{isInstalled ? '已安装' : size ? formatBytes(size * 2) : '—'}</span>
      {isInstalled && props.onUninstall && (
        <button className="btn small ghost" style={{ flex: 'none' }} onClick={props.onUninstall}>
          卸载
        </button>
      )}
    </div>
  )
}
