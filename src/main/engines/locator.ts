import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { enginesDir } from '../paths'
import type { Engine } from '../../shared/types'
import { buildEngine } from './probe'

/** 各磁盘根下常见的 Godot 存放目录：不写死盘符，C/D/E 都试一遍 */
function godotDirsOnDrives(): string[] {
  const found: string[] = []
  for (let code = 'C'.charCodeAt(0); code <= 'Z'.charCodeAt(0); code++) {
    const candidate = join(`${String.fromCharCode(code)}:\\`, 'Godot')
    try {
      if (existsSync(candidate)) found.push(candidate)
    } catch {
      // 光驱未就绪 / 无权限，跳过
    }
  }
  return found
}

export function defaultEngineRoots(extra: string[] = []): string[] {
  const home = homedir()
  const candidates = [
    enginesDir,
    join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Godot'),
    join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Godot'),
    ...godotDirsOnDrives(),
    join(home, 'Downloads'),
    join(home, 'Desktop'),
    join(home, 'Documents'),
    join(process.env.LOCALAPPDATA ?? home, 'Programs')
  ]
  return [...new Set([...candidates, ...extra].filter((p) => p && existsSync(p)))]
}

function findGodotExes(root: string, maxDepth: number): string[] {
  const found: string[] = []
  const seen = new Set<string>()
  const walk = (dir: string, depth: number): void => {
    if (depth > maxDepth || seen.has(dir)) return
    seen.add(dir)
    let entries: string[]
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }
    for (const name of entries) {
      if (name.startsWith('.') || name === 'node_modules' || name === 'GodotSharp') continue
      const full = join(dir, name)
      let stat
      try {
        stat = statSync(full)
      } catch {
        continue
      }
      if (stat.isDirectory()) {
        walk(full, depth + 1)
      } else if (/^Godot.*\.exe$/i.test(name) && !/_console\.exe$/i.test(name)) {
        found.push(full)
      }
    }
  }
  walk(root, 0)
  return found
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++
      results[index] = await fn(items[index])
    }
  })
  await Promise.all(workers)
  return results
}

/** 扫描本机已有引擎，按 id 去重（安装库内的优先） */
export async function locateEngines(extraRoots: string[]): Promise<Engine[]> {
  const roots = defaultEngineRoots(extraRoots)
  const exes = roots.flatMap((root) => findGodotExes(root, 4))

  const uniqueByDir = new Map<string, string>()
  for (const exe of exes) {
    const dir = dirname(exe).toLowerCase()
    if (!uniqueByDir.has(dir)) uniqueByDir.set(dir, exe)
  }

  const probed = await mapLimit([...uniqueByDir.values()], 3, async (exe) => {
    try {
      return await buildEngine(exe, exe.startsWith(enginesDir) ? 'downloaded' : 'manual')
    } catch {
      return null
    }
  })

  const byId = new Map<string, Engine>()
  for (const engine of probed.filter((e): e is Engine => e !== null)) {
    if (!engine.version || engine.version === '0.0.0') continue
    const existing = byId.get(engine.id)
    if (!existing || engine.source === 'downloaded') byId.set(engine.id, engine)
  }
  return [...byId.values()].sort((a, b) => b.version.localeCompare(a.version))
}

/** 只登记一个已知路径下的引擎 */
export async function registerEngineAt(exePath: string): Promise<Engine> {
  return buildEngine(exePath, exePath.startsWith(enginesDir) ? 'downloaded' : 'manual')
}
