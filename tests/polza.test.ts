import assert from 'node:assert/strict'
import { test } from 'node:test'
import { modelConfig, requestModel } from '../src/polza.ts'
import type { ModelTrace } from '../src/polza.ts'

const credential = 'test-only-key'
const config = modelConfig({ POLZA_API_KEY: credential })
const request = {
  role: 'receipts' as const, stage: 'initial' as const, agentId: 'test-agent', loopId: 'test-loop',
  system: 'test harness', prompt: 'synthetic', schema: { type: 'object' },
}
const clock = () => performance.now()

test('retries a transient HTTP response and reads a fragmented Polza SSE stream', async () => {
  let calls = 0
  const transport: typeof fetch = async (url, options) => {
    assert.equal(url, 'https://polza.ai/api/v1/chat/completions')
    assert.equal(new Headers(options?.headers).get('authorization'), `Bearer ${credential}`)
    assert.equal(options?.redirect, 'error')
    assert.equal(JSON.parse(String(options?.body)).response_format.type, 'json_schema')
    if (++calls === 1) return new Response('Unavailable', { status: 503 })
    const events = [
      ': heartbeat',
      `data: ${JSON.stringify({ id: 'gen-1', choices: [{ delta: { content: '{"ok":' } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'true}' }, finish_reason: 'stop' }] })}`,
      `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 23, completion_tokens: 4, cost_rub: 0.034 } })}`,
      'data: [DONE]',
    ]
    const wire = events.join('\r\n\r\n') + '\r\n\r\n'
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const enc = new TextEncoder()
        for (let i = 0; i < wire.length; i += 11) controller.enqueue(enc.encode(wire.slice(i, i + 11)))
        controller.close()
      },
    })
    return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
  }
  const trace: ModelTrace[] = []
  const answer = await requestModel(config, request, trace, clock, undefined, transport)
  assert.deepEqual(JSON.parse(answer), { ok: true })
  assert.equal(calls, 2)
  assert.deepEqual(trace.map(item => item.ok), [false, true])
  assert.notEqual(trace[0].attemptId, trace[1].attemptId)
  assert.match(trace[0].error!, /HTTP 503/)
  assert.equal(trace[1].providerRequestId, 'gen-1')
  assert.equal(trace[1].inputTokens, 23)
  assert.equal(trace[1].outputTokens, 4)
  assert.equal(trace[1].costRub, 0.034)
  assert.equal(trace[0].costRub, null)
})

test('fails after two transient HTTP responses', async () => {
  let calls = 0
  const transport: typeof fetch = async () => { calls++; return new Response('forced failure', { status: 503 }) }
  const trace: ModelTrace[] = []
  await assert.rejects(requestModel(config, request, trace, clock, undefined, transport), /attempt 2: Polza HTTP 503/)
  assert.equal(calls, 2)
  assert.equal(trace.every(item => !item.ok && item.endMs >= item.startMs), true)
})

test('fails immediately on invalid authentication and redacts echoed credentials', async () => {
  let calls = 0
  const transport: typeof fetch = async () => { calls++; return new Response(`Invalid key ${credential}`, { status: 401 }) }
  const trace: ModelTrace[] = []
  await assert.rejects(requestModel(config, request, trace, clock, undefined, transport), /attempt 1: Polza HTTP 401: Invalid key \[redacted\]/)
  assert.equal(calls, 1)
  assert.equal(JSON.stringify(trace).includes(credential), false)
})

test('requires a key and rejects malformed model configuration', () => {
  assert.throws(() => modelConfig({}), /POLZA_API_KEY is missing/)
  assert.throws(() => modelConfig({ POLZA_API_KEY: credential, POLZA_MODEL: 'not a model' }), /provider\/model ID/)
})
