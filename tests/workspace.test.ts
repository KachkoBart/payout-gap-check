import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import type { DemoCase } from '../src/demo-cases.ts'
import { readCaseDocuments } from '../src/evidence.ts'
import { calculateCoverage, loadLocalChecks, saveLocalCheck } from '../src/local-check.ts'
import { activePayments, loadWorkspace, paymentSummary, prepareFileImport, prepareFileRevision, prepareImport, saveImport } from '../src/workspace.ts'

const documents = await readCaseDocuments(fileURLToPath(new URL('../cases/weekend-restock/', import.meta.url)))
const payload = { supplier: 'Harbor Boxworks', title: 'Synthetic import', plannedDate: '2026-11-27', synthetic: true, documents }

test('valid imports retain their identity, planned date and evidence after reload', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'payout-workspace-'))
  try {
    const prepared = prepareImport(payload)
    assert.match(prepared.entry.caseId, /^payment-/)
    assert.notEqual(prepared.entry.caseId, 'weekend-restock')
    await saveImport(directory, prepared)
    const cases = new Map<string, DemoCase>()
    await loadWorkspace(directory, cases)
    const payment = cases.get(prepared.entry.caseId)!
    assert.equal(payment.data.meta.caseId, prepared.entry.caseId)
    assert.equal(paymentSummary(payment).date, '2026-11-27')
    assert.equal(paymentSummary(payment).result, null)
    assert.deepEqual([...payment.data.sources], [...prepared.entry.data.sources])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('imports reject real-data markers, incomplete or malformed documents and invalid calendar dates', () => {
  assert.throws(() => prepareImport({ ...payload, synthetic: false }), /Confirm that every document is synthetic/)
  assert.throws(() => prepareImport({ ...payload, plannedDate: '2026-02-30' }), /YYYY-MM-DD/)
  assert.throws(() => prepareImport({ ...payload, documents: { ...documents, 'supplier.txt': undefined } }), /supplier.txt/)
  assert.throws(() => prepareImport({ ...payload, documents: { ...documents, 'bank.json': '{' } }), /bank.json.*valid JSON/)
  const header = JSON.parse(documents['case.json'])
  assert.throws(() => prepareImport({ ...payload, documents: { ...documents,
    'case.json': JSON.stringify({ ...header, synthetic: false }) } }), /marked synthetic/)
})

test('a standalone coverage check survives reopening with the same statement evidence', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'payout-check-'))
  const invoice = await readFile(new URL('../cases/file-sample/northstar-invoice.pdf', import.meta.url))
  const statement = await readFile(new URL('../cases/file-sample/northstar-bank.csv', import.meta.url), 'utf8')
  const { entry } = await prepareFileImport({ synthetic: true, invoiceName: 'invoice.pdf', invoiceBase64: invoice.toString('base64'),
    statementName: 'bank.csv', statement })
  try {
    const amount = { amount: '3,750.00', dueDate: '2026-11-27', dueTime: '' }
    const first = calculateCoverage(entry.data, amount)
    assert.equal(first.cashCents, 220000)
    assert.equal(first.gapCents, 155000)
    assert(first.bankSources.includes('CSV-R4'))
    assert(!first.bankSources.includes('CSV-R5'))
    assert.throws(() => calculateCoverage(entry.data, { ...amount, dueDate: '2026-02-30' }), /YYYY-MM-DD/)
    assert.throws(() => calculateCoverage(entry.data, { ...amount, amount: '-3.00' }), /greater than zero/)
    await saveLocalCheck(directory, entry.caseId, first)
    assert.deepEqual((await loadLocalChecks(directory, [entry])).get(entry.caseId), first)
    const updated = calculateCoverage(entry.data, { ...amount, amount: '2,100.00' })
    await saveLocalCheck(directory, entry.caseId, updated)
    const saved = (await loadLocalChecks(directory, [entry])).get(entry.caseId)!
    const summary = paymentSummary(entry, undefined, saved)
    assert.equal(summary.result?.kind, 'local')
    assert.equal(summary.result?.status, 'covered')
    assert.equal(summary.agentRunId, null)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('changing a statement retains old evidence and only the current version shows in the calendar', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'payout-revision-'))
  const sample = (name: string) => new URL(`../cases/product-samples/${name}`, import.meta.url)
  try {
    const invoice = await readFile(sample('northstar-invoice.pdf'))
    const statementName = 'northstar-bank-pending.csv'
    const statement = await readFile(sample(statementName), 'utf8')
    const payout = { id: 'po_demo_northstar_1500', amount: 150000, status: 'in_transit' as const, arrival_date: '2026-11-27' }
    const snapshot = { source: 'synthetic_fixture' as const, retrievedAt: '2026-11-27T00:00:00Z', payouts: [payout] }
    const files = { synthetic: true, invoiceName: 'invoice.pdf', invoiceBase64: invoice.toString('base64'), statementName, statement }
    const forged = await prepareFileImport({ ...files, payoutSnapshot: { ...snapshot, source: 'stripe_sandbox' } })
    assert.equal(forged.entry.data.payoutSnapshot, undefined)
    const original = await prepareFileImport(files, undefined, { payoutSnapshot: snapshot })
    await saveImport(directory, original)
    assert.equal(await prepareFileRevision(directory, original.entry, {
      payoutSnapshot: { ...snapshot, retrievedAt: '2026-11-28T00:00:00Z', payouts: [{ ...payout, failureCode: null }] },
    }), null)
    const input = { amount: '3750.00', dueDate: '2026-11-27', dueTime: '' }
    const before = calculateCoverage(original.entry.data, input)
    const revised = await prepareFileRevision(directory, original.entry, { statementName: 'northstar-bank-confirmed.csv',
      statement: await readFile(sample('northstar-bank-confirmed.csv'), 'utf8') }, paymentSummary(original.entry, undefined, before).result)
    assert(revised)
    await saveImport(directory, revised)
    const persisted = new Map<string, DemoCase>()
    await loadWorkspace(directory, persisted)
    assert.deepEqual(activePayments([...persisted.values()]).map(entry => entry.caseId), [revised.entry.caseId])
    const after = paymentSummary(persisted.get(revised.entry.caseId)!).result
    assert(after)
    assert.equal(before.gapCents, 155000)
    assert.equal(before.receipts[0].bankId, null)
    assert.equal(after.gapCents, 5000)
    assert.equal(after.receipts[0].bankId, 'CSV-R5')
    assert.equal(after.kind, 'statement')
    assert.equal(after.due, before.due)
    assert.equal(after.payableCents, before.payableCents)
    assert.equal(paymentSummary(persisted.get(original.entry.caseId)!).result, null)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
