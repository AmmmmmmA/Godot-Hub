import { t } from '../i18n'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseGodotAssetName } from '../../shared/parsers'
import type { Arch, CatalogItem, EngineFlavor, Platform, ReleaseChannel } from '../../shared/types'
import { cacheDir } from '../paths'

/** 归档页给了全量版本，releases API 只用来补体积/校验/发布日期（最近版本才有） */
const RELEASES_API = 'https://api.github.com/repos/godotengine/godot-builds/releases?per_page=15'
// 兜底一：官方归档页（含全部历史版本），配合 downloads.godotengine.org 的跳转服务拼下载地址
const ARCHIVE_PAGE = 'https://godotengine.org/download/archive/'
const DOWNLOADS_REDIRECT = 'https://downloads.godotengine.org/'
// 兜底二：Atom 订阅（只覆盖最近几个版本）
const RELEASES_ATOM = 'https://github.com/godotengine/godot-builds/releases.atom'
const CACHE_FILE = join(cacheDir, 'godot-releases.json')
const CACHE_TTL = 6 * 60 * 60 * 1000
/**

 * 清单结构变化（数据源/条目形态）时递增，旧缓存在读取时直接作废
 */
const CACHE_VERSION = 4

interface GhAsset {
  name: string
  size: number
  digest?: string
  browser_download_url: string
}

interface GhRelease {
  tag_name: string
  published_at: string
  prerelease: boolean
  assets: GhAsset[]
}

interface CacheShape {
  fetchedAt: number
  version?: number
  items: CatalogItem[]
}

export function readCatalogCache(): CacheShape | null {
  try {
    if (!existsSync(CACHE_FILE)) return null
    const cache = JSON.parse(readFileSync(CACHE_FILE, 'utf-8')) as CacheShape
    if (cache.version !== CACHE_VERSION) return null
    return cache
  } catch {
    return null
  }
}

function writeCache(items: CatalogItem[]): void {
  mkdirSync(cacheDir, { recursive: true })
  writeFileSync(CACHE_FILE, JSON.stringify({ fetchedAt: Date.now(), version: CACHE_VERSION, items }, null, 2), 'utf-8')
}

function apiHeaders(): Record<string, string> {
  return {
    'User-Agent': 'GodotHub',
    Accept: 'application/vnd.github+json',
    ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {})
  }
}

export async function fetchGodotCatalog(force = false): Promise<CatalogItem[]> {
  const cache = readCatalogCache()
  if (!force && cache && Date.now() - cache.fetchedAt < CACHE_TTL) return cache.items

  // 主源：官方归档页。releases API 只列最近几个发布，拿它当主源会让列表缩成两三条，
  // 所以这里反过来——归档页给全量版本，API 只做体积 / SHA-256 / 发布日期的补全。
  const archive = await fetchArchiveCatalog().catch(() => [])
  if (archive.length > 0) {
    const enriched = await enrichFromReleaseAssets(archive).catch(() => archive)
    writeCache(enriched)
    return enriched
  }

  try {
    const response = await fetch(RELEASES_API, { headers: apiHeaders() })
    if (!response.ok) throw new Error(t('GitHub API {status}（限流时请稍后重试，或设置 GITHUB_TOKEN）', { status: response.status }))
    const releases = (await response.json()) as GhRelease[]
    const items = dedupe(releases.flatMap((release) => mapRelease(release)))
    writeCache(items)
    return items
  } catch (error) {
    if (cache) return cache.items
    const atom = await fetchAtomCatalog().catch(() => [])
    if (atom.length > 0) return atom
    throw error
  }
}

function dedupe(items: CatalogItem[]): CatalogItem[] {
  const seen = new Map<string, CatalogItem>()
  for (const item of items) {
    const key = `${item.kind}:${item.version}:${item.channel}:${item.flavor}:${item.platform ?? ''}:${item.arch ?? ''}`
    const prev = seen.get(key)
    // 同一版本同一变体可能同时有 `.zip` 与 `.exe.zip`，优先保留带 checksum 的那条
    if (!prev || (!prev.checksum && item.checksum)) seen.set(key, item)
  }
  return [...seen.values()]
}

/** 用 releases API 的资产体积/摘要补齐归档条目；版本匹配不上就原样返回 */
async function enrichFromReleaseAssets(items: CatalogItem[]): Promise<CatalogItem[]> {
  const response = await fetch(RELEASES_API, { headers: apiHeaders() })
  if (!response.ok) throw new Error(`GitHub API ${response.status}`)
  const releases = (await response.json()) as GhRelease[]

  const assets = releases.flatMap((release) =>
    release.assets.map((asset) => ({ ...asset, publishedAt: release.published_at }))
  )

  return items.map((item) => {
    const slug = item.url.startsWith(DOWNLOADS_REDIRECT) ? new URL(item.url).searchParams.get('slug') : null
    if (!slug) return item
    const hit = assets.find((asset) => asset.name.endsWith(slug) && asset.name.includes(item.version))
    if (!hit) return item
    return {
      ...item,
      sizeBytes: hit.size,
      publishedAt: hit.publishedAt,
      checksum: hit.digest?.startsWith('sha256:')
        ? { algo: 'sha256' as const, value: hit.digest.slice(7) }
        : item.checksum
    }
  })
}

/**
 * 官方归档兜底：解析 godotengine.org/download/archive 的所有 `<tag>`，
 * 再用官方跳转服务构造下载地址（该服务对不存在的版本返回 404，所以只要 tag 真实即可）。
 * 拿不到文件大小与校验和，sizeBytes 记 0，下载时按 Content-Length 补。
 */
async function fetchArchiveCatalog(): Promise<CatalogItem[]> {
  const response = await fetch(ARCHIVE_PAGE, { headers: { 'User-Agent': 'GodotHub' } })
  if (!response.ok) throw new Error(t('归档页 {status}', { status: response.status }))
  const html = await response.text()

  const rawTags = [...html.matchAll(/\/download\/archive\/([0-9][\w.-]*?)(?:["'#?])/g)].map((m) => m[1])
  const parsed = [...new Set(rawTags)]
    .map((tag) => /^(\d+\.\d+(?:\.\d+)?)-(stable|rc\d*|beta\d*|dev\d*|alpha\d*)$/.exec(tag))
    .filter((match): match is RegExpExecArray => Boolean(match))
    // 1.x / 2.x 的资产命名规则与下载服务都不通用，直接裁掉
    .filter((match) => Number(match[1].split('.')[0]) >= 3)

  const items: CatalogItem[] = []
  for (const match of parsed) {
    const version = match[1]
    const flavorTag = match[2]
    const channel: ReleaseChannel = flavorTag.startsWith('beta')
      ? 'beta'
      : flavorTag.startsWith('rc')
        ? 'rc'
        : flavorTag.startsWith('dev') || flavorTag.startsWith('alpha')
          ? 'dev'
          : 'stable'

    for (const flavor of ['mono', 'standard'] as EngineFlavor[]) {
      const engineSlug = flavor === 'mono' ? 'mono_win64.zip' : 'win64.exe.zip'
      items.push({
        id: `godot:${version}:${flavorTag}:${flavor}:windows:x64`,
        kind: 'engine',
        label: `Godot ${version} ${flavor} windows/x64${channel === 'stable' ? '' : ` (${flavorTag})`}`,
        version,
        channel,
        flavor,
        platform: 'windows',
        arch: 'x64',
        url: `${DOWNLOADS_REDIRECT}?version=${version}&flavor=${flavorTag}&slug=${engineSlug}&platform=windows.64`,
        sizeBytes: 0,
        strategy: 'unzip',
        requires: flavor === 'mono' ? ['dotnet-sdk'] : undefined
      })
      items.push({
        id: `godot:${version}:${flavorTag}:${flavor}:templates`,
        kind: 'templates',
        label: t('导出模板 {version} {flavor}{suffix}', { version, flavor, suffix: channel === 'stable' ? '' : ` (${flavorTag})` }),
        version,
        channel,
        flavor,
        url: `${DOWNLOADS_REDIRECT}?version=${version}&flavor=${flavorTag}&slug=${flavor === 'mono' ? 'mono_export_templates.tpz' : 'export_templates.tpz'}&platform=templates`,
        sizeBytes: 0,
        strategy: 'tpz-to-godot',
        requires: [`godot:${version}:${flavorTag}:${flavor}`]
      })
    }
  }
  return items.sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }))
}

/**
 * Atom 兜底：只取 `x.y.z-stable` 这类标签，按官方固定命名规则拼出下载地址。
 * 拿不到文件大小，sizeBytes 记 0，下载时再按 Content-Length 补。
 */
async function fetchAtomCatalog(): Promise<CatalogItem[]> {
  const response = await fetch(RELEASES_ATOM, { headers: { 'User-Agent': 'GodotHub' } })
  if (!response.ok) throw new Error(t('Atom 订阅 {status}', { status: response.status }))
  const xml = await response.text()
  const tags = [...xml.matchAll(/releases\/tag\/([^"'<>]+)/g)].map((match) => match[1])
  const stable = [...new Set(tags)]
    .map((tag) => /^(\d+\.\d+(?:\.\d+)?)-stable$/.exec(tag))
    .filter((match): match is RegExpExecArray => Boolean(match))

  const items: CatalogItem[] = []
  for (const match of stable) {
    const version = match[1]
    const tag = `${version}-stable`
    for (const flavor of ['mono', 'standard'] as EngineFlavor[]) {
      const base = `https://github.com/godotengine/godot-builds/releases/download/${tag}`
      items.push({
        id: `godot:${version}:stable:${flavor}:windows:x64`,
        kind: 'engine',
        label: `Godot ${version} ${flavor} windows/x64`,
        version,
        channel: 'stable',
        flavor,
        platform: 'windows',
        arch: 'x64',
        url: `${base}/Godot_v${tag}_${flavor === 'mono' ? 'mono_' : ''}win64.${flavor === 'mono' ? 'zip' : 'exe.zip'}`,
        sizeBytes: 0,
        strategy: 'unzip',
        requires: flavor === 'mono' ? ['dotnet-sdk'] : undefined
      })
      items.push({
        id: `godot:${version}:stable:${flavor}:templates`,
        kind: 'templates',
        label: t('导出模板 {version} {flavor}', { version, flavor }),
        version,
        channel: 'stable',
        flavor,
        url: `${base}/Godot_v${tag}_${flavor === 'mono' ? 'mono_' : ''}export_templates.tpz`,
        sizeBytes: 0,
        strategy: 'tpz-to-godot',
        requires: [`godot:${version}:stable:${flavor}`]
      })
    }
  }
  return items.sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }))
}

function mapRelease(release: GhRelease): CatalogItem[] {
  const items: CatalogItem[] = []

  for (const asset of release.assets) {
    const parsed = parseGodotAssetName(asset.name)
    if (!parsed) continue

    if (parsed.kind === 'templates') {
      items.push({
        id: `godot:${parsed.version}:${parsed.channel}:${parsed.flavor}:templates`,
        kind: 'templates',
        label: t('导出模板 {version} {flavor}{suffix}', { version: parsed.version, flavor: parsed.flavor, suffix: parsed.channel === 'stable' ? '' : ` (${parsed.channel})` }),
        version: parsed.version,
        channel: parsed.channel,
        flavor: parsed.flavor,
        url: asset.browser_download_url,
        sizeBytes: asset.size,
        checksum: asset.digest?.startsWith('sha256:') ? { algo: 'sha256' as const, value: asset.digest.slice(7) } : undefined,
        strategy: 'tpz-to-godot',
        requires: [`godot:${parsed.version}:${parsed.channel}:${parsed.flavor}`],
        publishedAt: release.published_at
      })
      continue
    }

    const platform = parsed.platform as Platform
    const arch = (parsed.arch === 'universal' ? 'x64' : parsed.arch) as Arch
    const flavor = parsed.flavor as EngineFlavor

    items.push({
      id: `godot:${parsed.version}:${parsed.channel}:${flavor}:${platform}:${arch}`,
      kind: 'engine',
      label: `Godot ${parsed.version} ${flavor} ${platform}/${arch}`,
      version: parsed.version,
      channel: parsed.channel as ReleaseChannel,
      flavor,
      platform,
      arch,
      url: asset.browser_download_url,
      sizeBytes: asset.size,
      checksum: asset.digest?.startsWith('sha256:') ? { algo: 'sha256' as const, value: asset.digest.slice(7) } : undefined,
      strategy: 'unzip',
      requires: flavor === 'mono' ? ['dotnet-sdk'] : undefined,
      publishedAt: release.published_at
    })
  }

  return items
}
