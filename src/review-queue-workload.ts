import { readFile } from 'node:fs/promises'
import type { ModelConfig } from './polza.ts'
import { ReviewBatch, queueTransport } from './review-queue.ts'
import { runSupplierReplyAgents } from './supplier-reply-agents.ts'
import { supplierProposal } from './supplier-reply.ts'
import { prepareFileImport } from './workspace.ts'

export const reviewDemoSize = 20
export const reviewDemoModel = 'openai/gpt-4.1-mini'
const original = '2026-11-30T16:00:00+01:00'

function invoicePdf(supplier: string, reference: string) {
  const lines = ['SYNTHETIC SUPPLIER INVOICE', supplier, `Invoice ${reference}`,
    'Payment due 30 November 2026 at 16:00 CET', 'Gross invoice total: EUR 1,690.00']
  const stream = `BT /F1 14 Tf 20 TL 50 780 Td ${lines.map(line => `(${line}) Tj`).join(' T* ')} ET\n`
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}endstream`]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const offset = pdf.length
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
    return String(offset).padStart(10, '0') + ' 00000 n \n'
  })
  return Buffer.from(pdf + `xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`).toString('base64')
}

export async function loadReviewWorkload() {
  const samples = new URL('../cases/product-samples/', import.meta.url)
  const statement = await readFile(new URL('alder-bank.csv', samples), 'utf8')
  const deadline = '2026-11-30T16:40:00+01:00'
  return Promise.all(Array.from({ length: reviewDemoSize }, async (_, index) => {
    const seq = String(index + 1).padStart(2, '0')
    const ref = `CSE-4${seq}`
    const supplier = `Synthetic supplier ${seq}`
    const { entry } = await prepareFileImport({ synthetic: true, supplier, invoiceName: `${ref}.pdf`,
      invoiceBase64: invoicePdf(supplier, ref), statementName: 'demo-bank.csv', statement }, `queue-${seq}`)
    const proposal = supplierProposal(entry, deadline)
    if (proposal?.invoice !== ref) throw new Error(`Synthetic invoice ${ref} could not be parsed.`)
    const confirms = index % 2 === 0
    return { entry, proposal, ref, confirms, text: confirms
      ? `We confirm invoice ${ref} is now due on 30 November 2026 at 16:40 CET. Thanks.`
      : `I can ask our accounts team about 16:40 CET on 30 November 2026 for invoice ${ref}. Please keep the original deadline for now.` }
  }))
}

type Workload = Awaited<ReturnType<typeof loadReviewWorkload>>

export function createReviewTrial(tasks: Workload, maxPairs: number, config: ModelConfig) {
  return new ReviewBatch(tasks.map(({ entry, proposal, ref, text, confirms }) => ({
    id: entry.caseId, label: ref, profile: entry.caseId, async run(context) {
      const reply = await runSupplierReplyAgents(entry, proposal, original, text, [],
        config, queueTransport(context), context.agents)
      const exact = reply.outcome === (confirms ? 'verified' : 'unconfirmed') && reply.finding?.bankId === 'CSV-R5'
      return { exact, outcome: reply.outcome, bankId: reply.finding?.bankId,
        costRub: reply.finding?.costRub ?? null, overlapMs: reply.finding?.requestOverlapMs,
        agentIds: reply.finding?.agentIds, loopIds: reply.finding?.loopIds }
    },
  })), maxPairs)
}

export function summarizeReviewTrial(state: ReturnType<ReturnType<typeof createReviewTrial>['snapshot']>) {
  const times = state.tasks.flatMap(task => task.status === 'ready' ? [task.finishedMs!] : []).sort((a, b) => a - b)
  const cost = state.tasks.flatMap(task => task.result?.costRub == null ? [] : [task.result.costRub])
  return { count: state.tasks.length, mode: state.maxPairs === 1 ? 'one-pair' : 'adaptive', ...state, exact: state.tasks.filter(task => task.result?.exact).length,
    firstReadyMs: times[0] ?? null, p95ReadyMs: times[Math.ceil(times.length * 0.95) - 1] ?? null,
    billedTasks: cost.length, reportedCostRub: cost.reduce((sum, value) => sum + value, 0) }
}
