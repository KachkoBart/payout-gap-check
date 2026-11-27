import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { assess } from '../src/cash.ts'
import { parseFilePayment, readFilePayment } from '../src/document-import.ts'
import { loadCase } from '../src/evidence.ts'
import { deadlineMentions, moneyMention, validateReview } from '../src/findings.ts'
import { etaBaseline, evaluateFinding, loadQualityCases } from '../src/quality-eval.ts'
import { measureAttempts, validateSingleAnswer } from '../src/agent-count-eval.ts'

test('the one-call baseline keeps missing citations visible and rejects unsupported payout links', async () => {
  const { cases } = await loadQualityCases()
  const { data, expected } = cases.find(entry => entry.id === 'split')!
  const terms = {
    status: 'known', deadline: expected.due, deadlineSource: expected.deadlineSource,
    totalCents: expected.grossCents, invoiceSource: expected.invoiceSource, advanceCents: 0, advanceSource: null,
    uncertainties: [], memoSource: null, challengedId: null, supplierName: null, supplierSource: null,
    reason: 'The PDF gives the amount and due time.',
  }
  const review = { id: expected.receiptId, bankId: null, conclusion: 'no_bank_proof',
    sources: ['CSV-R3', 'CSV-R4'], reason: 'Neither booked credit equals the full payout.' }
  const complete = evaluateFinding(data, expected, validateSingleAnswer(data, { terms, review }))
  assert(Object.values(complete.checks).every(Boolean))
  const incomplete = evaluateFinding(data, expected, validateSingleAnswer(data, { terms, review: { ...review, sources: ['CSV-R3'] } }))
  assert.equal(incomplete.checks.decision, true)
  assert.equal(incomplete.checks.citations, false)
  assert.throws(() => validateSingleAnswer(data, { terms, review: { ...review,
    bankId: 'CSV-R3', conclusion: 'bank_evidence_present' } }), /no matching bank evidence/)
})

test('the comparison reports incomplete Polza billing without treating missing costs as zero', () => {
  const usage = { attempt: 1, ok: true, inputTokens: 100, outputTokens: 30, costRub: 0.015 }
  assert.equal(measureAttempts([usage]).providerCostRub, 0.015)
  const incomplete = measureAttempts([usage, { ...usage, costRub: null, attempt: 2 }])
  assert.equal(incomplete.providerCostRub, null)
  assert.equal(incomplete.providerCostRubReported, 0.015)
  assert.equal(incomplete.billedRequests, 1)
  assert.equal(incomplete.retries, 1)
})

test('the frozen documents support all six reference answers and expose two false Covered ETA forecasts', async () => {
  const { cases } = await loadQualityCases()
  for (const { id, data, expected } of cases) {
    assert(expected.due && expected.payableCents !== null && expected.invoiceSource && expected.deadlineSource)
    const invoice = data.sources.get(expected.invoiceSource)!
    const cutoff = data.sources.get(expected.deadlineSource)!
    assert.equal(deadlineMentions(cutoff.text, expected.due, data.files?.dateOrder).length, expected.dateOnly ? 1 : 2, id)
    assert(expected.grossCents !== null && expected.advanceCents !== null)
    assert(moneyMention(invoice.text, expected.grossCents), id)
    if (expected.advanceSource) assert(moneyMention(data.sources.get(expected.advanceSource)!.text, expected.advanceCents), id)
    const obligation = { status: 'known' as const, due: expected.due,
      payableCents: expected.payableCents, sources: [invoice.id, cutoff.id] }
    const question = { due: expected.due, id: expected.receiptId, memo: null }
    const verification = validateReview({
      id: expected.receiptId, bankId: expected.bankId,
      conclusion: expected.bankId ? 'bank_evidence_present' : 'no_bank_proof',
      sources: expected.reviewEvidence.map(group => group[0]), reason: 'Offline reference answer.',
    }, data, question)
    const finding = evaluateFinding(data, expected, {
      commitments: { obligation, grossCents: expected.grossCents, advanceCents: expected.advanceCents,
        deadlineSource: cutoff.id, invoiceSource: invoice.id, advanceSource: expected.advanceSource,
        memoSource: null, challengedId: null, reason: 'Offline reference answer.', dateOnly: expected.dateOnly },
      receipts: { claims: [], reason: 'Offline reference answer.' }, question, verification,
      requestOverlapMs: 0, generationOverlapMs: 0,
    })
    assert.deepEqual(Object.entries(finding.checks).filter(([, passed]) => !passed), [], id)
  }
  assert.deepEqual(cases.filter(row => row.expected.status !== 'covered' && etaBaseline(row) === 'covered')
    .map(row => row.id), ['wrong-reference', 'split'])
})

test('a Northstar replacement statement counts one booked €1,500 credit, with the exact reference', async () => {
  const invoiceName = 'northstar-invoice.pdf'
  const statementName = 'northstar-bank-confirmed.csv'
  const base = new URL('../cases/product-samples/', import.meta.url)
  const [invoice, statement] = await Promise.all([
    readFile(new URL(invoiceName, base)), readFile(new URL(statementName, base), 'utf8'),
  ])
  const payout = { id: 'po_demo_northstar_1500', amount: 150000, status: 'paid', arrival_date: '2026-11-27' }
  const payment = readFilePayment({ synthetic: true, invoiceName, statementName, invoiceBase64: invoice.toString('base64'),
    statement, payoutSnapshot: { source: 'synthetic_fixture', retrievedAt: '2026-11-27T00:00:00Z', payouts: [payout] } })
  const data = await parseFilePayment(payment, 'northstar-confirmed')
  const result = assess(data.bank, data.processor, { status: 'known', payableCents: 375000,
    due: '2026-11-27T00:00:00+01:00', sources: ['PDF-P1-L6', 'PDF-P1-L10'] }, data.meta.asOf)
  assert.equal(result.cashCents, 370000)
  assert.equal(result.gapCents, 5000)
  assert.deepEqual(result.bookedIds, ['CSV-R2', 'CSV-R3', 'CSV-R4', 'CSV-R5'])
  assert.equal(result.receipts[0].bankId, 'CSV-R5')
  assert.equal(data.bank.entries.find(row => row.id === 'CSV-R5')?.payoutId, payout.id)
})

test('two unapproved deadline proposals keep coverage unresolved', async () => {
  const data = await loadCase(fileURLToPath(new URL('../cases/deadline-dispute/', import.meta.url)))
  const assessment = assess(data.bank, data.processor, { status: 'unknown', sources: ['NA-SALES', 'NA-FIN'] }, data.meta.asOf)
  assert.equal(assessment.status, 'unknown')
  assert.equal(assessment.gapCents, null)
  assert.equal(assessment.due, null)
})
