import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { ReviewBatch, queueTransport } from '../src/review-queue.ts'
import type { ReviewTask } from '../src/review-queue.ts'

test('queue grows with independent work and serializes writes to the same supplier', async () => {
  const active = new Set<string>()
  const tasks: ReviewTask<string>[] = ['cedar', 'alder', 'birch', 'cedar', 'dogwood'].map((profile, index) => ({
    id: String(index), profile, label: String(index), async run(context) {
      assert(!active.has(profile))
      active.add(profile)
      context.agents(2)
      await wait(20)
      context.agents(-2)
      active.delete(profile)
      return profile
    },
  }))
  const batch = new ReviewBatch(tasks, 3)
  const result = await batch.finish()
  assert.equal(result.ready, 5)
  assert.equal(result.activeAgents, 0)
  assert.equal(result.peakAgents, 6)
  assert(result.timeline.some(point => point.agents === 2))
  assert(result.timeline.some(point => point.agents === 6))
  assert.throws(() => new ReviewBatch([tasks[0], tasks[0]], 1), /duplicate/i)
})

test('a cooldown reduces admission while later unrelated tasks keep their results', async () => {
  const tasks: ReviewTask<number>[] = [0, 1, 2, 3, 4].map(index => ({
    id: String(index), profile: String(index), label: String(index), async run(context) {
      context.agents(2)
      if (index === 1) {
        context.throttle(35)
        await wait(10)
        throw Error('Synthetic upstream error')
      }
      await wait(15)
      context.agents(-2)
      return index
    },
  }))
  const result = await new ReviewBatch(tasks, 3).finish()
  assert.equal(result.ready, 4)
  assert.equal(result.failed, 1)
  assert.equal(result.throttles, 1)
  assert.equal(result.activeAgents, 0)
  assert(result.timeline.some(point => point.paused && point.capacity === 1))
  assert(result.tasks[3].startedMs! >= result.tasks[1].startedMs! + 30)
})

test('the request transport honors Retry-After and checks the cooldown before the next attempt', async () => {
  const order: Array<number | string> = []
  const signal = new AbortController().signal
  let attempt = 0
  const transport = queueTransport({ agents() {},
    async delayForLimit(received) { assert.equal(received, signal); order.push('wait') },
    throttle(ms) { order.push(ms) },
  }, async () => {
    order.push('send')
    return ++attempt === 1 ? new Response(null, { status: 429, headers: { 'Retry-After': '2' } }) : new Response('ok')
  })
  assert.equal((await transport('https://example.invalid', { signal })).status, 429)
  assert.equal((await transport('https://example.invalid', { signal })).status, 200)
  assert.deepEqual(order, ['wait', 'send', 2000, 'wait', 'send'])
})
