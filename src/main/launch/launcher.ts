import { t } from '../i18n'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Engine, LaunchMode, LogLine, Project, Session } from '../../shared/types'
import { componentsDir } from '../paths'

export interface LauncherHooks {
  onLog: (line: LogLine) => void
  onExit: (session: Session) => void
}

const MAX_LINES = 5000

export class Launcher {
  private sessions = new Map<string, Session>()
  private children = new Map<string, ChildProcess>()
  private logs = new Map<string, LogLine[]>()

  constructor(private hooks: LauncherHooks) {}

  list(): Session[] {
    return [...this.sessions.values()]
  }

  logsFor(sessionId: string): LogLine[] {
    return this.logs.get(sessionId) ?? []
  }

  isProjectRunning(projectId: string): Session | undefined {
    return [...this.sessions.values()].find((s) => s.projectId === projectId && s.running)
  }

  start(project: Project, engine: Engine, mode: LaunchMode, extraArgs: string[] = []): Session {
    const running = this.isProjectRunning(project.id)
    if (running) throw new Error(t('项目已在运行中（pid {pid}）', { pid: running.pid }))

    const exe = engine.consolePath ?? engine.exePath
    const args = buildArgs(project.path, mode, extraArgs)
    const env = buildEnv()

    let child: ChildProcess
    try {
      child = spawn(exe, args, {
        cwd: project.path,
        windowsHide: true,
        env,
        stdio: ['ignore', 'pipe', 'pipe']
      })
    } catch (error) {
      // Windows 下不可执行的 exe（文件损坏 / 缺依赖）会在这里同步抛 "spawn UNKNOWN"
      throw new Error(t('引擎无法启动：{error}。请检查引擎文件是否完整', { error: (error as Error).message }))
    }

    const session: Session = {
      id: randomUUID(),
      projectId: project.id,
      engineId: engine.id,
      mode,
      pid: child.pid ?? -1,
      startedAt: Date.now(),
      running: true
    }
    this.sessions.set(session.id, session)
    this.children.set(session.id, child)
    this.logs.set(session.id, [])

    this.push(session.id, 'system', `$ ${exe} ${args.map((a) => (a.includes(' ') ? `"${a}"` : a)).join(' ')}`)

    this.pipe(session.id, child, 'stdout')
    this.pipe(session.id, child, 'stderr')

    // 进程只结算一次：spawn 失败（ENOENT / EACCES / ENOEXEC）时 Node 只发 error 不发 exit，
    // 不在这里收尾的话 session 会永远停在 running，之后每次启动都报「项目已在运行中」
    let settled = false
    const finish = (code: number | null, reason?: string): void => {
      if (settled) return
      settled = true
      const current = this.sessions.get(session.id)
      if (!current) return
      current.running = false
      current.exitCode = code
      this.children.delete(session.id)
      if (reason) this.push(session.id, 'stderr', reason)
      this.push(session.id, 'system', t('进程退出，退出码 {code}', { code: code ?? t('启动失败') }))
      this.hooks.onExit(current)
    }

    child.on('error', (err) => {
      finish(-1, t('[启动失败] {error}', { error: err.message }))
    })

    child.on('exit', (code) => {
      finish(code)
    })

    return session
  }

  private pipe(sessionId: string, child: ChildProcess, stream: 'stdout' | 'stderr'): void {
    const target = stream === 'stdout' ? child.stdout : child.stderr
    target?.setEncoding('utf-8')
    target?.on('data', (chunk: string) => {
      for (const line of chunk.split(/\r?\n/)) {
        if (line.trim().length === 0) continue
        this.push(sessionId, stream, line)
      }
    })
  }

  private push(sessionId: string, stream: LogLine['stream'], text: string): void {
    const line: LogLine = { sessionId, stream, text, at: Date.now() }
    const buffer = this.logs.get(sessionId) ?? []
    buffer.push(line)
    if (buffer.length > MAX_LINES) buffer.splice(0, buffer.length - MAX_LINES)
    this.logs.set(sessionId, buffer)
    this.hooks.onLog(line)
  }

  stop(sessionId: string): void {
    const child = this.children.get(sessionId)
    const session = this.sessions.get(sessionId)
    if (!child || !session) return

    if (process.platform === 'win32') {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
    } else {
      child.kill('SIGTERM')
    }
    this.push(sessionId, 'system', t('已请求终止进程树'))
  }

  stopAll(): void {
    for (const id of this.children.keys()) this.stop(id)
  }
}

function buildArgs(projectPath: string, mode: LaunchMode, extraArgs: string[]): string[] {
  const base = ['--path', projectPath]
  if (mode === 'editor') return [...base, '-e', ...extraArgs]
  if (mode === 'debug') return [...base, '--debug', ...extraArgs]
  return [...base, ...extraArgs]
}

/** 启动时按组件方案注入环境变量，不污染系统 */
function buildEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }

  const jdkHome = process.env['GODOTHUB_JDK'] ?? findFirst(join(componentsDir, 'jdk'))
  if (jdkHome) {
    env['JAVA_HOME'] = jdkHome
    env['PATH'] = `${jdkHome};${env['PATH'] ?? ''}`
  }

  const androidSdk = process.env['GODOTHUB_ANDROID_SDK'] ?? findFirst(join(componentsDir, 'android-sdk'))
  if (androidSdk) {
    env['ANDROID_HOME'] = androidSdk
    env['ANDROID_SDK_ROOT'] = androidSdk
    env['PATH'] = `${join(androidSdk, 'platform-tools')};${env['PATH'] ?? ''}`
  }

  const gradle = findFirst(join(componentsDir, 'gradle'))
  if (gradle) env['PATH'] = `${join(gradle, 'bin')};${env['PATH'] ?? ''}`

  return env
}

function findFirst(dir: string): string | undefined {
  try {
    const entries = readdirSync(dir).filter((name) => !name.startsWith('.'))
    return entries.length > 0 ? join(dir, entries[0]) : undefined
  } catch {
    return undefined
  }
}
