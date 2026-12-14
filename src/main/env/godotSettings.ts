import { t } from '../i18n'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { GodotSettingFile } from '../../shared/types'
import { godotConfigDir } from '../paths'

/** Godot 4 把 Android 工具链路径存在编辑器设置里，键名固定为这两个 */
const KEY_SDK = 'export/android/android_sdk_path'
const KEY_JDK = 'export/android/java_sdk_path'

/** .tres 里的字符串是带引号、反斜杠转义的 Variant 字面量 */
function unquote(raw: string): string {
  const value = raw.trim()
  if (!value.startsWith('"')) return value
  return value
    .replace(/^"/, '')
    .replace(/"$/, '')
    .replace(/\\\\/g, '\\')
    .replace(/\\"/g, '"')
}

function readKey(text: string, key: string): string | undefined {
  // 只认行首的键，避免命中注释或其它设置里的同名片段
  const match = new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*([^\\r\\n]*)$`, 'm').exec(text)
  if (!match) return undefined
  const value = unquote(match[1])
  return value.length > 0 ? value : undefined
}

/** 写进去用正斜杠：Godot 内部本来就按 / 处理路径，省掉反斜杠转义的坑 */
const toTres = (path: string): string => path.replace(/\\/g, '/')

function setKey(text: string, key: string, value: string): string {
  const line = `${key} = "${toTres(value)}"`
  const re = new RegExp(`^[ \\t]*${key}[ \\t]*=[^\\r\\n]*$`, 'm')
  if (re.test(text)) return text.replace(re, () => line)
  if (/^\[resource\][ \t]*$/m.test(text)) {
    return text.replace(/^\[resource\][ \t]*$/m, (hit) => `${hit}\n${line}`)
  }
  return `${text.replace(/\s*$/, '')}\n\n[resource]\n${line}\n`
}

export function listGodotSettings(): GodotSettingFile[] {
  let names: string[] = []
  try {
    names = readdirSync(godotConfigDir)
  } catch {
    return []
  }

  return names
    .filter((name) => /^editor_settings-\d+\.\d+\.tres$/.test(name))
    .map((name) => {
      const file = join(godotConfigDir, name)
      let text = ''
      try {
        text = readFileSync(file, 'utf-8')
      } catch {
        text = ''
      }
      const androidSdkPath = readKey(text, KEY_SDK)
      const javaSdkPath = readKey(text, KEY_JDK)
      return {
        version: name.replace('editor_settings-', '').replace('.tres', ''),
        file,
        androidSdkPath,
        javaSdkPath,
        // 写了个不存在的目录在 Godot 里等于没配，页面上要能看出来
        androidSdkExists: Boolean(androidSdkPath) && existsSync(androidSdkPath!),
        javaSdkExists: Boolean(javaSdkPath) && existsSync(javaSdkPath!)
      }
    })
    .sort((a, b) => a.version.localeCompare(b.version, undefined, { numeric: true }))
}

export interface WriteResult {
  version: string
  file: string
  created: boolean
  written: string[]
}

/**
 * 把 Android SDK / JDK 路径写进每个引擎次版本对应的 editor_settings-<major.minor>.tres。
 * 只增改这两个键，文件里其它内容原样保留。
 */
export function writeAndroidPaths(payload: {
  versions: string[]
  androidSdkPath?: string
  javaSdkPath?: string
}): WriteResult[] {
  if (!payload.androidSdkPath && !payload.javaSdkPath) throw new Error(t('没有可写入的路径'))
  if (payload.versions.length === 0) throw new Error(t('还没有登记任何引擎版本，无法确定要写哪份设置'))

  mkdirSync(godotConfigDir, { recursive: true })
  const results: WriteResult[] = []

  for (const version of payload.versions) {
    if (!/^\d+\.\d+$/.test(version)) continue
    const file = join(godotConfigDir, `editor_settings-${version}.tres`)
    const created = !existsSync(file)
    let text = created ? '[gd_resource type="EditorSettings" format=3]\n' : readFileSync(file, 'utf-8')
    const written: string[] = []

    if (payload.androidSdkPath) {
      text = setKey(text, KEY_SDK, payload.androidSdkPath)
      written.push(KEY_SDK)
    }
    if (payload.javaSdkPath) {
      text = setKey(text, KEY_JDK, payload.javaSdkPath)
      written.push(KEY_JDK)
    }

    writeFileSync(file, text, 'utf-8')
    results.push({ version, file, created, written })
  }

  return results
}
