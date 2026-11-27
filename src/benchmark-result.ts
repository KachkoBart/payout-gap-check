import type { RunMode } from './agents.ts'
import type { CompletedAudit } from './live-recording.ts'

export type BenchRun = {
  mode: RunMode
  wallMs: number
  audit: CompletedAudit
}

export type BenchAttempt = BenchRun | { mode: RunMode; wallMs: number; error: string }
export type BenchPair = { number: number; runs: BenchAttempt[] }

function median(values: number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b)
  if (!sorted.length) return null
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
}

function decision({ audit }: BenchRun) {
  const { assessment, agents } = audit
  const { commitments, verification, question } = agents
  return JSON.stringify({
    cashCents: assessment.cashCents, gapCents: assessment.gapCents, due: assessment.due,
    bookedIds: [...assessment.bookedIds].sort(),
    obligation: commitments.obligation.status === 'known' ? commitments.obligation.payableCents : null,
    grossCents: commitments.grossCents, advanceCents: commitments.advanceCents,
    invoiceSource: commitments.invoiceSource, advanceSource: commitments.advanceSource, deadlineSource: commitments.deadlineSource,
    verification: verification.conclusion, questionedId: question.id, verifiedBankId: verification.bankId,
    links: agents.receipts.claims.map(({ id, bankId }) => [id, bankId]).sort((a, b) => a[0]!.localeCompare(b[0]!)),
  })
}

export function summarizePairs(pairs: BenchPair[]) {
  const compared = pairs.flatMap(({ number, runs }) => {
    const parallel = runs.find(run => run.mode === 'parallel')
    const sequential = runs.find(run => run.mode === 'sequential')
    if (!parallel || !sequential || !('audit' in parallel) || !('audit' in sequential)) return []
    return [{
      number, order: runs.map(run => run.mode),
      parallelMs: parallel.wallMs, sequentialMs: sequential.wallMs,
      parallelId: parallel.audit.runId, sequentialId: sequential.audit.runId,
      parallelOverlapMs: parallel.audit.agents.requestOverlapMs, sequentialOverlapMs: sequential.audit.agents.requestOverlapMs,
      matchingDecision: decision(parallel) === decision(sequential),
    }]
  })
  const parallelMs = median(compared.map(pair => pair.parallelMs))
  const sequentialMs = median(compared.map(pair => pair.sequentialMs))
  return {
    compared, parallelMs, sequentialMs,
    reductionPct: parallelMs === null || sequentialMs === null || !sequentialMs ? null
      : 100 * (sequentialMs - parallelMs) / sequentialMs,
    fasterPairs: compared.filter(pair => pair.matchingDecision && pair.parallelMs < pair.sequentialMs).length,
    matchedPairs: compared.filter(pair => pair.matchingDecision).length,
    incompletePairs: pairs.length - compared.length,
  }
}

export type Benchmark = {
  runId: string
  caseId: string
  model: string
  startedAt: string
  sourceDigest: string
  pairs: BenchPair[]
  summary: ReturnType<typeof summarizePairs>
}
