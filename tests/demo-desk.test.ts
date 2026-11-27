import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { assess } from '../src/cash.ts'
import type { Obligation } from '../src/cash.ts'
import { loadDemoCases } from '../src/demo-cases.ts'
import { makeRecording } from '../src/live-recording.ts'
import type { CompletedAudit } from '../src/live-recording.ts'

const cases = await loadDemoCases()

test('the case library has separate synthetic records and distinct reconciliation outcomes', () => {
  assert.equal(cases.size, 7)
  const fixtures = [
    { id: 'same-day-eta', due: '11:00', payableCents: 350000, gap: 72250, receipt: 'po_JR2711', kind: 'timing_unknown' },
    { id: 'split-credit', due: '15:00', payableCents: 400000, gap: 20800, receipt: 'po_LC2715', kind: 'bank_link_uncertain' },
    { id: 'returns-pressure', due: '17:30', payableCents: 650000, gap: 17200, receipt: 'po_VT2701', kind: 'booked_after_snapshot' },
    { id: 'deadline-dispute', due: null, payableCents: null, gap: null, receipt: 'po_NA2705', kind: 'booked_after_snapshot' },
  ]
  for (const fixture of fixtures) {
    const { data, recordCount } = cases.get(fixture.id)!
    assert(recordCount >= 13)
    assert(data.meta.synthetic)
    const obligation: Obligation = fixture.due === null ? { status: 'unknown', sources: ['NA-SALES', 'NA-FIN'] }
      : { status: 'known', due: `2026-11-27T${fixture.due}:00+01:00`, payableCents: fixture.payableCents!, sources: [] }
    const result = assess(data.bank, data.processor, obligation, data.meta.asOf)
    assert.equal(result.gapCents, fixture.gap, fixture.id)
    assert.equal(result.receipts.find(row => row.id === fixture.receipt)?.kind, fixture.kind, fixture.id)
  }
})

test('replay keeps the original Polza run ID, evidence and handoff time', async () => {
  const file = new URL('../evidence/live-polza/audit.json', import.meta.url)
  const audit = JSON.parse(await readFile(file, 'utf8')) as CompletedAudit
  const { data } = cases.get(audit.caseId)!
  const recording = makeRecording(data, audit)
  assert.equal(recording.runId, audit.runId)
  assert.equal(recording.result.assessment.gapCents, 200000)
  assert.equal(recording.result.overlapMs, audit.agents.requestOverlapMs)
  const handoff = 'cash_gap.verify_receipt'
  const question = recording.events.find(event => event.event === handoff)
  assert.equal(question?.atMs, audit.events.find(event => event.event === handoff)?.atMs)
  const originals = audit.events.filter(event => event.event === 'function_call.completed').map(event => event.atMs)
  const reads = recording.events.filter(event => event.event === 'cash_gap.evidence_loaded')
  assert.equal(reads.length, 3)
  assert.deepEqual(reads.map(event => event.atMs), originals)
  const proof = recording.events.find(event => event.event === 'cash_gap.verification_published')
  assert.equal(proof?.excerpts?.[0]?.id, 'RSV-614:notice')
})
