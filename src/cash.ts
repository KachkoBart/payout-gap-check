export type BankEntry = { id: string; bookedAt: string; status: 'booked' | 'pending'; amountCents: number; payoutId: string | null }
export type Bank = { snapshot: { id: string; at: string; availableCents: number }; entries: BankEntry[] }
export type Payout = { id: string; amount: number; status: 'pending' | 'in_transit' | 'paid' | 'failed' | 'canceled'; arrival_date: string | null;
  bankReference?: string; failureCode?: string | null }
export type Reserve = { id: string; amount: number; available_on: string }
export type Processor = { payouts: Payout[]; reserves: Reserve[] }
export type Obligation =
  | { status: 'known'; due: string; payableCents: number; sources: string[] }
  | { status: 'unknown'; sources: string[] }

export type Role = 'commitments' | 'receipts'
export type Stage = 'initial' | 'verification'
export type Interval = { role: Role; stage: Stage; agentId: string; loopId: string; startMs: number; endMs: number; ok: boolean }
type ReceiptKind = 'included_in_snapshot' | 'booked_after_snapshot' | 'bank_link_uncertain' | 'eta_passed'
  | 'after_cutoff' | 'estimated_before_cutoff' | 'timing_unknown' | 'unavailable' | 'reserve_release' | 'expected_debit'

export type Receipt = {
  id: string
  amountCents: number
  date: string | null
  bankId: string | null
  kind: ReceiptKind
}

export function toMinor(value: number): number {
  if (!Number.isSafeInteger(value)) throw new Error('Amount in cents exceeds the exact integer range')
  return value
}

function uniqueEntries(entries: BankEntry[]): BankEntry[] {
  const found = new Map<string, BankEntry>()
  for (const row of entries) {
    const prior = found.get(row.id)
    if (prior && (prior.bookedAt !== row.bookedAt || prior.status !== row.status
      || prior.amountCents !== row.amountCents || prior.payoutId !== row.payoutId)) {
      throw new Error(`Conflicting bank rows for ${row.id}`)
    }
    found.set(row.id, row)
  }
  return [...found.values()]
}

export function assessReceipt(payout: Payout, bank: Bank, due: string | null, asOf: string): Receipt {
  const cutoff = due ? Math.min(Date.parse(asOf), Date.parse(due)) : Date.parse(asOf)
  const candidates = uniqueEntries(bank.entries).filter(row =>
    (row.payoutId === payout.id || (payout.bankReference && row.payoutId === payout.bankReference)) &&
    row.status === 'booked' && Date.parse(row.bookedAt) <= cutoff)
  const base = { id: payout.id, amountCents: payout.amount, date: payout.arrival_date, bankId: null }
  if (candidates.length > 1 || (candidates.length === 1 && candidates[0].amountCents !== payout.amount)) {
    return { ...base, kind: 'bank_link_uncertain' }
  }
  const booked = candidates[0]
  if (booked) {
    return { ...base, date: booked.bookedAt, bankId: booked.id,
      kind: Date.parse(booked.bookedAt) <= Date.parse(bank.snapshot.at) ? 'included_in_snapshot' : 'booked_after_snapshot' }
  }
  if (payout.status === 'failed' || payout.status === 'canceled') return { ...base, kind: 'unavailable' }
  if (payout.amount < 0) return { ...base, kind: 'expected_debit' }
  if (payout.arrival_date && payout.arrival_date < asOf.slice(0, 10)) return { ...base, kind: 'eta_passed' }
  if (due && Date.parse(due) <= Date.parse(asOf) && payout.arrival_date && payout.arrival_date <= due.slice(0, 10)) {
    return { ...base, kind: 'eta_passed' }
  }
  if (!due || !payout.arrival_date || payout.arrival_date === due.slice(0, 10)) return { ...base, kind: 'timing_unknown' }
  return { ...base, kind: payout.arrival_date < due.slice(0, 10) ? 'estimated_before_cutoff' : 'after_cutoff' }
}

export function assess(bank: Bank, processor: Processor, obligation: Obligation, asOf: string) {
  const observed = Date.parse(asOf)
  const opening = Date.parse(bank.snapshot.at)
  const due = obligation.status === 'known' ? obligation.due : null
  const cutoff = due ? Math.min(Date.parse(due), observed) : observed
  if (opening > cutoff) throw new Error('The available balance snapshot is later than the assessment cutoff')
  const booked = uniqueEntries(bank.entries).filter(row => {
    const at = Date.parse(row.bookedAt)
    return row.status === 'booked' && at > opening && at <= cutoff
  })
  const cashCents = booked.reduce((cash, row) => toMinor(cash + row.amountCents), bank.snapshot.availableCents)
  const receipts: Receipt[] = processor.payouts.map(row => assessReceipt(row, bank, due, asOf))
  receipts.push(...processor.reserves.map(row => ({
    id: row.id, amountCents: row.amount, date: row.available_on, bankId: null, kind: 'reserve_release' as const,
  })))
  const gapCents = obligation.status === 'known' ? Math.max(0, toMinor(obligation.payableCents - cashCents)) : null
  const uncertain = receipts.some(row => ['estimated_before_cutoff', 'timing_unknown', 'bank_link_uncertain', 'eta_passed', 'expected_debit'].includes(row.kind))
  return {
    status: gapCents === null ? 'unknown' : gapCents === 0 ? 'covered' : 'gap',
    forecast: gapCents === null ? 'unknown_cutoff'
      : gapCents === 0 ? 'covered_by_observed_balance'
        : uncertain ? 'timing_uncertain' : 'no_indicated_credit_by_cutoff',
    cashCents, gapCents, receipts, bookedIds: booked.map(row => row.id), due,
  }
}

export function proveOverlap(intervals: Interval[]): number {
  const commitments = intervals.filter(row => row.role === 'commitments' && row.stage === 'initial' && row.ok)
  const receipts = intervals.filter(row => row.role === 'receipts' && row.stage === 'initial' && row.ok)
  let overlap = 0
  for (const left of commitments) {
    for (const right of receipts) {
      if (left.loopId !== right.loopId && left.agentId !== right.agentId) {
        overlap = Math.max(overlap, Math.min(left.endMs, right.endMs) - Math.max(left.startMs, right.startMs))
      }
    }
  }
  return overlap
}
