import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

/** 不用 electron 的 app.getPath，避免模块加载早于 app ready */
const roaming =
  process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming')
const local =
  process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local')

export const appDataDir = join(roaming, 'GodotHub')
export const localDataDir = join(local, 'GodotHub')
export const enginesDir = join(localDataDir, 'engines')
const defaultComponentsDir = join(localDataDir, 'components')
/** 组件库位置，可通过设置页改盘；用 live binding 让引用方读到最新值 */
export let componentsDir = defaultComponentsDir

export function setComponentsRoot(root?: string): void {
  const trimmed = (root ?? '').trim()
  componentsDir = trimmed ? resolve(trimmed) : defaultComponentsDir
}
// 注意：不要叫 cache —— Electron/Chromium 会占用 userData 下的 Cache 目录并定期清理，
// 之前清单缓存就因为这个被清空过。这里用 store。
export const cacheDir = join(appDataDir, 'store')
export const downloadsDir = join(cacheDir, 'downloads')
export const coversDir = join(cacheDir, 'covers')

/** Godot 编辑器自身数据目录（Windows 为 %APPDATA%\Godot） */
export const godotConfigDir = join(roaming, 'Godot')
export const exportTemplatesDir = join(godotConfigDir, 'export_templates')
