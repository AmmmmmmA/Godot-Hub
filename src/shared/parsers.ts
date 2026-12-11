import type { Engine, EngineFlavor, Platform, ReleaseChannel } from './types'

/** 解析 `--version` 输出，例：4.7.2.stable.mono.official.ed1daf0bf */
export function parseEngineVersionString(raw: string): {
  version: string
  channel: ReleaseChannel
  flavor: EngineFlavor
} | null {
  const text = raw.trim().split('\n')[0]?.trim() ?? ''
  const m = /^(\d+\.\d+\.\d+)[.-](stable|beta\d*|rc\d*|dev)[\w.-]*/.exec(text)
  if (!m) return null
  const version = m[1]
  const rawChannel = m[2]
  const channel: ReleaseChannel = rawChannel.startsWith('beta')
    ? 'beta'
    : rawChannel.startsWith('rc')
      ? 'rc'
      : rawChannel.startsWith('dev')
        ? 'dev'
        : 'stable'
  const flavor: EngineFlavor = /\.mono\.|\bmono\b/.test(text) ? 'mono' : 'standard'
  return { version, channel, flavor }
}

/** 从文件名兜底推断版本，例：Godot_v4.7.2-stable_mono_win64.exe */
export function parseEngineFileName(fileName: string): {
  version: string
  channel: ReleaseChannel
  flavor: EngineFlavor
} | null {
  const m = /Godot_v(\d+\.\d+\.\d+)-(stable|beta\d*|rc\d*|dev)[\w.-]*?_(.+)?\.exe$/i.exec(fileName)
  if (!m) return null
  const rawChannel = m[2]
  return {
    version: m[1],
    channel: rawChannel.startsWith('beta')
      ? 'beta'
      : rawChannel.startsWith('rc')
        ? 'rc'
        : rawChannel.startsWith('dev')
          ? 'dev'
          : 'stable',
    flavor: /mono/i.test(fileName) ? 'mono' : 'standard'
  }
}

export function engineSlug(input: {
  version: string
  channel: string
  flavor: string
  platform: string
  arch: string
}): string {
  return `godot-${input.version}-${input.channel}-${input.flavor}-${input.platform}-${input.arch}`.toLowerCase()
}

export interface ParsedGodotAsset {
  version: string
  channel: ReleaseChannel
  flavor: EngineFlavor
  platform?: Platform
  arch?: string
  kind: 'engine' | 'templates' | 'checksum'
  file: string
}

/** 解析 godot-builds release 资产名 */
export function parseGodotAssetName(file: string): ParsedGodotAsset | null {
  if (/web_editor|android_source|perfetto|debug_symbols|\.aar|\.tar\.|\.zip\.sha256$/.test(file)) return null
  if (!/\.(zip|tpz)$/.test(file)) return null

  const m = /^Godot_v(\d+\.\d+\.\d+)-(stable|beta\d*|rc\d*|dev)[\w.-]*?_(.+)$/.exec(file)
  if (!m) return null

  const version = m[1]
  const rawChannel = m[2]
  const channel: ReleaseChannel = rawChannel.startsWith('beta')
    ? 'beta'
    : rawChannel.startsWith('rc')
      ? 'rc'
      : rawChannel.startsWith('dev')
        ? 'dev'
        : 'stable'

  let rest = m[3].replace(/\.zip$/, '').replace(/\.tpz$/, '')
  rest = rest.replace(/\.exe$/, '')

  const flavor: EngineFlavor = rest.startsWith('mono_') ? 'mono' : 'standard'
  if (flavor === 'mono') rest = rest.slice(5)

  if (rest === 'export_templates') {
    return { version, channel, flavor, kind: 'templates', file }
  }

  const platformMap: Record<string, { platform: Platform; arch: string }> = {
    win64: { platform: 'windows', arch: 'x64' },
    win32: { platform: 'windows', arch: 'x86' },
    'windows_arm64': { platform: 'windows', arch: 'arm64' },
    'linux.x86_64': { platform: 'linux', arch: 'x64' },
    'linux_arm64': { platform: 'linux', arch: 'arm64' },
    'osx.universal': { platform: 'macos', arch: 'universal' }
  }
  const hit = platformMap[rest]
  if (!hit) return null
  return { version, channel, flavor, platform: hit.platform, arch: hit.arch, kind: 'engine', file }
}

export interface ProjectGodotInfo {
  name: string
  version?: string
  renderer?: string
  dotnet: boolean
  icon?: string
}

/** 只做行级定向提取，容忍非标准写法 */
export function parseProjectGodot(text: string): ProjectGodotInfo {
  const nameRaw = /^\s*config\/name\s*=\s*"((?:[^"\\]|\\.)*)"/m.exec(text)?.[1]
  const name = nameRaw ? unescapeGodotString(nameRaw) : ''

  const featuresRaw = /^\s*config\/features\s*=\s*PackedStringArray\(([^)]*)\)/m.exec(text)?.[1] ?? ''
  const features = [...featuresRaw.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => unescapeGodotString(x[1]))

  const version = features.find((f) => /^\d+\.\d+$/.test(f))
  const renderer = features.find((f) =>
    /Forward|Mobile|Compatibility|GL Compatibility|Vulkan|Metal|Direct3D/i.test(f)
  )

  return {
    name,
    version,
    renderer,
    dotnet: /^\s*\[dotnet\]/m.test(text),
    icon: /^\s*config\/icon\s*=\s*"([^"]+)"/m.exec(text)?.[1]
  }
}

function unescapeGodotString(value: string): string {
  return value.replace(/\\(["\\])/g, '$1').replace(/\\n/g, '\n')
}

/** 按项目声明的版本挑选最合适的引擎 */
export function pickEngineForProject(
  engines: Engine[],
  info: { version?: string; dotnet: boolean }
): Engine | undefined {
  const usable = engines.filter((e) => !e.isMissing)
  if (usable.length === 0) return undefined

  const byFlavor = info.dotnet ? usable.filter((e) => e.flavor === 'mono') : usable
  const pool = byFlavor.length > 0 ? byFlavor : usable

  if (info.version) {
    const sameMinor = pool.filter((e) => e.version.startsWith(`${info.version}.`))
    if (sameMinor.length > 0) return latest(sameMinor)
  }
  return latest(pool)
}

function latest(engines: Engine[]): Engine {
  return [...engines].sort((a, b) => compareVersion(b.version, a.version))[0]
}

export function compareVersion(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0)
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i++
  }
  return `${value >= 100 || i === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`
}
