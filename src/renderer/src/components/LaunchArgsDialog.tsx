import type { JSX } from 'react'
import { useState } from 'react'
import type { Project } from '../../../shared/types'
import { hasUnclosedQuote, joinArgs, splitArgs } from '../../../shared/args'
import { useT } from '../i18n'

interface Props {
  project: Project
  onClose: () => void
  onSave: (args: string) => Promise<void>
}

interface Preset {
  flag: string
  hint: string
}

/** 常用且对三种启动方式都安全的开关；带值的参数做成整段塞进去 */
const presets: Preset[] = [
  { flag: '--verbose', hint: '输出详细日志' },
  { flag: '--headless', hint: '无窗口（导出 / 服务端）' },
  { flag: '--debug-collisions', hint: '显示碰撞形状' },
  { flag: '--fixed-fps 60', hint: '固定帧率（录屏 / 回归）' },
  { flag: '--resolution 1920x1080', hint: '启动窗口分辨率' },
  { flag: '--position 200,120', hint: '窗口起始位置' }
]

export function LaunchArgsDialog({ project, onClose, onSave }: Props): JSX.Element {
  const t = useT()
  const [text, setText] = useState(project.args ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const tokens = splitArgs(text)
  const unclosed = hasUnclosedQuote(text)

  const has = (flag: string): boolean => tokens.includes(flag)
  const toggle = (flag: string): void => {
    const next = has(flag) ? tokens.filter((token) => token !== flag) : [...tokens, flag]
    setText(joinArgs(next))
  }

  const submit = async (): Promise<void> => {
    if (busy || unclosed) return
    setBusy(true)
    setError(null)
    try {
      await onSave(text.trim())
      onClose()
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-card args-dialog" onClick={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h2 className="modal-title">{t('启动参数')}</h2>
            <span className="badge">{project.name}</span>
            <div className="spacer" />
            <button className="btn small ghost" onClick={onClose}>
              {t('关闭')}
            </button>
          </div>
        </div>

        <div className="modal-body">
          <div className="field">
            <label>{t('命令行参数')}</label>
            <textarea
              className="text-input args-input"
              rows={2}
              spellCheck={false}
              autoFocus
              value={text}
              placeholder="--verbose --resolution 1920x1080"
              onChange={(event) => setText(event.target.value)}
            />
            <div className="args-hint">
              {t('每个启动方式都会追加这些参数；含空格的值用双引号包住，例如')}{' '}
              <code>--write-movie "D:\out\a.avi"</code>
            </div>
          </div>

          <div className="field">
            <label>{t('常用参数')}</label>
            <div className="chips">
              {presets.map((preset) => (
                <button
                  key={preset.flag}
                  className={`chip ${has(preset.flag) ? 'active' : ''}`}
                  title={t(preset.hint)}
                  onClick={() => toggle(preset.flag)}
                >
                  {preset.flag}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label>{t('实际命令行（编辑器模式示例）')}</label>
            <div className="args-preview">
              <span className="mono-value">godot --path {project.path} -e</span>
              {tokens.map((token, index) => (
                <span className="args-token" key={`${token}-${index}`}>
                  {token.includes(' ') ? `"${token}"` : token}
                </span>
              ))}
              {tokens.length === 0 && <span className="args-empty">{t('…无附加参数')}</span>}
            </div>
          </div>

          {unclosed && <div className="newproj-error">{t('引号没有闭合，先补齐再保存')}</div>}
          {error && <div className="newproj-error">{error}</div>}
        </div>

        <div className="modal-foot">
          <span className="row-sub">
            {tokens.length === 0
              ? t('当前没有参数')
              : t('共 {count} 个参数', { count: tokens.length })}
          </span>
          <div className="spacer" />
          <button className="btn ghost" onClick={() => setText('')} disabled={text.length === 0}>
            {t('清空')}
          </button>
          <button className="btn ghost" onClick={onClose}>
            {t('取消')}
          </button>
          <button className="btn primary" disabled={busy || unclosed} onClick={() => void submit()}>
            {busy ? t('保存中…') : t('保存')}
          </button>
        </div>
      </div>
    </div>
  )
}
