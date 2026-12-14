import { app, BrowserWindow, Menu, Tray, nativeImage, nativeTheme, shell } from 'electron'
import { join } from 'node:path'
import { EVT } from '../shared/ipc'
import { normalizeLocale } from '../shared/i18n'
import { fetchGodotCatalog } from './catalog/godot'
import { JobCenter } from './download/jobs'
import { setMainLocale, t } from './i18n'
import { Installer } from './install/installer'
import { focusWindow, registerIpc } from './ipc'
import { Launcher } from './launch/launcher'
import { setComponentsRoot } from './paths'
import { Db } from './store/db'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false

const db = new Db()
// 组件库位置优先于默认路径生效，必须在任何 env/install 逻辑之前设置
setComponentsRoot(db.settings.componentsRoot)

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload)
  }
}

/** 托盘「最近项目」：按最后打开时间取前 5 个 */
function recentProjects(limit = 5): { id: string; name: string }[] {
  return [...db.projects]
    .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))
    .slice(0, limit)
    .map((project) => ({ id: project.id, name: project.name }))
}

function buildTrayMenu(): Menu {
  const recent = recentProjects()
  return Menu.buildFromTemplate([
    { label: t('显示主窗口'), click: () => focusWindow() },
    {
      label: t('最近项目'),
      enabled: recent.length > 0,
      submenu: recent.map((project) => ({
        label: project.name,
        click: () => {
          focusWindow()
          mainWindow?.webContents.send(EVT.openProject, project.id)
        }
      }))
    },
    { type: 'separator' },
    {
      label: t('退出'),
      click: () => {
        quitting = true
        app.quit()
      }
    }
  ])
}

function refreshTrayMenu(): void {
  if (tray && !tray.isDestroyed()) tray.setContextMenu(buildTrayMenu())
}

const jobs = new JobCenter((job) => broadcast(EVT.job, job))

const launcher = new Launcher({
  onLog: (line) => broadcast(EVT.log, line),
  onExit: (session) => broadcast(EVT.sessionExit, session)
})

const installer = new Installer(db, jobs, () => {
  broadcast(EVT.changed, { engines: db.engines, projects: db.projects })
})

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1080,
    minHeight: 700,
    show: false,
    backgroundColor: '#0c0e12',
    autoHideMenuBar: true,
    title: 'Godot Hub',
    icon: iconPath(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  mainWindow.once('ready-to-show', () => mainWindow?.show())

  // 关窗 = 收回托盘，进程、下载队列和托盘都继续活着；只有「退出」或关闭该设置才真正结束
  mainWindow.on('close', (event) => {
    if (quitting || !db.settings.closeToTray) return
    event.preventDefault()
    mainWindow?.hide()
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void mainWindow.loadURL(devUrl)
  else void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function iconPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'resources', 'icon.png')
    : join(app.getAppPath(), 'resources', 'icon.png')
}

function createTray(): void {
  const image = nativeImage.createFromPath(iconPath()).resize({ width: 16, height: 16 })
  tray = new Tray(image)
  tray.setToolTip('Godot Hub')
  refreshTrayMenu()
  tray.on('double-click', () => focusWindow())
  tray.on('click', () => focusWindow())
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => focusWindow())

  app.whenReady().then(() => {
    nativeTheme.themeSource = 'dark'
    app.setAppUserModelId('dev.godothub.app')
    // 首次启动按系统语言定界面语言；之后以用户在设置里的选择为准
    if (db.firstRun) db.updateSettings({ language: normalizeLocale(app.getLocale()) })
    setMainLocale(db.settings.language)
    registerIpc({ db, launcher, jobs, installer, broadcast, refreshTray: refreshTrayMenu })
    createWindow()
    createTray()

    // 后台预热一次 release 清单，失败不打扰用户
    void fetchGodotCatalog().catch(() => undefined)
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  app.on('before-quit', () => {
    quitting = true
    db.flush()
    launcher.stopAll()
  })
}
