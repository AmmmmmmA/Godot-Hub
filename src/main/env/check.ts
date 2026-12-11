import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { promises as fsp } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { EnvReport, ExportTemplate } from '../../shared/types'
import { componentsDir, exportTemplatesDir, godotConfigDir, localDataDir } from '../paths'
import { runCapture } from '../engines/probe'
import { listGodotSettings } from './godotSettings'

function readDir(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/** 在 PATH 里找一个可执行文件 */
function findOnPath(exe: string): string | undefined {
  for (const dir of (process.env.PATH ?? '').split(';')) {
    const clean = dir.trim().replace(/^"|"$/g, '')
    if (!clean) continue
    const full = join(clean, exe)
    try {
      if (existsSync(full)) return full
    } catch {
      // 无权限，跳过
    }
  }
  return undefined
}

/** 存在的磁盘根 */
function driveRoots(): string[] {
  const roots: string[] = []
  for (let code = 'C'.charCodeAt(0); code <= 'Z'.charCodeAt(0); code++) {
    const root = `${String.fromCharCode(code)}:\\`
    try {
      if (existsSync(root)) roots.push(root)
    } catch {
      // 光驱未就绪
    }
  }
  return roots
}

/** 目录像不像一个 Android SDK（只认有实际内容的，避免把同名空目录当成 SDK） */
function looksLikeAndroidSdk(dir: string): boolean {
  return (
    existsSync(join(dir, 'platform-tools', 'adb.exe')) ||
    existsSync(join(dir, 'platforms')) ||
    existsSync(join(dir, 'build-tools')) ||
    existsSync(join(dir, 'cmdline-tools'))
  )
}

/** 路径等价判断：Windows 下大小写、正反斜杠都不敏感，末尾斜杠也忽略 */
function sameDir(a: string, b: string): boolean {
  if (!a || !b) return false
  const norm = (value: string): string => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  return norm(a) === norm(b)
}

function uniquePaths(list: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of list) {
    if (!item) continue
    // 编辑器设置里存的是正斜杠（D:/Android SDK），盘根扫出来的是反斜杠，
    // 不归一再去重就会把同一个目录列成两个根
    let normalized = item
    try {
      normalized = resolve(item)
    } catch {
      /* 非法路径保留原样 */
    }
    const key = normalized.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(normalized)
  }
  return result
}

/** Android SDK 候选：配置过的路径 → 环境变量 → Hub 组件库 → 系统默认 → 各盘根下的常见命名 */
function androidSdkCandidates(configured: string[] = []): string[] {
  const list: string[] = [...configured]
  for (const key of ['ANDROID_HOME', 'ANDROID_SDK_ROOT']) {
    const value = process.env[key]
    if (value) list.push(value)
  }
  list.push(join(componentsDir, 'android-sdk'), join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk'))
  for (const root of driveRoots()) {
    for (const name of ['Android SDK', 'AndroidSDK', 'Android\\Sdk', 'Android', 'Sdk']) list.push(join(root, name))
  }
  return uniquePaths(list).filter((dir) => existsSync(dir) && looksLikeAndroidSdk(dir))
}

/** JDK 候选：配置过的路径 → JAVA_HOME → Hub 组件库 → PATH 上的 java → Program Files 里各发行版 */
function javaHomeCandidates(configured: string[] = []): string[] {
  const list: string[] = [...configured]
  if (process.env.JAVA_HOME) list.push(process.env.JAVA_HOME)
  for (const name of readDir(join(componentsDir, 'jdk'))) list.push(join(componentsDir, 'jdk', name))

  const vendors = ['Java', 'Eclipse Adoptium', 'Eclipse Foundation', 'Microsoft', 'Amazon Corretto', 'Zulu', 'JetBrains']
  for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
    if (!base) continue
    for (const vendor of vendors) {
      for (const name of readDir(join(base, vendor))) list.push(join(base, vendor, name))
    }
  }

  const javaExe = findOnPath('java.exe')
  if (javaExe) list.push(dirname(dirname(javaExe)))

  return uniquePaths(list).filter((dir) => existsSync(join(dir, 'bin', 'java.exe')))
}

function readJdkVersion(home: string): string | undefined {
  const release = join(home, 'release')
  if (!existsSync(release)) return undefined
  const match = /JAVA_VERSION="([^"]+)"/.exec(readFileSync(release, 'utf-8'))
  return match?.[1]
}

/**
 * 项目自带的 gradle wrapper 会把发行版下到 ~/.gradle/wrapper/dists/gradle-<ver>-bin/<hash>/gradle-<ver>。
 * Hub 组件库为空不代表本机没有 Gradle，这层缓存必须一起看，否则会误报「未安装」。
 */
function gradleCacheDistributions(): { version: string; path: string }[] {
  const base = join(process.env.USERPROFILE ?? '', '.gradle', 'wrapper', 'dists')
  const found: { version: string; path: string }[] = []

  for (const name of readDir(base)) {
    if (!/^gradle-.+-bin$/.test(name)) continue
    for (const hash of readDir(join(base, name))) {
      for (const dist of readDir(join(base, name, hash))) {
        if (!dist.startsWith('gradle-')) continue
        const dir = join(base, name, hash, dist)
        if (!existsSync(join(dir, 'bin', 'gradle.bat'))) continue
        found.push({ version: dist.replace(/^gradle-/, ''), path: dir })
      }
    }
  }

  return found.sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }))
}

export async function checkEnv(): Promise<EnvReport> {
  // 先把编辑器设置读出来：Godot 实际用哪个 SDK / JDK 就写在这儿，
  // 这些路径必须排在其它候选前面，否则会去猜 PATH 或组件库里的另一份
  const settingsFiles = listGodotSettings()
  const configuredJdk = settingsFiles.map((file) => file.javaSdkPath).filter((p): p is string => Boolean(p))
  const configuredSdk = settingsFiles.map((file) => file.androidSdkPath).filter((p): p is string => Boolean(p))

  // .NET SDK
  const dotnet = await runCapture('dotnet', ['--list-sdks'], 8000)
  const sdkLines = dotnet.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  const versions = sdkLines.map((l) => l.split(' ')[0]).filter((v) => /^\d+\.\d+\.\d+/.test(v))
  // `dotnet --list-sdks` 每行形如 `9.0.300 [C:\Program Files\dotnet\sdk]`，SDK 根目录从这里反推
  const sdkDirs = sdkLines
    .map((l) => /\[(.+?)\]/.exec(l)?.[1])
    .filter((p): p is string => Boolean(p))
  const dotnetPath = sdkDirs.length > 0 ? dirname(sdkDirs[0]) : undefined

  // 导出模板
  const exportTemplates: ExportTemplate[] = readDir(exportTemplatesDir)
    .map((name) => {
      const dir = join(exportTemplatesDir, name)
      const versionFile = join(dir, 'version.txt')
      if (!existsSync(versionFile)) return null
      return { version: readFileSync(versionFile, 'utf-8').trim(), path: dir }
    })
    .filter((x): x is ExportTemplate => x !== null)

  // JDK
  const jdkHome = javaHomeCandidates(configuredJdk)[0]
  let jdkVersion = jdkHome ? readJdkVersion(jdkHome) : undefined
  if (!jdkVersion && jdkHome) {
    const probe = await runCapture(join(jdkHome, 'bin', 'java'), ['-version'], 6000)
    jdkVersion = /"(.*?)"/.exec(probe.stderr)?.[1]
  }

  // PATH 上那个 java：Godot 在编辑器设置和 JAVA_HOME 都空的时候会回退到它，
  // 所以哪怕只是展示也必须和 JAVA_HOME 区分开（两者版本经常不是一个）
  const pathJavaExe = findOnPath('java.exe')
  let pathJavaHome = pathJavaExe ? dirname(dirname(pathJavaExe)) : undefined
  let pathJavaVersion: string | undefined
  if (pathJavaExe) {
    // 直接问它会报什么版本：PATH 上常见的是 JavaSoft 的 javapath 转发目录，
    // 那里没有 release 文件，反推不出 JDK 根，只能靠 -version
    const probe = await runCapture('java', ['-version'], 8000)
    pathJavaVersion = /version "([^"]+)"/.exec(probe.stderr)?.[1]
    // 能顺着符号链接找到真正的 JDK 根就换成它，方便定位
    try {
      const realHome = dirname(dirname(realpathSync(pathJavaExe)))
      if (existsSync(join(realHome, 'release'))) pathJavaHome = realHome
    } catch {
      /* 转发目录解不开就按原样显示 */
    }
  }

  // Android SDK：本机可能同时有 Hub 组件库和系统 SDK，逐个扫出来，
  // 但 Godot 只认一个根（编辑器设置里那个），所以展示和判定都必须以单个根为准，
  // 合并成并集会出现「页面说已装、Godot 说没有」
  const androidReduce = (dir: string): {
    dir: string
    platformTools: boolean
    cmdlineTools: boolean
    buildTools: string[]
    platforms: string[]
  } => ({
    dir,
    platformTools: existsSync(join(dir, 'platform-tools', 'adb.exe')),
    cmdlineTools: existsSync(join(dir, 'cmdline-tools', 'latest', 'bin', 'sdkmanager.bat')),
    buildTools: readDir(join(dir, 'build-tools')),
    platforms: readDir(join(dir, 'platforms'))
  })
  const androidInfos = androidSdkCandidates(configuredSdk).map(androidReduce)
  const androidScore = (info: { platformTools: boolean; cmdlineTools: boolean; buildTools: string[]; platforms: string[] }): number =>
    (info.platformTools ? 2 : 0) + (info.cmdlineTools ? 2 : 0) + info.buildTools.length + info.platforms.length
  const androidBest = [...androidInfos].sort((a, b) => androidScore(b) - androidScore(a))[0]
  // 设置里写的那个根就是 Godot 实际用的；没写过才退回内容最全的那个
  const configuredRoot = configuredSdk.find((path) => androidInfos.some((info) => sameDir(info.dir, path)))
  const activeAndroid = androidInfos.find((info) => sameDir(info.dir, configuredRoot ?? '')) ?? androidBest
  const androidSdk = {
    installed: androidInfos.length > 0,
    path: activeAndroid?.dir,
    platformTools: Boolean(activeAndroid?.platformTools),
    cmdlineTools: Boolean(activeAndroid?.cmdlineTools),
    buildTools: activeAndroid?.buildTools ?? [],
    platforms: activeAndroid?.platforms ?? [],
    roots: androidInfos.map((info) => ({
      path: info.dir,
      platformTools: info.platformTools,
      cmdlineTools: info.cmdlineTools,
      buildTools: info.buildTools,
      platforms: info.platforms,
      active: info === activeAndroid
    }))
  }

  // Git
  const gitProbe = await runCapture('git', ['--version'], 6000)
  const gitVersion = /git version (\S+)/.exec(gitProbe.stdout)?.[1]

  // 磁盘
  let freeBytes = 0
  try {
    const stat = await statfs(localDataDir)
    freeBytes = stat.bavail * stat.bsize
  } catch {
    freeBytes = 0
  }

  // GodotHub 自己管理的组件库
  const managedJdk = readDir(join(componentsDir, 'jdk')).filter((name) => !name.startsWith('.'))
  const managedGradle = readDir(join(componentsDir, 'gradle')).filter((name) => !name.startsWith('.'))
  const managedAndroidDir = join(componentsDir, 'android-sdk')
  const managedAndroid = {
    present: existsSync(managedAndroidDir),
    platformTools: existsSync(join(managedAndroidDir, 'platform-tools', 'adb.exe')),
    cmdlineTools: existsSync(join(managedAndroidDir, 'cmdline-tools', 'latest', 'bin', 'sdkmanager.bat')),
    buildTools: readDir(join(managedAndroidDir, 'build-tools')),
    platforms: readDir(join(managedAndroidDir, 'platforms'))
  }

  return {
    dotnet: { sdkCount: versions.length, versions, path: dotnetPath },
    exportTemplates,
    jdk: {
      installed: Boolean(jdkHome),
      version: jdkVersion,
      home: jdkHome,
      javaHomeEnv: process.env.JAVA_HOME,
      pathJava: pathJavaHome ? { home: pathJavaHome, version: pathJavaVersion } : undefined
    },
    androidSdk,
    gradle: {
      cached: gradleCacheDistributions(),
      homeEnv: process.env.GRADLE_HOME,
      onPath: findOnPath('gradle.bat') ?? findOnPath('gradle.exe') ?? findOnPath('gradle')
    },
    git: { installed: Boolean(gitVersion), version: gitVersion },
    disk: { path: localDataDir, freeBytes },
    godotConfigDir,
    editorSettings: settingsFiles,
    componentsDir,
    componentsBytes: await dirSize(componentsDir),
    managed: { jdk: managedJdk, gradle: managedGradle, android: managedAndroid }
  }
}

/** 组件库体积：改成异步遍历，避免每次体检都在主线程同步走一遍几 GB 的目录 */
async function dirSize(target: string): Promise<number> {
  try {
    const entries = await fsp.readdir(target, { withFileTypes: true })
    const sizes = await Promise.all(
      entries.map(async (entry) => {
        const full = join(target, entry.name)
        if (entry.isDirectory()) return dirSize(full)
        try {
          return (await fsp.stat(full)).size
        } catch {
          return 0
        }
      })
    )
    return sizes.reduce((sum, size) => sum + size, 0)
  } catch {
    return 0
  }
}
