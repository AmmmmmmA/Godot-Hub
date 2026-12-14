import type { JSX } from 'react'
import { useState } from 'react'
import type { Engine, GitInfo, LaunchMode, Project, Session } from '../../../shared/types'
import { useLocale, useT } from '../i18n'
import { relativeTime, sinceText } from '../lib/format'
import { IconEdit, IconFolder, IconPlay, IconTerminal, IconX } from './icons'

interface Props {
  project: Project
  engines: Engine[]
  git: GitInfo | null
  gitLoading: boolean
  running?: Session
  onClose: () => void
  onLaunch: (mode: LaunchMode, engineId?: string) => void
  onUpdate: (patch: Partial<Project>) => void
  onRemove: () => void
  onDelete: () => void
  onReveal: () => void
  onRefreshGit: () => void
}

export function ProjectDrawer(props: Props): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const { project, engines, git, gitLoading, running } = props
  const [tagInput, setTagInput] = useState(project.tags.join(', '))

  const boundEngine = engines.find((e) => e.id === project.engineId)
  const mismatch =
    boundEngine && project.detected.version && !boundEngine.version.startsWith(`${project.detected.version}.`)

  // 确认提示与副作用统一由 App 的 handleDropProject 负责，这里不再重复一次弹窗

  return (
    <div className="overlay" onClick={props.onClose}>
      <div className="drawer" onClick={(event) => event.stopPropagation()}>
        <div className="drawer-head">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="drawer-title">{project.name}</span>
              {project.detected.dotnet && <span className="badge mono">C#</span>}
              {project.missing && <span className="badge danger">{t('目录缺失')}</span>}
            </div>
            <div className="mono-value" style={{ marginTop: 6 }}>
              {project.path}
            </div>
          </div>
          <button className="btn small ghost" onClick={props.onClose} aria-label={t('关闭')}>
            <IconX />
          </button>
        </div>

        <div className="drawer-body">
          <div className="field">
            <label>{t('引擎绑定')}</label>
            <select
              className="select-input"
              value={project.engineId ?? ''}
              onChange={(event) => {
                const value = event.target.value
                props.onUpdate(
                  value
                    ? { engineId: value, engineLocked: true }
                    : { engineId: undefined, engineLocked: false }
                )
              }}
            >
              <option value="">{t('自动匹配')}</option>
              {engines.map((engine) => (
                <option key={engine.id} value={engine.id}>
                  {engine.version} · {engine.flavor} · {engine.channel}
                </option>
              ))}
            </select>
            <div className="row-sub" style={{ marginTop: 6, whiteSpace: 'normal' }}>
              {project.engineLocked
                ? t('手动指定：项目声明的版本变了也不会自动换引擎')
                : t('自动匹配：按 project.godot 的版本与渲染器选择，扫描/刷新后重新计算')}
            </div>
            {mismatch && (
              <div style={{ marginTop: 6 }}>
                <span className="badge warn">
                  {t('绑定版本与项目声明的 {version} 不一致，打开时会触发资源重新导入', {
                    version: project.detected.version ?? ''
                  })}
                </span>
              </div>
            )}
          </div>

          <div className="field">
            <label>{t('项目声明')}</label>
            <div className="value">
              {project.detected.version ?? t('未知')} · {project.detected.renderer ?? t('渲染器未知')} ·{' '}
              {project.detected.dotnet ? t('需要 .NET (mono)') : t('标准版')}
            </div>
          </div>

          <div className="field">
            <label>{t('版本控制')}</label>
            {gitLoading ? (
              <div className="value">{t('读取中…')}</div>
            ) : git ? (
              <div className="value">
                {git.branch} {git.dirty && <span className="badge warn">{t('有改动')}</span>}
                {git.remote && (
                  <div className="mono-value" style={{ marginTop: 4 }}>
                    {git.remote}
                  </div>
                )}
              </div>
            ) : (
              <div className="value" style={{ color: 'var(--muted-2)' }}>
                {t('不是 Git 仓库')}
              </div>
            )}
          </div>

          <div className="field">
            <label>{t('标签')}</label>
            <input
              className="text-input"
              value={tagInput}
              placeholder={t('用逗号分隔，例如: 3a, fps, 原型')}
              onChange={(event) => setTagInput(event.target.value)}
              onBlur={() =>
                props.onUpdate({
                  tags: tagInput
                    .split(',')
                    .map((tag) => tag.trim())
                    .filter(Boolean)
                })
              }
            />
          </div>

          <div className="field">
            <label>{t('使用情况')}</label>
            <div className="value">
              {t('打开 {count} 次 · 最近 {when}', {
                count: project.openCount,
                when: relativeTime(project.lastOpenedAt, t, locale)
              })}
            </div>
          </div>

          {running && (
            <div className="field">
              <label>{t('运行中')}</label>
              <div className="value">
                {t('pid {pid} · 已运行 {when}', { pid: running.pid, when: sinceText(running.startedAt, t, locale) })}
              </div>
            </div>
          )}

          <div className="section-title">{t('项目管理')}</div>
          <div className="project-danger">
            <div className="project-danger-row">
              <div className="row-main">
                <div className="row-title">{t('移出列表')}</div>
                <div className="row-sub">{t('只取消 Hub 登记，磁盘文件保持不动')}</div>
              </div>
              <button className="btn small" onClick={props.onRemove}>
                {t('移出列表')}
              </button>
            </div>
            <div className="project-danger-row">
              <div className="row-main">
                <div className="row-title">{t('删除项目')}</div>
                <div className="row-sub">{t('整个目录移入回收站，可还原')}</div>
              </div>
              <button className="btn small danger" onClick={props.onDelete}>
                {t('删除')}
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, marginTop: 18 }}>
            <button className="btn ghost" onClick={props.onRefreshGit}>
              {t('刷新 Git')}
            </button>
            <button className="btn ghost" onClick={props.onReveal}>
              <IconFolder /> {t('打开目录')}
            </button>
          </div>
        </div>

        <div className="drawer-foot">
          <button className="btn primary" disabled={project.missing} onClick={() => props.onLaunch('editor')}>
            <IconEdit /> {t('打开编辑器')}
          </button>
          <button className="btn" disabled={project.missing} onClick={() => props.onLaunch('run')}>
            <IconPlay /> {t('运行')}
          </button>
          <button className="btn" disabled={project.missing} onClick={() => props.onLaunch('debug')}>
            <IconTerminal /> {t('调试')}
          </button>
        </div>
      </div>
    </div>
  )
}
