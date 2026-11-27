import type { Payout } from './cash.ts'

export type StripeSandboxPayout = Pick<Payout, 'id' | 'amount' | 'status' | 'arrival_date'> & {
  currency: 'EUR'
  failureCode: string | null
  traceId: string | null
}

export type StripeSandboxSnapshot = {
  source: 'stripe_sandbox'
  retrievedAt: string
  payouts: StripeSandboxPayout[]
}

type FetchStripePayouts = {
  secretKey: string
  from?: string
  to?: string
  fetchImpl?: typeof fetch
}

const payoutId = /^po_[A-Za-z0-9]{1,120}$/
const payoutStatuses = new Set<string>(['pending', 'in_transit', 'paid', 'failed', 'canceled'])
const invalidResponse = 'Stripe Sandbox returned an invalid payout response.'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function utcDaySeconds(day: string): number {
  const milliseconds = Date.parse(`${day}T00:00:00.000Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(milliseconds)
    || new Date(milliseconds).toISOString().slice(0, 10) !== day) {
    throw new Error('Stripe payout dates must use YYYY-MM-DD.')
  }
  return milliseconds / 1000
}

function arrivalDay(seconds: unknown): string | null {
  if (seconds === null) return null
  if (typeof seconds !== 'number' || !Number.isSafeInteger(seconds) || seconds < 0
    || seconds > 253_402_300_799) throw new Error(invalidResponse)
  return new Date(seconds * 1000).toISOString().slice(0, 10)
}

function normalizePayout(value: Record<string, unknown>, id: string): StripeSandboxPayout | null {
  if (value.currency !== 'eur') return null
  if (typeof value.amount !== 'number' || !Number.isSafeInteger(value.amount) || typeof value.status !== 'string'
    || !payoutStatuses.has(value.status)) throw new Error(invalidResponse)

  const trace = value.trace_id
  return {
    id,
    amount: value.amount,
    status: value.status as Payout['status'],
    arrival_date: arrivalDay(value.arrival_date),
    currency: 'EUR',
    failureCode: typeof value.failure_code === 'string' && /^[a-z][a-z0-9_]{0,79}$/.test(value.failure_code)
      ? value.failure_code : null,
    traceId: isRecord(trace) && trace.status === 'supported' && typeof trace.value === 'string'
      && /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/.test(trace.value) ? trace.value : null,
  }
}

async function readPayoutPage(url: URL, secretKey: string, fetchImpl: typeof fetch, signal: AbortSignal) {
  let response: Response
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${secretKey}`, 'Stripe-Version': '2026-11-18.endive' },
      redirect: 'error',
      signal,
    })
  } catch {
    throw new Error('Stripe Sandbox could not be reached.')
  }
  if (response.status === 401) throw new Error('Stripe Sandbox rejected the API key (HTTP 401).')
  if (response.status === 403) throw new Error('This Stripe Sandbox key lacks permission to read payouts (HTTP 403).')
  if (!response.ok) throw new Error(`Stripe Sandbox payout request failed (HTTP ${response.status}).`)

  const page: unknown = await response.json().catch(() => { throw new Error(invalidResponse) })
  if (!isRecord(page) || page.object !== 'list' || !Array.isArray(page.data) || typeof page.has_more !== 'boolean') {
    throw new Error(invalidResponse)
  }
  return { data: page.data as unknown[], hasMore: page.has_more }
}

export async function fetchStripePayouts({ secretKey, from, to, fetchImpl = fetch }: FetchStripePayouts): Promise<StripeSandboxSnapshot> {
  const key = secretKey.trim()
  // The official Stripe CLI provisions anonymous claimable sandboxes with rkcs_test_ keys.
  if (!/^(?:sk_test_|rk_test_|rkcs_test_)[A-Za-z0-9]+$/.test(key)) {
    throw new Error('A Stripe Sandbox test API key is required.')
  }

  const url = new URL('https://api.stripe.com/v1/payouts')
  url.searchParams.set('limit', '100')
  if (from !== undefined) url.searchParams.set('arrival_date[gte]', String(utcDaySeconds(from)))
  if (to !== undefined) url.searchParams.set('arrival_date[lt]', String(utcDaySeconds(to) + 86_400))
  if (from !== undefined && to !== undefined && from > to) throw new Error('The Stripe payout date range is reversed.')

  const signal = AbortSignal.timeout(15_000)
  const seen = new Set<string>()
  const payouts: StripeSandboxPayout[] = []
  for (;;) {
    const page = await readPayoutPage(url, key, fetchImpl, signal)
    let cursor: string | undefined
    for (const item of page.data) {
      if (!isRecord(item) || item.object !== 'payout' || typeof item.id !== 'string' || !payoutId.test(item.id)
        || typeof item.currency !== 'string' || !/^[a-z]{3}$/.test(item.currency) || seen.has(item.id)) {
        throw new Error(invalidResponse)
      }
      if (item.livemode !== false) throw new Error('Stripe Sandbox returned a payout without confirmed test mode.')
      seen.add(item.id)
      cursor = item.id
      const payout = normalizePayout(item, item.id)
      if (payout) payouts.push(payout)
    }
    if (!page.hasMore) break
    if (!cursor) throw new Error(invalidResponse)
    url.searchParams.set('starting_after', cursor)
  }
  return { source: 'stripe_sandbox', retrievedAt: new Date().toISOString(), payouts }
}
