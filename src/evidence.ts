import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Bank, Payout, Processor } from './cash.ts'

export type CaseMeta = { caseId: string; shop: string; currency: 'EUR'; timezone: string; asOf: string; synthetic: true }
export type Source = { id: string; file: string; text: string }
export type DocumentBox = { left: number; top: number; width: number; height: number }
type PdfIndex = { pages: number; citations: { id: string; page: number; box: DocumentBox }[] }
export type PayoutSnapshot = {
  source: 'stripe_sandbox' | 'saved_stripe_sandbox' | 'square_sandbox' | 'square_fixture' | 'gocardless_sandbox' | 'gocardless_fixture' | 'synthetic_fixture';
  retrievedAt: string; payouts: Payout[];
}
export type FileView = {
  invoice: PdfIndex;
  addendum?: PdfIndex;
  statement: { columns: string[]; rows: { id: string; cells: string[]; status: 'booked' | 'pending' }[];
    requiresBookedOnlyConfirmation?: true;
    opening: { note: string; rowId: string | null } }
}
export type CaseData = { meta: CaseMeta; bank: Bank; processor: Processor; sources: Map<string, Source>; supplier: Source[];
  files?: { invoiceName: string; statementName: string; addendumName?: string; dateOrder: 'DMY' | 'MDY' };
  fileView?: { pdf: Buffer; addendum?: Buffer; index: FileView };
  payoutSnapshot?: PayoutSnapshot }
export const caseDocumentNames = ['case.json', 'bank.json', 'processor.json', 'supplier.txt', 'reserve.txt'] as const
export type CaseDocuments = Record<typeof caseDocumentNames[number], string>
type Row = Record<string, unknown>

function record(value: unknown, label: string): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Expected an object at ${label}`)
  return value as Row
}

function rows(value: unknown, label: string): Row[] {
  if (!Array.isArray(value)) throw new Error(`Expected a list at ${label}`)
  return value.map((entry, i) => record(entry, `${label}[${i}]`))
}

export function string(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Expected text at ${label}`)
  return value
}

export function cents(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new Error(`Expected integer cents at ${label}`)
  return value
}

export function id(value: unknown, label: string): string {
  const key = string(value, label)
  if (!/^[a-zA-Z0-9_.:-]{1,70}$/.test(key)) throw new Error(`Invalid source ID at ${label}`)
  return key
}

export function calendarDate(value: unknown, label: string): string {
  const date = string(value, label)
  const candidate = new Date(`${date}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(+candidate) || candidate.toISOString().slice(0, 10) !== date) {
    throw new Error(`Expected YYYY-MM-DD at ${label}`)
  }
  return date
}

export function timestamp(value: unknown, label: string, timezone?: string): string {
  const at = string(value, label)
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:Z|[+-]\d{2}:[0-5]\d)$/.test(at) || !Number.isFinite(Date.parse(at))) {
    throw new Error(`Expected an ISO timestamp with explicit offset at ${label}`)
  }
  calendarDate(at.slice(0, 10), label)
  if (timezone) {
    const local = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23' })
      .format(new Date(at)).replace(' ', 'T')
    if (local !== at.slice(0, 19)) throw new Error(`Timestamp at ${label} disagrees with ${timezone}`)
  }
  return at
}

function denomination(row: Row, label: string) {
  if (row.currency !== 'EUR' && row.currency !== 'eur') throw new Error(`Expected EUR at ${label}`)
}

function positive(value: unknown, label: string): number {
  const amount = cents(value, label)
  if (amount <= 0) throw new Error(`Expected positive cents at ${label}`)
  return amount
}

function oneOf<T extends string>(value: unknown, set: readonly T[], label: string): T {
  if (typeof value !== 'string' || !(set as readonly string[]).includes(value)) throw new Error(`Unsupported ${label}`)
  return value as T
}

export async function readCaseDocuments(directory: string): Promise<CaseDocuments> {
  const entries = await Promise.all(caseDocumentNames.map(async name => [name, await readFile(join(directory, name), 'utf8')] as const))
  return Object.fromEntries(entries) as CaseDocuments
}

export async function loadCase(directory: string): Promise<CaseData> {
  return parseCaseDocuments(await readCaseDocuments(directory))
}

export function parseCaseDocuments(documents: CaseDocuments): CaseData {
  const json = (file: typeof caseDocumentNames[number]) => {
    let value: unknown
    try { value = JSON.parse(documents[file].replace(/^\uFEFF/, '')) }
    catch { throw new Error(`${file} must contain valid JSON`) }
    return record(value, file)
  }
  const header = json('case.json')
  const bankFile = json('bank.json')
  const provider = json('processor.json')
  const supplierText = documents['supplier.txt']
  const reserveText = documents['reserve.txt']
  if (header.currency !== 'EUR' || header.synthetic !== true) throw new Error('Cases must be marked synthetic and use EUR')
  const timezone = string(header.timezone, 'case timezone')
  const meta: CaseMeta = {
    caseId: id(header.caseId, 'case ID'), shop: string(header.shop, 'shop'),
    timezone, asOf: timestamp(header.asOf, 'as of', timezone), currency: 'EUR', synthetic: true,
  }
  const sources = new Map<string, Source>()
  function add(key: string, file: string, text: string, dup = false): Source {
    const existing = sources.get(key)
    if (existing) {
      if (dup && existing.file === file && existing.text === text) return existing
      throw new Error(`Duplicate or conflicting source ID ${key}`)
    }
    const source = { id: key, file, text }
    sources.set(key, source)
    return source
  }
  const bankSnapshot = record(bankFile.snapshot, 'bank snapshot')
  denomination(bankSnapshot, 'bank snapshot')
  const snapshot = {
    id: id(bankSnapshot.id, 'snapshot ID'),
    at: timestamp(bankSnapshot.at, 'snapshot timestamp', timezone),
    availableCents: cents(bankSnapshot.availableCents, 'available cents'),
  }
  add(snapshot.id, 'bank.json', JSON.stringify(bankSnapshot, null, 2))
  const entries = rows(bankFile.entries, 'bank entries').map(row => {
    const key = id(row.id, 'bank entry ID')
    denomination(row, key)
    add(key, 'bank.json', JSON.stringify(row, null, 2), true)
    return {
      id: key, bookedAt: timestamp(row.bookedAt, key, timezone),
      status: oneOf(row.status, ['booked', 'pending'], key),
      amountCents: cents(row.amountCents, key),
      payoutId: row.payoutId === null ? null : id(row.payoutId, key),
    }
  })
  const payouts = rows(provider.payouts, 'processor payouts').map(row => {
    const key = id(row.id, 'payout ID')
    denomination(row, key)
    add(key, 'processor.json', JSON.stringify(row, null, 2))
    return {
      id: key, amount: positive(row.amount, key),
      status: oneOf(row.status, ['pending', 'in_transit', 'paid', 'failed', 'canceled'], key),
      arrival_date: row.arrival_date === null ? null : calendarDate(row.arrival_date, key),
    }
  })
  const reserveById = new Map(readLines('reserve.txt', reserveText).map(row => [row.id, row]))
  const reserves = rows(provider.reserves, 'processor reserves').map(row => {
    const key = id(row.id, 'reserve ID')
    denomination(row, key)
    add(key, 'processor.json', JSON.stringify(row, null, 2))
    const mail = reserveById.get(key)
    const amount = positive(row.amount, key)
    const available_on = calendarDate(row.available_on, key)
    if (mail) add(`${key}:notice`, 'reserve.txt', mail.text)
    reserveById.delete(key)
    return { id: key, amount, available_on }
  })
  if (reserveById.size) throw new Error(`Reserve notice references an unknown reserve ID ${[...reserveById.keys()][0]}`)
  const supplier = readLines('supplier.txt', supplierText).map(source => add(source.id, source.file, source.text))
  if (!supplier.length) throw new Error('Supplier file contains no source lines')
  return { meta, bank: { snapshot, entries }, processor: { payouts, reserves }, sources, supplier }
}

function readLines(file: string, text: string): Source[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.trim() && !line.startsWith('#'))
  const keys = new Set<string>()
  return lines.map((line, i) => {
    const separator = line.indexOf('|')
    if (separator < 1) throw new Error(`Expected "ID | text" in ${file} data line ${i + 1}`)
    const key = id(line.slice(0, separator).trim(), file)
    if (keys.has(key)) throw new Error(`Repeated source ${key} in ${file}`)
    keys.add(key)
    return { id: key, file, text: string(line.slice(separator + 1).trim(), key) }
  })
}

export function toText(sources: Iterable<Source>): string {
  return [...sources].map(source => `[${source.id}] ${source.text}`).join('\n')
}
