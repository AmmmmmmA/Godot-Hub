import { t } from '../i18n'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { promises as fsp } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { parseProjectGodot, pickEngineForProject } from '../../shared/parsers'
import type { Engine, Project } from '../../shared/types'

/** 扫描被用户取消：上层据此区分「取消」与真正的错误 */
export class ScanCancelledError extends Error {
  constructor() {
    super(t('扫描已取消'))
    this.name = 'ScanCancelledError'
  }
}

const SKIP_DIRS = new Set([
  '.godot',
  '.git',
  '.import',
  'node_modules',
  '.svn',
  'build',
  'dist',
  'target',
  'release'
])

export function projectIdFor(path: string): string {
  return `p-${createHash('sha1').update(path.toLowerCase()).digest('hex').slice(0, 12)}`
}

function iconToDataUrl(dir: string, iconPath?: string): string | undefined {
  if (!iconPath) return undefined
  const relative = iconPath.startsWith('res://') ? iconPath.slice(6) : iconPath
  const full = join(dir, relative)
  if (!existsSync(full)) return undefined
  try {
    const stat = statSync(full)
    if (stat.size > 512 * 1024) return undefined
    const ext = extname(full).toLowerCase()
    const mime =
      ext === '.svg'
        ? 'image/svg+xml'
        : ext === '.png'
          ? 'image/png'
          : ext === '.webp'
            ? 'image/webp'
            : ext === '.jpg' || ext === '.jpeg'
              ? 'image/jpeg'
              : undefined
    if (!mime) return undefined
    const buffer = readFileSync(full)
    return `data:${mime};base64,${buffer.toString('base64')}`
  } catch {
    return undefined
  }
}

export function readProjectAt(dir: string, engines: Engine[]): Project | null {
  const file = join(dir, 'project.godot')
  if (!existsSync(file)) return null

  let text = ''
  try {
    text = readFileSync(file, 'utf-8')
  } catch {
    return null
  }

  const info = parseProjectGodot(text)
  const name = info.name || basename(dir)
  const suggested = pickEngineForProject(engines, info)

  return {
    id: projectIdFor(dir),
    path: dir,
    name,
    engineId: suggested?.id,
    engineLocked: false,
    detected: {
      version: info.version,
      renderer: info.renderer,
      dotnet: info.dotnet
    },
    tags: [],
    favorite: false,
    iconDataUrl: iconToDataUrl(dir, info.icon),
    openCount: 0,
    missing: false,
    addedAt: Date.now()
  }
}

/**
 * 在指定根目录下递归查找 project.godot。
 * 全异步 + 每批 8 个目录并发：主进程不再被同步 readdir 卡住，窗口在扫描期间仍可响应。
 */
export async function findProjectDirs(
  root: string,
  maxDepth: number,
  signal?: AbortSignal
): Promise<string[]> {
  const dirs: string[] = []
  const pending: { dir: string; depth: number }[] = [{ dir: root, depth: 0 }]
  const throwIfAborted = (): void => {
    if (signal?.aborted) throw new ScanCancelledError()
  }

  while (pending.length > 0) {
    throwIfAborted()
    const batch = pending.splice(0, 8)
    const results = await Promise.all(
      batch.map(async (node): Promise<{ project?: string; children: typeof batch }> => {
        throwIfAborted()
        try {
          const stat = await fsp.stat(join(node.dir, 'project.godot'))
          if (stat.isFile()) return { project: node.dir, children: [] }
        } catch {
          /* 不是项目目录，继续往下走 */
        }
        if (node.depth >= maxDepth) return { children: [] }
        let entries
        try {
          entries = await fsp.readdir(node.dir, { withFileTypes: true })
        } catch {
          return { children: [] }
        }
        const children = entries
          .filter((entry) => entry.isDirectory() && !SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.'))
          .map((entry) => ({ dir: join(node.dir, entry.name), depth: node.depth + 1 }))
        return { children }
      })
    )

    for (const result of results) {
      if (result.project) dirs.push(result.project)
      else pending.push(...result.children)
    }
  }
  return dirs
}

export async function scanRoots(
  roots: string[],
  depth: number,
  engines: Engine[],
  signal?: AbortSignal
): Promise<Project[]> {
  const seen = new Set<string>()
  const projects: Project[] = []
  for (const root of roots) {
    if (!existsSync(root)) continue
    for (const dir of await findProjectDirs(root, depth, signal)) {
      const key = dir.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      const project = readProjectAt(dir, engines)
      if (project) projects.push(project)
    }
  }
  return projects
}

/** 刷新已有项目：更新缺失状态与检测信息，保留用户数据（标签/收藏/引擎绑定） */
export function refreshProject(project: Project, engines: Engine[]): Project {
  const exists = existsSync(join(project.path, 'project.godot'))
  if (!exists) return { ...project, missing: true }

  const reread = readProjectAt(project.path, engines)
  if (!reread) return { ...project, missing: true }

  return {
    ...project,
    name: reread.name,
    detected: reread.detected,
    iconDataUrl: reread.iconDataUrl ?? project.iconDataUrl,
    // 自动匹配的项目跟着 project.godot 走；手动指定的保持原样
    engineId: project.engineLocked ? project.engineId : reread.engineId,
    missing: false
  }
}

export function displayPath(path: string): string {
  return path.replace(/^[A-Z]:\\/, (m) => m).split('\\').slice(0, -1).join('\\')
}

export { dirname }
