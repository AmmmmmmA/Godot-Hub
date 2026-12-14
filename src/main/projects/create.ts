import { t } from '../i18n'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import type { CreateProjectInput, Engine, Project, ProjectTemplate } from '../../shared/types'
import { readProjectAt } from './scanner'

const NAME_ILLEGAL = /[<>:"/\\|?*\u0000-\u001f]/

/** 版本 → 可选渲染后端（4.x 用 Forward+/Mobile/Compatibility，3.x 用 GLES3/GLES2） */
export function renderersFor(version: string | undefined): { label: string; method?: string }[] {
  if (version?.startsWith('3.')) {
    return [{ label: 'GLES3', method: 'gl_compatibility' }, { label: 'GLES2' }]
  }
  return [
    { label: 'Forward Plus', method: 'forward_plus' },
    { label: 'Mobile', method: 'mobile' },
    { label: 'Compatibility', method: 'gl_compatibility' }
  ]
}

function minorOf(version: string | undefined): string {
  if (!version) return '4.0'
  const parts = version.split('.')
  return parts.length >= 2 ? `${parts[0]}.${parts[1]}` : version
}

function projectFile(input: {
  name: string
  engineVersion?: string
  renderer: string
  template: ProjectTemplate
  dotnet: boolean
}): string {
  const major3 = input.engineVersion?.startsWith('3.')
  const features = [minorOf(input.engineVersion), input.renderer]
  const lines = [
    '; Engine configuration file.',
    t('; 由 Godot Hub 创建，之后请用编辑器修改。'),
    '',
    `config_version=${major3 ? 4 : 5}`,
    '',
    '[application]',
    '',
    `config/name="${input.name}"`,
    ...(input.template === 'empty' ? [] : ['run/main_scene="res://scenes/main.tscn"']),
    `config/features=PackedStringArray(${features.map((f) => `"${f}"`).join(', ')})`,
    ''
  ]

  if (input.dotnet) {
    lines.push('[dotnet]', '', `project/assembly_name="${input.name}"`, '')
  }

  const method =
    input.renderer === 'Forward Plus'
      ? 'forward_plus'
      : input.renderer === 'Mobile'
        ? 'mobile'
        : input.renderer === 'Compatibility'
          ? 'gl_compatibility'
          : undefined
  if (method) {
    lines.push('[rendering]', '', `renderer/rendering_method="${method}"`, '')
  }

  return `${lines.join('\n')}\n`
}

function sceneFile(template: ProjectTemplate, engineVersion?: string): string {
  const format = engineVersion?.startsWith('3.') ? '2' : '3'
  if (template === '3d') {
    return [
      `[gd_scene format=${format}]`,
      '',
      '[node name="Main" type="Node3D"]',
      '',
      '[node name="Camera3D" type="Camera3D" parent="."]',
      'transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 4)',
      ''
    ].join('\n')
  }
  return [
    `[gd_scene format=${format}]`,
    '',
    '[node name="Main" type="Node2D"]',
    '',
    '[node name="Camera2D" type="Camera2D" parent="."]',
    ''
  ].join('\n')
}

/** 在 parentDir/name 下生成一个最小可打开的 Godot 项目，并返回扫描结果 */
export function createProject(input: CreateProjectInput, engines: Engine[]): Project {
  const name = input.name.trim()
  if (!name) throw new Error(t('请填写项目名称'))
  if (NAME_ILLEGAL.test(name)) throw new Error(t('项目名称不能包含 < > : " / \\ | ? * 等字符'))
  if (!isAbsolute(input.parentDir)) throw new Error(t('项目位置必须是绝对路径'))

  const engine = engines.find((item) => item.id === input.engineId)
  if (!engine) throw new Error(t('请选择用来创建的引擎版本'))
  if (input.dotnet && engine.flavor !== 'mono') throw new Error(t('该引擎不是 .NET 版，无法创建 C# 项目'))

  const parent = resolve(input.parentDir)
  const target = join(parent, name)
  if (existsSync(target)) {
    if (readdirSync(target).length > 0) throw new Error(t('目录已存在且不为空：{path}', { path: target }))
  } else {
    mkdirSync(target, { recursive: true })
  }

  writeFileSync(
    join(target, 'project.godot'),
    projectFile({
      name,
      engineVersion: engine.version,
      renderer: input.renderer,
      template: input.template,
      dotnet: input.dotnet
    }),
    'utf-8'
  )
  writeFileSync(join(target, '.gitignore'), '.godot/\n', 'utf-8')

  if (input.template !== 'empty') {
    mkdirSync(join(target, 'scenes'), { recursive: true })
    writeFileSync(join(target, 'scenes', 'main.tscn'), sceneFile(input.template, engine.version), 'utf-8')
  }

  const project = readProjectAt(target, engines)
  if (!project) throw new Error(t('项目创建后无法读取 project.godot'))
  return { ...project, engineId: engine.id }
}
