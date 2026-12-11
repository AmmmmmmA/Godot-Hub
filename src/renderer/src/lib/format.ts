export function relativeTime(ts?: number): string {
  if (!ts) return '从未打开'
  const diff = Date.now() - ts
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  if (diff < 30 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`
  return new Date(ts).toLocaleDateString('zh-CN')
}

export function percent(received: number, total: number): number {
  if (!total) return 0
  return Math.min(100, Math.round((received / total) * 100))
}

export function errText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  // Electron 的 IPC 拒绝会包一层 "Error invoking remote method 'x': Error: 真正的消息"，
  // 自定义错误还可能是 "ScanCancelledError: …"，这里统一剥掉，界面上只留人话
  return text
    .replace(/^Error invoking remote method '[^']+':\s*/, '')
    .replace(/^(?:[A-Za-z]*Error|Error):\s*/, '')
}

export function sortByRecent<T extends { lastOpenedAt?: number; favorite: boolean; name: string }>(
  items: T[]
): T[] {
  return [...items].sort((a, b) => {
    if (a.favorite !== b.favorite) return a.favorite ? -1 : 1
    return (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0) || a.name.localeCompare(b.name)
  })
}
