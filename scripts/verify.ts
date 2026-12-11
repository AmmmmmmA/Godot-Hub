/**
 * 解析器自检脚本（纯本地、不联网）。
 *
 * 用法：
 *   npx tsx scripts/verify.ts [引擎exe ...] --project <project.godot 所在目录> [--scan <项目根目录>]
 *
 * 不给参数时只跑纯字符串用例（资产名解析），不碰本机文件。
 */
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { buildEngine } from '../src/main/engines/probe'
import { readProjectAt, scanRoots } from '../src/main/projects/scanner'
import { parseGodotAssetName, parseProjectGodot, pickEngineForProject } from '../src/shared/parsers'

const argv = process.argv.slice(2)
const engines: string[] = []
let projectDir = ''
let scanRoot = ''

for (let i = 0; i < argv.length; i++) {
  const arg = argv[i]
  if (arg === '--project') {
    projectDir = argv[++i] ?? ''
  } else if (arg === '--scan') {
    scanRoot = argv[++i] ?? ''
  } else {
    engines.push(arg)
  }
}

const usableEngines = engines.filter((exe) => existsSync(exe))
const probed = []
for (const exe of usableEngines) {
  try {
    probed.push(await buildEngine(exe))
  } catch (error) {
    probed.push({ error: String(error), exe })
  }
}

const engineList = probed.filter((e) => 'id' in e) as never
const projectFile = projectDir ? join(projectDir, 'project.godot') : ''

const parsed = projectFile && existsSync(projectFile) ? parseProjectGodot(readFileSync(projectFile, 'utf-8')) : null
const project = projectFile && parsed ? readProjectAt(projectDir, engineList) : null
const scanned = scanRoot && existsSync(scanRoot) ? scanRoots([scanRoot], 4, engineList) : []
const pick = parsed ? pickEngineForProject(engineList, parsed) : null

const assets = [
  'Godot_v4.7.2-stable_mono_win64.zip',
  'Godot_v4.7.2-stable_win64.exe.zip',
  'Godot_v4.7.2-stable_export_templates.tpz',
  'Godot_v4.7.2-stable_mono_export_templates.tpz',
  'Godot_v4.7.2-stable_linux.x86_64.zip',
  'Godot_v4.7.2-stable_mono_osx.universal.zip',
  'Godot_v4.7.1-stable_windows_arm64.exe.zip',
  'Godot_v4.7.2-stable_web_editor.zip',
  'Godot_v4.7.2-stable_mono_win64.zip.sha256'
]

console.log(
  JSON.stringify(
    {
      inputs: { engines, projectDir: projectDir || null, scanRoot: scanRoot || null },
      probed,
      parsed,
      project,
      scanned: scanned.map((p) => ({ name: p.name, path: p.path, detected: p.detected })),
      pick: pick && 'version' in pick ? { version: pick.version, flavor: pick.flavor } : null,
      assets: assets.map((name) => ({ name, parsed: parseGodotAssetName(name) }))
    },
    null,
    2
  )
)
