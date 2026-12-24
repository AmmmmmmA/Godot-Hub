import type { JSX } from 'react'
import { LOCALES, type Locale } from '../../../shared/i18n'
import { formatBytes } from '../../../shared/parsers'
import type { EnvReport, Settings, UpdateInfo } from '../../../shared/types'
import { useT } from '../i18n'
import { IconFolder, IconTrash } from '../components/icons'

interface Props {
  settings: Settings
  env: EnvReport | null
  onSave: (patch: Partial<Settings>) => void
  onPickFolder: () => Promise<string | null>
  onComponentsRootChange: (root: string, moveExisting: boolean) => Promise<void>
  onDataRootChange: (root: string) => Promise<void>
  onEnginesRootChange: (root: string, moveExisting: boolean) => Promise<void>
  onGodotConfigRootChange: (root: string) => Promise<void>
  onOpenPath: (path: string) => Promise<boolean>
  updateInfo: UpdateInfo | null
  updateChecking: boolean
  onCheckUpdate: () => void
  onOpenUrl: (url: string) => Promise<boolean>
}

export function SettingsPage({
  settings,
  env,
  onSave,
  onPickFolder,
  onComponentsRootChange,
  onDataRootChange,
  onEnginesRootChange,
  onGodotConfigRootChange,
  onOpenPath,
  updateInfo,
  updateChecking,
  onCheckUpdate,
  onOpenUrl
}: Props): JSX.Element {
  const t = useT()
  /** Windows 用反斜杠、macOS 用正斜杠；路径优先取后端实测值 */
  const sep = env?.platform === 'macos' ? '/' : '\\'
  const joinPath = (...parts: string[]): string => parts.join(sep)
  const componentsDir = env?.componentsDir ?? ''
  const componentsBytes = env?.componentsBytes ?? 0
  const configFile = env ? joinPath(env.appDataDir, 'godothub.json') : '—'
  const enginesDir = env?.enginesDir ?? '—'
  const dataRootCustom = Boolean(env?.dataRootCustom)
  const enginesRootCustom = Boolean(settings.enginesRoot?.trim())
  const godotConfigCustom = Boolean(settings.godotConfigRoot?.trim())

  const changeComponentsDir = async (): Promise<void> => {
    const picked = await onPickFolder()
    if (!picked) return
    if (picked === componentsDir) return
    const move =
      componentsBytes > 0 &&
      window.confirm(
        t(
          '把现有组件（{size}）一起迁移到新位置？\n\n确定：复制到新位置并删除旧内容\n取消：只改位置，旧组件留在 {dir}',
          { size: formatBytes(componentsBytes), dir: componentsDir }
        )
      )
    await onComponentsRootChange(picked, move)
  }
  const addRoot = async (): Promise<void> => {
    const picked = await onPickFolder()
    if (!picked) return
    if (settings.projectRoots.includes(picked)) return
    onSave({ projectRoots: [...settings.projectRoots, picked] })
  }

  const addEngineRoot = async (): Promise<void> => {
    const picked = await onPickFolder()
    if (!picked) return
    if (settings.extraEngineRoots.includes(picked)) return
    onSave({ extraEngineRoots: [...settings.extraEngineRoots, picked] })
  }

  const changeDataDir = async (): Promise<void> => {
    const picked = await onPickFolder()
    if (!picked || !env) return
    if (picked === env.appDataDir) return
    if (
      !window.confirm(
        t(
          '将把配置与索引（godothub.json、图标与下载缓存）迁移到 {path}，原目录内容会被删除；请先等待下载任务结束。继续？',
          { path: picked }
        )
      )
    ) {
      return
    }
    await onDataRootChange(picked)
  }

  const resetDataDir = async (): Promise<void> => {
    if (!window.confirm(t('恢复默认数据目录？会把配置与索引迁回默认位置。'))) return
    await onDataRootChange('')
  }

  const changeEnginesDir = async (): Promise<void> => {
    const picked = await onPickFolder()
    if (!picked || picked === enginesDir) return
    const move = window.confirm(
      t(
        '把现有引擎一起迁移到新位置？\n\n确定：复制到新位置并删除旧文件\n取消：只改位置，旧引擎留在原处'
      )
    )
    await onEnginesRootChange(picked, move)
  }

  const resetEnginesDir = async (): Promise<void> => {
    if (!window.confirm(t('恢复默认引擎安装库？现有引擎会一起迁回默认位置。'))) return
    await onEnginesRootChange('', true)
  }

  const changeGodotConfigDir = async (): Promise<void> => {
    const picked = await onPickFolder()
    if (!picked || picked === (env?.godotConfigDir ?? '')) return
    if (
      !window.confirm(
        t(
          '将把 Godot 配置目录（导出模板与编辑器设置）迁移到 {path}，并在默认位置建立目录链接；请先关闭正在运行的 Godot 编辑器。继续？',
          { path: picked }
        )
      )
    ) {
      return
    }
    await onGodotConfigRootChange(picked)
  }

  const resetGodotConfigDir = async (): Promise<void> => {
    if (!window.confirm(t('恢复 Godot 默认配置目录？会把数据迁回默认位置并移除目录链接。'))) return
    await onGodotConfigRootChange('')
  }

  return (
    <>
      <div className="section-title">{t('界面语言')}</div>
      <div className="panel">
        <div className="row">
          <div className="row-main">
            <div className="row-title">{t('语言 / Language')}</div>
            <div className="row-sub">{t('切换后立即生效，无需重启；首次启动按系统语言自动选择')}</div>
          </div>
          <div className="chips">
            {LOCALES.map((item) => (
              <button
                key={item.id}
                className={`chip ${settings.language === item.id ? 'active' : ''}`}
                onClick={() => onSave({ language: item.id as Locale })}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="section-title">{t('项目根目录')}</div>
      <div className="panel">
        {settings.projectRoots.length === 0 && (
          <div className="row">
            <div className="row-sub" style={{ whiteSpace: 'normal' }}>
              {t('还没有配置。添加后「扫描目录」会在这些根目录下递归查找 project.godot。')}
            </div>
          </div>
        )}
        {settings.projectRoots.map((root) => (
          <div className="row" key={root}>
            <div className="row-main">
              <div className="row-sub" style={{ whiteSpace: 'normal' }}>
                {root}
              </div>
            </div>
            <div className="row-actions">
              <button
                className="btn small ghost danger"
                onClick={() => onSave({ projectRoots: settings.projectRoots.filter((p) => p !== root) })}
              >
                <IconTrash />
              </button>
            </div>
          </div>
        ))}
        <div className="row">
          <button className="btn small" onClick={addRoot}>
            <IconFolder /> {t('添加根目录')}
          </button>
        </div>
      </div>

      <div className="section-title">{t('引擎搜索目录')}</div>
      <div className="panel">
        <div className="row">
          <div className="row-sub" style={{ whiteSpace: 'normal' }}>
            {t('扫描本机时只检查 Hub 引擎库和这里添加的目录，不会再去扫描下载、桌面、文档等位置；单个引擎也可以直接在「引擎」页用「添加本地 exe / Godot.app」登记。')}
          </div>
        </div>
        {settings.extraEngineRoots.map((root) => (
          <div className="row" key={root}>
            <div className="row-main">
              <div className="row-sub" style={{ whiteSpace: 'normal' }}>
                {root}
              </div>
            </div>
            <div className="row-actions">
              <button
                className="btn small ghost danger"
                onClick={() => onSave({ extraEngineRoots: settings.extraEngineRoots.filter((p) => p !== root) })}
              >
                <IconTrash />
              </button>
            </div>
          </div>
        ))}
        <div className="row">
          <button className="btn small" onClick={addEngineRoot}>
            <IconFolder /> {t('添加目录')}
          </button>
        </div>
      </div>

      <div className="section-title">{t('扫描与启动')}</div>
      <div className="panel">
        <div className="row">
          <div className="row-main">
            <div className="row-title">{t('版本不匹配时二次确认')}</div>
            <div className="row-sub">{t('用错引擎打开会触发全量资源重新导入，建议保持开启')}</div>
          </div>
          <label className="toggle">
            <input
              type="checkbox"
              checked={settings.confirmVersionMismatch}
              onChange={(event) => onSave({ confirmVersionMismatch: event.target.checked })}
            />
            {t('开启')}
          </label>
        </div>
        <div className="row">
          <div className="row-main">
            <div className="row-title">{t('关闭窗口时留在托盘')}</div>
            <div className="row-sub">
              {t('点关闭只隐藏窗口，下载与运行中的项目继续；托盘菜单里选「退出」才结束进程')}
            </div>
          </div>
          <label className="toggle">
            <input
              type="checkbox"
              checked={settings.closeToTray}
              onChange={(event) => onSave({ closeToTray: event.target.checked })}
            />
            {settings.closeToTray ? t('已开') : t('已关')}
          </label>
        </div>
      </div>

      <div className="section-title">{t('组件库位置')}</div>
      <div className="panel">
        <div className="row">
          <div className="row-main">
            <div className="row-title">{t('Hub 组件目录')}</div>
            <div className="row-sub" style={{ whiteSpace: 'normal' }}>
              {t('{dir} · 当前占用 {size}', { dir: componentsDir, size: formatBytes(componentsBytes) })}
            </div>
          </div>
          <div className="row-actions">
            <button className="btn small ghost" onClick={() => void onOpenPath(componentsDir)}>
              {t('打开')}
            </button>
            <button className="btn small" onClick={changeComponentsDir}>
              <IconFolder /> {t('更改位置')}
            </button>
          </div>
        </div>
        <div className="row">
          <div className="row-sub" style={{ whiteSpace: 'normal' }}>
            {t(
              '这里只存放 Hub 代下载的 Android 构建工具（JDK 17 / Android SDK / Gradle）。Windows / macOS / Web / iOS 导出不需要额外组件；Godot 引擎在「引擎」页管理，导出模板在 Godot 配置目录，都不在这里。'
            )}
          </div>
        </div>
      </div>

      <div className="section-title">{t('数据位置')}</div>
      <div className="panel">
        <div className="row">
          <div className="row-main">
            <div className="row-title">{t('配置与索引')}</div>
            <div className="row-sub" style={{ whiteSpace: 'normal' }}>
              {configFile}
            </div>
          </div>
          <div className="row-actions">
            {dataRootCustom && (
              <button className="btn small ghost" onClick={() => void resetDataDir()}>
                {t('恢复默认')}
              </button>
            )}
            <button className="btn small" onClick={() => void changeDataDir()}>
              {t('更改位置')}
            </button>
          </div>
        </div>
        <div className="row">
          <div className="row-main">
            <div className="row-title">{t('引擎安装库')}</div>
            <div className="row-sub" style={{ whiteSpace: 'normal' }}>
              {enginesDir}
            </div>
          </div>
          <div className="row-actions">
            {enginesRootCustom && (
              <button className="btn small ghost" onClick={() => void resetEnginesDir()}>
                {t('恢复默认')}
              </button>
            )}
            <button className="btn small" onClick={() => void changeEnginesDir()}>
              {t('更改位置')}
            </button>
          </div>
        </div>
        <div className="row">
          <div className="row-main">
            <div className="row-title">{t('Godot 配置目录（导出模板写入处）')}</div>
            <div className="row-sub" style={{ whiteSpace: 'normal' }}>
              {env?.godotConfigDir ?? '—'}
            </div>
          </div>
          <div className="row-actions">
            {godotConfigCustom && (
              <button className="btn small ghost" onClick={() => void resetGodotConfigDir()}>
                {t('恢复默认')}
              </button>
            )}
            <button className="btn small" onClick={() => void changeGodotConfigDir()}>
              {t('更改位置')}
            </button>
          </div>
        </div>
      </div>

      <div className="section-title">{t('软件更新')}</div>
      <div className="panel">
        <div className="row">
          <div className="row-main">
            <div className="row-title">
              {t('当前版本 v{version}', { version: updateInfo?.currentVersion ?? '0.1.0' })}
            </div>
            <div className="row-sub">
              {updateInfo?.hasUpdate && updateInfo.latestVersion
                ? t('GitHub 上有新版本 v{version}', { version: updateInfo.latestVersion })
                : updateInfo
                  ? updateInfo.latestVersion
                    ? t('已是最新版本')
                    : t('GitHub 上暂时没有公开版本')
                  : t('启动时自动检查 GitHub Releases；发现新版本会在顶部提示')}
            </div>
          </div>
          <div className="row-actions">
            {updateInfo?.hasUpdate && (
              <button
                className="btn small primary"
                onClick={() => void onOpenUrl(updateInfo.releaseUrl)}
              >
                {t('前往下载')}
              </button>
            )}
            <button className="btn small" disabled={updateChecking} onClick={onCheckUpdate}>
              {updateChecking ? t('检查中…') : t('检查更新')}
            </button>
          </div>
        </div>
      </div>
    </>
  )
}
