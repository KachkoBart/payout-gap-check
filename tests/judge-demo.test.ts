import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { buildJudgeDemo } from '../scripts/export-judge-demo.ts'

test('the public judge demo reproduces the checked Cedar plan and recorded agent peak', async () => {
  const fixture = await buildJudgeDemo()
  assert.equal(fixture.plan.before.gapCents, 157500)
  assert.equal(fixture.plan.after.gapCents, 145000)
  assert.equal(fixture.plan.credit.id, 'CSV-R5')
  assert.equal(fixture.plan.credit.amountCents, 12500)
  assert.match(fixture.proposal.draft, /CSE-318 to 4:40 pm CET on 30 November 2026/)
  assert.deepEqual(fixture.replies.map(reply => reply.applies), [false, true])
  assert.equal(Math.max(...fixture.replay.timeline.map(point => point.agents)), 6)
  assert.equal(fixture.replay.timeline.at(-1)?.ready, 20)
  assert.deepEqual([...new Set(fixture.replay.timeline.map(point => point.capacity))], [1, 2, 3])
  assert.equal(fixture.replay.tasks.length, 20)
  assert.equal(fixture.replay.tasks[0].bankId, 'CSV-R5')
  const [pending, booked] = fixture.northstar.runs
  assert.deepEqual([pending.result.gapCents, booked.result.gapCents], [155000, 5000])
  assert.deepEqual([pending.bankRowId, booked.bankRowId], ['CSV-R5', 'CSV-R5'])
  assert.deepEqual(pending.invoiceMarks.map(mark => mark.id), ['PDF-P1-L10', 'PDF-P1-L6'])
  assert(pending.question.atMs > pending.invoiceAtMs && pending.result.elapsedMs > pending.question.atMs)
  assert(pending.attempts.some(attempt => attempt.stage === 'verification' && attempt.role === 'receipts'))
  const published = JSON.parse(await readFile(new URL('../docs/judge/scenario.json', import.meta.url), 'utf8'))
  assert.deepEqual(published, fixture)
  assert.equal('model' in published.replay, false)
  assert.equal('reportedCostRub' in published.replay, false)
})
