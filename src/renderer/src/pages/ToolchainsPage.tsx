import type { JSX, ReactNode } from 'react'
import { useEffect, useMemo, useState } from 'react'
import type { CatalogItem, Engine, EnvReport } from '../../../shared/types'
import { formatBytes } from '../../../shared/parsers'
import { useT } from '../i18n'
import { errText } from '../lib/format'
import { IconDownload, IconFolder, IconRefresh } from '../components/icons'

interface Props {
  env: EnvReport | null
  engines: Engine[]
  checking: boolean
  onRecheck: () => void
  onOpenGodotConfig: () => void
  onInstall: (items: CatalogItem[]) => void
  onRefreshEnv: () => void
  onNotify: (text: string, error?: boolean) => void
}

type Platform = 'windows' | 'macos' | 'android' | 'ios' | 'web'

/** 导出平台页签；note 是 i18n key，noteOnMac 是在 macOS 宿主上更准确的说法 */
const PLATFORM_TABS: { id: Platform; name: string; note: string; noteOnMac?: string }[] = [
  { id: 'windows', name: 'Windows', note: '.exe / .pck，没有平台专属组件，只要有导出模板' },
  { id: 'macos', name: 'macOS', note: '.app / .dmg / .pck，没有平台专属组件，只要有导出模板' },
  { id: 'android', name: 'Android', note: 'APK / AAB，需要 JDK 17 + Android SDK + 导出模板' },
  {
    id: 'ios',
    name: 'iOS',
    note: 'IPA，需要 macOS 与 Xcode，Windows 上无法出包',
    noteOnMac: 'IPA，需要 Xcode；导出模板与其它平台共用，Xcode 需从 App Store 手动安装'
  },
  { id: 'web', name: 'Web', note: 'HTML5，没有平台专属组件，只要有导出模板' }
]

/** macOS 宿主多一个 macOS 导出页签，其余平台页签两端一致 */
const platformsFor = (isMac: boolean): { id: Platform; name: string; note: string }[] =>
  PLATFORM_TABS.filter((item) => item.id !== 'macos' || isMac).map((item) => ({
    id: item.id,
    name: item.name,
    note: isMac && item.noteOnMac ? item.noteOnMac : item.note
  }))

/** 一行：名称 + 状态徽章 + 适用版本 + 路径/说明 + 可选操作 */
function PackageRow({
  name,
  badge,
  tone,
  support,
  sub,
  action
}: {
  name: string
  badge?: string
  tone?: 'ok' | 'warn' | 'mono' | 'accent'
  support?: string
  sub?: string
  action?: ReactNode
}): JSX.Element {
  return (
    <div className="row">
      <div className="row-main">
        <div className="row-title">
          {name}
          {badge && <span className={`badge ${tone ?? ''}`}>{badge}</span>}
          {support && <span className="badge support">{support}</span>}
        </div>
        {sub && (
          <div className="row-sub" title={sub}>
            {sub}
          </div>
        )}
      </div>
      {action && <div className="row-actions">{action}</div>}
    </div>
  )
}

function Section({ title, count, children }: { title: string; count?: string; children: ReactNode }): JSX.Element {
  return (
    <>
      <div className="section-title">
        {title}
        {count && <span className="cat-count">{count}</span>}
      </div>
      <div className="panel">{children}</div>
    </>
  )
}

/** 路径比较：大小写、正反斜杠都要抹平 */
const samePath = (a?: string, b?: string): boolean =>
  Boolean(a && b) && a!.replace(/\\/g, '/').toLowerCase() === b!.replace(/\\/g, '/').toLowerCase()

const minorOf = (version: string): string => version.split('.').slice(0, 2).join('.')

/** 模板版本形如 4.6.3.stable.mono，引擎版本形如 4.6.3：必须逐段比，前缀匹配会把 4.6.1 认成 4.6.10 */
const sameEngineVersion = (templateVersion: string, engineVersion: string): boolean => {
  const tpl = templateVersion.split('.')
  const engine = engineVersion.split('.')
  return engine.every((part, index) => tpl[index] === part)
}

export function ToolchainsPage({
  env,
  engines,
  checking,
  onRecheck,
  onOpenGodotConfig,
  onInstall,
  onRefreshEnv,
  onNotify
}: Props): JSX.Element {
  const t = useT()
  const [fixing, setFixing] = useState(false)
  const [writing, setWriting] = useState(false)
  const [platform, setPlatform] = useState<Platform>('android')
  const [androidPkgs, setAndroidPkgs] = useState<CatalogItem[] | null>(null)
  const [pickBuildTools, setPickBuildTools] = useState('')
  const [pickPlatform, setPickPlatform] = useState('')

  /** 宿主平台：macOS 与 Windows 的路径分隔符、页签、iOS 可用性都不同 */
  const isMac = env?.platform === 'macos'
  const xcodeReady = Boolean(env?.xcode?.installed)
  const sep = isMac ? '/' : '\\'
  const joinPath = (...parts: string[]): string => parts.join(sep)

  /** Android 索引里的全部包：用于「选择版本下载」，失败就不显示下拉，不影响其它功能 */
  useEffect(() => {
    if (androidPkgs) return
    window.api
      .androidPackages()
      .then(setAndroidPkgs)
      .catch(() => setAndroidPkgs([]))
  }, [androidPkgs])

  const jdkRows = useMemo(() => {
    if (!env) return []
    const rows: { version: string; path?: string; from: string }[] = []
    const isManaged = (target?: string): boolean =>
      Boolean(target) && target!.toLowerCase().startsWith(env.componentsDir.toLowerCase())

    if (env.jdk.home) {
      rows.push({
        version: env.jdk.version ?? t('已安装'),
        path: env.jdk.home,
        from: isManaged(env.jdk.home) ? t('Hub 组件库') : t('系统已装')
      })
    }
    for (const version of env.managed.jdk) {
      const path = joinPath(env.componentsDir, 'jdk', version)
      if (rows.some((row) => samePath(row.path, path))) continue
      rows.push({ version, path, from: t('Hub 组件库') })
    }
    return rows
  }, [env, t])

  if (!env) {
    return <div className="empty">{t('正在检查环境…')}</div>
  }

  // Android SDK 以「Godot 实际用的那个根」为准，并集只会让判定和现实脱节
  const sdkPath = env.androidSdk.path ?? joinPath(env.componentsDir, 'android-sdk')
  const sdkFrom = sdkPath.toLowerCase().startsWith(env.componentsDir.toLowerCase()) ? t('Hub 组件库') : t('系统 SDK')
  const otherRoots = env.androidSdk.roots.filter((root) => !root.active)
  const hasCmdline = env.androidSdk.cmdlineTools
  const hasPlatformTools = env.androidSdk.platformTools
  const buildTools = [...env.androidSdk.buildTools].sort()
  const platforms = [...env.androidSdk.platforms].sort()
  const hasGradle = env.managed.gradle.length > 0
  /** 组件库没有 Gradle 不代表本机没有：wrapper 缓存 / GRADLE_HOME / PATH 都算数 */
  const gradleSomewhere =
    hasGradle || env.gradle.cached.length > 0 || Boolean(env.gradle.homeEnv) || Boolean(env.gradle.onPath)

  /** JDK 必须是 17 才算就绪：Godot 4 的 AGP 跑不了更高的 class 版本 */
  const jdk17 = jdkRows.find((row) => row.version.startsWith('17'))

  const templateFor = (engine: Engine): { version: string; path: string } | undefined =>
    env.exportTemplates.find(
      (tpl) =>
        sameEngineVersion(tpl.version, engine.version) &&
        (engine.flavor === 'mono' ? tpl.version.includes('mono') : !tpl.version.includes('mono'))
    )

  /** 导出模板是全平台共用的，只在这里算一次 */
  const missingEngines = engines.filter((engine) => !templateFor(engine))

  /** 平台专属缺失：模板归「共用」，不再算进每个页签 */
  const platformMissing = (id: Platform): string[] => {
    // macOS 上 iOS 只差 Xcode（需手动安装，不代装）；Windows 上整个不支持
    if (id === 'ios') return isMac && !xcodeReady ? ['Xcode'] : []
    if (id !== 'android') return []
    const list: string[] = []
    if (!jdk17) list.push('JDK 17')
    if (!hasCmdline) list.push('cmdline-tools')
    if (!hasPlatformTools) list.push('platform-tools')
    if (buildTools.length === 0) list.push('build-tools')
    if (platforms.length === 0) list.push('platforms')
    return list
  }

  const currentMissing = platformMissing(platform)
  const nothingToDo = currentMissing.length === 0 && missingEngines.length === 0

  /** 编辑器设置：每个已装引擎的次版本都要有这两键才算配全 */
  const minors = [...new Set(engines.map((engine) => minorOf(engine.version)))]
  const settingRows = minors.map((minor) => {
    const file = env.editorSettings.find((item) => item.version === minor)
    return {
      minor,
      file,
      sdkOk: Boolean(file?.androidSdkPath && file.androidSdkExists),
      jdkOk: Boolean(file?.javaSdkPath && file.javaSdkExists)
    }
  })
  /** 有文件但本机没有这个大版本的引擎：留着就是隐患，单独列出来 */
  const orphanSettings = env.editorSettings.filter((file) => !minors.includes(file.version))

  /** 把「没写 / 写了但目录不存在」讲清楚，别只显示一串路径 */
  const pathState = (path?: string, exists?: boolean): string => {
    if (!path) return t('（空）')
    return exists ? path : t('{path}（目录不存在）', { path })
  }

  /** 设置里这两项为空时，Godot 会依次回退到 JAVA_HOME、PATH */
  const fallbackOf = ((): { text: string; tone: 'ok' | 'warn'; sub: string } => {
    if (env.jdk.javaHomeEnv) {
      return {
        text: 'JAVA_HOME',
        tone: 'ok',
        sub: t('{path} · 设置里为空时 Godot 取它', { path: env.jdk.javaHomeEnv })
      }
    }
    if (env.jdk.pathJava) {
      const version = env.jdk.pathJava.version ?? t('未知版本')
      const ok = version.startsWith('17')
      return {
        text: t('PATH 上的 {version}', { version }),
        tone: ok ? 'ok' : 'warn',
        sub: ok
          ? t('{path} · 设置和 JAVA_HOME 都空时回落到这里', { path: env.jdk.pathJava.home })
          : t('{path} · 设置和 JAVA_HOME 都空时回落到这里，而 Godot 4 需要 JDK 17，用它构建会失败', {
              path: env.jdk.pathJava.home
            })
      }
    }
    return { text: t('未找到'), tone: 'warn', sub: t('设置为空、JAVA_HOME 为空、PATH 上也没有 java') }
  })()

  const installOne = async (
    pick: (items: CatalogItem[]) => CatalogItem | undefined,
    failText: string
  ): Promise<void> => {
    try {
      const items = await window.api.catalog(false)
      const item = pick(items)
      if (!item) {
        onNotify(failText, true)
        return
      }
      onInstall([item])
    } catch (error) {
      onNotify(errText(error), true)
    }
  }

  const downloadButton = (onClick: () => void, label = t('下载')): JSX.Element => (
    <button className="btn small" onClick={onClick}>
      <IconDownload /> {label}
    </button>
  )

  /**
   * 补齐：scope=all 时连平台专属组件一起补，templates 只补导出模板。
   * 模板是共用依赖，所以任何平台点这个按钮都会带上它。
   */
  const fixPlatform = async (id: Platform, scope: 'all' | 'templates' = 'all'): Promise<void> => {
    if (fixing || (id === 'ios' && scope === 'all')) return
    setFixing(true)
    try {
      const items = await window.api.catalog(false)
      const need: CatalogItem[] = []
      const notFound: string[] = []
      const add = (item: CatalogItem | undefined): void => {
        if (item && !need.some((existing) => existing.id === item.id)) need.push(item)
      }

      for (const engine of missingEngines) {
        const item = items.find(
          (candidate) =>
            candidate.kind === 'templates' &&
            candidate.version === engine.version &&
            candidate.flavor === engine.flavor
        )
        if (item) add(item)
        else notFound.push(t('模板 {version} {flavor}', { version: engine.version, flavor: engine.flavor }))
      }

      if (id === 'android' && scope === 'all') {
        if (!jdk17) add(items.find((item) => item.kind === 'jdk' && item.version.startsWith('17')))
        const androidItems = items.filter((item) => item.kind === 'android-sdk' || item.kind === 'android-pkg')
        const pick = (prefix: string, already: boolean, label: string): void => {
          if (already) return
          const item = androidItems.find((candidate) => candidate.id.startsWith(prefix))
          if (item) add(item)
          else notFound.push(label)
        }
        pick('android:cmdline-tools', hasCmdline, 'cmdline-tools')
        pick('android:platform-tools', hasPlatformTools, 'platform-tools')
        pick('android:build-tools', buildTools.length > 0, 'build-tools')
        pick('android:platforms', platforms.length > 0, 'platforms')
        // 只有本机哪儿都没有 gradle 时才补，wrapper 缓存/环境变量/PATH 任一命中都跳过
        if (!gradleSomewhere) add(items.find((item) => item.kind === 'gradle'))
      }

      if (notFound.length > 0) {
        onNotify(t('清单里暂时没有：{items}，其余照常补装', { items: notFound.join(t('、')) }), true)
      }

      if (need.length === 0) {
        if (notFound.length === 0) onNotify(t('没有需要补装的组件'))
        return
      }

      const downloadBytes = need.reduce((sum, item) => sum + item.sizeBytes, 0)
      const diskBytes = need.reduce((sum, item) => sum + Math.round(item.sizeBytes * 2), 0)
      if (env.disk.freeBytes > 0 && diskBytes > env.disk.freeBytes) {
        onNotify(
          t('磁盘空间不足：这批组件约需 {need}，当前可用 {free}', {
            need: formatBytes(diskBytes),
            free: formatBytes(env.disk.freeBytes)
          }),
          true
        )
        return
      }

      const order: CatalogItem['kind'][] = ['jdk', 'android-sdk', 'android-pkg', 'gradle', 'templates']
      need.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
      const list = need.map((item) => `· ${item.label}`).join('\n')
      const ok = window.confirm(
        t('将补装 {count} 个组件：\n\n{list}\n\n下载约 {download}，占用约 {disk}。', {
          count: need.length,
          list,
          download: formatBytes(downloadBytes),
          disk: formatBytes(diskBytes)
        })
      )
      if (!ok) return
      onInstall(need)
    } catch (error) {
      onNotify(errText(error), true)
    } finally {
      setFixing(false)
    }
  }

  /** 唯一会写盘的按钮：把路径塞进 Godot 自己的编辑器设置 */
  const writeSettings = async (
    versions: string[],
    paths: { androidSdkPath?: string; javaSdkPath?: string },
    label: string
  ): Promise<void> => {
    if (writing) return
    if (!paths.androidSdkPath && !paths.javaSdkPath) {
      onNotify(t('没有可写入的路径'), true)
      return
    }
    setWriting(true)
    try {
      const result = await window.api.envWriteAndroid({ ...paths, versions })
      const created = result.results.filter((item) => item.created).length
      onNotify(
        created > 0
          ? t('已写入 {label}（{count} 份设置，新建 {created} 份），重开 Godot 生效', {
              label,
              count: result.results.length,
              created
            })
          : t('已写入 {label}（{count} 份设置），重开 Godot 生效', { label, count: result.results.length })
      )
      onRefreshEnv()
    } catch (error) {
      onNotify(errText(error), true)
    } finally {
      setWriting(false)
    }
  }

  const applyToGodot = async (): Promise<void> => {
    if (minors.length === 0) {
      onNotify(t('还没有登记引擎，先装一个版本，才知道要写哪份 editor_settings'), true)
      return
    }
    const sdkTarget = env.androidSdk.path
    if (!sdkTarget && !jdk17?.path) {
      onNotify(t('Android SDK 和 JDK 17 都还没找到，没有可写入的路径'), true)
      return
    }
    const ok = window.confirm(
      t('将写入以下路径：\n\n· Android SDK：{sdk}\n· JDK：{jdk}\n\n目标文件：{files}\n\n{warn}写入前请先关闭 Godot，否则它退出时会把这些项写回去。', {
        sdk: sdkTarget ?? t('（未找到，跳过）'),
        jdk: jdk17?.path ?? t('（未找到，跳过）'),
        files: minors.map((minor) => `editor_settings-${minor}.tres`).join(t('、')),
        warn: settingRows.some((row) => row.file?.androidSdkPath || row.file?.javaSdkPath)
          ? t('注意：其中有版本已经配过别的路径（可能是你自己在 Godot 里设的），会被覆盖成上面这两个。\n\n')
          : ''
      })
    )
    if (!ok) return
    await writeSettings(minors, { androidSdkPath: sdkTarget, javaSdkPath: jdk17?.path }, t('全部引擎版本'))
  }

  const writeOne = async (minor: string): Promise<void> => {
    const ok = window.confirm(
      t('只写 editor_settings-{minor}.tres：\n\n· Android SDK：{sdk}\n· JDK：{jdk}\n\n写入前请先关闭 Godot。', {
        minor,
        sdk: env.androidSdk.path ?? t('（未找到，跳过）'),
        jdk: jdk17?.path ?? t('（未找到，跳过）')
      })
    )
    if (!ok) return
    await writeSettings(
      [minor],
      { androidSdkPath: env.androidSdk.path, javaSdkPath: jdk17?.path },
      `editor_settings-${minor}`
    )
  }

  /** 让 Godot 改用另一个 SDK 根（多个根并存时才有意义） */
  const switchSdkRoot = async (root: string): Promise<void> => {
    const ok = window.confirm(
      t('把上面这些 editor_settings 的 android_sdk_path 改成：\n\n{root}\n\n写入前请先关闭 Godot。', { root })
    )
    if (!ok) return
    await writeSettings(minors, { androidSdkPath: root }, t('Android SDK 根'))
  }

  const downloadAndroid = (item: CatalogItem): void => {
    onInstall([item])
    onNotify(t('已加入下载队列：{label}', { label: item.label }))
  }

  /** 正式版优先：android-34 / 35.0.1 排在 android-UpsideDownCake / 36.0.0-rc1 前面 */
  const isStableVersion = (version: string): boolean => /^(android-)?\d+(\.\d+)*$/.test(version)

  const versionsOf = (prefix: string, installed: string[]): CatalogItem[] =>
    (androidPkgs ?? [])
      .filter((item) => item.id.startsWith(`android:${prefix};`))
      .filter((item) => !installed.includes(item.version))
      .sort(
        (a, b) =>
          Number(isStableVersion(b.version)) - Number(isStableVersion(a.version)) ||
          b.version.localeCompare(a.version, undefined, { numeric: true })
      )

  const buildToolsOptions = versionsOf('build-tools', buildTools)
  const platformOptions = versionsOf('platforms', platforms)
  const pickOf = (options: CatalogItem[], selected: string): CatalogItem | undefined =>
    options.find((item) => item.version === selected) ?? options[0]

  const pickerRow = (
    label: string,
    options: CatalogItem[],
    selected: string,
    onSelect: (version: string) => void,
    hint: string
  ): JSX.Element => {
    const target = pickOf(options, selected)
    return (
      <PackageRow
        name={label}
        badge={options.length > 0 ? t('{count} 个可选', { count: options.length }) : t('暂无清单')}
        sub={hint}
        action={
          options.length > 0 ? (
            <div className="picker">
              <select value={target?.version ?? ''} onChange={(event) => onSelect(event.target.value)}>
                {options.map((item) => (
                  <option key={item.id} value={item.version}>
                    {item.version} · {formatBytes(item.sizeBytes)}
                  </option>
                ))}
              </select>
              <button className="btn small" onClick={() => target && downloadAndroid(target)}>
                <IconDownload /> {t('下载')}
              </button>
            </div>
          ) : undefined
        }
      />
    )
  }

  return (
    <>
      <div className="toolbar">
        <button className="btn" onClick={onRecheck} disabled={checking}>
          <IconRefresh /> {checking ? t('检查中…') : t('重新检查')}
        </button>
        <button className="btn ghost" onClick={onOpenGodotConfig}>
          <IconFolder /> {t('打开 Godot 配置目录')}
        </button>
        <div className="spacer" />
        <span className="badge">{checking ? t('正在扫描本机…') : t('数据来自本机实测')}</span>
        <button
          className="btn primary"
          disabled={(platform === 'ios' && (!isMac || !xcodeReady)) || fixing || nothingToDo}
          title={
            platform === 'ios'
              ? isMac
                ? t('Xcode 需从 App Store 手动安装')
                : t('iOS 组件只能在 macOS 上安装')
              : ''
          }
          onClick={() => void fixPlatform(platform, platform === 'ios' ? 'templates' : 'all')}
        >
          <IconDownload />{' '}
          {fixing
            ? t('准备清单…')
            : platform === 'ios' && !isMac
              ? t('不适用')
              : nothingToDo
                ? t('已就绪')
                : t('补齐当前缺失')}
        </button>
      </div>

      <div className="tabs">
        {platformsFor(isMac).map((item) => {
          const missing = platformMissing(item.id)
          const unsupported = item.id === 'ios' && !isMac
          const tone = unsupported ? 'warn' : missing.length === 0 ? 'ok' : 'warn'
          const text = unsupported
            ? t('不支持')
            : missing.length === 0
              ? t('就绪')
              : t('缺 {count}', { count: missing.length })
          return (
            <button
              key={item.id}
              className={`tab ${platform === item.id ? 'active' : ''}`}
              onClick={() => setPlatform(item.id)}
              title={t(item.note)}
            >
              {item.name}
              <span className={`badge ${tone}`}>{text}</span>
            </button>
          )
        })}
      </div>

      {/* 模板是全平台共用的一条依赖，只说一次 */}
      <div className="notice">
        <span>
          {t('全平台共用：导出模板')} <b>{env.exportTemplates.length}</b> {t('套')}
          {missingEngines.length > 0 ? (
            <>
              {' · '}
              {t('缺')} <b>{missingEngines.length}</b> {t('套')}（
              {missingEngines.map((engine) => `${engine.version} ${engine.flavor}`).join(t('、'))}）
            </>
          ) : (
            <> · {t('与已装引擎一一对应')}</>
          )}
        </span>
        <div className="spacer" />
        {missingEngines.length > 0 && (
          <button className="btn small" disabled={fixing} onClick={() => void fixPlatform(platform, 'templates')}>
            <IconDownload /> {t('下载缺失模板')}
          </button>
        )}
      </div>

      {platform === 'android' && (
        <Section
          title={t('Godot 编辑器设置')}
          count={
            minors.length > 0
              ? minors.map((minor) => `editor_settings-${minor}`).join(' · ')
              : t('没有引擎')
          }
        >
          {settingRows.length === 0 && (
            <PackageRow name={t('还没有引擎')} sub={t('先在「引擎」页装一个版本，才知道要查看 / 写入哪几份设置')} />
          )}
          {settingRows.map((row) => {
            const full = row.sdkOk && row.jdkOk
            return (
              <PackageRow
                key={row.minor}
                name={`editor_settings-${row.minor}`}
                badge={!row.file ? t('未生成') : full ? t('已配置') : t('待补全')}
                tone={full ? 'ok' : 'warn'}
                support={t('SDK {sdk} / JDK {jdk}', {
                  sdk: row.sdkOk ? t('可用') : t('不可用'),
                  jdk: row.jdkOk ? t('可用') : t('不可用')
                })}
                sub={`SDK ${pathState(row.file?.androidSdkPath, row.file?.androidSdkExists)} · JDK ${pathState(
                  row.file?.javaSdkPath,
                  row.file?.javaSdkExists
                )}`}
                action={
                  <button className="btn small" disabled={writing} onClick={() => void writeOne(row.minor)}>
                    {t('写入')}
                  </button>
                }
              />
            )
          })}
          {orphanSettings.map((file) => (
            <PackageRow
              key={`orphan-${file.version}`}
              name={`editor_settings-${file.version}`}
              badge={t('未装该引擎')}
              tone="warn"
              support={t('SDK {sdk} / JDK {jdk}', {
                sdk: file.androidSdkExists ? t('可用') : t('不可用'),
                jdk: file.javaSdkExists ? t('可用') : t('不可用')
              })}
              sub={t('本机没有 {version} 的引擎，这份设置现在不起作用；将来装回 {version} 就会读到它 · SDK {sdk}', {
                version: file.version,
                sdk: pathState(file.androidSdkPath, file.androidSdkExists)
              })}
            />
          ))}
          {settingRows.length > 0 && (
            <PackageRow
              name={t('写入全部引擎版本')}
              sub={t('把 {sdk} 与 {jdk} 写进上面这些文件；只改这两个键，其它设置原样保留', {
                sdk: env.androidSdk.path ?? t('（未找到 SDK）'),
                jdk: jdk17?.path ?? t('JDK 17（未找到）')
              })}
              action={
                <button className="btn primary small" disabled={writing} onClick={() => void applyToGodot()}>
                  {writing ? t('写入中…') : t('写入')}
                </button>
              }
            />
          )}
        </Section>
      )}

      {platform !== 'ios' && (
        <Section
          title=".NET SDK"
          count={env.dotnet.sdkCount > 0 ? t('{count} 个版本', { count: env.dotnet.sdkCount }) : t('未安装')}
        >
          {env.dotnet.versions.length > 0 ? (
            env.dotnet.versions.map((version) => (
              <PackageRow
                key={version}
                name={version}
                badge={t('已安装')}
                tone="ok"
                support={t('C# 引擎通用')}
                sub={t('{path} · mono 引擎的编译与打包；.NET SDK 需自行安装，Hub 不代装', {
                  path: env.dotnet.path ?? ''
                })}
              />
            ))
          ) : (
            <PackageRow
              name=".NET SDK"
              badge={t('未安装')}
              tone="warn"
              sub={t('C# 项目需要 .NET 8+ SDK，需自行安装（Hub 不代装）')}
            />
          )}
        </Section>
      )}

      {platform === 'android' && (
        <>
          <Section title="JDK" count={jdk17 ? t('{version} · 可用', { version: jdk17.version }) : t('缺 17')}>
            <PackageRow
              name={t('设置里为空时的回退')}
              badge={fallbackOf.text}
              tone={fallbackOf.tone}
              sub={fallbackOf.sub}
            />
            {jdkRows.map((row) => (
              <PackageRow
                key={`${row.from}-${row.version}`}
                name={row.version}
                badge={row.from}
                tone={row.from === t('Hub 组件库') ? 'accent' : 'ok'}
                support={row.version.startsWith('17') ? t('4.x 可用') : t('Godot 4 用不了')}
                sub={row.path}
              />
            ))}
            {!jdk17 && (
              <PackageRow
                name="JDK 17"
                badge={t('未安装')}
                tone="warn"
                support={t('4.x 必需')}
                sub={t('Android 导出必需（Temurin / OpenJDK 17），装到 Hub 组件库后可直接写入编辑器设置')}
                action={downloadButton(
                  () => void installOne((items) => items.find((item) => item.kind === 'jdk'), t('清单里没有 JDK，请稍后重试')),
                  t('下载 JDK')
                )}
              />
            )}
          </Section>

          <Section
            title="Android SDK"
            count={t('{from} · build-tools {build} / platforms {platforms}', {
              from: sdkFrom,
              build: buildTools.length,
              platforms: platforms.length
            })}
          >
            <PackageRow
              name={t('Godot 使用的根')}
              badge={sdkFrom}
              tone="accent"
              sub={t('{path} · 判定和写入都以这一个根为准（Godot 只支持一个 SDK 路径）', { path: sdkPath })}
            />
            <PackageRow
              name="cmdline-tools"
              badge={hasCmdline ? 'latest' : t('未安装')}
              tone={hasCmdline ? 'ok' : 'warn'}
              support="Godot 4.x"
              sub={`${joinPath(sdkPath, 'cmdline-tools', 'latest')} · ${t('sdkmanager 所在目录')}`}
              action={
                hasCmdline
                  ? undefined
                  : downloadButton(() =>
                      void installOne(
                        (items) => items.find((item) => item.id.startsWith('android:cmdline-tools')),
                        t('清单里没有 cmdline-tools，请检查网络或稍后重试')
                      )
                    )
              }
            />
            <PackageRow
              name="platform-tools"
              badge={hasPlatformTools ? t('已安装') : t('未安装')}
              tone={hasPlatformTools ? 'ok' : 'warn'}
              support="Godot 4.x"
              sub={`${joinPath(sdkPath, 'platform-tools')} · adb / fastboot`}
              action={
                hasPlatformTools
                  ? undefined
                  : downloadButton(() =>
                      void installOne(
                        (items) => items.find((item) => item.id.startsWith('android:platform-tools')),
                        t('清单里没有 platform-tools，请检查网络或稍后重试')
                      )
                    )
              }
            />

            {/* build-tools / platforms 一个版本一行，避免徽章被塞成一长串 */}
            {buildTools.map((version) => (
              <PackageRow
                key={`bt-${version}`}
                name={`build-tools ${version}`}
                badge={t('已安装')}
                tone="ok"
                support="apksigner / aapt2"
                sub={joinPath(sdkPath, 'build-tools', version)}
              />
            ))}
            {buildTools.length === 0 && (
              <PackageRow
                name="build-tools"
                badge={t('未安装')}
                tone="warn"
                support={t('必需')}
                sub={joinPath(sdkPath, 'build-tools')}
              />
            )}
            {pickerRow(
              t('build-tools · 添加版本'),
              buildToolsOptions,
              pickBuildTools,
              setPickBuildTools,
              t('下载会装进 Hub 组件库（{dir}{sep}android-sdk）；装完想让 Godot 用上，需要在下面把它设为使用的根', {
                dir: env.componentsDir,
                sep
              })
            )}

            {platforms.map((version) => (
              <PackageRow
                key={`pf-${version}`}
                name={`platforms ${version}`}
                badge={t('已安装')}
                tone="ok"
                support={t('目标 API')}
                sub={joinPath(sdkPath, 'platforms', version)}
              />
            ))}
            {platforms.length === 0 && (
              <PackageRow
                name="platforms"
                badge={t('未安装')}
                tone="warn"
                support={t('必需')}
                sub={joinPath(sdkPath, 'platforms')}
              />
            )}
            {pickerRow(
              t('platforms · 添加版本'),
              platformOptions,
              pickPlatform,
              setPickPlatform,
              t('装哪个 API 级别取决于项目 targetSdk，Godot 4 默认对着 android-34 附近的版本')
            )}

            {otherRoots.map((root) => (
              <PackageRow
                key={`root-${root.path}`}
                name={t('其它 SDK 根')}
                badge={t('Godot 不会用')}
                tone="warn"
                support={t('build-tools {build} / platforms {platforms}', {
                  build: root.buildTools.length,
                  platforms: root.platforms.length
                })}
                sub={`${root.path}${
                  root.path.toLowerCase().startsWith(env.componentsDir.toLowerCase()) ? ` · ${t('Hub 组件库')}` : ''
                }`}
                action={
                  <button className="btn small" disabled={writing} onClick={() => void switchSdkRoot(root.path)}>
                    {t('设为使用的根')}
                  </button>
                }
              />
            ))}
          </Section>

          <Section
            title="Gradle"
            count={
              hasGradle
                ? t('组件库 {count} 个', { count: env.managed.gradle.length })
                : env.gradle.cached.length > 0
                  ? t('wrapper 缓存 {count} 个', { count: env.gradle.cached.length })
                  : gradleSomewhere
                    ? t('系统已装')
                    : t('本机没有')
            }
          >
            {env.managed.gradle.map((version) => (
              <PackageRow
                key={`managed-${version}`}
                name={version}
                badge={t('Hub 组件库')}
                tone="accent"
                support="4.2+"
                sub={joinPath(env.componentsDir, 'gradle', version)}
              />
            ))}
            {env.gradle.cached.map((item) => (
              <PackageRow
                key={`cache-${item.version}`}
                name={`Gradle ${item.version}`}
                badge={t('wrapper 缓存')}
                tone="ok"
                support={t('项目 wrapper 用')}
                sub={t('{path} · android/build 的 gradlew 会自动用它，不用另装', { path: item.path })}
              />
            ))}
            {env.gradle.homeEnv && (
              <PackageRow name="GRADLE_HOME" badge={t('环境变量')} tone="ok" sub={env.gradle.homeEnv} />
            )}
            {env.gradle.onPath && (
              <PackageRow name={t('PATH 上的 gradle')} badge={t('已安装')} tone="ok" sub={env.gradle.onPath} />
            )}
            {!gradleSomewhere && (
              <PackageRow
                name="Gradle"
                badge={t('未安装（可选）')}
                support="4.2+"
                sub={t('本机既没有缓存的 wrapper 发行版，也没有 GRADLE_HOME / PATH 上的 gradle；首次跑 android/build 时会自动下载')}
                action={downloadButton(
                  () =>
                    void installOne(
                      (items) => items.find((item) => item.kind === 'gradle'),
                      t('清单里没有 Gradle，请稍后重试')
                    ),
                  t('下载 Gradle')
                )}
              />
            )}
          </Section>
        </>
      )}

      {platform === 'ios' && (
        <Section
          title={t('iOS 工具链（macOS 端）')}
          count={
            isMac
              ? xcodeReady
                ? t('Xcode 已就绪')
                : t('缺 Xcode')
              : t('Windows 上没有对应组件')
          }
        >
          <PackageRow
            name="Xcode"
            badge={isMac ? (xcodeReady ? t('已安装') : t('需要安装')) : t('需要 macOS')}
            tone={isMac && xcodeReady ? 'ok' : 'warn'}
            support="Godot 4.x"
            sub={
              isMac
                ? env.xcode?.path
                  ? t('{path} · iOS 出包由 Xcode 完成', { path: env.xcode.path })
                  : t('请从 App Store 安装 Xcode 并首次打开完成组件安装')
                : t('iOS 出包由 Xcode 完成，Windows 上装不了，也不需要 Android 的 JDK / SDK')
            }
          />
          <PackageRow
            name={t('iOS 导出模板')}
            badge={t('随模板包')}
            support={t('需与引擎版本一致')}
            sub={
              isMac
                ? t('装同版本引擎的导出模板即可，模板包里已包含 iOS 目标')
                : t('macOS 机器上装同版本引擎的导出模板即可，模板包里已包含 iOS 目标')
            }
          />
          <PackageRow
            name={t('签名证书 / 描述文件')}
            badge={t('Apple 开发者账号')}
            support={t('真机 / 上架')}
            sub={t('debug 包可用自动签名，release 需要 p12 + provisioning profile')}
          />
        </Section>
      )}

      <Section
        title={t('导出模板')}
        count={t('{total} 套 · {tail}', {
          total: env.exportTemplates.length,
          tail: missingEngines.length > 0 ? t('缺 {count} 套', { count: missingEngines.length }) : t('齐全')
        })}
      >
        {engines.length === 0 ? (
          <PackageRow
            name={t('本机还没有引擎')}
            sub={t('先在「引擎」页装一个版本，这里会按版本列出模板状态')}
          />
        ) : (
          engines.map((engine) => {
            const tpl = templateFor(engine)
            return (
              <PackageRow
                key={engine.id}
                name={`${engine.version} ${engine.flavor}`}
                badge={tpl ? t('模板已装') : t('缺模板')}
                tone={tpl ? 'ok' : 'warn'}
                support={engine.flavor === 'mono' ? t('.NET 模板') : t('标准模板')}
                sub={tpl ? tpl.path : t('缺这套模板，这个版本的引擎导不出任何平台')}
                action={
                  tpl
                    ? undefined
                    : downloadButton(
                        () =>
                          void installOne(
                            (items) =>
                              items.find(
                                (item) =>
                                  item.kind === 'templates' &&
                                  item.version === engine.version &&
                                  item.flavor === engine.flavor
                              ),
                            t('清单里没有 {version} {flavor} 的模板包', {
                              version: engine.version,
                              flavor: engine.flavor
                            })
                          ),
                        t('下载模板')
                      )
                }
              />
            )
          })
        )}
        {env.exportTemplates
          .filter((tpl) => !engines.some((engine) => templateFor(engine)?.path === tpl.path))
          .map((tpl) => (
            <PackageRow
              key={tpl.path}
              name={tpl.version}
              badge={t('本机无对应引擎')}
              tone="warn"
              sub={tpl.path}
            />
          ))}
      </Section>

      <Section title={t('运行环境')}>
        <PackageRow
          name="Git"
          badge={env.git.version ?? t('未安装')}
          tone={env.git.installed ? 'ok' : 'warn'}
          sub={t('用于项目行展示分支与改动状态')}
        />
        <PackageRow name={t('组件库')} badge={formatBytes(env.componentsBytes)} sub={env.componentsDir} />
        <PackageRow name={t('可用磁盘')} badge={formatBytes(env.disk.freeBytes)} sub={env.disk.path} />
        <PackageRow name={t('Godot 配置目录')} sub={env.godotConfigDir} />
      </Section>

      <p style={{ color: 'var(--muted-2)', fontSize: 11.5, lineHeight: 1.7, marginTop: 14 }}>
        {platform === 'ios'
          ? isMac
            ? t('iOS 出包依赖 Xcode：Xcode 需从 App Store 手动安装；导出模板与其它平台共用，缺哪套就在上面的提示条里补。')
            : t('iOS 相关组件只能装在 macOS 上，这一页在 Windows 只做说明；Android 的 JDK / SDK 与它无关。')
          : platform === 'android'
            ? t(
                '「补齐当前缺失」按依赖顺序（JDK → cmdline-tools → platform-tools → build-tools → platforms → 导出模板 → Gradle）一起入队，装进统一组件库并预写 license。「写入」才会真正改 Godot 的设置文件；Godot 只认一个 SDK 根，多个根并存时用「设为使用的根」切换。'
              )
            : t('当前平台没有专属组件，只依赖导出模板：一套模板对应一个引擎版本，缺哪套补哪套。')}
      </p>
    </>
  )
}
