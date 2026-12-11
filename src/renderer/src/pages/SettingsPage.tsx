import type { JSX } from 'react'
import type { EnvReport, Settings } from '../../../shared/types'
import { IconFolder, IconTrash } from '../components/icons'

interface Props {
  settings: Settings
  env: EnvReport | null
  onSave: (patch: Partial<Settings>) => void
  onPickFolder: () => Promise<string | null>
  onComponentsRootChange: (root: string, moveExisting: boolean) => Promise<void>
  onOpenPath: (path: string) => Promise<boolean>
}

export function SettingsPage({
  settings,
  env,
  onSave,
  onPickFolder,
  onComponentsRootChange,
  onOpenPath
}: Props): JSX.Element {
  const componentsDir = env?.componentsDir ?? '%LOCALAPPDATA%\\GodotHub\\components'
  const componentsBytes = env?.componentsBytes ?? 0

  const changeComponentsDir = async (): Promise<void> => {
    const picked = await onPickFolder()
    if (!picked) return
    if (picked === componentsDir) return
    const move =
      componentsBytes > 0 &&
      window.confirm(
        `把现有组件（${bytesLabel(componentsBytes)}）一起迁移到新位置？\n\n确定：复制到新位置并删除旧内容\n取消：只改位置，旧组件留在 ${componentsDir}`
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

  return (
    <>
      <div className="section-title">项目根目录</div>
      <div className="panel">
        {settings.projectRoots.length === 0 && (
          <div className="row">
            <div className="row-sub" style={{ whiteSpace: 'normal' }}>
              还没有配置。添加后「扫描目录」会在这些根目录下递归查找 project.godot。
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
            <IconFolder /> 添加根目录
          </button>
        </div>
      </div>

      <div className="section-title">额外引擎搜索目录</div>
      <div className="panel">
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
            <IconFolder /> 添加目录
          </button>
          <span className="badge">默认还会扫描 Downloads / Desktop / Documents / Program Files / 各磁盘的 Godot 目录</span>
        </div>
      </div>

      <div className="section-title">扫描与启动</div>
      <div className="panel">
        <div className="row">
          <div className="row-main">
            <div className="row-title">目录扫描深度</div>
            <div className="row-sub">深层嵌套会拖慢扫描，一般 3–4 层够用</div>
          </div>
          <div className="chips">
            {[2, 3, 4, 5].map((depth) => (
              <button
                key={depth}
                className={`chip ${settings.scanDepth === depth ? 'active' : ''}`}
                onClick={() => onSave({ scanDepth: depth })}
              >
                {depth}
              </button>
            ))}
          </div>
        </div>

        <div className="row">
          <div className="row-main">
            <div className="row-title">版本不匹配时二次确认</div>
            <div className="row-sub">用错引擎打开会触发全量资源重新导入，建议保持开启</div>
          </div>
          <label className="toggle">
            <input
              type="checkbox"
              checked={settings.confirmVersionMismatch}
              onChange={(event) => onSave({ confirmVersionMismatch: event.target.checked })}
            />
            开启
          </label>
        </div>
        <div className="row">
          <div className="row-main">
            <div className="row-title">关闭窗口时留在托盘</div>
            <div className="row-sub">点关闭只隐藏窗口，下载与运行中的项目继续；托盘菜单里选「退出」才结束进程</div>
          </div>
          <label className="toggle">
            <input
              type="checkbox"
              checked={settings.closeToTray}
              onChange={(event) => onSave({ closeToTray: event.target.checked })}
            />
            {settings.closeToTray ? '开启' : '关闭'}
          </label>
        </div>
      </div>

      <div className="section-title">组件库位置</div>
      <div className="panel">
        <div className="row">
          <div className="row-main">
            <div className="row-title">JDK / Android SDK / Gradle 安装目录</div>
            <div className="row-sub" style={{ whiteSpace: 'normal' }}>
              {componentsDir} · 当前占用 {bytesLabel(componentsBytes)}
            </div>
          </div>
          <div className="row-actions">
            <button className="btn small ghost" onClick={() => void onOpenPath(componentsDir)}>
              打开
            </button>
            <button className="btn small" onClick={changeComponentsDir}>
              <IconFolder /> 更改位置
            </button>
          </div>
        </div>
        <div className="row">
          <div className="row-sub" style={{ whiteSpace: 'normal' }}>
            默认放在系统盘；空间紧张时可以指到 D 盘等其它磁盘。更换位置时会询问是否把已有组件一起迁移，迁移完成后旧目录会被删除。
          </div>
        </div>
      </div>

      <div className="section-title">数据位置</div>
      <div className="panel">
        <div className="row">
          <div className="row-main">
            <div className="row-title">配置与索引</div>
            <div className="row-sub" style={{ whiteSpace: 'normal' }}>
              %APPDATA%\GodotHub\godothub.json
            </div>
          </div>
        </div>
        <div className="row">
          <div className="row-main">
            <div className="row-title">引擎安装库</div>
            <div className="row-sub" style={{ whiteSpace: 'normal' }}>
              %LOCALAPPDATA%\GodotHub\engines
            </div>
          </div>
        </div>
        <div className="row">
          <div className="row-main">
            <div className="row-title">Godot 配置目录（导出模板写入处）</div>
            <div className="row-sub" style={{ whiteSpace: 'normal' }}>
              {env?.godotConfigDir ?? '%APPDATA%\\Godot'}
            </div>
          </div>
        </div>
      </div>
    </>
  )
}

function bytesLabel(bytes: number): string {
  if (bytes <= 0) return '0 B'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}
