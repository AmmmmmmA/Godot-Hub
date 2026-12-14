import { t } from '../i18n'
import { createWriteStream, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Job } from '../../shared/types'

export interface DownloadOptions {
  url: string
  dest: string
  expectedTotal?: number
  onProgress: (received: number, total: number) => void
  signal: AbortSignal
}

/** 支持断点续传的下载（服务端返回 200 时自动从头开始） */
export async function downloadToFile(options: DownloadOptions): Promise<void> {
  const { url, dest, onProgress, signal } = options
  mkdirSync(dirname(dest), { recursive: true })

  let startAt = 0
  if (existsSync(dest)) {
    try {
      startAt = statSync(dest).size
    } catch {
      startAt = 0
    }
  }

  const headers: Record<string, string> = { 'User-Agent': 'GodotHub' }
  if (startAt > 0) headers['Range'] = `bytes=${startAt}-`

  // 之前已经下完整（比如在暂停/校验阶段中断），直接复用本地文件
  if (options.expectedTotal && startAt >= options.expectedTotal) {
    onProgress(startAt, options.expectedTotal)
    return
  }

  const response = await fetch(url, { headers, signal, redirect: 'follow' })
  if (response.status === 416) {
    // 本地文件比服务端还大，说明残包脏了，删掉重下
    rmSync(dest, { force: true })
    return downloadToFile({ ...options, signal })
  }
  if (!response.ok && response.status !== 206) {
    throw new Error(t('下载失败：HTTP {status}', { status: response.status }))
  }

  let total = options.expectedTotal ?? 0
  if (response.status === 206) {
    const range = response.headers.get('content-range')
    const rangeTotal = range ? parseInt(range.split('/')[1] ?? '0', 10) : 0
    if (rangeTotal) total = rangeTotal
  } else {
    const length = parseInt(response.headers.get('content-length') ?? '0', 10)
    if (length) total = length
    startAt = 0
  }

  if (!response.body) throw new Error(t('下载失败：空响应体'))

  const out = createWriteStream(dest, { flags: startAt > 0 ? 'a' : 'w' })
  let received = startAt

  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      if (signal.aborted) throw new Error(t('已取消'))
      received += chunk.length
      if (!out.write(chunk)) {
        await new Promise<void>((resolve) => out.once('drain', () => resolve()))
      }
      onProgress(received, total)
    }
  } finally {
    await new Promise<void>((resolve, reject) => {
      out.end((err?: Error | null) => (err ? reject(err) : resolve()))
    })
  }
}

export type JobSink = {
  create: (itemId: string, title: string) => Job
  patch: (jobId: string, patch: Partial<Job>) => void
}

export async function sha256OfFile(path: string): Promise<string> {
  const { createHash } = await import('node:crypto')
  const { createReadStream } = await import('node:fs')
  const hash = createHash('sha256')
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(path)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve())
  })
  return hash.digest('hex')
}
