import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { assess } from '../src/cash.ts'
import { parseFilePayment, readFilePayment } from '../src/document-import.ts'
import { commitmentExcerpts, verificationExcerpts } from '../src/evidence-excerpts.ts'
import { validateCommitment, validateReview } from '../src/findings.ts'
import { makeRecording } from '../src/live-recording.ts'
import type { CompletedAudit } from '../src/live-recording.ts'
import { calculateCoverage } from '../src/local-check.ts'

const invoiceName = 'northstar-invoice.pdf'
const statementName = 'northstar-bank.csv'
const invoiceBase64 = (await readFile(new URL(`../cases/file-sample/${invoiceName}`, import.meta.url))).toString('base64')
const statement = await readFile(new URL(`../cases/file-sample/${statementName}`, import.meta.url), 'utf8')
const upload = { synthetic: true, invoiceName, invoiceBase64, statementName, statement }

test('a real PDF and CSV preserve citation records and exclude the pending credit', async () => {
  const data = await parseFilePayment(readFilePayment(upload), 'northstar')
  const line = (needle: string) => data.supplier.find(source => source.text.includes(needle))!.id
  const model = { status: 'known', totalCents: 375000, advanceCents: null, advanceSource: null,
    deadline: '2026-11-27T00:00:00+01:00', invoiceSource: line('Invoice total'), deadlineSource: line('Payment due'),
    supplierName: 'Northstar Cartons', supplierSource: line('Northstar Cartons'), uncertainties: [],
    memoSource: null, challengedId: null, reason: 'The invoice states a payment date with no time.' }
  const terms = validateCommitment(model, data)
  assert.equal(terms.dateOnly, true)
  assert.equal(terms.supplierName, 'Northstar Cartons')
  assert.equal(terms.advanceCents, 0)
  assert.throws(() => validateCommitment({ ...model, deadline: '2026-11-24T00:00:00+01:00', deadlineSource: line('Issued') }, data),
    /does not contain the deadline/)
  const result = assess(data.bank, data.processor, terms.obligation, data.meta.asOf)
  assert.equal(result.cashCents, 220000)
  assert.equal(result.gapCents, 155000)
  assert.equal(data.sources.get('CSV-R5')?.text.includes('Pending'), true)
  assert.equal(result.bookedIds.includes('CSV-R5'), false)
  assert(commitmentExcerpts(data, terms).some(row => row.id === model.invoiceSource && row.lines.flat().some(part => part.highlight)))
  assert.deepEqual(validateReview({ id: null, conclusion: 'statement_checked', bankId: null,
    sources: ['CSV-R5'], reason: 'The credit is pending.' }, data, { balance: true, id: null, due: result.due, memo: null }).sources,
  ['BANK-OPENING', 'CSV-R5'])
})

test('maps a semicolon export with debit and credit columns and a manual opening balance', async () => {
  const customs = ['D;Out;In', '25/11/2026;;780,00', '26/11/2026;1.150,00;'].join('\n')
  const payload = { ...upload, statement: customs, bookedOnly: true, columns: { date: 'D', debit: 'Out', credit: 'In' },
    opening: { date: '2026-11-24', amount: '2.000,00' } }
  const data = await parseFilePayment(readFilePayment(payload), 'mapped-statement')
  assert.equal(data.bank.snapshot.availableCents, 200000)
  assert.deepEqual(data.bank.entries.map(row => row.amountCents), [78000, -115000])
  await assert.rejects(parseFilePayment(readFilePayment({ ...payload, opening: null }), 'missing-balance'), /No running balance/)
  await assert.rejects(parseFilePayment(readFilePayment({ ...upload, statement: statement.replace('2630.00', '2631.00') }), 'bad-balance'),
    /Running balance disagrees/)
})

test('requires explicit confirmation for a statement without a booking status column', async () => {
  const payload = { ...upload, statement: 'Date,Amount,Balance\n2026-11-26,1500.00,2350.00' }
  for (const bookedOnly of [undefined, false, 'true']) {
    await assert.rejects(parseFilePayment(readFilePayment({ ...payload, bookedOnly }), 'unconfirmed'), /confirm.*only booked/i)
  }
  const data = await parseFilePayment(readFilePayment({ ...payload, bookedOnly: true }), 'confirmed')
  assert.equal(data.bank.entries[0].status, 'booked')
  assert.equal(data.bank.snapshot.availableCents, 85000)
  assert.equal(data.fileView?.index.statement.requiresBookedOnlyConfirmation, undefined)
})

test('loads a stored statusless statement but blocks coverage until booking is confirmed', async () => {
  const payment = readFilePayment({ ...upload, statement: 'Date,Amount,Balance\n2026-11-26,1500.00,2350.00' })
  const data = await parseFilePayment(payment, 'legacy', { allowLegacyStatusless: true })
  assert.equal(data.fileView?.index.statement.requiresBookedOnlyConfirmation, true)
  assert.throws(() => calculateCoverage(data, { amount: '3750.00', dueDate: '2026-11-27', dueTime: '' }), /confirm.*only booked/i)
})

test('keeps pending movements separate even with the booked-only confirmation', async () => {
  const data = await parseFilePayment(readFilePayment({ ...upload, bookedOnly: true }), 'booked-only-with-status')
  assert.equal(data.bank.entries.find(entry => entry.id === 'CSV-R5')?.status, 'pending')
  await assert.rejects(parseFilePayment(readFilePayment({ ...upload, bookedOnly: true,
    statement: 'Date,Amount,Balance,Status\n2026-11-26,1500.00,2350.00,' }), 'missing-status'), /Unrecognized booking status/)
})

test('rejects ambiguous local bank times and preserves both explicitly offset occurrences', async () => {
  const header = 'Date,Amount,Balance,Status'
  const payload = { ...upload, statement: `${header}\n2026-10-25T02:30,1500.00,2350.00,Booked` }
  await assert.rejects(parseFilePayment(readFilePayment(payload), 'ambiguous-bank-time'), /CSV row 2.*ambiguous/i)
  const distinct = await parseFilePayment(readFilePayment({ ...payload, statement: [header,
    '2026-10-25T02:30+01:00,100.00,2450.00,Booked',
    '2026-10-25T02:30+02:00,1500.00,2350.00,Booked',
  ].join('\n') }), 'offset-bank-times')
  assert.deepEqual(distinct.bank.entries.map(entry => entry.bookedAt), ['2026-10-25T02:30:00+02:00', '2026-10-25T02:30:00+01:00'])
})

test('rejects a local bank time that falls in a daylight saving gap', async () => {
  const payload = { ...upload, statement: 'Date,Amount,Balance,Status\n2026-03-29T02:30,1500.00,2350.00,Booked' }
  await assert.rejects(parseFilePayment(readFilePayment(payload), 'nonexistent-bank-time'), /CSV row 2.*does not exist/i)
})

test('rejects both kinds of daylight saving transition for manual due times', async () => {
  const payment = readFilePayment({ ...upload,
    statement: ['Date,Amount,Balance,Status', '2026-03-01,500.00,1350.00,Booked', '2026-11-26,1500.00,2850.00,Booked'].join('\n') })
  const data = await parseFilePayment(payment, 'manual-cutoff')
  const input = { amount: '3750.00', dueTime: '02:30' }
  assert.throws(() => calculateCoverage(data, { ...input, dueDate: '2026-10-25' }), /supplier due time.*ambiguous/i)
  assert.throws(() => calculateCoverage(data, { ...input, dueDate: '2026-03-29' }), /supplier due time.*does not exist/i)
  const regular = calculateCoverage(data, { ...input, dueDate: '2026-11-27' })
  assert.equal(regular.due, '2026-11-27T02:30:00+01:00')
})

test('rejects indistinguishable booked rows without dropping separate transaction IDs', async () => {
  const payload = { ...upload, opening: { date: '2026-11-24', amount: '850.00' } }
  const row = '2026-11-26,1500.00,Booked'
  const header = 'Date,Amount,Status'
  await assert.rejects(parseFilePayment(readFilePayment({ ...payload,
    statement: [header, row, row].join('\n') }), 'duplicate'), /rows 2 and 3.*indistinguishable/)
  const distinct = await parseFilePayment(readFilePayment({ ...payload,
    statement: [header + ',Transaction ID', row + ',tx_1', row + ',tx_2'].join('\n') }), 'distinct')
  assert.deepEqual(distinct.bank.entries.map(record => record.id), ['CSV-R2', 'CSV-R3'])
})

test('the bundled live replay can be reconstructed from the downloadable files alone', async () => {
  const audit = JSON.parse(await readFile(new URL('../evidence/pdf-csv/audit.json', import.meta.url), 'utf8')) as CompletedAudit
  const data = await parseFilePayment(readFilePayment(upload), audit.caseId)
  const replay = makeRecording(data, audit)
  assert.equal(replay.result.payableCents, 375000)
  assert.equal(replay.result.assessment.gapCents, 155000)
  assert(replay.result.overlapMs > 0)
  assert(replay.events.some(event => event.event === 'cash_gap.verify_receipt'))
  assert(verificationExcerpts(data, audit.agents.verification).some(row => row.id === 'CSV-R5' && row.label === 'Pending movement'))
})

test('document locations reference the original PDF page and CSV row', async () => {
  const data = await parseFilePayment(readFilePayment(upload), 'original-documents')
  const view = data.fileView!
  assert.deepEqual(view.pdf, Buffer.from(invoiceBase64, 'base64'))
  const due = view.index.invoice.citations.find(({ id }) => data.sources.get(id)?.text.startsWith('Payment due'))!
  const total = view.index.invoice.citations.find(({ id }) => data.sources.get(id)?.text.startsWith('Invoice total'))!
  assert.equal(due.page, 1)
  assert.equal(total.page, 1)
  assert(due.box.top < total.box.top)
  for (const { box } of [due, total]) {
    assert(box.left >= 0 && box.top >= 0 && box.width > 0 && box.height > 0)
    assert(box.left + box.width <= 1 && box.top + box.height <= 1)
  }
  const { statement: table } = view.index
  assert.equal(table.opening.rowId, 'CSV-R2')
  assert.deepEqual(table.rows.find(({ id }) => id === 'CSV-R3')?.cells,
    ['2026-11-26', 'Courier charge, first delivery', '-150.00', 'EUR', '2630.00', 'Booked'])
  assert.equal(table.rows.at(-1)?.status, 'pending')
})
