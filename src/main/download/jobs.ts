import { t } from '../i18n'
import { randomUUID } from 'node:crypto'
import type { Job } from '../../shared/types'

type Runner = () => Promise<void>

/** 统一的任务队列：并发上限、排队、暂停/恢复、取消、重试 */
export class JobCenter {
  private jobs = new Map<string, Job>()
  private controllers = new Map<string, AbortController>()
  private runners = new Map<string, Runner>()
  private queue: string[] = []
  private running = new Set<string>()
  private paused = new Set<string>()

  concurrency = 2

  constructor(private emit: (job: Job) => void) {}

  create(itemId: string, title: string): Job {
    const job: Job = {
      id: randomUUID(),
      itemId,
      title,
      state: 'queued',
      receivedBytes: 0,
      totalBytes: 0,
      speedBps: 0
    }
    this.jobs.set(job.id, job)
    this.emit({ ...job })
    return job
  }

  enqueue(id: string, runner: Runner): void {
    this.runners.set(id, runner)
    this.patch(id, { state: 'queued', error: undefined })
    if (!this.queue.includes(id)) this.queue.push(id)
    this.pump()
  }

  private pump(): void {
    while (this.running.size < this.concurrency && this.queue.length > 0) {
      const id = this.queue.shift()
      if (!id || this.paused.has(id)) continue
      const runner = this.runners.get(id)
      if (!runner) continue

      this.running.add(id)
      runner()
        .catch(() => undefined)
        .finally(() => {
          if (!this.running.delete(id)) return
          this.pump()
        })
    }
  }

  patch(id: string, patch: Partial<Job>): void {
    const job = this.jobs.get(id)
    if (!job) return
    Object.assign(job, patch)
    this.emit({ ...job })
  }

  list(): Job[] {
    return [...this.jobs.values()]
  }

  controller(id: string): AbortController {
    let controller = this.controllers.get(id)
    if (!controller) {
      controller = new AbortController()
      this.controllers.set(id, controller)
    }
    return controller
  }

  isPaused(id: string): boolean {
    return this.paused.has(id)
  }

  pause(id: string): void {
    const job = this.jobs.get(id)
    if (!job || job.state === 'done' || job.state === 'failed') return
    this.paused.add(id)
    this.controllers.get(id)?.abort()
    this.controllers.delete(id)
    this.running.delete(id)
    this.patch(id, { state: 'paused', speedBps: 0, message: t('已暂停') })
    this.pump()
  }

  resume(id: string): void {
    const job = this.jobs.get(id)
    if (!job) return
    const runner = this.runners.get(id)
    if (!runner) {
      this.patch(id, { state: 'failed', error: t('任务已失效，请重新安装') })
      return
    }
    this.paused.delete(id)
    this.controllers.delete(id)
    this.enqueue(id, runner)
  }

  cancel(id: string): void {
    const job = this.jobs.get(id)
    if (!job || job.state === 'done') return
    // 解压/校验阶段强行中断会留下半成品，直接不允许取消
    if (job.state === 'installing' || job.state === 'verifying') return
    this.paused.delete(id)
    this.controllers.get(id)?.abort()
    this.controllers.delete(id)
    this.queue = this.queue.filter((item) => item !== id)
    this.running.delete(id)
    this.patch(id, { state: 'failed', error: t('已取消'), speedBps: 0 })
    this.pump()
  }

  clearFinished(): void {
    for (const [id, job] of this.jobs) {
      if (job.state === 'done' || job.state === 'failed') {
        this.jobs.delete(id)
        this.controllers.delete(id)
        this.runners.delete(id)
      }
    }
  }
}
