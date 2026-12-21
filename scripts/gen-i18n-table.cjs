// 从 TS 词典里抽出后端（Rust）用到的文案，生成 Rust 端 i18n 表（一次性工具）
//   node scripts/gen-i18n-table.cjs
// 词典在 src/shared/i18n.ts，扫描范围是 src-tauri/src 下所有 .rs（t / t1 / t_params 的第一个字符串参数）
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const dictFile = path.join(root, 'src/shared/i18n.ts')
const dictSrc = fs.readFileSync(dictFile, 'utf8')

const unescapeTs = (s) =>
  s.replace(/\\(.)/g, (_, ch) => (ch === 'n' ? '\n' : ch === 't' ? '\t' : ch === 'r' ? '\r' : ch))

// 键值都可能被格式化工具折到下一行，所以冒号后面允许任意空白
const EN = new Map()
const entryRe = /'((?:[^'\\]|\\.)*)'\s*:\s*'((?:[^'\\]|\\.)*)'/g
let m
while ((m = entryRe.exec(dictSrc))) {
  EN.set(unescapeTs(m[1]), unescapeTs(m[2]))
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (entry.name.endsWith('.rs') && entry.name !== 'i18n_table.rs') out.push(full)
  }
  return out
}

const unescapeRust = (s) =>
  s.replace(/\\(.)/g, (_, ch) => (ch === 'n' ? '\n' : ch === 't' ? '\t' : ch === 'r' ? '\r' : ch))

const keys = new Set()
const callRe = /\bt(?:_params|1)?\(\s*"((?:[^"\\]|\\.)*)"/g
for (const file of walk(path.join(root, 'src-tauri/src'))) {
  const src = fs.readFileSync(file, 'utf8')
  let hit
  while ((hit = callRe.exec(src))) keys.add(unescapeRust(hit[1]))
}

const rows = [...keys].sort().map((zh) => ({ zh, en: EN.get(zh) ?? zh }))
const missing = rows.filter((r) => r.en === r.zh).map((r) => r.zh)

const esc = (s) =>
  s
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')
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