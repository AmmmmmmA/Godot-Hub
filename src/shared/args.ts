/**
 * 命令行参数的一行文本 <-> argv 数组。
 *
 * 拆分为 shell 风格，但有两条 Windows 友好的取舍：
 * - 双引号内只有 \" 算转义，其它反斜杠原样保留，否则 `"D:\a\b.pck"` 会被吃掉路径分隔符
 * - 单引号同样是引号字符，成对出现才生效；落单的引号当作普通字符
 */

export function splitArgs(input: string): string[] {
  const out: string[] = []
  let current = ''
  let quoted: '"' | "'" | null = null
  let started = false

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index]

    if (quoted) {
      if (char === '\\' && quoted === '"' && input[index + 1] === '"') {
        current += '"'
        index += 1
        continue
      }
      if (char === quoted) {
        quoted = null
        continue
      }
      current += char
      continue
    }

    if (char === '"' || char === "'") {
      quoted = char
      started = true
      continue
    }

    if (/\s/.test(char)) {
      if (started || current.length > 0) {
        out.push(current)
        current = ''
        started = false
      }
      continue
    }

    current += char
  }

  if (started || current.length > 0) out.push(current)
  return out
}

/** 反向操作：把 argv 还原成可编辑的一行，含空格或引号的 token 加双引号 */
export function joinArgs(args: string[]): string {
  return args
    .map((arg) => (arg.length === 0 || /[\s"]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg))
    .join(' ')
}

/** 检测一行文本里是否有没闭合的引号（保存前提示用） */
export function hasUnclosedQuote(input: string): boolean {
  let quoted: '"' | "'" | null = null
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index]
    if (quoted) {
      if (char === '\\' && quoted === '"' && input[index + 1] === '"') {
        index += 1
        continue
      }
      if (char === quoted) quoted = null
      continue
    }
    if (char === '"' || char === "'") quoted = char
  }
  return quoted !== null
}
