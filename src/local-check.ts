import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assess } from './cash.ts'
import type { DemoCase } from './demo-cases.ts'
import { euroCents, localTimestamp } from './document-import.ts'
import { calendarDate, timestamp } from './evidence.ts'
import type { CaseData } from './evidence.ts'

export function calculateCoverage(data: CaseData, input: unknown, checkedAt = new Date().toISOString()) {
  if (!data.files) throw new Error('Add a PDF invoice and a CSV statement to check coverage.')
  if (!input || typeof input !== 'object') throw new Error('Enter payment terms from the invoice.')
  const { amount, dueDate, dueTime } = input as Record<string, unknown>
  if (typeof amount !== 'string' || amount.length > 40) throw new Error('Enter the outstanding amount in EUR.')
  const payableCents = euroCents(amount)
  if (payableCents <= 0) throw new Error('The outstanding amount must be greater than zero.')
  const { date, time, due, dateOnly } = readCoverageDeadline(data.meta.timezone, dueDate, dueTime)
  return { input: { amount, dueDate: date, dueTime: time }, checkedAt, dateOnly, ...checkBalance(data, payableCents, due) }
}
export type LocalCheck = ReturnType<typeof calculateCoverage>

export function readCoverageDeadline(timezone: string, dueDate: unknown, dueTime: unknown) {
  const date = calendarDate(dueDate, 'supplier due date')
  if (typeof dueTime !== 'string' || (dueTime && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(dueTime))) {
    throw new Error('Enter a time such as 15:00, or leave it blank if the invoice only gives a date.')
  }
  const due = localTimestamp(date, dueTime ? `${dueTime}:00` : '00:00:00', timezone, 'Supplier due time')
  return { date, time: dueTime, due, dateOnly: !dueTime }
}

export function calculateStatementCoverage(data: CaseData, input: unknown, checkedAt: string) {
  if (!input || typeof input !== 'object') throw new Error('Check the invoice amount and due date first.')
  const { payableCents, due, dateOnly, origin, invoiceSource } = input as Record<string, unknown>
  if (typeof payableCents !== 'number' || !Number.isSafeInteger(payableCents) || payableCents <= 0 ||
      typeof dateOnly !== 'boolean' || (origin !== 'local' && origin !== 'agent')) {
    throw new Error('Check the invoice amount and due date first.')
  }
  const cutoff = timestamp(due, 'previous invoice cutoff', data.meta.timezone)
  if (Date.parse(data.bank.snapshot.at) > Math.min(Date.parse(data.meta.asOf), Date.parse(cutoff))) {
    throw new Error('This export starts after the invoice cutoff. Use a statement that includes the balance at the cutoff.')
  }
  const source = typeof invoiceSource === 'string' && data.supplier.some(record => record.id === invoiceSource)
    ? invoiceSource : undefined
  return { checkedAt, dateOnly, origin, invoiceSource: source, ...checkBalance(data, payableCents, cutoff) }
}

function checkBalance(data: CaseData, payableCents: number, due: string) {
  if (data.fileView?.index.statement.requiresBookedOnlyConfirmation) {
    throw new Error('Confirm that the export contains only booked transactions before checking coverage.')
  }
  const ledger = assess(data.bank, data.processor, { status: 'known', due, payableCents, sources: [] }, data.meta.asOf)
  return {
    payableCents, due,
    cashCents: ledger.cashCents, gapCents: ledger.gapCents!, status: ledger.gapCents ? 'gap' as const : 'covered' as const,
    bankSources: [data.bank.snapshot.id, ...ledger.bookedIds], receipts: ledger.receipts,
  }
}

export async function saveLocalCheck(directory: string, id: string, result: LocalCheck) {
  await mkdir(directory, { recursive: true })
  const destination = join(directory, `${id}.json`)
  const draft = `${destination}.${randomUUID()}.tmp`
  await writeFile(draft, JSON.stringify({ checkedAt: result.checkedAt, input: result.input }) + '\n', { flag: 'wx' })
  await rename(draft, destination)
}

export async function loadLocalChecks(directory: string, cases: DemoCase[]) {
  const results = new Map<string, LocalCheck>()
  for (const { caseId, data } of cases) {
    if (!data.files || data.fileView?.index.statement.requiresBookedOnlyConfirmation) continue
    try {
      const source = JSON.parse(await readFile(join(directory, `${caseId}.json`), 'utf8'))
      if (typeof source?.checkedAt !== 'string' || !Number.isFinite(Date.parse(source.checkedAt))) throw new Error('Missing check timestamp.')
      results.set(caseId, calculateCoverage(data, source.input, source.checkedAt))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`Cannot load local check for ${caseId}: ${String(error)}`)
    }
  }
  return results
}
