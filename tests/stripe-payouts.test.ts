import assert from 'node:assert/strict'
import test from 'node:test'
import { fetchStripePayouts } from '../src/stripe-payouts.ts'

const secretKey = 'rk_test_FakeKey'
const arrival = Date.parse('2026-11-27T14:32:00Z') / 1000

function payout(overrides: Record<string, unknown> = {}) {
  return { id: 'po_Demo', object: 'payout', amount: 150_000, currency: 'eur', status: 'paid',
    arrival_date: arrival, failure_code: null, livemode: false, ...overrides }
}

function list(data: unknown[], hasMore = false): Response {
  return Response.json({ object: 'list', data, has_more: hasMore })
}

test('reads only the Stripe payout endpoint and whitelists normalized EUR fields', async () => {
  const requests: URL[] = []
  const result = await fetchStripePayouts({
    secretKey, from: '2026-11-26', to: '2026-11-27',
    fetchImpl: async (input, options) => {
      const url = new URL(String(input))
      requests.push(url)
      assert.equal(url.origin + url.pathname, 'https://api.stripe.com/v1/payouts')
      assert.equal(options?.method, 'GET')
      assert.equal(options?.redirect, 'error')
      assert.equal(new Headers(options?.headers).get('authorization'), `Bearer ${secretKey}`)
      assert.equal(url.searchParams.get('arrival_date[gte]'), String(Date.parse('2026-11-26') / 1000))
      assert.equal(url.searchParams.get('arrival_date[lt]'), String(Date.parse('2026-11-28') / 1000))
      if (requests.length === 1) return list([
        payout({ description: 'omit', metadata: { private: 'omit' }, destination: 'omit',
          trace_id: { status: 'supported', value: 'TEST-TRACE-1' } }),
        payout({ id: 'po_USD', currency: 'usd' }),
      ], true)
      assert.equal(url.searchParams.get('starting_after'), 'po_USD')
      return list([
        payout({ id: 'po_Reversal', amount: -150_000, status: 'in_transit', trace_id: { status: 'pending', value: 'omit' } }),
        payout({ id: 'po_Failed', status: 'failed', failure_code: 'account_closed', failure_message: 'omit' }),
        payout({ id: 'po_Canceled', status: 'canceled', arrival_date: null }),
      ])
    },
  })

  assert.equal(requests.length, 2)
  assert.equal(result.source, 'stripe_sandbox')
  assert.equal(new Date(result.retrievedAt).toISOString(), result.retrievedAt)
  assert.deepEqual(result.payouts, [
    { id: 'po_Demo', status: 'paid', amount: 150_000, currency: 'EUR', arrival_date: '2026-11-27', failureCode: null, traceId: 'TEST-TRACE-1' },
    { id: 'po_Reversal', status: 'in_transit', amount: -150_000, currency: 'EUR', arrival_date: '2026-11-27', failureCode: null, traceId: null },
    { id: 'po_Failed', status: 'failed', amount: 150_000, currency: 'EUR', arrival_date: '2026-11-27', failureCode: 'account_closed', traceId: null },
    { id: 'po_Canceled', status: 'canceled', amount: 150_000, currency: 'EUR', arrival_date: null, failureCode: null, traceId: null },
  ])
})

test('rejects live credentials and invalid date ranges before making requests', async () => {
  const fetchImpl = async () => assert.fail('No request should be sent')
  await assert.rejects(fetchStripePayouts({ secretKey: 'sk_live_FakeKey', fetchImpl }), /test API key/)
  await assert.rejects(fetchStripePayouts({ secretKey: 'rkcs_live_FakeKey', fetchImpl }), /test API key/)
  await assert.rejects(fetchStripePayouts({ secretKey, from: '2026-02-30', fetchImpl }), /YYYY-MM-DD/)
  await assert.rejects(fetchStripePayouts({ secretKey, from: '2026-11-28', to: '2026-11-27', fetchImpl }), /is reversed/)
})

test('requires confirmed test mode even for unsupported currency', async () => {
  await assert.rejects(fetchStripePayouts({ secretKey,
    fetchImpl: async () => list([payout({ currency: 'usd', livemode: true })]),
  }), /without confirmed test mode/)
  await assert.rejects(fetchStripePayouts({ secretKey,
    fetchImpl: async () => list([payout({ livemode: undefined })]),
  }), /without confirmed test mode/)
})

test('reports Stripe permission failures without leaking the upstream body', async () => {
  await assert.rejects(fetchStripePayouts({ secretKey: 'rkcs_test_FakeKey',
    fetchImpl: async () => Response.json({ error: { message: 'Sensitive account information' } }, { status: 403 }),
  }), { message: 'This Stripe Sandbox key lacks permission to read payouts (HTTP 403).' })
})

test('accepts an empty list and rejects ambiguous pagination and inexact cents', async () => {
  const result = await fetchStripePayouts({ secretKey, fetchImpl: async () => list([]) })
  assert.deepEqual(result.payouts, [])
  await assert.rejects(fetchStripePayouts({ secretKey, fetchImpl: async () => list([payout()], true) }), /invalid payout response/)
  await assert.rejects(fetchStripePayouts({ secretKey, fetchImpl: async () => list([payout({ amount: 1.25 })]) }), /invalid payout response/)
})
