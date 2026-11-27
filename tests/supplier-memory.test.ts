import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { recordSupplierFinding, supplierMemory } from '../src/supplier-reply.ts'
import type { DemoCase } from '../src/demo-cases.ts'
import { runSupplierReplyAgents } from '../src/supplier-reply-agents.ts'
import { loadQualityCases } from '../src/quality-eval.ts'

const from = '2026-11-30T16:00:00+01:00'
const to = '2026-11-30T16:40:00+01:00'
const proposal = { invoice: 'CSE-318', proposedDue: to, timezone: 'Europe/Belgrade' }
const confirmed = 'Thanks. We have agreed to extend invoice CSE-318. Payment is now due on 30 November 2026 at 16:40 CET.'
const decision = (text: string, quote = text, status = 'confirmed') =>
  recordSupplierFinding(proposal, from, text, { status, quote, reason: 'Checked the current reply.' })

test('an exact explicit reply still needs review before it can become a new deadline', () => {
  assert.equal(decision(confirmed).outcome, 'verified')
  assert.equal(decision(confirmed).proposedDue, to)
  for (const text of [
    confirmed.replace('CSE-318', 'AMP-206'),
    confirmed.replace('CSE-318', 'CSE-318-ALT'),
    confirmed.replace('16:40', '17:40'),
    confirmed.replace('16:40', '16:40 am'),
    confirmed.replace('CET', 'UTC+02:00'),
    confirmed.replace('2026', '2027'),
    confirmed + ' Only if dispatch approves it.',
    confirmed + ' Or we can do 17:00.',
    'Forwarded message: ' + confirmed,
    'They said "' + confirmed + '" yesterday.',
  ]) assert.equal(decision(text).outcome, 'unconfirmed', text)
  assert.equal(decision(confirmed + ' Please use the old deadline for now.', confirmed).outcome, 'unconfirmed')
  assert.equal(decision('Please keep the old deadline', confirmed).outcome, 'unconfirmed')
  assert.equal(decision(confirmed, confirmed, 'tentative').outcome, 'unconfirmed')
  assert.equal(decision(confirmed.replace('16:40 CET', '4:40 pm CET')).outcome, 'verified')
  assert.equal(decision(confirmed.replace('16:40 CET', '16:40 UTC+01:00')).outcome, 'verified')
})

test('supplier memory uses identity and keeps only the current file version for each invoice', () => {
  const payment = (caseId: string, supplierProfileId: string, text: string,
    previousCaseId?: string): DemoCase => ({
    caseId, supplierProfileId, previousCaseId, supplier: 'Same display name',
    deadlineReplies: [{ ...decision(confirmed), text }],
  }) as DemoCase
  const first = payment('cedar-invoice-one', 'profile-cedar', 'Old copy')
  const version = payment('cedar-invoice-one-v2', 'profile-cedar', 'Current Cedar', first.caseId)
  const another = payment('cedar-invoice-two', 'profile-cedar', 'Other Cedar invoice')
  const alder = payment('alder-invoice-one', 'profile-alder', 'Only Alder')
  const all = [first, version, another, alder]
  assert.deepEqual(supplierMemory(version, all).map(item => item.text).sort(), ['Current Cedar', 'Other Cedar invoice'])
  assert.deepEqual(supplierMemory(alder, all).map(item => item.text), ['Only Alder'])
})

test('the two reviewer requests overlap and receive separate evidence', async () => {
  delete process.env.MOZAIK_API_KEY
  delete process.env.MOZAIK_PROJECT_KEY
  process.env.MOZAIK_CREDENTIALS_FILE = join(tmpdir(), `reply-review-test-${randomUUID()}`)
  const { cases } = await loadQualityCases()
  const entry = { supplier: 'Cedar', data: cases.find(row => row.id === 'revised')!.data } as DemoCase
  const previous = { ...decision(confirmed), text: 'Cedar sample context.' }
  const roles = new Set<string>()
  const transport: typeof fetch = async (_url, options) => {
    const body = JSON.parse(String(options?.body))
    const role = body.response_format.json_schema.name
    roles.add(role)
    const prompt = JSON.parse(body.messages[1].content)
    const isSupplier = role === 'commitments_initial'
    if (isSupplier) {
      assert.equal(prompt.CURRENT_REPLY, confirmed)
      assert.deepEqual(prompt.earlierReplies.map((item: { text: string }) => item.text), [previous.text])
      assert.equal('bank' in prompt, false)
    } else {
      assert.equal('earlierReplies' in prompt, false)
      assert.equal('CURRENT_REPLY' in prompt, false)
    }
    await wait(20)
    const answer = isSupplier ? { status: 'confirmed', quote: confirmed, reason: 'Explicit assent to this cutoff.' }
      : { bankId: 'CSV-R3', scope: 'observation_ends_earlier' }
    const chunk = { choices: [{ delta: { content: JSON.stringify(answer) }, finish_reason: 'stop' }] }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
  }
  const review = await runSupplierReplyAgents(entry, proposal, from, confirmed, [previous],
    { apiKey: 'test-key', model: 'openai/gpt-4.1-mini', timeoutMs: 1500 }, transport)
  assert.equal(review.outcome, 'verified')
  assert.equal(review.finding?.memoryCount, 1)
  assert.equal(new Set(review.finding?.agentIds).size, 2)
  assert.equal(new Set(review.finding?.loopIds).size, 2)
  assert(review.finding!.requestOverlapMs > 0)
  assert.deepEqual([...roles].sort(), ['commitments_initial', 'receipts_initial'])
})
