import { t } from '../i18n'
import type { CatalogItem } from '../../shared/types'
import { cacheDir } from '../paths'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const API =
  'https://api.adoptium.net/v3/assets/latest/17/hotspot?architecture=x64&image_type=jdk&os=windows&vendor=eclipse'
const CACHE = join(cacheDir, 'adoptium.json')

interface AdoptiumAsset {
  binary?: { package?: { checksum?: string; link?: string; name?: string; size?: number } }
  version?: { semver?: string }
}

export async function fetchJdkCatalog(force = false): Promise<CatalogItem[]> {
  if (!force && existsSync(CACHE)) {
    try {
      const cached = JSON.parse(readFileSync(CACHE, 'utf-8')) as { at: number; items: CatalogItem[] }
      if (Date.now() - cached.at < 7 * 86400000) return cached.items
    } catch {
      /* 忽略坏缓存 */
    }
  }

  const response = await fetch(API, { headers: { 'User-Agent': 'GodotHub' } })
  if (!response.ok) throw new Error(`Adoptium API ${response.status}`)
  const assets = (await response.json()) as AdoptiumAsset[]
  const pkg = assets[0]?.binary?.package
  if (!pkg?.link) throw new Error(t('Adoptium 未返回可下载的 JDK 包'))

  const version = assets[0]?.version?.semver ?? '17'
  const items: CatalogItem[] = [
    {
      id: `jdk:temurin:${version}:x64`,
      kind: 'jdk',
      label: `Eclipse Temurin JDK ${version}`,
      version,
      platform: 'windows',
      arch: 'x64',
      url: pkg.link,
      sizeBytes: pkg.size ?? 0,
      checksum: pkg.checksum ? { algo: 'sha256', value: pkg.checksum } : undefined,
      strategy: 'unzip'
    }
  ]

  mkdirSync(cacheDir, { recursive: true })
  writeFileSync(CACHE, JSON.stringify({ at: Date.now(), items }, null, 2), 'utf-8')
  return items
}
