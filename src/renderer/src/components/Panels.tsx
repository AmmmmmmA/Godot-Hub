import type { JSX } from 'react'
import { useEffect, useRef, useState } from 'react'
import type { Job, LogLine, Session } from '../../../shared/types'
import { formatBytes } from '../../../shared/parsers'
import { useT } from '../i18n'
import { percent } from '../lib/format'
import { IconDownload, IconX } from './icons'

export function DownloadsPanel(props: {
  jobs: Job[]
  onCancel: (jobId: string) => void
  onPause: (jobId: string) => void
  onResume: (jobId: string) => void
  onClear: () => void
}): JSX.Element | null {
  const t = useT()
  const [collapsed, setCollapsed] = useState(false)

  const stateLabel: Record<Job['state'], string> = {
    queued: t('排队中'),
    downloading: t('下载中'),
    paused: t('已暂停'),
    verifying: t('校验中'),
    installing: t('安装中'),
    done: t('已完成'),
    failed: t('失败')
  }

  if (props.jobs.length === 0) return null

  const active = props.jobs.filter((job) => job.state !== 'done' && job.state !== 'failed').length

  return (
    <div className="downloads">
      <div className="downloads-head">
        <IconDownload />
        {t('下载队列')}
        {active > 0 && <span className="badge accent">{t('{count} 进行中', { count: active })}</span>}
        <div className="spacer" />
        <button className="btn small ghost" onClick={() => setCollapsed((v) => !v)}>
          {collapsed ? t('展开') : t('收起')}
        </button>
        <button className="btn small ghost" onClick={props.onClear} title={t('清理已完成任务')}>
          <IconX />
        </button>
      </div>

      {!collapsed && (
        <div className="download-list">
          {props.jobs.map((job) => (
            <div className="job" key={job.id}>
              <div className="job-head">
                <span className="job-title" title={job.title}>
                  {job.title}
                </span>
                <span className="job-state">{stateLabel[job.state]}</span>
                {job.state === 'downloading' && (
                  <button className="btn small ghost" onClick={() => props.onPause(job.id)}>
                    {t('暂停')}
                  </button>
                )}
                {job.state === 'paused' && (
                  <button className="btn small ghost" onClick={() => props.onResume(job.id)}>
                    {t('继续')}
                  </button>
                )}
                {job.state === 'failed' && (
                  <button className="btn small ghost" onClick={() => props.onResume(job.id)}>
                    {t('重试')}
                  </button>
                )}
                {['queued', 'downloading', 'paused'].includes(job.state) && (
                  <button className="btn small ghost" onClick={() => props.onCancel(job.id)}>
                    {t('取消')}
                  </button>
                )}
              </div>

              {job.totalBytes > 0 && (
                <>
                  <div className="progress">
                    <div className="progress-bar" style={{ width: `${percent(job.receivedBytes, job.totalBytes)}%` }} />
                  </div>
                  <div className="job-state" style={{ marginTop: 4 }}>
                    {formatBytes(job.receivedBytes)} / {formatBytes(job.totalBytes)}
                    {job.speedBps > 0 && job.state === 'downloading' ? ` · ${formatBytes(job.speedBps)}/s` : ''}
                    {job.message ? ` · ${job.message}` : ''}
                  </div>
                </>
              )}
              {!job.totalBytes && job.message && (
                <div className="job-state" style={{ marginTop: 4 }}>
                  {job.message}
                </div>
              )}
              {job.error && <div className="job-error">{job.error}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function LogPanel(props: {
  session: Session
  projectName: string
  onClose: () => void
  onStop: () => void
}): JSX.Element {
  const t = useT()
  const bodyRef = useRef<HTMLDivElement>(null)
  const [logs, setLogs] = useState<LogLine[]>([])

  // 日志只订阅在当前可见的日志面板里并批量合入，运行中的高频日志不再重渲染整个 App / 项目页
  useEffect(() => {
    const sessionId = props.session.id
    let cancelled = false
    setLogs([])

    const pending: LogLine[] = []
    let timer: ReturnType<typeof setTimeout> | null = null
    const keyOf = (line: LogLine): string => `${line.at}|${line.stream}|${line.text}`
    const trim = (lines: LogLine[]): LogLine[] => (lines.length > 2000 ? lines.slice(-2000) : lines)

    const off = window.api.onLog((line) => {
      if (line.sessionId !== sessionId) return
      pending.push(line)
      if (timer) return
      timer = setTimeout(() => {
        timer = null
        const batch = pending.splice(0)
        if (!batch.length) return
        setLogs((prev) => trim(prev.concat(batch)))
      }, 80)
    })

    // 打开面板时补齐后端环形缓冲里的历史日志；与实时事件的边界按内容去重，避免漏行或重复
    window.api
      .logs(sessionId)
      .then((history) => {
        if (cancelled || !history.length) return
        setLogs((prev) => {
          const seen = new Set(history.map(keyOf))
          const extra = prev.filter((line) => !seen.has(keyOf(line)))
          return trim(history.concat(extra))
        })
      })
      .catch(() => {})

    return () => {
      cancelled = true
      off()
      if (timer) clearTimeout(timer)
    }
  }, [props.session.id])

  useEffect(() => {
    const el = bodyRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [logs.length])

  return (
    <div className="log-panel">
      <div className="log-head">
        <span className="badge accent">
          {props.session.mode === 'editor' ? t('编辑器') : props.session.mode === 'debug' ? t('调试') : t('运行')}
        </span>
        <span>
          {props.projectName} · pid {props.session.pid}
        </span>
        <span className={`badge ${props.session.running ? 'ok' : ''}`}>
          {props.session.running ? t('运行中') : t('已退出 {code}', { code: props.session.exitCode ?? '' })}
        </span>
        <div className="spacer" />
        {props.session.running && (
          <button className="btn small danger" onClick={props.onStop}>
            {t('终止')}
          </button>
        )}
        <button className="btn small ghost" onClick={props.onClose}>
          {t('收起')}
        </button>
      </div>
      <div className="log-body" ref={bodyRef}>
        {logs.length === 0 && <div className="log-line system">{t('等待引擎输出…')}</div>}
        {logs.map((line, index) => (
          <div key={index} className={`log-line ${line.stream}`}>
            {line.text}
          </div>
        ))}
      </div>
    </div>
  )
}
