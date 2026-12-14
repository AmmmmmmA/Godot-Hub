// 从 TS 词典里抽出主进程用到的文案，生成 Rust 端 i18n 表（一次性工具）
const fs = require('node:fs')
const path = require('node:path')

const root = 'D:/GodotProjects/GodotHub'
const dictFile = path.join(root, 'src/shared/i18n.ts')
const dictSrc = fs.readFileSync(dictFile, 'utf8')

const EN = new Map()
const entryRe = /^\s*'((?:[^'\\]|\\.)*)'\s*:\s*'((?:[^'\\]|\\.)*)'\s*,?\s*$/gm
let m
while ((m = entryRe.exec(dictSrc))) {
  const key = m[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\')
  const val = m[2].replace(/\\'/g, "'").replace(/\\\\/g, '\\')
  EN.set(key, val)
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (entry.name.endsWith('.ts')) out.push(full)
  }
  return out
}

const keys = new Set()
const callRe = /\bt\(\s*'((?:[^'\\]|\\.)*)'/g
for (const file of walk(path.join(root, 'src/main'))) {
  const src = fs.readFileSync(file, 'utf8')
  let hit
  while ((hit = callRe.exec(src))) keys.add(hit[1].replace(/\\'/g, "'"))
}

const rows = [...keys].sort().map((zh) => ({ zh, en: EN.get(zh) ?? zh }))
const missing = rows.filter((r) => r.en === r.zh).map((r) => r.zh)

const esc = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
const lines = rows.map((r) => `    ("${esc(r.zh)}", "${esc(r.en)}"),`).join('\n')
const out = `// 由 scripts/gen-i18n-table.cjs 从 src/shared/i18n.ts 生成：主进程/后端用到的文案
// 中文原文即 key；英文取自界面词典，缺翻译时回退原文
pub const BACKEND_STRINGS: &[(&str, &str)] = &[
${lines}
];
`
fs.mkdirSync(path.join(root, 'src-tauri/src'), { recursive: true })
fs.writeFileSync(path.join(root, 'src-tauri/src/i18n_table.rs'), out, 'utf8')
console.log('keys=' + rows.length + ' missing=' + missing.length)
if (missing.length) console.log('缺英文：' + JSON.stringify(missing, null, 0))