import { spawn } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { engineSlug, parseEngineFileName, parseEngineVersionString } from '../../shared/parsers'
import type { Arch, Engine, Platform } from '../../shared/types'

export function runCapture(
  file: string,
  args: string[],
  timeoutMs = 10000,
  env?: NodeJS.ProcessEnv
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    const child = spawn(file, args, { windowsHide: true, env: env ?? process.env })
    const timer = setTimeout(() => {
      if (!settled) child.kill()
    }, timeoutMs)

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf-8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf-8')
    })
    child.on('error', (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ code: null, stdout, stderr: `${stderr}${err.message}` })
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ code, stdout, stderr })
    })
  })
}

/** 同目录下优先使用 *_console.exe，Windows 上才拿得到 stdout */
export function findConsoleVariant(exePath: string): string | undefined {
  const dir = dirname(exePath)
  const base = basename(exePath)
  const explicit = join(dir, base.replace(/\.exe$$/i, '_console.exe'))
  if (existsSync(explicit)) return explicit

  if (extname(exePath).toLowerCase() !== '.exe') return undefined
  try {
    const candidates = readdirSync(dir).filter((f) => /_console\.exe$/i.test(f))
    if (candidates.length === 0) return undefined
    const preferred = candidates.find((f) => base.includes('mono') === f.includes('mono')) ?? candidates[0]
    return join(dir, preferred)
  } catch {
    return undefined
  }
}

export function detectPlatform(): Platform {
  if (process.platform === 'win32') return 'windows'
  if (process.platform === 'darwin') return 'macos'
  return 'linux'
}

function detectArch(exePath: string): Arch {
  if (/arm64/i.test(exePath)) return 'arm64'
  if (/win32|x86(?!_64)/i.test(exePath)) return 'x86'
  return 'x64'
}

export function dirSize(dir: string, depth = 3): number {
  if (!existsSync(dir)) return 0
  let total = 0
  const walk = (current: string, level: number): void => {
    let entries: string[]
    try {
      entries = readdirSync(current)
    } catch {
      return
    }
    for (const name of entries) {
      const full = join(current, name)
      try {
        const stat = statSync(full)
        if (stat.isDirectory()) {
          if (level < depth) walk(full, level + 1)
        } else {
          total += stat.size
        }
      } catch {
        /* 忽略被占用的文件 */
      }
    }
  }
  walk(dir, 0)
  return total
}

export interface ProbeResult {
  version?: string
  channel: Engine['channel']
  flavor: Engine['flavor']
  verified: boolean
  raw?: string
}

/** 跑一次 --version 拿真实版本；失败则回退文件名 */
export async function probeVersion(exePath: string): Promise<ProbeResult> {
  const consolePath = findConsoleVariant(exePath) ?? exePath
  const { stdout, stderr } = await runCapture(consolePath, ['--version'], 12000)
  const parsed = parseEngineVersionString(`${stdout}\n${stderr}`)
  if (parsed) return { ...parsed, verified: true, raw: stdout.trim() }

  const fromName = parseEngineFileName(basename(exePath))
  if (fromName) return { ...fromName, verified: false }

  return { channel: 'stable', flavor: /mono/i.test(exePath) ? 'mono' : 'standard', verified: false }
}

export async function buildEngine(
  exePath: string,
  source: Engine['source'] = 'manual'
): Promise<Engine> {
  const probe = await probeVersion(exePath)
  const version = probe.version ?? '0.0.0'
  const platform = detectPlatform()
  const arch = detectArch(exePath)
  const id = engineSlug({
    version,
    channel: probe.channel,
    flavor: probe.flavor,
    platform,
    arch
  })

  return {
    id,
    version,
    channel: probe.channel,
    flavor: probe.flavor,
    platform,
    arch,
    exePath,
    consolePath: findConsoleVariant(exePath),
    source,
    verified: probe.verified,
    installedAt: Date.now(),
    sizeBytes: dirSize(dirname(exePath)),
    isMissing: !existsSync(exePath)
  }
}
