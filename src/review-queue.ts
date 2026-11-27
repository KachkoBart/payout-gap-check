import { setTimeout as wait } from 'node:timers/promises'
import { describeError } from './polza.ts'

export type ReviewContext = {
  agents(delta: number): void
  throttle(waitMs: number): void
  delayForLimit(signal?: AbortSignal | null): Promise<void>
}
export type ReviewTask<T> = { id: string; label: string; profile: string; run(context: ReviewContext): Promise<T> }
type TaskState<T> = {
  id: string; label: string; status: 'queued' | 'running' | 'ready' | 'failed'
  startedMs: number | null; finishedMs: number | null; result?: T; error?: string
}
type Point = { atMs: number; agents: number; capacity: number; running: number; waiting: number; ready: number; failed: number; paused: boolean }

export class ReviewBatch<T> {
  private readonly origin = performance.now()
  private readonly completed = Promise.withResolvers<void>()
  private readonly activeProfiles = new Set<string>()
  private readonly rows: TaskState<T>[]
  private readonly tasks: ReviewTask<T>[]
  private readonly maxPairs: number
  private readonly timeline: Point[] = []
  private started = false
  private pairs = 1
  private activeAgents = 0
  private peakAgents = 0
  private throttles = 0
  private pausedUntil = 0
  private timer?: ReturnType<typeof setTimeout>

  constructor(tasks: ReviewTask<T>[], maxPairs: number) {
    if (!tasks.length || new Set(tasks.map(task => task.id)).size !== tasks.length) throw new Error('The batch is empty or contains duplicate payments.')
    if (!Number.isInteger(maxPairs) || maxPairs < 1) throw new Error('The review limit must be a positive number of pairs.')
    this.tasks = [...tasks]
    this.maxPairs = maxPairs
    this.rows = tasks.map(({ id, label }) => ({ id, label, status: 'queued', startedMs: null, finishedMs: null }))
    this.record()
  }

  start() {
    if (this.started) return
    this.started = true
    this.pump()
  }

  async finish() {
    this.start()
    await this.completed.promise
    return this.snapshot()
  }

  get complete() {
    const last = this.timeline.at(-1)!
    return last.ready + last.failed === this.tasks.length
  }

  snapshot() {
    const last = this.timeline.at(-1)!
    return { capacity: this.pairs, maxPairs: this.maxPairs, activeAgents: this.activeAgents, peakAgents: this.peakAgents,
      throttles: this.throttles, ready: last.ready, failed: last.failed, running: last.running, waiting: last.waiting,
      paused: last.paused, elapsedMs: last.atMs, complete: this.complete,
      tasks: this.rows.map(row => ({ ...row })), timeline: [...this.timeline] }
  }

  private record() {
    const counts = { queued: 0, running: 0, ready: 0, failed: 0 }
    for (const row of this.rows) counts[row.status]++
    this.timeline.push({ atMs: performance.now() - this.origin, agents: this.activeAgents, capacity: this.pairs,
      running: counts.running, waiting: counts.queued, ready: counts.ready, failed: counts.failed, paused: this.pausedUntil > Date.now() })
  }

  private pump() {
    clearTimeout(this.timer)
    if (this.complete) {
      this.completed.resolve()
      return
    }
    const remaining = this.pausedUntil - Date.now()
    if (remaining > 0) {
      this.timer = setTimeout(() => this.pump(), remaining)
      return
    }
    if (this.timeline.at(-1)?.paused) this.record()
    while (this.activeProfiles.size < this.pairs) {
      const index = this.rows.findIndex((row, i) => row.status === 'queued' && !this.activeProfiles.has(this.tasks[i].profile))
      if (index < 0) break
      const task = this.tasks[index]
      const row = this.rows[index]
      this.activeProfiles.add(task.profile)
      row.status = 'running'
      row.startedMs = performance.now() - this.origin
      this.record()
      void this.work(task, row)
      if (this.pausedUntil > Date.now()) break
    }
  }

  private async work(task: ReviewTask<T>, row: TaskState<T>) {
    let agents = 0
    let limited = false
    try {
      row.result = await task.run({
        agents: delta => {
          agents += delta
          this.activeAgents += delta
          this.peakAgents = Math.max(this.peakAgents, this.activeAgents)
          this.record()
        },
        throttle: waitMs => {
          limited = true
          this.throttles++
          this.pausedUntil = Math.max(this.pausedUntil, Date.now() + waitMs)
          this.pairs = Math.max(1, this.pairs - 1)
          this.record()
          this.pump()
        },
        delayForLimit: async signal => {
          let remaining = this.pausedUntil - Date.now()
          while (remaining > 0) {
            await wait(remaining, undefined, { signal: signal ?? undefined })
            remaining = this.pausedUntil - Date.now()
          }
        },
      })
      row.status = 'ready'
      if (!limited && Date.now() >= this.pausedUntil && this.rows.some(item => item.status === 'queued')) {
        this.pairs = Math.min(this.pairs + 1, this.maxPairs)
      }
    } catch (error) {
      row.status = 'failed'
      row.error = describeError(error)
    } finally {
      this.activeAgents -= agents
      this.activeProfiles.delete(task.profile)
      row.finishedMs = performance.now() - this.origin
      this.record()
      this.pump()
    }
  }
}

export function queueTransport(context: ReviewContext, send: typeof fetch = fetch): typeof fetch {
  return async (url, options) => {
    await context.delayForLimit(options?.signal)
    const response = await send(url, options)
    if (response.status === 429) {
      const value = response.headers.get('Retry-After')?.trim()
      const retryMs = !value ? 1000 : /^\d+(?:\.\d+)?$/.test(value) ? 1000 * Number(value) : Date.parse(value) - Date.now()
      context.throttle(Number.isFinite(retryMs) ? Math.max(250, Math.min(300_000, retryMs)) : 1000)
    }
    return response
  }
}
