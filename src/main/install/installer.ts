import { t } from '../i18n'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { promises as fsp } from 'node:fs'
import { basename, join } from 'node:path'
import { engineSlug, parseEngineFileName } from '../../shared/parsers'
import type { Arch, CatalogItem, Job } from '../../shared/types'
import { downloadToFile, sha256OfFile } from '../download/download'
import type { JobCenter } from '../download/jobs'
import { buildEngine } from '../engines/probe'
import { exportTemplatesDir, enginesDir, downloadsDir } from '../paths'
import type { Db } from '../store/db'
import { extractZip } from './unzip'
import { installAndroidPackage, installGradle, installJdk } from './components'

export class Installer {
  constructor(
    private db: Db,
    private jobs: JobCenter,
    private notifyChange: () => void
  ) {}

  start(item: CatalogItem): Job {
    const job = this.jobs.create(item.id, item.label)
    const component = ['jdk', 'android-sdk', 'android-pkg', 'gradle'].includes(item.kind)

    const task = async (): Promise<void> => {
      if (item.kind === 'engine') await this.runEngine(item, job)
      else if (item.kind === 'templates') await this.runTemplates(item, job)
      else if (component) await this.runComponent(item, job)
      else this.jobs.patch(job.id, { state: 'failed', error: t('暂不支持的组件类型：{kind}', { kind: item.kind }) })
    }

    this.jobs.enqueue(job.id, task)
    return job
  }

  private async runComponent(item: CatalogItem, job: Job): Promise<void> {
    try {
      const zip = await this.download(item, job)
      this.jobs.patch(job.id, { state: 'installing', message: t('解压并落盘') })

      if (item.kind === 'jdk') await installJdk(zip, item.version, job.id)
      else if (item.kind === 'gradle') await installGradle(zip, item.version, job.id)
      else await installAndroidPackage(zip, item, job.id)

      rmSync(zip, { force: true })
      this.jobs.patch(job.id, {
        state: 'done',
        message: t('{label} 已安装', { label: item.label }),
        receivedBytes: job.totalBytes,
        totalBytes: job.totalBytes
      })
      this.notifyChange()
    } catch (error) {
      if (this.jobs.isPaused(job.id)) return
      this.jobs.patch(job.id, {
        state: 'failed',
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  private async download(item: CatalogItem, job: Job): Promise<string> {
    const controller = this.jobs.controller(job.id)
    if (!controller) throw new Error(t('任务已失效'))
    const dest = join(downloadsDir, `${job.id}-${basename(new URL(item.url).pathname)}`)

    let lastAt = Date.now()
    let lastBytes = 0

    this.jobs.patch(job.id, { state: 'downloading', totalBytes: item.sizeBytes, message: t('下载中') })
    await downloadToFile({
      url: item.url,
      dest,
      expectedTotal: item.sizeBytes,
      signal: controller.signal,
      onProgress: (received, total) => {
        const now = Date.now()
        const speed = now - lastAt > 400 ? ((received - lastBytes) * 1000) / (now - lastAt) : undefined
        if (now - lastAt > 400) {
          lastAt = now
          lastBytes = received
        }
        this.jobs.patch(job.id, {
          receivedBytes: received,
          totalBytes: total || item.sizeBytes,
          ...(speed ? { speedBps: speed } : {})
        })
      }
    })

    this.jobs.patch(job.id, { state: 'verifying', message: t('校验 SHA-256') })
    // 只信清单里带的校验值：归档兜底的下载地址是官方跳转服务，
    // 追加 “.sha256” 会被忽略并返回整包，不能用来取校验文件。
    const expected = item.checksum?.algo === 'sha256' ? item.checksum.value.trim().toLowerCase() : undefined
    if (expected) {
      const actual = await sha256OfFile(dest)
      if (actual !== expected) {
        // 残包必须删掉：否则「重试」时 downloadToFile 见本地字节数已够会直接复用坏包，永远校验失败
        rmSync(dest, { force: true })
        throw new Error(t('SHA-256 校验失败，损坏的残包已删除，请重试'))
      }
      this.jobs.patch(job.id, { message: t('SHA-256 校验通过') })
    } else {
      this.jobs.patch(job.id, { message: t('清单无校验值，跳过校验') })
    }

    return dest
  }

  private async runEngine(item: CatalogItem, job: Job): Promise<void> {
    try {
      const zip = await this.download(item, job)
      this.jobs.patch(job.id, { state: 'installing', message: t('解压中') })

      mkdirSync(enginesDir, { recursive: true })
      const tmp = join(enginesDir, `.tmp-${job.id.slice(0, 8)}`)
      rmSync(tmp, { recursive: true, force: true })
      let entries = 0
      await extractZip(zip, tmp, () => {
        entries++
        if (entries % 200 === 0) this.jobs.patch(job.id, { message: t('解压中 {count} 个文件', { count: entries }) })
      })

      const exe = findGodotExe(tmp)
      if (!exe) throw new Error(t('压缩包里没有找到 Godot 可执行文件'))

      const parsed = parseEngineFileName(basename(exe))
      const slug = parsed
        ? engineSlug({
            version: parsed.version,
            channel: parsed.channel,
            flavor: parsed.flavor,
            platform: item.platform ?? 'windows',
            arch: (item.arch ?? 'x64') as Arch
          })
        : basename(tmp)

      const finalDir = join(enginesDir, slug)
      rmSync(finalDir, { recursive: true, force: true })
      renameSync(tmp, finalDir)

      const finalExe = findGodotExe(finalDir)
      if (!finalExe) throw new Error(t('安装后未找到可执行文件'))

      const engine = await buildEngine(finalExe, 'downloaded')
      engine.isDefault = this.db.engines.length === 0
      this.db.upsertEngine(engine)
      rmSync(zip, { force: true })
      this.notifyChange()

      this.jobs.patch(job.id, {
        state: 'done',
        message: t('已安装 {version} {flavor}', { version: engine.version, flavor: engine.flavor }),
        receivedBytes: job.totalBytes,
        totalBytes: job.totalBytes
      })
    } catch (error) {
      rmSync(join(enginesDir, `.tmp-${job.id.slice(0, 8)}`), { recursive: true, force: true })
      if (this.jobs.isPaused(job.id)) return
      this.jobs.patch(job.id, {
        state: 'failed',
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  private async runTemplates(item: CatalogItem, job: Job): Promise<void> {
    try {
      const zip = await this.download(item, job)
      this.jobs.patch(job.id, { state: 'installing', message: t('解压导出模板') })

      const tmp = join(downloadsDir, `tpz-${job.id.slice(0, 8)}`)
      rmSync(tmp, { recursive: true, force: true })
      await extractZip(zip, tmp)

      const templatesRoot = join(tmp, 'templates')
      const versionFile = join(templatesRoot, 'version.txt')
      if (!existsSync(versionFile)) throw new Error(t('模板包结构异常：缺少 templates/version.txt'))
      const version = readFileSync(versionFile, 'utf-8').trim()

      const finalDir = join(exportTemplatesDir, version)
      mkdirSync(finalDir, { recursive: true })
      await fsp.cp(templatesRoot, finalDir, { recursive: true })

      rmSync(tmp, { recursive: true, force: true })
      rmSync(zip, { force: true })

      this.jobs.patch(job.id, { state: 'done', message: t('导出模板已安装：{version}', { version }) })
      this.notifyChange()
    } catch (error) {
      if (this.jobs.isPaused(job.id)) return
      this.jobs.patch(job.id, {
        state: 'failed',
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }
}

function findGodotExe(dir: string, depth = 3): string | undefined {
  const candidates: string[] = []
  const walk = (current: string, level: number): void => {
    if (level > depth) return
    let entries: string[]
    try {
      entries = readdirSync(current)
    } catch {
      return
    }
    for (const name of entries) {
      const full = join(current, name)
      try {
        if (statSync(full).isDirectory()) {
          if (name !== 'GodotSharp') walk(full, level + 1)
        } else if (/^Godot.*\.exe$/i.test(name) && !/_console\.exe$/i.test(name)) {
          candidates.push(full)
        }
      } catch {
        /* 忽略 */
      }
    }
  }
  walk(dir, 0)
  if (candidates.length === 0) return undefined
  return candidates.find((p) => !/headless|server/i.test(p)) ?? candidates[0]
}
