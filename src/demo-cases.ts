import { fileURLToPath } from 'node:url'
import { loadCase } from './evidence.ts'
import type { CaseData } from './evidence.ts'
import type { calculateStatementCoverage } from './local-check.ts'
import type { SupplierDeadlineReply } from './supplier-reply.ts'

export type DemoCase = {
  caseId: string
  title: string
  category: string
  description: string
  shop: string
  recordCount: number
  supplier: string
  plannedDate: string | null
  previousCaseId?: string
  rootCaseId?: string
  updatedAt?: string
  sampleKey?: string
  supplierProfileId?: string
  statementCheck?: ReturnType<typeof calculateStatementCoverage>
  deadlineReplies?: SupplierDeadlineReply[]
  data: CaseData
}

const catalog = [
  { path: 'weekend-restock', supplier: 'Harbor Boxworks', plannedDate: '2026-11-27', title: 'The reserve trap', category: 'Reserve release', description: 'A supplier moves the deadline forward. The shop expects a €2,000 reserve release to reach its bank before Friday.' },
  { path: 'same-day-eta', supplier: 'Montrose Papers', plannedDate: '2026-11-27', title: 'The 11 a.m. cutoff', category: 'Payout timing', description: 'The processor gives an arrival date for a payout. The supplier needs cash before 11:00 on that same day.' },
  { path: 'split-credit', supplier: 'Copperlane Jars', plannedDate: '2026-11-27', title: 'The split settlement', category: 'Bank reconciliation', description: 'Two bank entries carry the same payout reference. The bookkeeper needs to know what is already available and whether the whole payout can be reconciled.' },
  { path: 'returns-pressure', supplier: 'Madrigal Weaving', plannedDate: '2026-11-27', title: 'Returns before restock', category: 'Cash movements', description: 'A confirmed payout gives the shop breathing room. Refunds and a courier debit land before a second delivery is due.' },
  { path: 'deadline-dispute', supplier: 'Birch Press', plannedDate: null, title: 'Two deadlines, no agreement', category: 'Conflicting terms', description: 'Sales and bank evidence are intact, but two supplier contacts give conflicting payment cutoffs.' },
  { path: 'holdout/label-supply-sept-credit', supplier: 'Bramble Etch Works', plannedDate: '2026-09-18', title: 'Labels with bank proof', category: 'Matched payout', description: 'A label shop expects a payout. The bank export carries a booked credit with an exact reference and matching amount.' },
  { path: 'holdout/label-supply-sept-unknown', supplier: 'Bramble Etch Works', plannedDate: '2026-09-18', title: 'Labels without bank proof', category: 'Missing reference', description: 'The paired label-shop case has similar amounts and dates. The bank does not provide the exact reference required to confirm the payout.' },
]

export async function loadDemoCases(): Promise<Map<string, DemoCase>> {
  const cases = await Promise.all(catalog.map(async ({ path, ...display }) => {
    const data = await loadCase(fileURLToPath(new URL(`../cases/${path}/`, import.meta.url)))
    return { ...display, caseId: data.meta.caseId, shop: data.meta.shop, recordCount: data.sources.size, data }
  }))
  return new Map(cases.map(entry => [entry.caseId, entry]))
}
