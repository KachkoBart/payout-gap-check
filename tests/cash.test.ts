import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assess, assessReceipt, proveOverlap } from '../src/cash.ts'
import type { Bank, Obligation, Processor } from '../src/cash.ts'

const asOf = '2026-11-26T17:00:00+01:00'
const due = '2026-11-27T15:00:00+01:00'
const bank: Bank = {
  snapshot: { id: 'BANK-1', at: '2026-11-26T09:00:00+01:00', availableCents: 300_000 },
  entries: [],
}
const obligation: Obligation = { status: 'known', due, payableCents: 500_000, sources: ['TERM-1', 'TERM-2'] }
const processor: Processor = { payouts: [
  { id: 'P-1', amount: 600_000, status: 'in_transit', arrival_date: '2026-11-30' },
], reserves: [ { id: 'R-1', amount: 200_000, available_on: '2026-11-27' } ] }

test('a reserve release and an after-deadline payout leave a €2,000 confirmed-funds gap', () => {
  const result = assess(bank, processor, obligation, asOf)
  assert.equal(result.status, 'gap')
  assert.equal(result.gapCents, 200_000)
  assert.equal(result.forecast, 'no_indicated_credit_by_cutoff')
  assert.deepEqual(result.receipts.map(row => row.kind), ['after_cutoff', 'reserve_release'])
})

test('stays conditional when ETA is missing or has only a date on the due day', () => {
  for (const arrival_date of [null, '2026-11-27']) {
    const result = assess(bank, { ...processor, payouts: [{ ...processor.payouts[0], arrival_date }] }, obligation, asOf)
    assert.equal(result.gapCents, 200_000)
    assert.equal(result.forecast, 'timing_uncertain')
  }
})

test('excludes past unbooked ETAs from the provisional pre-cutoff receipts', () => {
  const result = assessReceipt({ ...processor.payouts[0], arrival_date: '2026-11-25' }, bank, due, asOf)
  assert.equal(result.kind, 'eta_passed')
})

test('does not calculate a point gap with conflicting supplier terms', () => {
  assert.equal(assess(bank, processor, { status: 'unknown', sources: ['TERM-1', 'TERM-2'] }, asOf).gapCents, null)
})

test('uses an exact payout reference and never re-adds a deposit included in the opening balance', () => {
  const entry = { id: 'MOV-1', bookedAt: bank.snapshot.at, status: 'booked' as const, amountCents: 600_000, payoutId: 'P-1' }
  const withEntry = { ...bank, entries: [entry] }
  assert.equal(assessReceipt(processor.payouts[0], withEntry, due, asOf).kind, 'included_in_snapshot')
  assert.equal(assess(withEntry, processor, obligation, asOf).gapCents, 200_000)
  assert.equal(assessReceipt(processor.payouts[0], { ...bank, entries: [{ ...entry, payoutId: 'P-9' }] }, due, asOf).bankId, null)
})

test('adds booked movements through the observation time once and ignores pending and later entries', () => {
  const entry = { id: 'MOV-1', bookedAt: '2026-11-26T15:30:00+01:00', status: 'booked' as const, amountCents: 270_000, payoutId: null }
  const result = assess({ ...bank, entries: [entry, entry,
    { ...entry, id: 'MOV-2', status: 'pending' },
    { ...entry, id: 'MOV-3', bookedAt: '2026-11-27T08:00:00+01:00' },
    { ...entry, id: 'MOV-4', amountCents: -15_000 },
  ] }, processor, obligation, asOf)
  assert.equal(result.cashCents, 555_000)
  assert.equal(result.status, 'covered')
  assert.deepEqual(result.bookedIds, ['MOV-1', 'MOV-4'])
})

test('does not accept two bank rows as proof of a single exact payout', () => {
  const entry = { id: 'MOV-1', bookedAt: bank.snapshot.at, status: 'booked' as const, amountCents: 600_000, payoutId: 'P-1' }
  const result = assessReceipt(processor.payouts[0], { ...bank, entries: [entry, { ...entry, id: 'MOV-2' }] }, due, asOf)
  assert.equal(result.kind, 'bank_link_uncertain')
})

test('requires overlap between successful model requests from distinct agents', () => {
  const a = { role: 'commitments' as const, stage: 'initial' as const, agentId: 'agent-1', loopId: 'loop-1', startMs: 34, endMs: 54, ok: true }
  const b = { ...a, role: 'receipts' as const, agentId: 'agent-2', loopId: 'loop-2', startMs: 49, endMs: 63 }
  assert.equal(proveOverlap([a,b]), 5)
  assert.equal(proveOverlap([a,{ ...b, startMs: 54 }]), 0)
  assert.equal(proveOverlap([a,{ ...b, ok: false }]), 0)
  assert.equal(proveOverlap([a,{ ...b, loopId: a.loopId }]), 0)
})
