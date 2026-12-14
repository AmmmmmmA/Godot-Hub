import { appDataDir } from '../paths'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_LOCALE } from '../../shared/i18n'
import type { Engine, Project, Settings } from '../../shared/types'

interface StoreData {
  schemaVersion: number
  engines: Engine[]
  projects: Project[]
  settings: Settings
}

const defaultSettings: Settings = {
  projectRoots: [],
  extraEngineRoots: [],
  scanDepth: 4,
  theme: 'dark',
  language: DEFAULT_LOCALE,
  confirmVersionMismatch: true,
  closeToTray: true,
  componentsRoot: ''
}

const emptyData = (): StoreData => ({
  schemaVersion: 1,
  engines: [],
  projects: [],
  settings: { ...defaultSettings }
})

export class Db {
  private file: string
  private data: StoreData = emptyData()
  private saveTimer: NodeJS.Timeout | null = null
  /** 配置文件里没写过 language：首次启动，界面语言交给系统语言决定 */
  firstRun = true

  constructor() {
    mkdirSync(appDataDir, { recursive: true })
    this.file = join(appDataDir, 'godothub.json')
    this.load()
  }

  private load(): void {
    try {
      if (!existsSync(this.file)) return
      const raw = JSON.parse(readFileSync(this.file, 'utf-8')) as Partial<StoreData>
      this.firstRun = raw.settings?.language === undefined
      this.data = {
        schemaVersion: 1,
        engines: Array.isArray(raw.engines) ? raw.engines : [],
        projects: Array.isArray(raw.projects) ? raw.projects : [],
        settings: { ...defaultSettings, ...(raw.settings ?? {}) }
      }
    } catch {
      this.data = emptyData()
    }
  }

  get engines(): Engine[] {
    return this.data.engines
  }

  get projects(): Project[] {
    return this.data.projects
  }

  get settings(): Settings {
    return this.data.settings
  }

  save(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => this.flush(), 120)
  }

  flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf-8')
    renameSync(tmp, this.file)
  }

  upsertEngine(engine: Engine): void {
    const idx = this.data.engines.findIndex((e) => e.id === engine.id)
    if (idx >= 0) this.data.engines[idx] = { ...this.data.engines[idx], ...engine }
    else this.data.engines.push(engine)
    if (engine.isDefault) {
      for (const e of this.data.engines) if (e.id !== engine.id) e.isDefault = false
    }
    this.save()
  }

  removeEngine(id: string): void {
    this.data.engines = this.data.engines.filter((e) => e.id !== id)
    this.save()
  }

  setDefaultEngine(id: string): void {
    for (const e of this.data.engines) e.isDefault = e.id === id
    this.save()
  }

  upsertProject(project: Project): void {
    const idx = this.data.projects.findIndex((p) => p.id === project.id)
    if (idx >= 0) this.data.projects[idx] = project
    else this.data.projects.push(project)
    this.save()
  }

  removeProject(id: string): void {
    this.data.projects = this.data.projects.filter((p) => p.id !== id)
    this.save()
  }

  updateSettings(patch: Partial<Settings>): Settings {
    this.data.settings = { ...this.data.settings, ...patch }
    this.save()
    return this.data.settings
  }
}
