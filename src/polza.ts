import { randomUUID } from 'node:crypto'
import type { Interval, Role, Stage } from './cash.ts'

export type ModelTrace = Interval & {
  attemptId: string
  attempt: number
  firstTokenMs: number | null
  lastTokenMs: number | null
  outputTokens: number | null
  inputTokens?: number | null
  costRub?: number | null
  providerRequestId: string | null
  error: string | null
  answer?: string
}

export type ModelConfig = { apiKey: string; model: string; timeoutMs: number }
const endpoint = 'https://polza.ai/api/v1/chat/completions'

type Request = {
  role: Role
  stage: Stage
  agentId: string
  loopId: string
  system: string
  prompt: string
  schema: object
}

export function modelConfig(env = process.env): ModelConfig {
  const apiKey = env.POLZA_API_KEY?.trim()
  if (!apiKey) throw new Error('POLZA_API_KEY is missing. Set it in the environment or in the git-ignored .env file.')
  const model = env.POLZA_MODEL?.trim() || 'openai/gpt-4.1-mini'
  if (!/^[\w.-]+\/[\w.:-]+$/.test(model)) throw new Error('POLZA_MODEL must be a Polza provider/model ID')
  const timeoutMs = Number(env.CASH_GAP_REQUEST_TIMEOUT_MS || 90_000)
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 300_000) {
    throw new Error('CASH_GAP_REQUEST_TIMEOUT_MS must be between 100 and 300000 milliseconds')
  }
  return { apiKey, model, timeoutMs }
}

class TransportError extends Error {
  retryable: boolean
  constructor(message: string, retryable: boolean) {
    super(message)
    this.retryable = retryable
  }
}

async function chat(config: ModelConfig, req: Request, trace: ModelTrace, clock: () => number, transport: typeof fetch, signal?: AbortSignal): Promise<string> {
  const timeout = AbortSignal.timeout(config.timeoutMs)
  const response = await transport(endpoint, {
    method: 'POST',
    body: JSON.stringify({
      model: config.model, stream: true, stream_options: { include_usage: true }, max_tokens: 800, temperature: 0,
      response_format: { type: 'json_schema', json_schema: { name: `${req.role}_${req.stage}`, strict: true, schema: req.schema } },
      messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.prompt }],
    }),
    headers: { authorization: `Bearer ${config.apiKey}`, 'content-type': 'application/json', accept: 'text/event-stream' },
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    redirect: 'error',
  })
  trace.providerRequestId = response.headers.get('x-request-id')
  if (!response.ok) {
    const detail = (await response.text()).replaceAll(config.apiKey, '[redacted]').slice(0, 400).replace(/\s+/g, ' ')
    throw new TransportError(`Polza HTTP ${response.status}: ${detail}`, [408, 429, 500, 502, 503, 504].includes(response.status))
  }
  if (!response.body) throw new TransportError('Polza response has no body', true)
  if (!response.headers.get('content-type')?.includes('text/event-stream')) {
    throw new TransportError('Polza did not return an SSE stream', false)
  }
  const decoder = new TextDecoder()
  let unparsed = ''
  let answer = ''
  let done = false
  function consume(event: string) {
    const input = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n').trim()
    if (!input) return
    if (input === '[DONE]') {
      done = true
      return
    }
    const chunk = JSON.parse(input) as {
      id?: string; error?: { message?: string };
      usage?: { prompt_tokens?: number; completion_tokens?: number; cost_rub?: number; cost?: number };
      choices?: { delta?: { content?: string; refusal?: string }; finish_reason?: string | null }[];
    }
    if (chunk.error) throw new TransportError(`Polza stream error: ${chunk.error.message ?? 'unspecified error'}`, false)
    trace.providerRequestId ??= chunk.id ?? null
    const { prompt_tokens, completion_tokens, cost_rub, cost } = chunk.usage ?? {}
    if (typeof prompt_tokens === 'number' && Number.isSafeInteger(prompt_tokens) && prompt_tokens >= 0) trace.inputTokens = prompt_tokens
    if (typeof completion_tokens === 'number' && Number.isSafeInteger(completion_tokens) && completion_tokens >= 0) trace.outputTokens = completion_tokens
    const billed = cost_rub ?? cost
    if (typeof billed === 'number' && Number.isFinite(billed) && billed >= 0) trace.costRub = billed
    const choice = chunk.choices?.[0]
    if (choice?.delta?.refusal) throw new TransportError('The Polza model declined to produce a finding', false)
    if (choice?.finish_reason && choice.finish_reason !== 'stop') {
      throw new TransportError(`Polza stopped generation with finish_reason=${choice.finish_reason}`, false)
    }
    if (choice?.delta?.content) {
      const current = clock()
      trace.firstTokenMs ??= current
      trace.lastTokenMs = current
      answer += choice.delta.content
    }
  }
  for await (const chunk of response.body) {
    const events = (unparsed + decoder.decode(chunk, { stream: true })).split(/\r?\n\r?\n/)
    unparsed = events.pop() ?? ''
    events.forEach(consume)
  }
  consume(unparsed + decoder.decode())
  if (!done || !answer.trim()) throw new TransportError('Polza stream ended before a complete answer', true)
  if (answer.includes(config.apiKey)) throw new TransportError('The model output contains an unexpected credential', false)
  return answer
}

export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  const cause = error.cause as { code?: string; message?: string } | undefined
  return cause?.code ? `${error.message} (${cause.code})` : error.message
}

export async function requestModel(config: ModelConfig, req: Request, attempts: ModelTrace[], clock: () => number, signal?: AbortSignal, transport = fetch) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const trace: ModelTrace = {
      role: req.role, stage: req.stage, agentId: req.agentId, loopId: req.loopId,
      attemptId: randomUUID(), attempt, startMs: clock(), endMs: 0, firstTokenMs: null, lastTokenMs: null,
      inputTokens: null, outputTokens: null, costRub: null, providerRequestId: null, ok: false, error: null,
    }
    attempts.push(trace)
    try {
      const answer = await chat(config, req, trace, clock, transport, signal)
      trace.answer = answer
      trace.ok = true
      return answer
    } catch (error) {
      trace.error = describeError(error).replaceAll(config.apiKey, '[redacted]').slice(0, 600)
      const retryable = error instanceof TransportError ? error.retryable
        : error instanceof TypeError || (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name))
      if (attempt === 2 || !retryable || signal?.aborted) {
        throw new Error(`${req.role}/${req.stage}, attempt ${attempt}: ${trace.error}`, { cause: error })
      }
    } finally {
      trace.endMs = clock()
    }
  }
  throw new Error('Model request ended without a result')
}
