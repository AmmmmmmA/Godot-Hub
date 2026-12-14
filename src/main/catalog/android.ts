import { t } from '../i18n'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CatalogItem } from '../../shared/types'
import { cacheDir } from '../paths'

const INDEX_URL = 'https://dl.google.com/android/repository/repository2-3.xml'
const BASE = 'https://dl.google.com/android/repository/'
const CACHE = join(cacheDir, 'android-repository.json')

/** 从 repository2-3.xml 里抽出某个包的 windows 归档信息 */
export function parseAndroidPackages(xml: string): Map<string, CatalogItem> {
  const result = new Map<string, CatalogItem>()
  const blocks = xml.match(/<remotePackage[^>]*path="[^"]+"[\s\S]*?<\/remotePackage>/g) ?? []

  for (const block of blocks) {
    const path = /path="([^"]+)"/.exec(block)?.[1]
    if (!path) continue
    const displayName = /<display-name>([^<]+)</.exec(block)?.[1] ?? path

    const archives = block.match(/<archive>[\s\S]*?<\/archive>/g) ?? []
    for (const archive of archives) {
      const hostOs = /<host-os>([^<]+)</.exec(archive)?.[1]
      if (hostOs && hostOs !== 'windows') continue
      const url = /<url>([^<]+)</.exec(archive)?.[1]
      const size = Number(/<size>(\d+)</.exec(archive)?.[1] ?? 0)
      const checksum = /<checksum[^>]*type="(sha1|sha256)"[^>]*>([0-9a-fA-F]+)</.exec(archive)
      if (!url) continue

      const version = path.includes(';') ? path.split(';')[1] : path
      result.set(path, {
        id: `android:${path}`,
        kind: path.startsWith('cmdline-tools') ? 'android-sdk' : 'android-pkg',
        label: displayName,
        version,
        platform: 'windows',
        arch: 'x64',
        url: url.startsWith('http') ? url : `${BASE}${url}`,
        sizeBytes: size,
        checksum: checksum ? { algo: checksum[1] as 'sha1' | 'sha256', value: checksum[2] } : undefined,
        strategy: 'unzip'
      })
      break
    }
  }
  return result
}

/** Windows 上导出 Android 至少需要这几包；顺序即安装依赖顺序 */
export const ANDROID_REQUIRED = [
  'cmdline-tools;latest',
  'platform-tools',
  'build-tools;34.0.0',
  'platforms;android-34'
]

/** 索引 XML：24 小时缓存，过期或 force 时重新拉 */
async function loadRepositoryXml(force = false): Promise<string> {
  if (!force && existsSync(CACHE)) {
    try {
      const cached = JSON.parse(readFileSync(CACHE, 'utf-8')) as { at: number; xml?: string }
      if (Date.now() - cached.at < 86400000 && cached.xml) return cached.xml
    } catch {
      /* 忽略坏缓存 */
    }
  }

  const response = await fetch(INDEX_URL, { headers: { 'User-Agent': 'GodotHub' } })
  if (!response.ok) throw new Error(t('Android SDK 索引 {status}', { status: response.status }))
  const xml = await response.text()

  mkdirSync(cacheDir, { recursive: true })
  writeFileSync(CACHE, JSON.stringify({ at: Date.now(), xml }, null, 2), 'utf-8')
  return xml
}

export async function fetchAndroidCatalog(force = false): Promise<CatalogItem[]> {
  return pickRequired(parseAndroidPackages(await loadRepositoryXml(force)))
}

/**
 * 索引里的全部包（按路径排序）。工具链页的「选择版本下载」用这个，
 * 上面的 fetchAndroidCatalog 只给固定 4 个必需包，选不了版本。
 */
export async function fetchAndroidAllPackages(force = false): Promise<CatalogItem[]> {
  const packages = parseAndroidPackages(await loadRepositoryXml(force))
  return [...packages.values()].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))
}

/** 必需包 + 版本号兜底（34.0.0 缺失时取同主版本最新） */
function pickRequired(packages: Map<string, CatalogItem>): CatalogItem[] {
  const items: CatalogItem[] = []

  for (const path of ANDROID_REQUIRED) {
    let item = packages.get(path)
    if (!item && path.startsWith('build-tools;')) {
      const candidates = [...packages.entries()]
        .filter(([key]) => key.startsWith('build-tools;34.'))
        .sort((a, b) => a[0].localeCompare(b[0]))
      item = candidates.at(-1)?.[1]
    }
    if (!item && path === 'platforms;android-34') {
      const candidates = [...packages.entries()]
        .filter(([key]) => key.startsWith('platforms;android-'))
        .sort((a, b) => a[0].localeCompare(b[0]))
      item = candidates.at(-1)?.[1]
    }
    if (item) items.push(item)
  }
  return items
}

export const androidSdkRoot = (): string => join(process.env.LOCALAPPDATA ?? '', 'GodotHub', 'components', 'android-sdk')
