import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { makeRecording } from '../src/live-recording.ts'
import type { CompletedAudit } from '../src/live-recording.ts'
import type { ReviewFinding } from '../src/findings.ts'
import { calculateCoverage } from '../src/local-check.ts'
import { alderSampleKey, cedarSampleKey, reviewSupplierReply, supplierProposal } from '../src/supplier-reply.ts'
import { calculateSharedCash, prepareFileImport } from '../src/workspace.ts'

type Sample = { key: string; supplier: string; invoice: string; statement: string; plannedDate: string;
  check?: { amount: string; dueDate: string; dueTime: string } }

const source = new URL('../cases/product-samples/', import.meta.url)
const evidence = new URL('../evidence/review-queue/', import.meta.url)
const northstarEvidence = new URL('../evidence/workspace/', import.meta.url)

async function buildNorthstarEvidence() {
  const invoice = 'northstar-invoice.pdf'
  const pdf = await readFile(new URL(invoice, source))
  const runs = await Promise.all([
    { key: 'pending', statement: 'northstar-bank-pending.csv' },
    { key: 'booked', statement: 'northstar-bank-confirmed.csv' },
  ].map(async ({ key, statement }) => {
    const [audit, csv] = await Promise.all([
      readFile(new URL(`${key}.json`, northstarEvidence), 'utf8').then(text => JSON.parse(text) as CompletedAudit),
      readFile(new URL(statement, source), 'utf8'),
    ])
    const { entry } = await prepareFileImport({ synthetic: true, supplier: 'Northstar Cartons',
      invoiceName: invoice, invoiceBase64: pdf.toString('base64'), statementName: statement, statement: csv }, audit.caseId)
    const { result, attempts, events } = makeRecording(entry.data, audit)
    const index = entry.data.fileView?.index
    const supplier = events.find(event => event.event === 'cash_gap.commitments_published')
    const question = events.find(event => event.event === 'cash_gap.verify_receipt')
    const verification = events.find(event => event.event === 'cash_gap.verification_published')
    if (!index || !supplier?.excerpts || !question || !verification) throw Error(`Incomplete Northstar recording: ${key}`)
    const finding = verification.detail as ReviewFinding
    const bankRow = index.statement.rows.find(row => finding.sources.includes(row.id))
    const { due, cashCents, gapCents } = result.assessment
    if (!bankRow || !due || gapCents == null || result.payableCents == null) throw Error(`Missing Northstar source: ${key}`)
    const invoiceMarks = supplier.excerpts.map(({ id, label, lines }) => {
      const citation = index.invoice.citations.find(citation => citation.id === id)
      if (!citation || citation.page !== 1) throw Error(`Invalid Northstar PDF citation: ${id}`)
      return { id, label, box: citation.box, text: lines.map(line => line.map(part => part.text).join('')).join(' ') }
    })
    return {
      key, statement, attempts: attempts.filter(attempt => attempt.ok),
      invoiceAtMs: supplier.atMs, invoiceMarks,
      question: { atMs: question.atMs, amountCents: (question.detail as { amountCents: number }).amountCents },
      bankAtMs: verification.atMs, bankRowId: bankRow.id, bankFinding: finding.reason,
      rows: index.statement.rows.map(({ id, cells }) => ({ id, date: cells[0], description: cells[1], amount: cells[2],
        currency: cells[3], balance: cells[4], status: cells[5], reference: cells[6] })),
      result: { elapsedMs: result.elapsedMs, overlapMs: result.overlapMs, payableCents: result.payableCents,
        due, cashCents, gapCents, booked: Boolean(finding.bankId) },
    }
  }))
  return { invoice, runs }
}

export async function buildJudgeDemo() {
  const [manifest, sampleReplies, browserRun, benchmark, northstar] = await Promise.all([
    readFile(new URL('extra-workspace.json', source), 'utf8').then(text => JSON.parse(text) as Sample[]),
    readFile(new URL('cedar-replies.json', source), 'utf8').then(text => JSON.parse(text) as { proposal: string; approval: string }),
    readFile(new URL('browser-run.json', evidence), 'utf8').then(text => JSON.parse(text) as { trial: {
      elapsedMs: number; peakAgents: number; exact: number; count: number;
      timeline: { atMs: number; agents: number; capacity: number; running: number; waiting: number; ready: number; failed: number }[]
      tasks: { label: string; status: string; startedMs: number | null; finishedMs: number | null;
        result?: { bankId?: string; outcome?: string } }[]
    } }),
    readFile(new URL('comparison.json', evidence), 'utf8').then(text => JSON.parse(text) as {
      trials: { count: number; mode: string; elapsedMs: number; peakAgents: number; exact: number }[]
    }),
    buildNorthstarEvidence(),
  ])
  const bills = await Promise.all([alderSampleKey, cedarSampleKey].map(async key => {
    const sample = manifest.find(item => item.key === key)
    if (!sample?.check) throw Error(`Missing verified fixture for ${key}`)
    const [invoice, statement] = await Promise.all([
      readFile(new URL(sample.invoice, source)),
      readFile(new URL(sample.statement, source), 'utf8'),
    ])
    const { entry } = await prepareFileImport({ supplier: sample.supplier, title: sample.supplier,
      plannedDate: sample.plannedDate, synthetic: true, invoiceName: sample.invoice,
      invoiceBase64: invoice.toString('base64'), statementName: sample.statement, statement }, key, { sampleKey: key })
    const coverage = calculateCoverage(entry.data, sample.check)
    return { entry, invoice: sample.invoice, statement: sample.statement,
      due: coverage.due, payableCents: coverage.payableCents, dateOnly: coverage.dateOnly }
  }))
  const [, cedar] = bills
  const before = calculateSharedCash(bills)
  const move = before.suggestion
  if (!move || move.caseId !== cedar.entry.caseId) throw Error('The bank evidence no longer supports moving Cedar.')
  const proposal = supplierProposal(cedar.entry, move.proposedDue)
  if (!proposal) throw Error('The Cedar invoice has no documented proposal.')
  const after = calculateSharedCash(bills.map(bill => bill === cedar ? { ...bill, due: move.proposedDue } : bill))
  const credit = cedar.entry.data.bank.entries.find(row => row.id === move.credit.id)
  if (!credit || credit.status !== 'booked' || after.gapCents !== move.gapCents) throw Error('Could not verify the booked credit.')

  const { elapsedMs, peakAgents, exact, count, timeline, tasks } = browserRun.trial
  return {
    plan: {
      before: { due: cedar.due, gapCents: before.gapCents },
      after: { due: move.proposedDue, gapCents: after.gapCents },
      bills: bills.map(bill => ({ supplier: bill.entry.supplier, payableCents: bill.payableCents,
        due: bill.due, invoice: bill.invoice, suggested: bill === cedar })),
      credit: { id: credit.id, bookedAt: credit.bookedAt, amountCents: credit.amountCents, status: credit.status, statement: cedar.statement },
    },
    proposal,
    replies: [
      { label: 'Tentative reply', text: sampleReplies.proposal },
      { label: 'Confirmed reply', text: sampleReplies.approval },
    ].map(reply => ({ ...reply, applies: reviewSupplierReply(proposal, cedar.due, reply.text).outcome === 'accepted' })),
    northstar,
    replay: { elapsedMs, peakAgents, exact, count,
      timeline: timeline.map(({ atMs, agents, capacity, running, waiting, ready, failed }) =>
        ({ atMs, agents, capacity, running, waiting, ready, failed })),
      tasks: tasks.map(({ label, status, startedMs, finishedMs, result }) =>
        ({ label, status, startedMs, finishedMs, bankId: result?.bankId ?? null, outcome: result?.outcome ?? null })) },
    comparison: benchmark.trials.filter(trial => trial.count === 20).map(({ mode, elapsedMs, peakAgents, exact }) =>
      ({ mode, elapsedMs, peakAgents, exact })),
  }
}

if (import.meta.main) {
  const folder = new URL('../docs/judge/', import.meta.url)
  await mkdir(folder, { recursive: true })
  await writeFile(new URL('scenario.json', folder), JSON.stringify(await buildJudgeDemo()) + '\n')
}
