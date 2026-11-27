import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { assess } from '../src/cash.ts'
import { parseFilePayment, readFilePayment } from '../src/document-import.ts'
import { validateReview } from '../src/findings.ts'
import { fetchSquarePayouts, normalizeSquarePayout } from '../src/square-payouts.ts'
import { fetchGoCardlessPayouts, normalizeGoCardlessPayout } from '../src/gocardless-payouts.ts'
import { fetchWiseTransfer, normalizeWiseTransfer } from '../src/wise-transfer.ts'

const square = { id: 'NORTHSTAR_1500', status: 'PAID', amount_money: { amount: 150000, currency: 'EUR' },
  arrival_date: '2026-11-27', end_to_end_id: 'SQUARE-DEMO-1500', destination: { id: 'not-an-exported-field' } }
const wise = { id: 1500, status: 'incoming_payment_waiting', targetCurrency: 'EUR', targetValue: 3750.01,
  hasActiveIssues: false, targetAccount: 12345, details: { reference: 'not-an-exported-field' } }
const goCardless = { id: 'PODEMOALDER1375', amount: 137500, currency: 'EUR', status: 'paid',
  reference: 'GC-DEMO-ALDER-1375', arrival_date: '2026-11-30', deducted_fees: 150,
  links: { creditor_bank_account: 'test-account-id' }, metadata: { example: 'not exposed' } }

test('GoCardless reads EUR payout pages from the fixed sandbox endpoint and keeps the net amount', async () => {
  const cursors: Array<string | null> = []
  const windows: Array<Array<string | null>> = []
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin + url.pathname, 'https://api-sandbox.gocardless.com/payouts')
    assert.equal(url.searchParams.get('currency'), 'EUR')
    assert.equal(init?.method, 'GET')
    assert.equal(init?.redirect, 'error')
    assert.equal(new Headers(init?.headers).get('GoCardless-Version'), '2015-07-06')
    cursors.push(url.searchParams.get('after'))
    windows.push([url.searchParams.get('created_at[gte]'), url.searchParams.get('created_at[lte]')])
    return cursors.length === 1
      ? Response.json({ payouts: [goCardless], meta: { cursors: { after: 'opaque-next' } } })
      : Response.json({ payouts: [{ ...goCardless, id: 'POFX', fx: { fx_currency: 'GBP' } }], meta: { cursors: { after: null } } })
  }
  const start = Date.now()
  const snapshot = await fetchGoCardlessPayouts('test-token', transport)
  assert.deepEqual(cursors, [null, 'opaque-next'])
  assert.equal(snapshot.source, 'gocardless_sandbox')
  const { createdFrom, createdThrough, truncated } = snapshot.coverage
  assert.deepEqual(windows, [[createdFrom, createdThrough], [createdFrom, createdThrough]])
  assert.equal(Date.parse(createdThrough) - Date.parse(createdFrom), 90 * 24 * 60 * 60 * 1000)
  assert(Date.parse(createdThrough) >= start && Date.parse(createdThrough) <= Date.now())
  assert.equal(truncated, false)
  assert.deepEqual(snapshot.payouts, [{ id: 'gc_PODEMOALDER1375', amount: 137500, status: 'paid',
    arrival_date: '2026-11-30', bankReference: 'GC-DEMO-ALDER-1375' }])
})

test('GoCardless returns fetched payouts with incomplete coverage when the page budget is exhausted', async () => {
  const requestedCursors: Array<string | null> = []
  const snapshot = await fetchGoCardlessPayouts('test-token', async input => {
    const url = new URL(String(input))
    assert.equal(url.searchParams.get('limit'), '50')
    requestedCursors.push(url.searchParams.get('after'))
    const page = requestedCursors.length
    const payouts = Array.from({ length: 50 }, (_, index) => ({ ...goCardless, id: `PO${page}R${index + 1}` }))
    return Response.json({
      payouts, meta: { cursors: { before: payouts[0].id, after: `PO${page}R50` }, limit: 50 },
    })
  })
  assert.deepEqual(requestedCursors, [null, 'PO1R50', 'PO2R50', 'PO3R50', 'PO4R50', 'PO5R50', 'PO6R50', 'PO7R50', 'PO8R50', 'PO9R50'])
  assert.equal(snapshot.coverage.truncated, true)
  assert.equal(snapshot.payouts.length, 500)
  assert.equal(snapshot.payouts[0].id, 'gc_PO1R1')
  assert.equal(snapshot.payouts.at(-1)?.id, 'gc_PO10R50')
})

test('GoCardless maps bounced and pending payouts and distinguishes access errors', async () => {
  assert.equal(normalizeGoCardlessPayout({ ...goCardless, status: 'bounced' })?.status, 'failed')
  assert.equal(normalizeGoCardlessPayout({ ...goCardless, status: 'pending', arrival_date: null })?.arrival_date, null)
  assert.throws(() => normalizeGoCardlessPayout({ ...goCardless, amount: 100.5 }), /invalid payout/)
  await assert.rejects(fetchGoCardlessPayouts('test-token', async () => new Response(null, { status: 401 })), /HTTP 401/)
  await assert.rejects(fetchGoCardlessPayouts('test-token', async () => Response.json({
    payouts: [], meta: { cursors: { after: 'repeated' } },
  })), /invalid payout/)
})

test('Square connector reads only the sandbox, follows the cursor, and keeps only EUR payout fields', async () => {
  const called: string[] = []
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://connect.squareupsandbox.com')
    assert.equal(url.pathname, '/v2/payouts')
    assert.equal(init?.method, 'GET')
    assert.equal(init?.redirect, 'error')
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer example-test-token')
    called.push(url.searchParams.get('cursor') ?? '')
    return called.length === 1
      ? Response.json({ payouts: [square], cursor: 'opaque' })
      : Response.json({ payouts: [{ ...square, id: 'USD', amount_money: { currency: 'USD', amount: 900 } }] })
  }
  const snapshot = await fetchSquarePayouts('example-test-token', fetcher)
  assert.deepEqual(called, ['', 'opaque'])
  assert.equal(snapshot.source, 'square_sandbox')
  assert.deepEqual(snapshot.payouts, [{
    id: 'sq_NORTHSTAR_1500', amount: 150000, status: 'paid', arrival_date: '2026-11-27', bankReference: 'SQUARE-DEMO-1500',
  }])
})

test('Square keeps negative settlements exact and reports access, shape and pagination errors', async () => {
  assert.equal(normalizeSquarePayout({ ...square, amount_money: { currency: 'EUR', amount: -1500 } })?.amount, -1500)
  assert.throws(() => normalizeSquarePayout({ ...square, status: 'unknown' }), /invalid payout/)
  const denied: typeof fetch = async () => new Response('server details excluded', { status: 403 })
  await assert.rejects(fetchSquarePayouts('test-token', denied), /HTTP 403.*PAYOUTS_READ/)
  const repeating: typeof fetch = async () => Response.json({ payouts: [], cursor: 'infinite' })
  await assert.rejects(fetchSquarePayouts('test-token', repeating), /invalid payout/)
})

test('Square paid status leaves the gap intact until a unique booked bank row has the same end-to-end reference', async () => {
  const base = new URL('../cases/product-samples/', import.meta.url)
  const invoice = (await readFile(new URL('northstar-invoice.pdf', base))).toString('base64')
  const payout = normalizeSquarePayout(square)!
  const payoutSnapshot = { source: 'square_sandbox', retrievedAt: '2026-11-27T00:00:00Z', payouts: [payout] }
  const due = '2026-11-27T00:00:00+01:00'
  const obligation = { status: 'known' as const, due, payableCents: 375000, sources: [] }
  for (const [suffix, expectedGap, expectedId] of [['pending', 155000, null], ['confirmed', 5000, 'CSV-R5']] as const) {
    const statementName = `northstar-bank-${suffix}.csv`
    const csv = await readFile(new URL(statementName, base), 'utf8')
    const statement = csv.replace('Payout ID', 'End-to-end ID').replace('po_demo_northstar_1500', 'SQUARE-DEMO-1500')
    const data = await parseFilePayment(readFilePayment({ synthetic: true, invoiceName: 'invoice.pdf', invoiceBase64: invoice, statementName, statement, payoutSnapshot }), 'test-square')
    assert.equal(data.sources.get(payout.id)?.file, 'processor.json')
    const result = assess(data.bank, data.processor, obligation, data.meta.asOf)
    assert.equal(result.gapCents, expectedGap)
    assert.equal(result.receipts[0].bankId, expectedId)
    const proof = validateReview({ id: payout.id, bankId: expectedId,
      conclusion: expectedId ? 'bank_evidence_present' : 'no_bank_proof',
      sources: [payout.id, 'CSV-R5'], reason: 'Statement checked by reference.' }, data, { due, id: payout.id, memo: null })
    assert.equal(proof.bankId, expectedId)
  }
})

test('Wise reads one transfer in the sandbox, converts the exact EUR amount and strips account metadata', async () => {
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(String(input), 'https://api.wise-sandbox.com/2026Q4/transfers/1500')
    assert.equal(init?.method, 'GET')
    assert.equal(init?.redirect, 'error')
    return Response.json(wise)
  }
  const { retrievedAt, ...transfer } = (await fetchWiseTransfer('example-test-token', '1500', fetcher))!
  assert(Number.isFinite(Date.parse(retrievedAt)))
  assert.deepEqual(transfer, { source: 'wise_sandbox', id: 1500, status: 'incoming_payment_waiting',
    targetCents: 375001, currency: 'EUR', hasActiveIssues: false })
  await assert.rejects(fetchWiseTransfer('example-test-token', '../admin', fetcher), /numeric Wise Sandbox transfer ID/)
  await assert.rejects(fetchWiseTransfer('example-test-token', '1500', async () => new Response(null, { status: 401 })), /HTTP 401/)
  assert.equal(await fetchWiseTransfer('example-test-token', '1500', async () => new Response(null, { status: 404 })), null)
  assert.throws(() => normalizeWiseTransfer({ ...wise, targetValue: 1.001 }, 1500), /invalid transfer/)
  assert.throws(() => normalizeWiseTransfer({ ...wise, targetCurrency: 'GBP' }, 1500), /EUR/)
  assert.throws(() => normalizeWiseTransfer(wise, 1777), /invalid transfer/)
})
