import { createHash } from 'node:crypto'
import type { DemoCase } from './demo-cases.ts'

export const cedarSampleKey = 'shared-cash-equipment'
export const alderSampleKey = 'gocardless-booked'

export type SupplierDeadlineReply = {
  text: string
  invoice: string
  receivedAt: string
  priorDue: string
  proposedDue: string
  outcome: 'accepted' | 'unconfirmed' | 'verified'
  appliedAt?: string
  finding?: { quote: string | null; reason: string; model: string; bankId: string; observedThrough: string;
    bankVersion: string;
    memoryCount: number; requestOverlapMs: number; agentIds: string[]; loopIds: string[]; costRub: number | null }
}

export type ReplyProposal = { invoice: string; proposedDue: string; timezone: string }

export function supplierBankVersion({ data: { bank, meta } }: DemoCase) {
  return createHash('sha256').update(JSON.stringify([meta.asOf, bank])).digest('hex')
}

export function supplierIdentity(entry: DemoCase) {
  if (entry.supplierProfileId) return entry.supplierProfileId
  if (entry.sampleKey === cedarSampleKey) return 'sample-cedar'
  if (entry.sampleKey === alderSampleKey) return 'sample-alder'
  return entry.rootCaseId ?? entry.caseId
}

export function supplierMemory(entry: DemoCase, entries: Iterable<DemoCase>) {
  const cases = [...entries]
  const replaced = new Set(cases.map(item => item.previousCaseId))
  const profileId = supplierIdentity(entry)
  return cases.filter(item => !replaced.has(item.caseId) && supplierIdentity(item) === profileId)
    .flatMap(item => item.deadlineReplies ?? []).sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
}

function dateLabel(proposal: ReplyProposal) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: proposal.timezone, day: 'numeric',
    month: 'long', year: 'numeric' }).format(new Date(proposal.proposedDue))
}

export function supplierProposal(entry: DemoCase, proposedDue?: string) {
  if (!entry.data.files) return null
  const invoice = entry.data.supplier.map(line => /^Invoice ([A-Z0-9-]+)$/.exec(line.text)).find(Boolean)
  if (!invoice) return null
  const sample = entry.sampleKey === cedarSampleKey || entry.sampleKey === alderSampleKey
  const defaultDue = sample ? entry.data.bank.entries.find(row => row.id === 'CSV-R5' && row.status === 'booked'
    && row.amountCents > 0 && Date.parse(row.bookedAt) <= Date.parse(entry.data.meta.asOf))?.bookedAt : undefined
  const due = proposedDue ?? defaultDue
  if (!due) return null
  const proposal = { invoice: invoice[1], proposedDue: due, timezone: entry.data.meta.timezone }
  const hour = Number(due.slice(11, 13))
  const zone = sample && due.endsWith('+01:00') ? 'CET' : due.endsWith('Z') ? 'UTC' : `UTC${due.slice(-6)}`
  const time = `${hour % 12 || 12}:${due.slice(14, 16)} ${hour >= 12 ? 'pm' : 'am'} ${zone}`
  const when = `${time} on ${dateLabel(proposal)}`
  const team = entry.sampleKey === cedarSampleKey ? 'Cedar team' : entry.sampleKey === alderSampleKey ? 'Alder team' : 'there'
  return { ...proposal, when, draft: `Hi ${team},\n\nCan we move the payment deadline for invoice ${proposal.invoice} to ${when}?\n\nThanks` }
}

export function reviewSupplierReply(proposal: NonNullable<ReturnType<typeof supplierProposal>>, priorDue: string,
  text: string): SupplierDeadlineReply {
  const clean = text.trim()
  if (!clean || clean.length > 2000) throw new Error('Paste a supplier reply of 1–2,000 characters.')
  const normalized = clean.toLowerCase().replaceAll('’', "'").replace(/\s+/g, ' ')
    .replace(/^hi,\s*/, '').replace(/^yes,\s*/, '')
    .replace(/ we've updated the due time on our side\.$/, '')
  // The Cedar demo recognizes a complete, unconditional confirmation of the selected invoice and time.
  const confirmation = `${proposal.when} works for invoice ${proposal.invoice}.`.toLowerCase()
  return { text: clean, invoice: proposal.invoice, priorDue, proposedDue: proposal.proposedDue,
    receivedAt: new Date().toISOString(), outcome: normalized === confirmation ? 'accepted' : 'unconfirmed' }
}

const normalize = (text: string) => text.toLowerCase().replaceAll('’', "'").replace(/\s+/g, ' ').trim()
const escaped = (text: string) => text.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')

export function recordSupplierFinding(proposal: ReplyProposal, priorDue: string, text: string,
  answer: { status: string; quote: string | null; reason: string }): SupplierDeadlineReply {
  const clean = text.trim()
  if (!clean || clean.length > 2000) throw new Error('Paste a supplier reply of 1–2,000 characters.')
  const quote = typeof answer.quote === 'string' && answer.quote.trim() && clean.includes(answer.quote.trim())
    ? normalize(answer.quote) : ''
  const raw = normalize(clean)
  const ref = new RegExp(`(?<![\\w-])${escaped(proposal.invoice)}(?![\\w-])`, 'i')
  const cutoff = proposal.proposedDue
  const hour = Number(cutoff.slice(11, 13))
  const mm = cutoff.slice(14, 16)
  const requested = `${hour % 12 || 12}:${mm}`
  const spelling = `(?:${cutoff.slice(11, 16)}|${requested} *${hour >= 12 ? 'pm' : 'am'})`
  const time = new RegExp(`\\b${spelling}(?![\\d:]|\\s*(?:am|pm)\\b)`, 'i')
  const exactTime = new RegExp(`^${spelling}$`, 'i')
  const offset = cutoff.endsWith('Z') ? '+00:00' : cutoff.slice(-6)
  const zone = new RegExp(`(?:utc\\s*)?${escaped(offset)}${offset === '+01:00' ? '|\\bcet\\b' : offset === '+02:00' ? '|\\bcest\\b' : offset === '+00:00' ? '|\\butc\\b' : ''}`, 'i')
  const conflicting = /(?:^|\n)\s*>|forwarded message|original message|["“][^"”]*\b(?:confirm|agreed|approved)\b/i.test(clean) ||
    /\b(?:not|cannot|can't|won't|but|if|unless|or|subject to|pending|could|might|would|rather|instead|tentative|discuss|propose|old deadline|current deadline|original deadline|still checking)\b/.test(raw) ||
    [...raw.matchAll(/(?<![+\-\d])\b(?:[01]?\d|2[0-3]):[0-5]\d(?:\s*(?:am|pm))?/g)].some(match => !exactTime.test(match[0]))
  const explicit = /\b(?:confirm(?:ed)?|agreed|approved|works for (?:us|invoice)|new payment deadline is)\b/.test(quote)
  const outcome = answer.status === 'confirmed' && explicit && !conflicting && ref.test(quote) && time.test(quote)
    && zone.test(quote) && (quote.includes(cutoff.slice(0, 10)) || quote.includes(dateLabel(proposal).toLowerCase()))
    ? 'verified' : 'unconfirmed'
  return { text: clean, invoice: proposal.invoice, priorDue, proposedDue: cutoff, receivedAt: new Date().toISOString(), outcome }
}
