import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { assess } from '../src/cash.ts'
import { commitmentExcerpts, reserveExcerpts } from '../src/evidence-excerpts.ts'
import { loadCase, timestamp } from '../src/evidence.ts'
import { moneyMention, reviewSchema, validateCommitment, validateReceipts, validateReview } from '../src/findings.ts'

const data = await loadCase('cases/weekend-restock')
const extracted = {
  status: 'known', deadline: '2026-11-27T15:00:00+01:00', deadlineSource: 'AMD-2741',
  totalCents: 560_000, invoiceSource: 'INV-2741', advanceCents: 60_000, advanceSource: 'DEP-2741',
  uncertainties: [], memoSource: 'MEMO-35', challengedId: 'RSV-614', reason: 'The accepted addendum supersedes the initial deadline.',
}
const claims = {
  claimsById: {
    po_AF2411: { type: 'payout', bankId: 'BK-116', basisSources: ['BK-116'] },
    po_AF2711: { type: 'payout', bankId: null, basisSources: [] },
    'RSV-614': { type: 'reserve', bankId: null, basisSources: ['RSV-614:notice'] },
  }, reason: 'The opening balance already includes the previous booking.',
}
const request = { id: 'RSV-614', due: extracted.deadline, memo: data.sources.get('MEMO-35')! }

test('restricts review citations to record IDs and rejects a filename as evidence', () => {
  const citations = reviewSchema(data, request).properties.sources as { items: { enum: string[] } }
  assert(citations.items.enum.includes('RSV-614:notice'))
  assert(!citations.items.enum.includes('processor.json'))
  assert(!citations.items.enum.includes('INV-2741'))
  assert.throws(() => validateReview({
    id: 'RSV-614', conclusion: 'processor_only', bankId: null, reason: 'Processor availability only',
    sources: ['RSV-614:notice', 'processor.json'],
  }, data, request), /Model cited invalid review evidence: processor\.json/)
})

test('a split payout cannot provide a single exact bank link in the handoff response', async () => {
  const split = await loadCase(fileURLToPath(new URL('../cases/split-credit/', import.meta.url)))
  const question = { id: 'po_LC2715', due: '2026-11-27T15:00:00+01:00', memo: null }
  const properties = reviewSchema(split, question).properties
  assert.deepEqual(properties.conclusion, { enum: ['no_bank_proof'] })
  assert.deepEqual(properties.bankId, { type: 'null' })
  const answer = { id: question.id, conclusion: 'no_bank_proof', bankId: null,
    sources: ['LC-12', 'LC-13'], reason: 'There are two distinct booked rows.' }
  assert.equal(validateReview(answer, split, question).bankId, null)
  assert.throws(() => validateReview({ ...answer, conclusion: 'bank_evidence_present', bankId: 'LC-12' }, split, question),
    /no matching bank evidence/)
})

test('highlights literal source passages for the amount, effective deadline and reserve', () => {
  const supplier = commitmentExcerpts(data, validateCommitment(extracted, data))
  const reserve = reserveExcerpts(data, validateReview({
    id: 'RSV-614', conclusion: 'processor_only', bankId: null, reason: 'Processor availability only',
    sources: ['RSV-614:notice'],
  }, data, request))
  const highlighted = (quotes: typeof supplier) => quotes.map(quote => quote.lines.flat()
    .filter(part => part.highlight).map(part => part.text))
  assert.deepEqual(highlighted(supplier), [['EUR 5,600.00'], ['EUR 600.00'], ['27 November 2026', '15:00']])
  assert(highlighted(reserve)[0].includes('This notice does not issue a payout or confirm a bank credit.'))
  for (const quote of [...supplier, ...reserve]) {
    const original = data.sources.get(quote.id)!.text
    for (const line of quote.lines) assert(original.includes(line.map(part => part.text).join('')))
  }
})

test('charges the documented amount less the advance, using the traceable amended deadline', () => {
  const finding = validateCommitment(extracted, data)
  assert.equal(finding.obligation.status, 'known')
  const result = assess(data.bank, data.processor, finding.obligation, data.meta.asOf)
  assert.equal(result.cashCents, 300000)
  assert.equal(result.gapCents, 200000)
  assert.equal(result.due, extracted.deadline)
  assert.deepEqual(result.bookedIds, ['BK-124', 'BK-125'])
})

test('rejects invented amounts, dates, source IDs and a mismatched UTC offset', () => {
  assert.throws(() => validateCommitment({ ...extracted, advanceCents: 65_000 }, data), /advance/)
  assert.throws(() => validateCommitment({ ...extracted, deadlineSource: 'INV-2741' }, data), /deadline/)
  assert.throws(() => validateCommitment({ ...extracted, invoiceSource: 'made-up' }, data), /invalid/)
  assert.throws(() => timestamp('2026-11-27T15:00:00+02:00', 'test', data.meta.timezone), /disagrees/)
  assert.throws(() => timestamp('2026-02-29T15:00:00+01:00', 'test', data.meta.timezone), /YYYY-MM-DD/)
})

test('an unapproved proposal and explicit foreign amounts cannot verify payment terms', async () => {
  const dispute = await loadCase('cases/deadline-dispute')
  const finding = validateCommitment({ ...extracted, deadline: '2026-11-27T14:00:00+01:00', deadlineSource: 'NA-SALES',
    invoiceSource: 'NA-INV', advanceSource: 'NA-DEP', memoSource: null, challengedId: null }, dispute)
  assert.deepEqual(finding.obligation, { status: 'unknown', sources: ['NA-SALES'] })
  assert.equal(moneyMention('Grand total USD 3,750.00', 375000, true), undefined)
  assert.equal(moneyMention('Grand total 3,750.00', 375000, true), '3,750.00')
})

test('rejects conflation of a reserve, a separate payout and a bank posting', () => {
  assert.equal(validateReceipts(claims, data).claims.length, 3)
  assert.throws(() => validateReceipts({ ...claims, claimsById: { ...claims.claimsById,
    'RSV-614': { ...claims.claimsById['RSV-614'], bankId: 'BK-116' },
  } }, data), /unsupported bank link/)
  assert.throws(() => validateReview({
    id: 'RSV-614', conclusion: 'bank_evidence_present', bankId: 'BK-116', reason: 'It pays', sources: ['BK-116'],
  }, data, request), /no matching bank evidence/)
  assert.equal(validateReview({
    id: 'RSV-614', conclusion: 'processor_only', bankId: null, reason: 'Processor availability only',
    sources: ['RSV-614', 'RSV-614:notice'],
  }, data, request).conclusion, 'processor_only')
  assert.equal(validateReview({
    id: 'RSV-614', conclusion: 'no_bank_proof', bankId: null, reason: 'Processor availability only',
    sources: ['RSV-614:notice'],
  }, data, request).conclusion, 'processor_only')
})
