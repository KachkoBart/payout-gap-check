import type { AgentResult, Audit } from './agents.ts'
import type { assess } from './cash.ts'
import type { CaseData } from './evidence.ts'
import { commitmentExcerpts, verificationExcerpts } from './evidence-excerpts.ts'
import type { EvidenceExcerpt } from './evidence-excerpts.ts'
import type { CommitmentFinding, ReviewFinding } from './findings.ts'

export type CompletedAudit = Audit & { agents: AgentResult; assessment: ReturnType<typeof assess> }
export type Recording = ReturnType<typeof makeRecording>
type DeskEvent = Audit['events'][number] & { excerpts?: EvidenceExcerpt[] }

const visible = new Set([
  'cash_gap.evidence_loaded', 'cash_gap.commitments_published', 'cash_gap.receipts_published',
  'cash_gap.verify_receipt', 'cash_gap.verification_published',
])

export function projectEvents(data: CaseData, events: Audit['events'], legacy = false): DeskEvent[] {
  return events.flatMap(event => {
    if (event.event === 'function_call.completed' && legacy && event.role) {
      const supplier = event.role === 'commitments'
      const sources = supplier ? data.supplier : [...data.sources.values()].filter(source => !data.supplier.includes(source))
      // The legacy audit records tool completion and loop identity. Its role-scoped tools are fixed.
      return [{ ...event, event: 'cash_gap.evidence_loaded', detail: {
        tool: supplier ? 'read_supplier_documents' : 'read_bank_and_processor',
        sourceIds: sources.map(source => source.id),
      } }]
    }
    if (!visible.has(event.event)) return []
    if (event.event === 'cash_gap.commitments_published') {
      return [{ ...event, excerpts: commitmentExcerpts(data, event.detail as CommitmentFinding) }]
    }
    if (event.event === 'cash_gap.verification_published') {
      return [{ ...event, excerpts: verificationExcerpts(data, event.detail as ReviewFinding) }]
    }
    return [event]
  })
}

export function projectAttempts(attempts: Audit['attempts']) {
  return attempts.map(({ role, stage, attempt, startMs, endMs, firstTokenMs, ok }) => ({
    role, stage, attempt, startMs, endMs, firstTokenMs, ok,
  }))
}

export function makeRecording(data: CaseData, audit: CompletedAudit) {
  const { runId, startedAt, model, agents, assessment } = audit
  const caseId = data.meta.caseId
  const legacy = !audit.events.some(event => event.event === 'cash_gap.evidence_loaded')
  const events = projectEvents(data, audit.events, legacy)
  const elapsedMs = Math.max(0, ...audit.events.map(event => event.atMs), ...audit.attempts.map(attempt => attempt.endMs))
  const obligation = agents.commitments.obligation
  return {
    runId, caseId, startedAt, model, mode: audit.mode ?? 'parallel', sources: [...data.sources.values()], events,
    bank: data.bank, processor: data.processor, files: data.files, payoutSnapshot: data.payoutSnapshot,
    attempts: projectAttempts(audit.attempts),
    result: { runId, mode: audit.mode ?? 'parallel', assessment, elapsedMs, overlapMs: agents.requestOverlapMs,
      dateOnly: agents.commitments.dateOnly, supplierName: agents.commitments.supplierName,
      tokenOverlapMs: agents.generationOverlapMs, payableCents: obligation.status === 'known' ? obligation.payableCents : null },
  }
}
