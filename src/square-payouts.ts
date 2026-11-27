import type { Payout } from './cash.ts'
import { calendarDate } from './evidence.ts'

const api = 'https://connect.squareupsandbox.com/v2/payouts'
const statusMap = new Map<string, Payout['status']>([['SENT', 'in_transit'], ['PAID', 'paid'], ['FAILED', 'failed']])
const badResponse = 'Square Sandbox returned an invalid payout response.'
type JsonObject = Record<string, unknown>
const record = (value: unknown): value is JsonObject => Boolean(value && typeof value === 'object' && !Array.isArray(value))

export function normalizeSquarePayout(value: unknown): Payout | null {
  if (!record(value) || typeof value.id !== 'string' || !/^[A-Za-z0-9_-]{1,67}$/.test(value.id)
    || !record(value.amount_money) || typeof value.amount_money.currency !== 'string'
    || typeof value.status !== 'string') throw new Error(badResponse)
  if (value.amount_money.currency !== 'EUR') return null
  const status = statusMap.get(value.status)
  const amount = value.amount_money.amount
  if (!status || typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount === 0) throw new Error(badResponse)
  const reference = typeof value.end_to_end_id === 'string' && /^[a-z\d_.:/-]{1,128}$/i.test(value.end_to_end_id)
    ? value.end_to_end_id : undefined
  return {
    id: `sq_${value.id}`, amount, status,
    arrival_date: value.arrival_date == null ? null : calendarDate(value.arrival_date, 'Square arrival date'),
    ...(reference ? { bankReference: reference } : {}),
  }
}

export async function fetchSquarePayouts(secretKey: string, transport = fetch) {
  const key = secretKey.trim()
  if (!key || /\s/.test(key)) throw new Error('A Square Sandbox access token is required.')
  const url = new URL(api)
  const payouts: Payout[] = []
  const seen = new Set<string>()
  const cursors = new Set<string>()
  const signal = AbortSignal.timeout(15_000)
  for (let page = 0; page < 10; page++) {
    let response: Response
    try {
      response = await transport(url.href, { method: 'GET', redirect: 'error', signal,
        headers: { Authorization: `Bearer ${key}`, 'Square-Version': '2026-11-18' } })
    } catch {
      throw new Error('Square Sandbox could not be reached.')
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error(`Square Sandbox denied payout access (HTTP ${response.status}). Check the sandbox token and PAYOUTS_READ permission.`)
    }
    if (!response.ok) throw new Error(`Square Sandbox payout request failed (HTTP ${response.status}).`)
    const body: unknown = await response.json().catch(() => null)
    if (!record(body) || (body.errors !== undefined && (!Array.isArray(body.errors) || body.errors.length > 0)) ||
      (body.payouts !== undefined && !Array.isArray(body.payouts))) throw new Error(badResponse)
    for (const entry of body.payouts ?? []) {
      const payout = normalizeSquarePayout(entry)
      if (!payout) continue
      if (seen.has(payout.id)) throw new Error(badResponse)
      seen.add(payout.id)
      payouts.push(payout)
    }
    const cursor = body.cursor
    if (cursor === undefined || cursor === '') return { source: 'square_sandbox' as const, retrievedAt: new Date().toISOString(), payouts }
    if (typeof cursor !== 'string' || cursor.length > 2048 || cursors.has(cursor)) throw new Error(badResponse)
    cursors.add(cursor)
    url.searchParams.set('cursor', cursor)
  }
  throw new Error('Square Sandbox returned too many payout pages to import at once.')
}
