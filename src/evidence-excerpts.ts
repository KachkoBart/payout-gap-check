import type { CaseData, Source } from './evidence.ts'
import { deadlineMentions, moneyMention } from './findings.ts'
import type { CommitmentFinding, ReviewFinding } from './findings.ts'

type ExcerptPart = { text: string; highlight: boolean }
export type EvidenceExcerpt = { id: string; label: string; lines: ExcerptPart[][] }

const asSentences = (text: string) => text.split(/(?<=[.!?])\s+(?=[A-Z\d])/)

function excerpt(source: Source, label: string, lines: string[], matches: string[]): EvidenceExcerpt {
  return { id: source.id, label, lines: lines.map(line => {
    const spans = matches.flatMap(match => {
      const start = line.indexOf(match)
      return start < 0 ? [] : [{ start, end: start + match.length }]
    }).sort((a, b) => a.start - b.start || b.end - a.end)
    const parts: ExcerptPart[] = []
    let cursor = 0
    for (const { start, end } of spans) {
      if (start < cursor) continue
      if (start > cursor) parts.push({ text: line.slice(cursor, start), highlight: false })
      parts.push({ text: line.slice(start, end), highlight: true })
      cursor = end
    }
    if (cursor < line.length) parts.push({ text: line.slice(cursor), highlight: false })
    return parts
  }) }
}

export function commitmentExcerpts(data: CaseData, finding: CommitmentFinding): EvidenceExcerpt[] {
  if (finding.obligation.status !== 'known') return []
  const due = finding.obligation.due
  const fields = [
    { id: finding.invoiceSource, label: 'Invoice total', cents: finding.grossCents },
    { id: finding.advanceSource, label: 'Supplier advance', cents: finding.advanceCents },
    { id: finding.deadlineSource, label: 'Effective deadline', cents: null },
  ]
  return fields.flatMap(({ id, label, cents }) => {
    const source = id ? data.sources.get(id) : undefined
    if (!source) return []
    const mentions = (text: string) => cents === null ? deadlineMentions(text, due, data.files?.dateOrder)
      : [moneyMention(text, cents, Boolean(data.files))].filter((match): match is string => match !== undefined)
    const sentence = asSentences(source.text).find(line => mentions(line).length)
    const line = sentence ?? source.text
    const matches = mentions(line)
    return matches.length ? [excerpt(source, label, [line], matches)] : []
  })
}

export function reserveExcerpts(data: CaseData, finding: ReviewFinding): EvidenceExcerpt[] {
  if (finding.conclusion !== 'processor_only' || !finding.id) return []
  const id = `${finding.id}:notice`
  const source = finding.sources.includes(id) ? data.sources.get(id) : undefined
  if (!source) return []
  const sentences = asSentences(source.text)
  const availability = sentences.find(line => /\b(?:processor|platform) balance\b/i.test(line))
  const limitation = sentences.find(line => /\b(?:does not|no|not)\b.*\b(?:payout|bank (?:credit|transfer))\b/i.test(line))
  const lines = [...new Set([availability, limitation].filter((line): line is string => line !== undefined))]
  return [excerpt(source, 'Processor reserve', lines.length ? lines : [source.text], lines)]
}

export function verificationExcerpts(data: CaseData, finding: ReviewFinding): EvidenceExcerpt[] {
  if (finding.conclusion === 'processor_only') return reserveExcerpts(data, finding)
  if (finding.conclusion === 'statement_checked') {
    const cited = new Set(finding.sources)
    const pending = data.bank.entries.filter(entry => entry.status === 'pending' && cited.has(entry.id)).map(entry => entry.id)
    const lastBooked = data.bank.entries.findLast(entry => entry.status === 'booked' && cited.has(entry.id))
    const highlights = [...new Set([data.bank.snapshot.id, ...pending, ...(lastBooked ? [lastBooked.id] : []), ...finding.sources])]
    return highlights.slice(0, 4).flatMap(id => {
      const source = data.sources.get(id)
      if (!source) return []
      const parts = source.text.split(' | ')
      const matches = parts.filter(part => /(?:balance|amount|status|opening|pending|booked|debit|credit)/i.test(part))
      const label = id === data.bank.snapshot.id ? 'Opening balance' : pending.includes(id) ? 'Pending movement' : 'Booked statement row'
      return [excerpt(source, label, [source.text], matches)]
    })
  }
  const references = [
    { id: finding.id, label: 'Processor payout', fields: ['status', 'arrival_date', 'amount'] },
    { id: finding.bankId, label: 'Booked bank credit', fields: ['payoutId', 'status', 'amountCents'] },
  ]
  return references.flatMap(({ id, label, fields }) => {
    const source = id && finding.sources.includes(id) ? data.sources.get(id) : undefined
    if (!source) return []
    const lines = source.text.split('\n').map(line => line.trim())
      .filter(line => fields.some(field => line.startsWith(`"${field}":`)))
    const values = lines.map(line => line.slice(line.indexOf(':') + 2).replace(/,$/, ''))
    return lines.length ? [excerpt(source, label, lines, values)] : []
  })
}
