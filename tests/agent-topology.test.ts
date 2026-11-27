import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { createAudit, runAgents } from '../src/agents.ts'
import type { RunMode } from '../src/agents.ts'
import { currentModel, evaluateFinding, loadQualityCases } from '../src/quality-eval.ts'

test('all topologies send matching Polza payloads with one or two real Mozaik agent IDs', async () => {
  delete process.env.MOZAIK_API_KEY
  delete process.env.MOZAIK_PROJECT_KEY
  process.env.MOZAIK_CREDENTIALS_FILE = join(tmpdir(), `cash-gap-topology-test-${randomUUID()}`)
  const { cases } = await loadQualityCases()
  const { data, expected } = cases.find(row => row.id === 'revised')!
  const answers: Record<string, object> = {
    commitments_initial: { status: 'known', deadline: expected.due, deadlineSource: expected.deadlineSource,
      totalCents: expected.grossCents, invoiceSource: expected.invoiceSource, advanceCents: 0, advanceSource: null,
      uncertainties: [], memoSource: null, challengedId: null, supplierName: null, supplierSource: null, reason: 'Approved addendum.' },
    receipts_initial: { claimsById: { [expected.receiptId]: { type: 'payout', bankId: expected.bankId, basisSources: ['CSV-R3'] } },
      statementSources: ['CSV-R3'], reason: 'Booked credit.' },
    receipts_verification: { id: expected.receiptId, conclusion: 'bank_evidence_present', bankId: expected.bankId,
      sources: ['CSV-R3'], reason: 'Matching booked credit.' },
  }
  const config = { apiKey: 'test-key', model: currentModel, timeoutMs: 2000 }
  const runs: { participants: 1 | 2; mode: RunMode }[] = [
    { participants: 1, mode: 'sequential' }, { participants: 2, mode: 'sequential' }, { participants: 2, mode: 'parallel' },
  ]
  let reference: [string, unknown][] | undefined
  for (const { participants, mode } of runs) {
    const bodies = new Map<string, unknown>()
    const transport: typeof fetch = async (_url, options) => {
      const body = JSON.parse(String(options?.body))
      const step = body.response_format.json_schema.name
      assert.equal(bodies.has(step), false)
      assert(answers[step])
      bodies.set(step, body)
      await wait(10)
      const chunk = { choices: [{ delta: { content: JSON.stringify(answers[step]) }, finish_reason: 'stop' }] }
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    }
    const audit = createAudit(data.meta.caseId, currentModel, mode)
    const result = await runAgents(data, config, audit, undefined, { participants, transport })
    assert(Object.values(evaluateFinding(data, expected, result).checks).every(Boolean))
    assert.equal(new Set(audit.attempts.map(row => row.agentId)).size, participants)
    assert.equal(new Set(audit.attempts.map(row => row.loopId)).size, 3)
    assert.equal(result.requestOverlapMs > 0, mode === 'parallel')
    const ordered = [...bodies].sort(([left], [right]) => left.localeCompare(right))
    assert.equal(ordered.length, 3)
    if (reference) assert.deepEqual(ordered, reference)
    else reference = ordered
  }
})
