import type { CreateProjectInput, Engine, ProjectTemplate } from '../../../shared/types'
import { useState } from 'react'
import { useT } from '../i18n'

interface Props {
  engines: Engine[]
  defaultDir: string
  onClose: () => void
  onCreate: (input: CreateProjectInput) => Promise<void>
  onPickFolder: () => Promise<string | null>
}

const templates: { id: ProjectTemplate; title: string; sub: string }[] = [
  { id: 'empty', title: '空白项目', sub: '只有 project.godot，场景自己搭' },
  { id: '3d', title: '3D 场景', sub: 'Node3D + Camera3D，可直接按 F6' },
  { id: '2d', title: '2D 场景', sub: 'Node2D + Camera2D' }
]

const NAME_ILLEGAL = /[<>:"/\\|?*\u0000-\u001f]/

function rendererOptions(version: string | undefined): string[] {
  return version?.startsWith('3.') ? ['GLES3', 'GLES2'] : ['Forward Plus', 'Mobile', 'Compatibility']
}

export function NewProjectDialog({ engines, defaultDir, onClose, onCreate, onPickFolder }: Props): JSX.Element {
  const t = useT()
  const usable = engines.filter((engine) => !engine.isMissing)
  const initial = usable.find((engine) => engine.isDefault) ?? usable[0]

  const [name, setName] = useState('MyGame')
  const [parentDir, setParentDir] = useState(defaultDir)
  const [engineId, setEngineId] = useState(initial?.id ?? '')
  const [template, setTemplate] = useState<ProjectTemplate>('3d')
  const [renderer, setRenderer] = useState(rendererOptions(initial?.version)[0])
  const [dotnet, setDotnet] = useState(initial?.flavor === 'mono')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const engine = usable.find((item) => item.id === engineId)
  const options = rendererOptions(engine?.version)
  const trimmed = name.trim()
  const nameBad = !trimmed || NAME_ILLEGAL.test(trimmed)
  // 父目录决定分隔符：盘符或含反斜杠按 Windows，其余（/ 开头或 mac 路径）按 POSIX
  const sep = /^[A-Za-z]:/.test(parentDir) || parentDir.includes('\\') ? '\\' : '/'
  const targetPreview = `${parentDir.replace(/[\\/]+$/, '')}${sep}${trimmed || t('项目名称')}`

  const pickEngine = (next: Engine): void => {
    setEngineId(next.id)
    if (!options.includes(renderer)) setRenderer(rendererOptions(next.version)[0])
    if (next.flavor !== 'mono') setDotnet(false)
  }

  const pickDir = async (): Promise<void> => {
    const picked = await onPickFolder()
    if (picked) setParentDir(picked)
  }

  const submit = async (): Promise<void> => {
    if (nameBad || busy || !engine) return
    setBusy(true)
    setError(null)
    try {
      await onCreate({
        name: trimmed,
        parentDir,
        engineId,
        template,
        renderer,
        dotnet: dotnet && engine.flavor === 'mono'
      })
      onClose()
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-card" onClick={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h2 className="modal-title">{t('新建项目')}</h2>
            <span className="badge">{t('引擎决定 config/features 与 C# 支持')}</span>
            <div className="spacer" />
            <button className="btn small ghost" onClick={onClose}>
              {t('关闭')}
            </button>
          </div>
        </div>

        <div className="modal-body">
          <div className="newproj-grid">
            <div className="field">
              <label>{t('项目名称')}</label>
              <input
                className="text-input"
                value={name}
                autoFocus
                onChange={(event) => setName(event.target.value)}
                placeholder={t('例如 MyGame')}
              />
            </div>
            <div className="field">
              <label>{t('项目位置')}</label>
              <div className="input-row">
                <input className="text-input" value={parentDir} readOnly />
                <button className="btn small" onClick={() => void pickDir()}>
                  {t('浏览…')}
                </button>
              </div>
            </div>
          </div>

          <div className="field">
            <label>{t('引擎版本')}</label>
            {usable.length === 0 ? (
              <div className="empty" style={{ padding: '18px 0' }}>
                <p>{t('还没有可用引擎，请先在「引擎」页安装或添加一个。')}</p>
              </div>
            ) : (
              <div className="engine-choice-list">
                {usable.map((item) => (
                  <button
                    key={item.id}
                    className={`engine-choice ${item.id === engineId ? 'active' : ''}`}
                    onClick={() => pickEngine(item)}
                  >
                    <div className="engine-choice-main">
                      <span className="engine-choice-version">{item.version}</span>
                      <span className="badge">{item.flavor === 'mono' ? '.NET' : t('标准版')}</span>
                      {item.channel !== 'stable' && <span className="badge">{item.channel}</span>}
                      {item.isDefault && <span className="badge ok">{t('默认')}</span>}
                    </div>
                    <div className="row-sub">{item.exePath}</div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="field">
            <label>{t('项目模板')}</label>
            <div className="tpl-grid">
              {templates.map((item) => (
                <button
                  key={item.id}
                  className={`tpl-card ${template === item.id ? 'active' : ''}`}
                  onClick={() => setTemplate(item.id)}
                >
                  <div className="tpl-title">{t(item.title)}</div>
                  <div className="tpl-sub">{t(item.sub)}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="newproj-grid">
            <div className="field">
              <label>{t('渲染方式')}</label>
              <div className="chips">
                {options.map((option) => (
                  <button
                    key={option}
                    className={`chip ${renderer === option ? 'active' : ''}`}
                    onClick={() => setRenderer(option)}
                  >
                    {option}
                  </button>
                ))}
              </div>
            </div>
            <div className="field">
              <label>{t('脚本')}</label>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={dotnet}
                  disabled={engine?.flavor !== 'mono'}
                  onChange={(event) => setDotnet(event.target.checked)}
                />
                {engine?.flavor === 'mono' ? t('C#（写入 [dotnet] 段）') : t('需要 .NET 版引擎')}
              </label>
            </div>
          </div>

          <div className="newproj-path">
            <span>{t('创建到')}</span>
            <span className="mono-value">{targetPreview}</span>
          </div>
          {nameBad && trimmed !== '' && (
            <div className="newproj-error">{t('项目名称不能包含 < > : " / \\ | ? *')}</div>
          )}
          {error && <div className="newproj-error">{error}</div>}
        </div>

        <div className="modal-foot">
          <span className="row-sub">
            {template === 'empty' ? t('不生成场景文件') : t('会生成 scenes/main.tscn 并设为主场景')}
          </span>
          <div className="spacer" />
          <button className="btn ghost" onClick={onClose}>
            {t('取消')}
          </button>
          <button className="btn primary" disabled={busy || nameBad || !engine} onClick={() => void submit()}>
            {busy ? t('创建中…') : t('创建项目')}
          </button>
        </div>
      </div>
    </div>
  )
}
