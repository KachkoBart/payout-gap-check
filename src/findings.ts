import { assessReceipt, toMinor } from './cash.ts'
import type { CaseData, Source } from './evidence.ts'
import type { Obligation } from './cash.ts'
import { cents, id, string, timestamp } from './evidence.ts'

const dateOptions = { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' } as const
type ObjectSchema = { type: 'object'; properties: Record<string, object>; required: string[]; additionalProperties: false }
const schema = (properties: Record<string, object>): ObjectSchema =>
  ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const nullableText = { type: ['string', 'null'] }
const nullableInteger = { type: ['integer', 'null'] }
const text = { type: 'string', minLength: 1 }
const refs = { type: 'array', items: text }

export const commitmentSchema = schema({
  status: { enum: ['known', 'unknown'] }, deadline: nullableText, deadlineSource: nullableText,
  totalCents: nullableInteger, invoiceSource: nullableText, advanceCents: nullableInteger, advanceSource: nullableText,
  uncertainties: refs, memoSource: nullableText, challengedId: nullableText, reason: text,
})
export const fileCommitmentSchema = schema({
  ...commitmentSchema.properties, supplierName: nullableText, supplierSource: nullableText,
})
export function receiptSchema(data: CaseData) {
  return schema({
    claimsById: schema(Object.fromEntries(
      [...data.processor.payouts, ...data.processor.reserves].map(item => [item.id, schema({
        type: { enum: 'available_on' in item ? ['reserve'] : ['payout'] },
        bankId: data.files ? bankClaimSchema(item, data) : nullableText,
        basisSources: data.files ? evidenceRefs(receiptSources(data)) : refs,
      })]),
    )),
    reason: text,
    ...(data.files ? { statementSources: statementRefs(data) } : {}),
  })
}
const receiptSources = (data: CaseData) => new Map([...data.sources].filter(([, source]) =>
  data.files ? ['statement.csv', 'processor.json'].includes(source.file) : source.file !== 'supplier.txt'))
const evidenceRefs = (sources: Map<string, Source>) => ({ type: 'array',
  items: { type: 'string', enum: [...sources.keys()] } })
const statementSources = (data: CaseData) => new Map([...data.sources].filter(([, source]) => source.file === 'statement.csv'))
const statementRefs = (data: CaseData) => ({ type: 'array', minItems: 1,
  items: { type: 'string', enum: [...statementSources(data).keys()] } })

function bankClaimSchema(item: CaseData['processor']['payouts'][number] | CaseData['processor']['reserves'][number], data: CaseData) {
  const match = 'status' in item ? assessReceipt(item, data.bank, null, data.meta.asOf).bankId : null
  return match ? { enum: [match, null] } : { type: 'null' }
}

export function reviewSchema(data: CaseData, question: Question) {
  if (question.balance) return schema({
    id: { type: 'null' }, conclusion: { enum: ['statement_checked'] }, bankId: { type: 'null' },
    sources: statementRefs(data), reason: text,
  })
  const { reserve, proof, expected } = reviewEvidence(data, question)
  return schema({
    id: question.id === null ? { type: 'null' } : { enum: [question.id] },
    conclusion: { enum: reserve ? [expected, 'no_bank_proof'] : [expected] },
    bankId: proof === null ? { type: 'null' } : { enum: [proof] },
    sources: { type: 'array', items: { type: 'string', enum: [...receiptSources(data).keys()] } },
    reason: text,
  })
}

function row(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a finding object')
  return value as Record<string, unknown>
}

function sourceId(value: unknown, allowed: Map<string, Source>, field: string): string {
  const key = id(value, field)
  if (!allowed.has(key)) throw new Error(`Model cited invalid ${field}: ${key}`)
  return key
}

function sourceIds(value: unknown, allowed: Map<string, Source>, field: string): string[] {
  if (!Array.isArray(value)) throw new Error(`Expected a list of ${field}`)
  return [...new Set(value.map(key => sourceId(key, allowed, field)))]
}

export function moneyMention(text: string, value: number, allowBare = false): string | undefined {
  const qualified = text.match(/(?:EUR\s*|€\s*)\d+(?:[., \u00a0\u202f]\d{3})*(?:[.,]\d{2})?(?!\d)|\d+(?:[., \u00a0\u202f]\d{3})*(?:[.,]\d{2})?\s*(?:EUR\b|€)/gi)
  const foreign = /[£$¥]|\b(?:USD|GBP|CHF|CAD|AUD|RSD|PLN|JPY|CNY|SEK|NOK|DKK)\b/i.test(text)
  const numbers = qualified ?? (allowBare && !foreign && /\b(total|amount due|balance due|advance|deposit|prepayment|gesamtbetrag|montant total)\b/i.test(text)
    ? text.match(/\b\d+(?:[., \u00a0\u202f]\d{3})*(?:[.,]\d{2})?\b/g) : []) ?? []
  return numbers.find(match => {
    const decimal = match.match(/[.,](\d{2})(?!\d)/)?.[1]
    const major = (decimal === undefined ? match : match.replace(/[.,]\d{2}(?!\d)/, '')).replace(/\D/g, '')
    return +major * 100 + +(decimal ?? 0) === value
  })
}

export function deadlineMentions(text: string, timestamp: string, dateOrder?: 'DMY' | 'MDY'): string[] {
  const day = timestamp.slice(0, 10)
  const time = timestamp.slice(11, 16)
  const at = new Date(`${day}T00:00:00Z`)
  const gb = new Intl.DateTimeFormat('en-GB', dateOptions).format(at)
  const us = new Intl.DateTimeFormat('en-US', dateOptions).format(at)
  const lower = text.toLowerCase()
  if (dateOrder && !/(?:^|[^\p{L}])(?:due|pay by|payable by|deadline|cutoff|fällig|zahlbar|échéance|дата оплаты|срок оплаты|к оплате до)(?=$|[^\p{L}])/iu.test(text)) return []
  const dates = [day, gb, us, gb.replace(/([a-zA-Z]{3})[a-zA-Z]+/, '$1')]
  if (dateOrder) {
    const [year, month, dayOfMonth] = day.split('-')
    const fields = dateOrder === 'DMY' ? [dayOfMonth, month] : [month, dayOfMonth]
    dates.push(...['en-US', 'fr-FR', 'de-DE', 'ru-RU'].flatMap(locale =>
      ([ 'short', 'long' ] as const).map(style => new Intl.DateTimeFormat(locale, { ...dateOptions, month: style }).format(at))))
    for (const separator of ['/', '.', '-']) {
      dates.push([...fields, year].join(separator), [...fields.map(value => String(Number(value))), year].join(separator))
    }
  } else dates.push(gb.trim().split(' ').slice(0, 2).join(' '), us.split(',')[0])
  const date = dates.find(value => lower.includes(value.toLowerCase()))
  if (!date) return []
  const index = lower.indexOf(date.toLowerCase())
  const sourceDate = text.slice(index, index + date.length)
  if (text.includes(time)) return [sourceDate, time]
  if (dateOrder && time === '00:00' && !/\b\d{1,2}[:.]\d{2}\s*(?:[ap]m\b|(?:CET|CEST|UTC)\b)|\b\d{1,2}:\d{2}\b/i.test(text)) return [sourceDate]
  return []
}

export type CommitmentFinding = {
  obligation: Obligation
  grossCents: number | null
  advanceCents: number | null
  deadlineSource: string | null
  invoiceSource: string | null
  advanceSource: string | null
  memoSource: string | null
  challengedId: string | null
  reason: string
  dateOnly?: boolean
  supplierName?: string
}

export function validateCommitment(value: unknown, data: CaseData): CommitmentFinding {
  const result = row(value)
  const allowed = new Map(data.supplier.map(source => [source.id, source]))
  const reason = string(result.reason, 'commitment explanation')
  let supplierName: string | undefined
  if (data.files && result.supplierName !== null) {
    const name = string(result.supplierName, 'supplier name').trim()
    const source = allowed.get(sourceId(result.supplierSource, allowed, 'supplier name source'))!
    if (name.length > 80 || !source.text.toLowerCase().includes(name.toLowerCase())) throw new Error('Cited invoice line does not contain the supplier name')
    supplierName = name
  }
  const memoSource = result.memoSource === null ? null : sourceId(result.memoSource, allowed, 'memo reference')
  const challengedId = result.challengedId === null ? null : id(result.challengedId, 'claimed processor ID')
  if (challengedId !== null && (!memoSource || !allowed.get(memoSource)?.text.includes(challengedId))) {
    throw new Error('The challenged transfer ID does not occur in its memo')
  }
  const uncertain = sourceIds(result.uncertainties, allowed, 'uncertain terms source')
  if (result.status === 'unknown') {
    return { obligation: { status: 'unknown', sources: uncertain }, grossCents: null, advanceCents: null,
      deadlineSource: null, invoiceSource: null, advanceSource: null, memoSource, challengedId, reason, supplierName }
  }
  if (result.status !== 'known' || uncertain.length) throw new Error('Commitment has incompatible status and uncertainties')
  const due = timestamp(result.deadline, 'supplier cutoff', data.meta.timezone)
  const deadlineSource = sourceId(result.deadlineSource, allowed, 'supplier cutoff source')
  const deadlineText = allowed.get(deadlineSource)!.text
  if (/\b(?:not (?:yet )?approved|unapproved|not (?:yet )?agreed|no (?:party|one) approved|(?:proposal|schedule) is still under discussion)\b/i.test(deadlineText)) {
    return { obligation: { status: 'unknown', sources: [deadlineSource] }, grossCents: null, advanceCents: null,
      deadlineSource: null, invoiceSource: null, advanceSource: null, memoSource, challengedId, supplierName,
      reason: 'The cited supplier cutoff explicitly lacks approval.' }
  }
  const dateEvidence = deadlineMentions(deadlineText, due, data.files?.dateOrder)
  if (!dateEvidence.length) throw new Error('Cited cutoff source does not contain the deadline')
  const invoiceSource = sourceId(result.invoiceSource, allowed, 'invoice total source')
  const grossCents = cents(result.totalCents, 'invoice total')
  if (grossCents <= 0 || !moneyMention(allowed.get(invoiceSource)!.text, grossCents, Boolean(data.files))) {
    throw new Error('Cited invoice does not contain a matching EUR total')
  }
  const advanceSource = result.advanceSource === null ? null : sourceId(result.advanceSource, allowed, 'supplier advance source')
  const advanceCents = data.files && result.advanceCents === null && advanceSource === null
    ? 0 : cents(result.advanceCents, 'supplier advance')
  if (advanceCents < 0 || advanceCents > grossCents || (advanceCents > 0 && !advanceSource)
    || (advanceSource && !moneyMention(allowed.get(advanceSource)!.text, advanceCents, Boolean(data.files)))) {
    throw new Error('Cited advance does not match a valid EUR amount')
  }
  return {
    obligation: { status: 'known', due, payableCents: toMinor(grossCents - advanceCents),
      sources: [...new Set([deadlineSource, invoiceSource, ...(advanceSource ? [advanceSource] : [])])] },
    grossCents, advanceCents, deadlineSource, invoiceSource, advanceSource, memoSource, challengedId, reason, supplierName,
    ...(data.files && dateEvidence.length === 1 ? { dateOnly: true } : {}),
  }
}

export type ReceiptFinding = { claims: { id: string; type: 'payout' | 'reserve'; bankId: string | null; basisSources: string[] }[];
  reason: string; statementSources?: string[] }

export function validateReceipts(value: unknown, data: CaseData): ReceiptFinding {
  const result = row(value)
  const rows = Object.entries(row(result.claimsById))
  const allowed = receiptSources(data)
  const statementIds = data.files ? sourceIds(result.statementSources, statementSources(data), 'statement evidence') : undefined
  if (statementIds && !statementIds.length) throw new Error('The bank review did not cite any statement evidence')
  const expected = new Map([
    ...data.processor.payouts.map(item => [item.id, 'payout'] as const),
    ...data.processor.reserves.map(item => [item.id, 'reserve'] as const),
  ])
  const claims = rows.map(([key, item]) => {
    const claim = row(item)
    sourceId(key, allowed, 'receipt ID')
    const type = expected.get(key)
    if (!type || claim.type !== type) throw new Error(`Wrong or repeated processor type for ${key}`)
    expected.delete(key)
    const evidence = [...new Set([key, ...sourceIds(claim.basisSources, allowed, 'receipts source')])]
    const bankId = claim.bankId === null ? null : sourceId(claim.bankId, allowed, 'bank entry')
    if (bankId) {
      const payout = data.processor.payouts.find(item => item.id === key)
      if (!payout || assessReceipt(payout, data.bank, null, data.meta.asOf).bankId !== bankId || !evidence.includes(bankId)) {
        throw new Error(`Receipt ${key} cites an unsupported bank link ${bankId}`)
      }
    }
    return { id: key, type, bankId, basisSources: evidence }
  })
  if (expected.size) throw new Error(`The model omitted receipt ${expected.keys().next().value}`)
  return { claims, reason: string(result.reason, 'receipts explanation'), ...(statementIds ? { statementSources: statementIds } : {}) }
}

export type ReviewFinding = { id: string | null; conclusion: string; bankId: string | null; sources: string[]; reason: string }
export type Question = { due: string | null; id: string | null; memo: Source | null; balance?: true; amountCents?: number }

function reviewEvidence(data: CaseData, { id: key, due }: Question) {
  const reserve = data.processor.reserves.find(item => item.id === key)
  const payout = data.processor.payouts.find(item => item.id === key)
  const proof = payout ? assessReceipt(payout, data.bank, due, data.meta.asOf).bankId : null
  const expected = reserve ? 'processor_only' : proof ? 'bank_evidence_present' : key ? 'no_bank_proof' : 'nothing_to_verify'
  return { reserve, payout, proof, expected }
}

export function validateReview(value: unknown, data: CaseData, question: Question): ReviewFinding {
  const result = row(value)
  const allowed = receiptSources(data)
  const key = result.id === null ? null : id(result.id, 'reviewed item')
  if (key !== question.id) throw new Error('Review did not address the assigned transaction')
  const sources = sourceIds(result.sources, allowed, 'review evidence')
  const conclusion = string(result.conclusion, 'review conclusion')
  const bankId = result.bankId === null ? null : sourceId(result.bankId, allowed, 'review bank entry')
  if (question.balance) {
    if (conclusion !== 'statement_checked' || bankId || !sources.length) throw new Error('The statement check did not cite bank evidence')
    return { id: null, conclusion, bankId: null, sources: [...new Set([data.bank.snapshot.id, ...sources])],
      reason: string(result.reason, 'statement check explanation') }
  }
  const { reserve, payout, proof, expected } = reviewEvidence(data, question)
  const compatible = conclusion === expected || (expected === 'processor_only' && conclusion === 'no_bank_proof')
  if (!compatible || bankId !== proof) throw new Error('Review conclusion has no matching bank evidence')
  if (reserve && allowed.has(`${key}:notice`) && !sources.includes(`${key}:notice`)) throw new Error('Review did not cite the reserve notice')
  if (proof && !sources.includes(proof)) throw new Error('Review did not cite the actual bank credit')
  return { id: key, sources: [...new Set([...(reserve || payout ? [key!] : []), ...sources])], bankId, conclusion: expected,
    reason: string(result.reason, 'review explanation') }
}
