import { readFileSync, writeFileSync } from 'node:fs'

const raw = readFileSync('build/godot-icon.svg', 'utf8')
const start = raw.indexOf('>') + 1
const inner = raw.slice(start, raw.lastIndexOf('</svg>')).trim()

// 构图、画布、留白全部沿用官方 SVG（1:1 放进 1024 画布），保证与 Godot 官方图标同尺寸、同边界。
// 只换配色：官方蓝 → 青绿，白色细节保持白，瞳孔压深（对应 Unity → Unity Hub 的换色差异）。
const recolored = inner
  .replaceAll('fill="#478cbf"', 'fill="#2AA79C"')
  .replaceAll('fill="#fff"', 'fill="#FFFFFF"')
  .replaceAll('fill="#414042"', 'fill="#17302E"')

const svg = `<svg width="1024" height="1024" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
${recolored}
</svg>
`
writeFileSync('build/icon-flat.svg', svg, 'utf8')
console.log('written', svg.length)
