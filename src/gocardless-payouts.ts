import type { Payout } from './cash.ts'
import { calendarDate } from './evidence.ts'

const sandbox = 'https://api-sandbox.gocardless.com/payouts'
const apiVersion = '2015-07-06'
const recentWindowMs = 90 * 24 * 60 * 60 * 1000
const pageLimit = 50
const maxPages = 10
const statusMap = new Map<string, Payout['status']>([['pending', 'pending'], ['paid', 'paid'], ['bounced', 'failed']])
const invalid = 'GoCardless Sandbox returned an invalid payout response.'

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function normalizeGoCardlessPayout(value: unknown): Payout | null {
  if (!object(value) || typeof value.currency !== 'string') throw new Error(invalid)
  if (value.currency !== 'EUR' || (object(value.fx) && value.fx.fx_currency && value.fx.fx_currency !== 'EUR')) return null
  const status = typeof value.status === 'string' ? statusMap.get(value.status) : undefined
  if (typeof value.id !== 'string' || !/^PO[A-Z0-9]{1,64}$/.test(value.id) ||
    typeof value.amount !== 'number' || !Number.isSafeInteger(value.amount) || value.amount === 0 || !status) throw new Error(invalid)
  const reference = typeof value.reference === 'string' && /^[a-z\d_.:/-]{1,128}$/i.test(value.reference) ? value.reference : undefined
  return { id: `gc_${value.id}`, amount: value.amount, status,
    arrival_date: value.arrival_date == null ? null : calendarDate(value.arrival_date, 'GoCardless arrival date'),
    ...(reference ? { bankReference: reference } : {}),
  }
}

export async function fetchGoCardlessPayouts(token: string, transport = fetch) {
  const key = token.trim()
  if (!key || /\s/.test(key)) throw new Error('A GoCardless Sandbox access token is required.')
  const windowEnd = Date.now()
  const createdFrom = new Date(windowEnd - recentWindowMs).toISOString()
  const createdThrough = new Date(windowEnd).toISOString()
  const url = new URL(sandbox)
  url.searchParams.set('currency', 'EUR')
  url.searchParams.set('limit', String(pageLimit))
  url.searchParams.set('created_at[gte]', createdFrom)
  url.searchParams.set('created_at[lte]', createdThrough)
  const payouts = new Map<string, Payout>()
  const cursors = new Set<string>()
  const signal = AbortSignal.timeout(15_000)
  let truncated = true
  for (let page = 0; page < maxPages; page++) {
    let response: Response
    try {
      response = await transport(url.href, { method: 'GET', redirect: 'error', signal,
        headers: { Authorization: `Bearer ${key}`, 'GoCardless-Version': apiVersion, Accept: 'application/json' } })
    } catch {
      throw new Error('GoCardless Sandbox could not be reached.')
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error(`GoCardless Sandbox denied payout access (HTTP ${response.status}). Check the sandbox token and read access.`)
    }
    if (!response.ok) throw new Error(`GoCardless Sandbox payout request failed (HTTP ${response.status}).`)
    const body: unknown = await response.json().catch(() => null)
    if (!object(body) || !Array.isArray(body.payouts) || !object(body.meta) || !object(body.meta.cursors)) throw new Error(invalid)
    for (const record of body.payouts) {
      const payout = normalizeGoCardlessPayout(record)
      if (!payout) continue
      if (payouts.has(payout.id)) throw new Error(invalid)
      payouts.set(payout.id, payout)
    }
    const cursor = body.meta.cursors.after
    if (cursor === null) {
      truncated = false
      break
    }
    if (typeof cursor !== 'string' || !cursor || cursor.length > 2048 || cursors.has(cursor)) throw new Error(invalid)
    cursors.add(cursor)
    url.searchParams.set('after', cursor)
  }
  return {
    source: 'gocardless_sandbox' as const, retrievedAt: new Date().toISOString(), payouts: [...payouts.values()],
    coverage: { createdFrom, createdThrough, truncated },
  }
}
