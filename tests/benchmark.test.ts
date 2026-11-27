import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { summarizePairs } from '../src/benchmark-result.ts'
import type { Benchmark } from '../src/benchmark-result.ts'

const file = new URL('../evidence/benchmark/comparison.json', import.meta.url)
const evidence = JSON.parse(await readFile(file, 'utf8')) as Benchmark

test('the bundled timing verdict comes from six live audits with three requests per run', () => {
  assert.deepEqual(summarizePairs(evidence.pairs), evidence.summary)
  assert.equal(evidence.summary.matchedPairs, 3)
  assert.equal(evidence.summary.fasterPairs, 3)
  for (const pair of evidence.pairs) {
    for (const run of pair.runs) {
      assert('audit' in run)
      const { audit, mode } = run
      const initial = audit.attempts.filter(attempt => attempt.stage === 'initial')
      assert.equal(audit.mode, mode)
      assert.equal(audit.model, evidence.model)
      assert.equal(audit.caseId, evidence.caseId)
      assert.equal(audit.assessment.gapCents, 200_000)
      assert.equal(audit.attempts.length, 3)
      assert(audit.attempts.every(attempt => attempt.ok && attempt.providerRequestId))
      assert.equal(new Set(initial.map(attempt => attempt.agentId)).size, 2)
      assert.equal(new Set(initial.map(attempt => attempt.loopId)).size, 2)
      const overlap = Math.min(...initial.map(attempt => attempt.endMs)) - Math.max(...initial.map(attempt => attempt.startMs))
      assert.equal(overlap > 0, mode === 'parallel')
      assert.equal(Math.max(overlap, 0), audit.agents.requestOverlapMs)
    }
  }
})

test('a fast run does not count as a win when its verified decision differs', () => {
  const [pair] = structuredClone(evidence.pairs)
  const parallel = pair.runs.find(run => run.mode === 'parallel')
  assert(parallel && 'audit' in parallel)
  parallel.audit.assessment.gapCents = 99_000
  const summary = summarizePairs([pair])
  assert.equal(summary.matchedPairs, 0)
  assert.equal(summary.fasterPairs, 0)
  assert.equal(summarizePairs([{ number: 1, runs: [parallel] }]).incompletePairs, 1)
})
