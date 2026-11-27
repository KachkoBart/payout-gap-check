import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assess, toMinor } from './cash.ts'
import type { DemoCase } from './demo-cases.ts'
import { parseFilePayment, readFilePayment, readPayoutSnapshot } from './document-import.ts'
import type { FilePayment } from './document-import.ts'
import { calendarDate, caseDocumentNames, parseCaseDocuments } from './evidence.ts'
import type { CaseDocuments, PayoutSnapshot } from './evidence.ts'
import type { Recording } from './live-recording.ts'
import { calculateStatementCoverage, readCoverageDeadline } from './local-check.ts'
import type { LocalCheck } from './local-check.ts'
import { alderSampleKey, cedarSampleKey, supplierIdentity, supplierProposal } from './supplier-reply.ts'
import type { SupplierDeadlineReply } from './supplier-reply.ts'

export const importLimit = 1500 * 1024
const storedName = /^payment-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/

type PaymentImport = { supplier: string; title: string; plannedDate: string | null; synthetic: true; documents: CaseDocuments }
type StoredFilePayment = FilePayment & { statementTerms?: unknown; deadlineReplies?: SupplierDeadlineReply[]; supplierProfileId?: string }
type SavedPayment = { payment: PaymentImport | StoredFilePayment; entry: DemoCase }

function object(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Expected a document bundle.')
  return input as Record<string, unknown>
}

function label(input: unknown, name: string, limit: number) {
  const value = typeof input === 'string' ? input.trim() : ''
  if (!value || value.length > limit || /[\r\n\0]/.test(value)) throw new Error(`${name} must be 1–${limit} characters on one line.`)
  return value
}

function readImport(input: unknown): PaymentImport {
  const row = object(input)
  if (row.synthetic !== true) throw new Error('Confirm that every document is synthetic.')
  const docs = object(row.documents)
  const documents = {} as CaseDocuments
  for (const name of caseDocumentNames) {
    const value = docs[name]
    if (typeof value !== 'string' || /[\0\uFFFD]/.test(value)) throw new Error(`Upload a UTF-8 ${name} file.`)
    if (Buffer.byteLength(value) > 32 * 1024) throw new Error(`${name} exceeds 32 KB.`)
    documents[name] = value
  }
  return {
    supplier: label(row.supplier, 'Supplier', 80), title: label(row.title, 'Payment title', 100),
    plannedDate: row.plannedDate === '' || row.plannedDate === null ? null : calendarDate(row.plannedDate, 'planned date'),
    synthetic: true, documents,
  }
}

function materialize(payment: PaymentImport, caseId: string): DemoCase {
  const { documents, supplier, title, plannedDate } = payment
  const data = parseCaseDocuments(documents)
  if (data.meta.shop.length > 100) throw new Error('Shop name in case.json is limited to 100 characters.')
  if (data.sources.size > 40 || [...data.sources.values()].some(source => source.text.length > 2000)) {
    throw new Error('Use at most 40 evidence records, with at most 2,000 characters per record.')
  }
  data.meta.caseId = caseId
  return { caseId, supplier, title, plannedDate, shop: data.meta.shop, recordCount: data.sources.size, data,
    category: 'Imported payment', description: 'Synthetic documents added from the payment workspace.' }
}

async function fileEntry(payment: StoredFilePayment, caseId: string, allowLegacyStatusless = false): Promise<DemoCase> {
  const data = await parseFilePayment(payment, caseId, { allowLegacyStatusless })
  const { supplier, title, plannedDate, previousCaseId, rootCaseId, updatedAt, sampleKey } = payment
  const statementCheck = payment.statementTerms && updatedAt && !needsStatementConfirmation(data)
    ? calculateStatementCoverage(data, payment.statementTerms, updatedAt) : undefined
  return { caseId, supplier, title, plannedDate, previousCaseId, rootCaseId, updatedAt, sampleKey, statementCheck,
    deadlineReplies: payment.deadlineReplies, supplierProfileId: payment.supplierProfileId,
    shop: data.meta.shop, recordCount: data.sources.size, data,
    category: 'PDF + CSV', description: 'An invoice and a bank statement uploaded for a cash coverage check.' }
}

export async function loadWorkspace(directory: string, cases: Map<string, DemoCase>) {
  const files = await readdir(directory, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  for (const file of files) {
    if (!file.isFile() || !storedName.test(file.name)) continue
    try {
      const caseId = file.name.slice(0, -5)
      const stored = object(JSON.parse(await readFile(join(directory, file.name), 'utf8')))
      const entry = stored.format === 'pdf-csv' ? await fileEntry(readStoredFiles(stored), caseId, true) : materialize(readImport(stored), caseId)
      cases.set(caseId, entry)
    } catch (error) {
      console.error(`Cannot load synthetic payment ${file.name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

export function prepareImport(input: unknown) {
  const payment = readImport(input)
  return { payment, entry: materialize(payment, `payment-${randomUUID()}`) }
}

function readStoredFiles(stored: Record<string, unknown>): StoredFilePayment {
  return { ...readFilePayment(stored),
    previousCaseId: typeof stored.previousCaseId === 'string' && storedName.test(stored.previousCaseId + '.json') ? stored.previousCaseId : undefined,
    rootCaseId: typeof stored.rootCaseId === 'string' && storedName.test(stored.rootCaseId + '.json') ? stored.rootCaseId : undefined,
    updatedAt: typeof stored.updatedAt === 'string' ? stored.updatedAt : undefined,
    sampleKey: typeof stored.sampleKey === 'string' ? stored.sampleKey : undefined,
    statementTerms: stored.statementTerms,
    deadlineReplies: Array.isArray(stored.deadlineReplies) ? stored.deadlineReplies as SupplierDeadlineReply[] : undefined,
    supplierProfileId: typeof stored.supplierProfileId === 'string' ? stored.supplierProfileId : undefined,
  }
}

export async function prepareFileImport(input: unknown, caseId = `payment-${randomUUID()}`, trusted?: {
  payoutSnapshot?: PayoutSnapshot; sampleKey?: string; supplierProfileId?: string }): Promise<SavedPayment> {
  const payment: StoredFilePayment = readFilePayment({ ...object(input), payoutSnapshot: trusted?.payoutSnapshot })
  payment.sampleKey = trusted?.sampleKey
  payment.supplierProfileId = trusted?.supplierProfileId
  return { payment, entry: await fileEntry(payment, caseId) }
}

export function activePayments(entries: DemoCase[]) {
  const replaced = new Set(entries.map(entry => entry.previousCaseId))
  return entries.filter(entry => !replaced.has(entry.caseId))
}

export async function prepareFileRevision(directory: string, previous: DemoCase,
  changes: { statementName?: string; statement?: string; payoutSnapshot?: PayoutSnapshot; bookedOnly?: boolean;
    supplierReply?: SupplierDeadlineReply; replaceLastReply?: boolean },
  reuse?: NonNullable<ReturnType<typeof paymentSummary>['result']> | null,
): Promise<SavedPayment | null> {
  const saved = JSON.parse(await readFile(join(directory, `${previous.caseId}.json`), 'utf8'))
  const statementName = changes.statementName ?? saved.statementName
  const statement = changes.statement ?? saved.statement
  const bookedOnly = changes.statement !== undefined ? changes.bookedOnly === true : saved.bookedOnly === true
  const snapshot = changes.payoutSnapshot ? readPayoutSnapshot(changes.payoutSnapshot) : saved.payoutSnapshot
  if (!changes.supplierReply && statement === saved.statement && bookedOnly === (saved.bookedOnly === true) &&
    snapshot?.source === saved.payoutSnapshot?.source && JSON.stringify(snapshot?.payouts) === JSON.stringify(saved.payoutSnapshot?.payouts)) return null
  const payment = readStoredFiles({ ...saved, statementName, statement, bookedOnly, payoutSnapshot: snapshot,
    deadlineReplies: changes.supplierReply
      ? [...(changes.replaceLastReply ? previous.deadlineReplies!.slice(0, -1) : previous.deadlineReplies ?? []), changes.supplierReply]
      : previous.deadlineReplies,
    previousCaseId: previous.caseId, rootCaseId: previous.rootCaseId ?? previous.caseId, updatedAt: new Date().toISOString(),
    statementTerms: reuse ? { payableCents: reuse.payableCents, due: reuse.due, dateOnly: reuse.dateOnly === true,
      origin: reuse.kind === 'statement' ? reuse.origin : reuse.kind,
      invoiceSource: 'invoiceSource' in reuse ? reuse.invoiceSource : undefined } : undefined })
  const entry = await fileEntry(payment, `payment-${randomUUID()}`, changes.statement === undefined)
  if ((reuse || (changes.statement !== undefined && !changes.payoutSnapshot)) &&
    Date.parse(entry.data.meta.asOf) < Date.parse(previous.data.meta.asOf)) {
    throw new Error('This statement ends before the current one. Export through the latest booked movement.')
  }
  return { payment, entry }
}

export async function saveImport(directory: string, { payment, entry }: SavedPayment) {
  await mkdir(directory, { recursive: true })
  const destination = join(directory, `${entry.caseId}.json`)
  await writeFile(destination + '.tmp', JSON.stringify(payment) + '\n', { flag: 'wx' })
  await rename(destination + '.tmp', destination)
}

export function needsStatementConfirmation(data: DemoCase['data']) {
  return Boolean(data.fileView?.index.statement.requiresBookedOnlyConfirmation)
}

export function paymentSummary(entry: DemoCase, run?: Recording, local?: LocalCheck) {
  const { caseId, title, category, description, shop, recordCount, supplier, plannedDate } = entry
  const agent = run?.result
  const reported = agent ? { kind: 'agent' as const, due: agent.assessment.due, status: agent.assessment.status,
    cashCents: agent.assessment.cashCents, gapCents: agent.assessment.gapCents, payableCents: agent.payableCents,
    dateOnly: agent.dateOnly, bankSources: [entry.data.bank.snapshot.id, ...agent.assessment.bookedIds],
    receipts: agent.assessment.receipts, invoiceSource: run?.events.find(event =>
      event.event === 'cash_gap.commitments_published')?.excerpts?.find(excerpt => excerpt.label === 'Invoice total')?.id } : null
  const reused = entry.statementCheck
  const hasApprovedDeadline = entry.deadlineReplies?.some(reply => reply.outcome === 'accepted')
  const checked = local && (!reused || (!hasApprovedDeadline && local.checkedAt >= reused.checkedAt)) ? { kind: 'local' as const, ...local }
    : reused ? { kind: 'statement' as const, ...reused } : null
  const statementNeedsConfirmation = needsStatementConfirmation(entry.data)
  const result = statementNeedsConfirmation ? null : checked && (hasApprovedDeadline || !run || checked.checkedAt >= run.startedAt) ? checked : reported
  return {
    caseId, title, category, description, shop, recordCount,
    supplier: supplier === 'Uploaded invoice' && agent?.supplierName ? agent.supplierName : supplier,
    plannedDate, files: entry.data.files, timezone: entry.data.meta.timezone,
    asOf: entry.data.meta.asOf, agentRunId: agent?.runId ?? null, statementNeedsConfirmation,
    rootCaseId: entry.rootCaseId ?? caseId, previousCaseId: entry.previousCaseId ?? null,
    updatedAt: entry.updatedAt ?? null, sampleKey: entry.sampleKey ?? null, payoutSnapshot: entry.data.payoutSnapshot ?? null,
    deadlineNegotiation: supplierProposal(entry) ?? (result?.due ? supplierProposal(entry, result.due) : null),
    supplierProfileId: supplierIdentity(entry),
    deadlineReplies: entry.deadlineReplies ?? [],
    date: result ? result.due?.slice(0, 10) ?? null : plannedDate,
    result,
  }
}

export function invoiceFingerprint(entry: DemoCase) {
  return entry.data.fileView && createHash('sha256').update(entry.data.fileView.pdf).digest('hex')
}

function bankEvidenceKey({ meta, bank, fileView }: DemoCase['data']) {
  return JSON.stringify([meta.timezone, meta.asOf, bank, fileView?.index.statement])
}

function sameBankEvidence(first: DemoCase['data'], second: DemoCase['data']) {
  return bankEvidenceKey(first) === bankEvidenceKey(second)
}

export function sameUploadedEvidence(left: DemoCase, right: DemoCase) {
  return sameBankEvidence(left.data, right.data) && sameSupplierAddendum(left, right)
}

export function sameSupplierAddendum(left: DemoCase, right: DemoCase) {
  const first = left.data.fileView?.addendum
  const second = right.data.fileView?.addendum
  return first && second ? first.equals(second) : first === second
}

type SharedBill = { entry: DemoCase; due: string; payableCents: number; dateOnly: boolean }
type Plan = ReturnType<typeof planCheckpoints>

function planCheckpoints(bills: SharedBill[]) {
  const source = bills[0].entry
  const { bank, meta } = source.data
  const byCutoff = new Map<number, { due: string; payableCents: number; assumedDayStart: boolean }>()
  for (const bill of bills) {
    const key = Date.parse(bill.due)
    const sameTime = byCutoff.get(key)
    if (sameTime) {
      sameTime.payableCents = toMinor(sameTime.payableCents + bill.payableCents)
      sameTime.assumedDayStart ||= bill.dateOnly
    } else byCutoff.set(key, { due: bill.due, payableCents: bill.payableCents, assumedDayStart: bill.dateOnly })
  }
  let cumulative = 0
  const checkpoints = [...byCutoff].sort(([left], [right]) => left - right).map(([, checkpoint]) => {
    cumulative = toMinor(cumulative + checkpoint.payableCents)
    const ledger = assess(bank, { payouts: [], reserves: [] },
      { status: 'known', due: checkpoint.due, payableCents: cumulative, sources: [] }, meta.asOf)
    return { due: checkpoint.due, cashCents: ledger.cashCents, payableCents: cumulative, gapCents: ledger.gapCents!,
      bankId: ledger.bookedIds.at(-1) ?? bank.snapshot.id, assumedDayStart: checkpoint.assumedDayStart,
      observedBeforeCutoff: Date.parse(meta.asOf) < Date.parse(checkpoint.due) }
  })
  return { observedThrough: meta.asOf, bankCaseId: source.caseId, gapCents: Math.max(...checkpoints.map(item => item.gapCents)),
    firstShortfall: checkpoints.find(item => item.gapCents > 0) ?? null, checkpoints }
}

function suggestDeadline(bills: SharedBill[], baseline: Plan) {
  if (!baseline.firstShortfall) return null
  const firstCutoff = Date.parse(baseline.firstShortfall.due)
  const { bank, meta } = bills[0].entry.data
  const observed = Date.parse(meta.asOf)
  const localMinute = new Intl.DateTimeFormat('sv-SE', { timeZone: meta.timezone,
    dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' })
  let best: (Plan & { caseId: string; originalDue: string; proposedDue: string;
    credit: { id: string; amountCents: number; bookedAt: string } }) | null = null
  let bestDelay = Infinity
  let bestAmount = Infinity
  for (const credit of bank.entries) {
    const minute = Math.ceil(Date.parse(credit.bookedAt) / 60_000) * 60_000
    if (credit.status !== 'booked' || credit.amountCents <= 0 ||
        Date.parse(credit.bookedAt) <= firstCutoff || minute > observed) continue
    const [date, time] = localMinute.format(new Date(minute)).split(' ')
    let proposedDue: string
    try { proposedDue = readCoverageDeadline(meta.timezone, date, time).due }
    catch { continue } // A repeated wall-clock time cannot be entered unambiguously in the calendar.
    for (const bill of bills) {
      const original = Date.parse(bill.due)
      if (original > firstCutoff) continue
      const trial = planCheckpoints(bills.map(item => item === bill ? { ...item, due: proposedDue, dateOnly: false } : item))
      const delay = minute - original
      if (trial.gapCents >= baseline.gapCents || (best && (trial.gapCents > best.gapCents ||
          (trial.gapCents === best.gapCents && (delay > bestDelay ||
            (delay === bestDelay && bill.payableCents >= bestAmount)))))) continue
      best = { ...trial, caseId: bill.entry.caseId, originalDue: bill.due, proposedDue,
        credit: { id: credit.id, amountCents: credit.amountCents, bookedAt: credit.bookedAt } }
      bestDelay = delay
      bestAmount = bill.payableCents
    }
  }
  return best
}

export function calculateSharedCash(bills: SharedBill[], scenario?: unknown) {
  if (new Set(bills.map(({ entry }) => invoiceFingerprint(entry))).size !== bills.length) {
    throw new Error('A supplier invoice appears twice. Select one card per invoice.')
  }
  const first = bills[0].entry.data
  if (bills.some(({ entry: { data } }) => !sameBankEvidence(first, data))) {
    throw new Error('Use the same bank statement version for every bill in this check.')
  }
  const checked = planCheckpoints(bills)
  const baseline = { ...checked, suggestion: suggestDeadline(bills, checked) }
  if (scenario === undefined) return baseline
  const { caseId, dueDate, dueTime } = object(scenario)
  const bill = bills.find(item => item.entry.caseId === caseId)
  if (!bill) throw new Error('Choose a bill from this plan to try a different deadline.')
  const { due, dateOnly } = readCoverageDeadline(first.meta.timezone, dueDate, dueTime)
  const adjusted = bills.map(item => item === bill ? { ...item, due, dateOnly } : item)
  return { ...baseline, scenario: { ...planCheckpoints(adjusted), caseId, originalDue: bill.due, proposedDue: due } }
}

export function calendarCash(summaries: ReturnType<typeof paymentSummary>[], cases: Map<string, DemoCase>) {
  const checked = summaries.flatMap(({ caseId, result }) => {
    const entry = cases.get(caseId)
    return entry?.data.files && result?.due && result.payableCents != null
      ? [{ entry, due: result.due, payableCents: result.payableCents, dateOnly: result.dateOnly === true, status: result.status }] : []
  })
  const groups = Map.groupBy(checked, bill => bankEvidenceKey(bill.entry.data))
  const calendarPlans = []
  const accountCandidates = []
  let cedarImpact: { caseId: string; bankCaseId: string; originalDue: string; proposedDue: string;
    beforeGapCents: number; afterGapCents: number; applied: boolean;
    credit: NonNullable<ReturnType<typeof suggestDeadline>>['credit'] } | null = null
  for (const bills of groups.values()) {
    if (bills.length < 2 || bills.length > 30 ||
        new Set(bills.map(bill => invoiceFingerprint(bill.entry))).size !== bills.length) continue
    const caseIds = bills.map(bill => bill.entry.caseId)
    // The sample pair explicitly represents two unpaid bills on one account.
    const samplePair = bills.length === 2 && Number.isSafeInteger(bills[0].payableCents + bills[1].payableCents) &&
      bills.every(({ entry }) => {
        const original = cases.get(entry.rootCaseId ?? entry.caseId)
        return original && sameBankEvidence(original.data, entry.data)
      }) &&
      bills.some(bill => bill.entry.sampleKey === alderSampleKey) &&
      bills.some(bill => bill.entry.sampleKey === cedarSampleKey)
    if (!samplePair) {
      accountCandidates.push(caseIds)
      continue
    }
    const result = calculateSharedCash(bills)
    calendarPlans.push({ caseIds, result })
    const cedar = bills.find(bill => bill.entry.sampleKey === cedarSampleKey)!
    const agreement = cedar.entry.deadlineReplies?.findLast(reply => reply.outcome === 'accepted' && reply.proposedDue === cedar.due)
    const original = agreement
      ? calculateSharedCash(bills.map(bill => bill === cedar ? { ...bill, due: agreement.priorDue, dateOnly: false } : bill))
      : result
    const proposal = original.suggestion
    if (proposal?.caseId === cedar.entry.caseId && (!agreement || proposal.proposedDue === cedar.due)) {
      cedarImpact = { caseId: cedar.entry.caseId, bankCaseId: proposal.bankCaseId, originalDue: proposal.originalDue,
        proposedDue: proposal.proposedDue, beforeGapCents: original.gapCents, afterGapCents: agreement ? result.gapCents : proposal.gapCents,
        applied: Boolean(agreement), credit: proposal.credit }
    }
  }
  const individual = checked.filter(bill => bill.status === 'gap')
    .sort((left, right) => Date.parse(left.due) - Date.parse(right.due))[0]
  return { calendarPlans, accountCandidates, cedarImpact,
    firstIndividualPlan: individual ? { caseIds: [individual.entry.caseId], result: calculateSharedCash([individual]) } : null }
}
